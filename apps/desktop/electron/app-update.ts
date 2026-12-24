/**
 * In-app update: check the published release manifest, stage the delta asset,
 * and swap it in on the next launch.
 *
 * Channel: GitHub Releases of AI4tools/hermes-project. `releases/latest/download`
 * is a stable pointer, so the app never hardcodes a version.
 *
 * Why stage-then-apply instead of swapping now: replacing `resources/app.asar`
 * under a running Electron instance is undefined behaviour (the archive is
 * memory-mapped). Staging into userData and applying on the next boot is the
 * only place this can be done safely, and it is the same point the boot splash
 * already reports progress from.
 *
 * Everything here is fail-soft: a missing manifest, a hash mismatch, or a
 * read-only install directory must leave the current build running untouched.
 */
import { app, ipcMain } from 'electron'
import { execFileSync, spawn, execFile } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

/** Stable pointer to the newest published release's manifest. */
export const UPDATE_MANIFEST_URL =
  'https://github.com/AI4tools/hermes-project/releases/latest/download/latest.json'

export interface PendingUpdate {
  version: string
  sha256: string
  size: number
  stagedAt: string
  asarPath: string
}

export interface StageRequest {
  mode?: 'asar' | 'resources'
  url: string
  sha256: string
  size: number
  version: string
}

export interface StageResult {
  ok: boolean
  error?: string
  pending?: PendingUpdate
}

const MANIFEST_TIMEOUT_MS = 60_000
const DOWNLOAD_TIMEOUT_MS = 15 * 60_000

/** Pending-update directory for this installation. */
export function pendingDir(): string {
  return path.join(app.getPath('userData'), 'pending-update')
}

export function pendingJsonPath(dir = pendingDir()): string {
  return path.join(dir, 'pending.json')
}

/** Read the staged update, or null when nothing is staged / it no longer matches. */
export function readPending(dir = pendingDir()): PendingUpdate | null {
  try {
    const raw = JSON.parse(fs.readFileSync(pendingJsonPath(dir), 'utf8')) as PendingUpdate

    if (!raw || typeof raw.sha256 !== 'string' || !fs.existsSync(path.join(dir, 'app.asar'))) {
      return null
    }

    return raw
  } catch {
    return null
  }
}

/** sha256 of a file, lowercase hex. */
export function fileSha256(file: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
}

/**
 * Apply a staged update to `resources/app.asar`.
 *
 * Returns 'none' when nothing is staged, 'applied' after a successful swap,
 * 'error' (with the reason) when the swap could not be performed — in which
 * case the previous archive is restored.
 */
export function applyPendingUpdate(
  resourcesDir: string,
  dir = pendingDir()
): { status: 'none' | 'applied' | 'error'; reason?: string; version?: string } {
  const pending = readPending(dir)

  if (!pending) {
    return { status: 'none' }
  }

  const target = path.join(resourcesDir, 'app.asar')
  const backup = path.join(resourcesDir, 'app.asar.prev')
  const staged = path.join(dir, 'app.asar')

  try {
    const current = fs.existsSync(target) ? fileSha256(target) : ''

    if (current === pending.sha256) {
      // Already running the staged bytes (a previous apply succeeded): clean up.
      fs.rmSync(dir, { recursive: true, force: true })

      return { status: 'none' }
    }

    if (fileSha256(staged) !== pending.sha256) {
      fs.rmSync(dir, { recursive: true, force: true })

      return { status: 'error', reason: 'staged archive failed its hash check' }
    }

    if (fs.existsSync(backup)) {
      fs.rmSync(backup, { force: true })
    }

    if (fs.existsSync(target)) {
      fs.renameSync(target, backup)
    }

    fs.copyFileSync(staged, target)
    fs.rmSync(dir, { recursive: true, force: true })

    return { status: 'applied', version: pending.version }
  } catch (error) {
    // Best effort rollback so the app still boots.
    try {
      if (!fs.existsSync(target) && fs.existsSync(backup)) {
        fs.renameSync(backup, target)
      }
    } catch {
      // nothing else we can do here
    }

    return { status: 'error', reason: String(error) }
  }
}

/** Download the manifest text (no parsing here — the renderer owns the schema). */
function fetchManifestText(run: typeof execFile = execFile): Promise<string> {
  return new Promise((resolve, reject) => {
    run(
      'curl.exe',
      ['-sS', '-L', '--retry', '3', '--retry-connrefused', '-m', String(MANIFEST_TIMEOUT_MS / 1000), UPDATE_MANIFEST_URL],
      { timeout: MANIFEST_TIMEOUT_MS, windowsHide: true },
      (error, stdout) => (error ? reject(error) : resolve(String(stdout)))
    )
  })
}

