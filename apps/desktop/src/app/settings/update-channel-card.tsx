import { useStore } from '@nanostores/react'
import { useCallback, useRef, useState } from 'react'

import { Button } from '@/components/ui/button'
import { formatBytes, parseReleaseManifest, updateVerdict } from '@/lib/update-feed'
import { Download } from '@/lib/icons'
import { $desktopVersion } from '@/store/updates'
import { notifyError } from '@/store/notifications'

import { SettingsSection } from './primitives'

/**
 * "更新通道：AI4tools 构建版" — the update key.
 *
 * Reads the channel manifest published with every build
 * (`releases/latest/download/latest.json` in AI4tools/hermes-project), compares
 * it against the running install's version, and stages the delta `app.asar`
 * (~8.4 MB) after a sha256 check. The swap itself happens at quit — the running
 * renderer memory-maps the archive, so main applies the staged file from its
 * `will-quit` hook and the next launch picks it up.
 */
export function UpdateChannelCard() {
  const version = useStore($desktopVersion)
  // channelVersion is the stamp's own number (1.0.x). clientVersion is the
  // runtime's git-describe and would make every 1.x release look "older".
  const current = version?.channelVersion || version?.clientVersion || version?.appVersion || ''

  const [busy, setBusy] = useState<'check' | 'stage' | 'apply' | null>(null)
  const [status, setStatus] = useState<string>('')
  const [offer, setOffer] = useState<{ version: string; url: string; sha256: string; size: number; delta: boolean } | null>(null)
  // 保留整份清单：整包更新需要 resources 条目（asar 不够，主进程在 unpacked 里）
  const manifestRef = useRef<{ resources?: { url: string; sha256: string; size: number } } | null>(null)

  const available = Boolean(window.hermesDesktop?.appUpdate)

  const check = useCallback(async () => {
    setBusy('check')
    setStatus('')

    try {
      const response = await window.hermesDesktop!.appUpdate!.manifest()

      if (!response.ok || !response.text) {
        throw new Error(response.error ?? 'no manifest returned')
      }

      const parsed = parseReleaseManifest(response.text)

      if (!parsed.ok) {
        throw new Error(`manifest rejected: ${parsed.problem}`)
      }

      const verdict = updateVerdict(parsed.manifest, current)

      if (verdict.kind === 'unknown') {
        setStatus('当前构建没有版本号，无法比较（源码安装或不带 stamp 的包）。')

        return
      }

      if (verdict.kind === 'up-to-date') {
        setStatus(`已是最新：${verdict.version}`)
        setOffer(null)

        return
      }

      // Already staged by an earlier click? Say so instead of offering the same
      // download again — the stage is idempotent and the swap happens at quit.
      const staged = await window.hermesDesktop!.appUpdate!.pending()

      if (staged && staged.version === parsed.manifest.version) {
        setOffer(null)
        setStatus(`已下载 ${parsed.manifest.version} 并校验通过，退出 Hermes 后自动换包。`)

        return
      }

      manifestRef.current = { resources: parsed.manifest.resources }
      setOffer({
        version: parsed.manifest.version,
        url: parsed.manifest.asar.url,
        sha256: parsed.manifest.asar.sha256,
        size: parsed.manifest.asar.size,
        delta: verdict.delta
      })
      setStatus(`发现 ${parsed.manifest.version}（${formatBytes(parsed.manifest.asar.size)}${verdict.delta ? ' 增量' : '，需要整包'}）`)
    } catch (error) {
      notifyError(error, '检查更新失败')
      setStatus('检查更新失败（网络或清单问题）')
    } finally {
      setBusy(null)
    }
  }, [current])

  const stage = useCallback(async () => {
    if (!offer) {
      return
    }

    setBusy('stage')

    try {
      const result = await window.hermesDesktop!.appUpdate!.stage({
        url: offer.url,
        sha256: offer.sha256,
        size: offer.size,
        version: offer.version
      })

      if (!result.ok) {
        throw new Error(result.error ?? 'stage failed')
      }

      setOffer(null)
      setStatus(`已下载并校验 ${offer.version}。退出 Hermes 后会在下次启动自动换包。`)
    } catch (error) {
      notifyError(error, '下载更新失败')
      setStatus('下载失败（已保留当前版本）')
    } finally {
      setBusy(null)
    }
  }, [offer])


  // 一步到底：暂存整包 → 拉起助手 → 本进程退出 → 助手替换 resources → 自动重启。
  const applyNow = useCallback(async () => {
    if (!offer) return
    setBusy('apply')
    try {
      const api = window.hermesDesktop!.appUpdate!
      const res = manifestRef.current?.resources
      if (res) {
        setStatus(`正在下载整包 ${offer.version}（${formatBytes(res.size)}）…`)
        const staged = await api.stage({
          url: res.url, sha256: res.sha256, size: res.size, version: offer.version, mode: 'resources'
        } as never)
        if (!staged?.ok) throw new Error(staged?.error ?? 'stage failed')
      }
      setStatus('正在更新：Hermes 即将关闭，替换完成后自动重启…')
      const r = await api.applyRestart(offer.version)
      if (!r?.ok) throw new Error(r?.error ?? 'apply failed')
    } catch (error) {
      notifyError(error, '更新失败')
      setBusy(null)
    }
  }, [offer])

  if (!available) {
    // 独立窗口（右下角版本浮层）可能没有注入 appUpdate 桥；此时不要整块消失，
    // 否则用户看到的是"版本号没了"的空面板。
    return (
      <SettingsSection icon={Download} title="更新通道（AI4tools 构建版）">
        <p className="text-xs text-muted-foreground">
          当前 <span className="tabular-nums">{current || '未知'}</span> · 此窗口未启用更新接口，
          请在 设置 → 备份与迁移 里检查更新。
        </p>
      </SettingsSection>
    )
  }

  return (
    <SettingsSection icon={Download} title="更新通道（AI4tools 构建版）">
      <div className="flex items-start gap-3">
        <p className="min-w-0 flex-1 text-xs text-muted-foreground">
          当前 <span className="tabular-nums">{current || '未知'}</span> · 清单来自{" "}
          <code className="text-[0.6875rem]">AI4tools/hermes-project</code> 的最新 Release。下载后先校验 sha256，
          <strong>换包在退出时完成</strong>，失败会自动回滚到旧 asar。
        </p>
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Button disabled={busy !== null} onClick={() => void check()} size="sm" variant="secondary">
          {busy === 'check' ? '检查中…' : '检查更新'}
        </Button>
        {offer ? (
          <Button disabled={busy !== null} onClick={() => void stage()} size="sm">
            {busy === 'stage' ? '下载中…' : `下载 ${offer.version}`}
          </Button>
        ) : null}
        {offer ? (
          <Button disabled={busy !== null} onClick={() => void applyNow()} size="sm" variant="secondary">
            {busy === 'apply' ? '更新中…' : '立即更新并重启'}
          </Button>
        ) : null}
        {status ? <span className="text-xs text-muted-foreground">{status}</span> : null}
      </div>
    </SettingsSection>
  )
}
