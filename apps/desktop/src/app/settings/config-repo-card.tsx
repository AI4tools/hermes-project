import { useState } from 'react'

import { Button } from '@/components/ui/button'
import { GitBranch } from '@/lib/icons'

import { notifyError } from '../../store/notifications'
import { SettingsSection } from './primitives'

/**
 * Settings ▸ Backup & migration ▸ configuration repository.
 *
 * Deliberately low-key: one line of copy, two secondary buttons, a collapsible
 * log. Snapshots the whole Hermes home (config, .env, auth.json, skills,
 * memories, plugins, skins) to the PRIVATE Gitee config repo, and restores it
 * back — the script it calls refuses to push when the repo is not private, and
 * backs up the current home before a restore.
 *
 * Secrets never reach the renderer: main runs the script, the script reads the
 * token from Windows Credential Manager, and only log lines come back.
 */

type Action = 'snapshot' | 'restore'

interface RunState {
  action: Action
  busy: boolean
  ok: boolean | null
  lines: string[]
  error?: string
}

export function ConfigRepoCard() {
  const [run, setRun] = useState<RunState | null>(null)
  const [showLog, setShowLog] = useState(false)

  const available = Boolean(window.hermesDesktop?.configRepo?.run)

  const exec = async (action: Action) => {
    setRun({ action, busy: true, ok: null, lines: [] })
    setShowLog(true)

    try {
      const result = await window.hermesDesktop!.configRepo!.run(action)
      setRun({ action, busy: false, ok: result.ok, lines: result.lines, error: result.error })
      if (!result.ok) {
        notifyError(new Error(result.error ?? result.lines.at(-1) ?? 'config repo failed'), '配置仓库操作失败')
      }
    } catch (error) {
      setRun({ action, busy: false, ok: false, lines: [], error: String(error) })
      notifyError(error, '配置仓库操作失败')
    }
  }

  if (!available) {
    return null
  }

  return (
    <SettingsSection icon={GitBranch} title="配置仓库（私有）">
      <div className="flex items-start gap-3">
        <p className="min-w-0 flex-1 text-xs text-muted-foreground">
          整份 Hermes 主目录（config.yaml / .env / auth.json / skills / memories / 插件 / 皮肤）↔{" "}
          <code className="text-[0.6875rem]">gitee.com/hermes-fork/config</code>。脚本每次都会先确认仓库是
          <strong>私有</strong>才推送；还原前会把当前配置备份到 <code>backups/</code>。令牌从本机凭据读取，不写入客户端。
        </p>
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Button
          disabled={run?.busy}
          onClick={() => void exec('snapshot')}
          size="sm"
          variant="secondary"
        >
          {run?.busy && run.action === 'snapshot' ? '推送中…' : '快照到配置仓库'}
        </Button>
        <Button disabled={run?.busy} onClick={() => void exec('restore')} size="sm" variant="ghost">
          {run?.busy && run.action === 'restore' ? '还原中…' : '从配置仓库还原'}
        </Button>
        {run && !run.busy ? (
          <span className={run.ok ? 'text-xs text-muted-foreground' : 'text-xs text-destructive'}>
            {run.ok ? '完成' : run.error ?? '失败'}
          </span>
        ) : null}
        {run?.lines.length ? (
          <button
            className="text-[0.6875rem] text-muted-foreground underline-offset-2 hover:underline"
            onClick={() => setShowLog(value => !value)}
            type="button"
          >
            {showLog ? '隐藏日志' : '查看日志'}
          </button>
        ) : null}
      </div>

      {showLog && run?.lines.length ? (
        <pre className="mt-2 max-h-40 overflow-auto rounded-md bg-(--ui-surface) p-2 text-[0.6875rem] leading-relaxed text-muted-foreground">
          {run.lines.join('\n')}
        </pre>
      ) : null}
    </SettingsSection>
  )
}
