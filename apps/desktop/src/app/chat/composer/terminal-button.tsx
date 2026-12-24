import { useStore } from '@nanostores/react'

import { useSessionView } from '@/app/chat/session-view'
import { toggleTerminalPane } from '@/app/right-sidebar/terminal/reveal-focus'
import { composerFloatingPill } from '@/components/chat/composer-dock'
import { $paneVisible } from '@/components/pane-shell/tree/store'
import { Codicon } from '@/components/ui/codicon'
import { useI18n } from '@/i18n'
import { triggerHaptic } from '@/lib/haptics'
import { cn } from '@/lib/utils'

const PILL = cn(
  composerFloatingPill,
  'focus-visible:bg-(--chrome-action-hover) focus-visible:text-foreground focus-visible:outline-hidden focus-visible:ring-[0.1875rem] focus-visible:ring-ring/50'
)

/** Floating "Terminal" pill above the composer. Opens/closes the embedded
 *  terminal pane in the right sidebar. Mirrors SubagentButton's visibility
 *  rule so both pills appear and disappear together. */
export function TerminalButton({ sessionId }: { sessionId: null | string }) {
  const { t } = useI18n()
  const storedSessionId = useStore(useSessionView().$storedId)
  const visible = useStore($paneVisible('terminal'))

  if (!sessionId && !storedSessionId) {
    return null
  }

  const onToggle = () => {
    triggerHaptic('selection')
    toggleTerminalPane()
  }

  return (
    <button
      aria-label={visible ? t.shell.statusbar.hideTerminal : t.shell.statusbar.showTerminal}
      aria-pressed={visible}
      className={cn(
        PILL,
        visible && 'border-primary/40 bg-(--composer-fill) text-foreground'
      )}
      data-active={visible ? 'true' : undefined}
      data-slot="composer-terminal-button"
      onClick={onToggle}
      title={visible ? t.shell.statusbar.hideTerminal : t.shell.statusbar.showTerminal}
      type="button"
    >
      <Codicon className="shrink-0 opacity-70" name="terminal" size="0.75rem" />
      <span className="truncate">{t.shell.statusbar.toggleTerminal}</span>
    </button>
  )
}
