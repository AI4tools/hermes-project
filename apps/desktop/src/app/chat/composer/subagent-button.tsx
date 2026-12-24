import { useStore } from '@nanostores/react'

import { useSubagentConversations } from '@/app/chat/subagent-conversations'
import { SubagentConversationsMenu } from '@/app/chat/subagent-conversations-menu'
import { useSessionView } from '@/app/chat/session-view'
import { composerFloatingPill } from '@/components/chat/composer-dock'
import { Codicon } from '@/components/ui/codicon'
import { useI18n } from '@/i18n'
import { cn } from '@/lib/utils'

const PILL = cn(
  composerFloatingPill,
  'max-w-56',
  'focus-visible:bg-(--chrome-action-hover) focus-visible:text-foreground focus-visible:outline-hidden focus-visible:ring-[0.1875rem] focus-visible:ring-ring/50'
)

/** Floating "Subagents" pill above the composer. Opens the child-conversation
 *  picker; selecting a row opens it in the right pane. */
export function SubagentButton({ sessionId }: { sessionId: null | string }) {
  const { t } = useI18n()
  const storedSessionId = useStore(useSessionView().$storedId)
  const items = useSubagentConversations(storedSessionId, sessionId)

  if (!sessionId && !storedSessionId) {
    return null
  }

  const activeCount = items.filter(item => item.status === 'running' || item.status === 'queued').length
  const badge = activeCount > 0 ? `${activeCount}/${items.length}` : items.length > 0 ? String(items.length) : null

  return (
    <SubagentConversationsMenu align="start" items={items} parentStoredId={storedSessionId} side="top">
      <button className={PILL} data-slot="composer-subagent-button" type="button">
        <Codicon className="shrink-0 opacity-70" name="agent" size="0.75rem" />
        <span className="truncate">{t.subagentNav.subagents}</span>
        {badge && (
          <span
            className={cn(
              'shrink-0 rounded-full px-1 text-[0.625rem] leading-4 tabular-nums',
              activeCount > 0
                ? 'bg-(--ui-purple)/15 text-(--ui-purple)'
                : 'bg-(--ui-bg-quaternary) text-(--ui-text-tertiary)'
            )}
            data-slot="composer-subagent-count"
          >
            {badge}
          </span>
        )}
        <Codicon className="shrink-0 opacity-60" name="chevron-down" size="0.625rem" />
      </button>
    </SubagentConversationsMenu>
  )
}