/** Download + hash-check the delta asset into the pending dir. */
export function stageUpdate(
  request: StageRequest,
  dir = pendingDir(),
  runner: typeof execFile = execFile
): Promise<StageResult> {
  // Two routes: direct, then the local Clash listener. github.com answers direct
  // on this host but resets often enough that one curl call is a coin flip.
  const routes: Array<string[]> = [[], ['-x', 'http://127.0.0.1:7897']]

  const staged = path.join(dir, 'app.asar')
  // Download into a side file and rename only after the hash checks out: writing
  // straight to app.asar is what made the first real run fail with a bare
  // "ENOENT … pending-updatepp.asar".
  const partial = path.join(dir, 'app.asar.part')

  return new Promise<StageResult>(resolve => {
    const attempt = (routeIndex: number) => {
      try {
        fs.mkdirSync(dir, { recursive: true })
        for (const stale of [staged, partial]) {
          if (fs.existsSync(stale)) {
            fs.rmSync(stale, { force: true })
          }
        }
      } catch (error) {
        resolve({ ok: false, error: String(error) })

        return
      }

      const route = routes[routeIndex] ?? []
      const argv = [
        '-sS', '-L', '--retry', '4', '--retry-all-errors', '--retry-delay', '2',
        '--connect-timeout', '20', '-m', String(DOWNLOAD_TIMEOUT_MS / 1000),
        ...route, '-o', partial, request.url
      ]

      runner('curl.exe', argv, { timeout: DOWNLOAD_TIMEOUT_MS, windowsHide: true }, (error, _stdout, stderr) => {
        const detail = stderr ? String(stderr).trim().slice(-160) : ''

        if (error) {
          if (routeIndex + 1 < routes.length) {
            attempt(routeIndex + 1)

            return
          }

          resolve({ ok: false, error: `download failed on every route: ${error.message}${detail ? ` - ${detail}` : ''}` })

          return
        }

        if (!fs.existsSync(partial)) {
          if (routeIndex + 1 < routes.length) {
            attempt(routeIndex + 1)

            return
          }

          resolve({ ok: false, error: `download produced no file (${request.url})` })

          return
        }

        try {
          const actual = fileSha256(partial)

          if (actual !== request.sha256.toLowerCase()) {
            fs.rmSync(partial, { force: true })
            resolve({ ok: false, error: `sha256 mismatch - download rejected (got ${actual.slice(0, 12)}...)` })

            return
          }

          fs.renameSync(partial, staged)

          const pending: PendingUpdate = {
            version: request.version,
            sha256: actual,
            size: fs.statSync(staged).size,
            stagedAt: new Date().toISOString(),
            asarPath: staged
          }

          fs.writeFileSync(pendingJsonPath(dir), JSON.stringify(pending, null, 2))

          resolve({ ok: true, pending })
        } catch (inner) {
          resolve({ ok: false, error: String(inner) })
        }
      })
    }

    attempt(0)
  })
}

export function registerAppUpdateIpc(resourcesDir: string): void {
  ipcMain.handle('hermes:app-update:manifest', async () => {
    try {
      return { ok: true, url: UPDATE_MANIFEST_URL, text: await fetchManifestText() }
    } catch (error) {
      return { ok: false, url: UPDATE_MANIFEST_URL, error: String(error) }
    }
  })

  ipcMain.handle('hermes:app-update:stage', async (_event, request: StageRequest) => {
    if (!request || typeof request.url !== 'string' || typeof request.sha256 !== 'string') {
      return { ok: false, error: 'invalid request' }
    }

    // mode='resources' → 整包 resources.zip（asar + unpacked 树 + stamp）；
    // 默认 → 只换 asar（渲染层）。
    return request.mode === 'resources' ? stageResources(request) : stageUpdate(request)
  })

  ipcMain.handle('hermes:app-update:pending', () => readPending())

  ipcMain.handle('hermes:app-update:apply-now', () => applyPendingUpdate(resourcesDir))

  // 整包更新：写入助手脚本 → 拉起独立 PowerShell（等本进程退出后替换 resources）
  // → 调用方随即 app.quit()；助手完成替换后自动重启 Hermes。
  ipcMain.handle('hermes:app-update:apply-restart', (_event, version: string) => {
    const result = applyAndRestart(resourcesDir, String(version || ''))

    if (result.ok) {
      setTimeout(() => app.quit(), 400)
    }

    return result
  })
}


// ── 整包更新（resources.zip → 解包 → 退出时由助手进程替换 → 自动重启）──────────
// asar 只覆盖渲染层，主进程在 app.asar.unpacked 里，所以真正的更新必须换整棵
// resources。构建时把 resources/ 打成 resources.zip 随 release 发布，
// 这里解包到 pending-update/pkg，退出后由一个独立 PowerShell 助手完成替换并重启。

export function pendingPkgDir(dir = pendingDir()): string {
  return path.join(dir, 'pkg')
}

