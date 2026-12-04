/**
 * Config-repo IPC: snapshot this Hermes home to the PRIVATE Gitee config repo,
 * or restore it back.
 *
 * The work itself lives in `$HERMES_HOME/scripts/config-repo.ps1` (snapshot /
 * restore / status), which owns the safety gates: it refuses to push when the
 * repo is not confirmed private, and it backs the current home up before a
 * restore overwrites anything. This module only runs that script and streams
 * its log lines back to the settings card — no secret ever crosses the renderer
 * boundary (the token is read from Windows Credential Manager inside the script).
 *
 * Keep the spawn detached from the app's own lifecycle: a 2 MB snapshot push can
 * outlive a settings panel being closed.
 */
import { spawn } from 'node:child_process'
import { ipcMain } from 'electron'

export type ConfigRepoAction = 'status' | 'snapshot' | 'restore' | 'sync'

export interface ConfigRepoResult {
  ok: boolean
  action: ConfigRepoAction
  /** Last N log lines the script printed (already user-facing copy). */
  lines: string[]
  exitCode: number | null
  error?: string
}

/** Where the script lives, relative to the Hermes home. */
export const CONFIG_REPO_SCRIPT = 'scripts/config-repo.ps1'

/** A run takes tens of seconds (git push through Gitee); cap it generously. */
const RUN_TIMEOUT_MS = 10 * 60 * 1000

export interface RegisterConfigRepoOptions {
  /** The resolved Hermes home for the running profile. */
  home: string
  /** Injected for tests; defaults to node:child_process spawn. */
  spawnFn?: typeof spawn
}

export function runConfigRepoAction(
  action: ConfigRepoAction,
  home: string,
  spawnFn: typeof spawn
): Promise<ConfigRepoResult> {
  return new Promise(resolve => {
    const script = `${home}\\${CONFIG_REPO_SCRIPT.replace('/', '\\')}`
    const lines: string[] = []
    const child = spawnFn(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, '-Action', action],
      { windowsHide: true, env: { ...process.env, HERMES_HOME: home } }
    )

    const keep = (chunk: string) => {
      for (const line of chunk.split(/\r?\n/)) {
        if (line.trim()) {
          lines.push(line.trim())
          if (lines.length > 40) {
            lines.shift()
          }
        }
      }
    }

    child.stdout?.on('data', data => keep(String(data)))
    child.stderr?.on('data', data => keep(String(data)))

    const timer = setTimeout(() => {
      child.kill()
      resolve({ ok: false, action, lines, exitCode: null, error: 'timed out after 10 minutes' })
    }, RUN_TIMEOUT_MS)

    child.on('error', error => {
      clearTimeout(timer)
      resolve({ ok: false, action, lines, exitCode: null, error: error.message })
    })

    child.on('close', code => {
      clearTimeout(timer)
      // PowerShell exits 0 even when git printed to stderr; the script's own
      // final line ("snapshot ok: …" / "restore ok: …") is the real verdict.
      const verdict = lines.some(line => line.includes(' ok: '))
      resolve({ ok: code === 0 && verdict, action, lines, exitCode: code })
    })
  })
}

export function registerConfigRepoIpc({ home, spawnFn = spawn }: RegisterConfigRepoOptions): void {
  const handle = async (_event: unknown, action: unknown): Promise<ConfigRepoResult> => {
    if (action !== 'status' && action !== 'snapshot' && action !== 'restore') {
      return { ok: false, action: 'status', lines: [], exitCode: null, error: 'unknown action' }
    }

    return runConfigRepoAction(action, home, spawnFn)
  }

  ipcMain.handle('hermes:config-repo:run', handle)
}