export function stageResources(
  request: { url: string; sha256: string; size: number; version: string },
  dir = pendingDir(),
  runner: typeof execFile = execFile
): Promise<StageResult> {
  const zipPath = path.join(dir, 'resources.zip')
  const routes: Array<string[]> = [[], ['-x', 'http://127.0.0.1:7897']]

  return new Promise<StageResult>(resolve => {
    const attempt = (routeIndex: number) => {
      try {
        fs.mkdirSync(dir, { recursive: true })
        if (fs.existsSync(zipPath)) fs.rmSync(zipPath, { force: true })
      } catch (error) {
        resolve({ ok: false, error: String(error) })
        return
      }

      const route = routes[routeIndex] ?? []
      runner('curl.exe',
        ['-sS', '-L', '--retry', '4', '--retry-all-errors', '--retry-delay', '2', '--connect-timeout', '20',
         '-m', String(DOWNLOAD_TIMEOUT_MS / 1000), ...route, '-o', zipPath, request.url],
        { timeout: DOWNLOAD_TIMEOUT_MS, windowsHide: true },
        (error, _stdout, stderr) => {
          if (error) {
            if (routeIndex + 1 < routes.length) { attempt(routeIndex + 1); return }
            resolve({ ok: false, error: `download failed: ${error.message} ${String(stderr ?? '').slice(-120)}` })
            return
          }
          try {
            const actual = fileSha256(zipPath)
            if (actual !== request.sha256.toLowerCase()) {
              fs.rmSync(zipPath, { force: true })
              resolve({ ok: false, error: `sha256 mismatch (got ${actual.slice(0, 12)}…)` })
              return
            }
            const pkg = pendingPkgDir(dir)
            fs.rmSync(pkg, { recursive: true, force: true })
            fs.mkdirSync(pkg, { recursive: true });
            // Windows 自带 bsdtar 支持 zip：tar -xf x.zip -C dir
            (() => {
              // PATH may resolve to MSYS/GNU tar (which chokes on F:\ paths);
              // the Windows bsdtar under System32 is the one that reads zip.
              const winTar = path.join(process.env.SystemRoot || 'C:\Windows', 'System32', 'tar.exe')
              const tar = fs.existsSync(winTar) ? winTar : 'tar.exe'
              execFileSync(tar, ['-xf', zipPath, '-C', pkg], { windowsHide: true, stdio: 'ignore' })
            })()
            const pending: PendingUpdate = {
              version: request.version,
              sha256: actual,
              size: fs.statSync(zipPath).size,
              stagedAt: new Date().toISOString(),
              asarPath: pkg
            }
            fs.writeFileSync(pendingJsonPath(dir), JSON.stringify(pending, null, 2))
            resolve({ ok: true, pending })
          } catch (inner) {
            resolve({ ok: false, error: String(inner) })
          }
        })
    }
    attempt(0)
  })
}

const APPLY_SCRIPT = String.raw`
param([int]$ParentPid,[string]$Staged,[string]$Live,[string]$ExePath,[string]$LogPath,[string]$Stamp)
function L($m){ "[{0}] {1}" -f (Get-Date -Format 'HH:mm:ss'), $m | Out-File -FilePath $LogPath -Append -Encoding utf8 }
L "apply start parent=$ParentPid staged=$Staged live=$Live"
while (Get-Process -Id $ParentPid -ErrorAction SilentlyContinue) { Start-Sleep -Milliseconds 400 }
L "parent exited; waiting for handle release"
Start-Sleep -Seconds 3
$rc = 0
& robocopy $Staged $Live /MIR /NFL /NDL /NJH /NJS /NP /R:20 /W:2 | Out-Null
$rc = $LASTEXITCODE
L "robocopy exit=$rc"
if (Test-Path $Stamp) { Copy-Item -Force $Stamp (Join-Path $Live 'install-stamp.json') }
L "relaunch $ExePath"
Start-Process -FilePath $ExePath
L "done"
`

export function applyAndRestart(
  resourcesDir: string,
  version: string,
  dir = pendingDir()
): { ok: boolean; error?: string } {
  try {
    const pkg = pendingPkgDir(dir)
    if (!fs.existsSync(pkg)) return { ok: false, error: 'no staged package' }
    const script = path.join(dir, 'apply-update.ps1')
    fs.writeFileSync(script, APPLY_SCRIPT, 'utf8')
    const exe = process.execPath
    const stamp = path.join(resourcesDir, 'install-stamp.json')
    const child = spawn('powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script,
       '-ParentPid', String(process.pid), '-Staged', pkg, '-Live', resourcesDir,
       '-ExePath', exe, '-LogPath', path.join(dir, 'apply.log'), '-Stamp', stamp],
      { detached: true, stdio: 'ignore', windowsHide: true })
    child.unref()
    return { ok: true }
  } catch (error) {
    return { ok: false, error: String(error) }
  }
}
