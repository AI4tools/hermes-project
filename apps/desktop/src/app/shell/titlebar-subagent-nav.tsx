import { useStore } from '@nanostores/react'
import { useNavigate } from 'react-router'

import {
  $lastOpenedSubagentByParent,
  $subagentConversationsFallback,
  runtimeIdForStoredSession,
  subagentParentSessionId,
  useSubagentConversations
} from '@/app/chat/subagent-conversations'
import { SubagentConversationsMenu } from '@/app/chat/subagent-conversations-menu'
import { openSession } from '@/app/open-session'
import { Button } from '@/components/ui/button'
import { useI18n } from '@/i18n'
import { triggerHaptic } from '@/lib/haptics'
import { $activeSessionId, $selectedStoredSessionId, $sessions, sessionMatchesStoredId } from '@/store/session'
import { $focusedStoredSessionId } from '@/store/session-focus'
import { $sessionTiles } from '@/store/session-states'

const COMPACT_BUTTON_CLASS =
  'h-5 max-w-36 min-w-0 shrink truncate px-1 text-[0.6875rem] leading-4 text-muted-foreground/85 hover:text-foreground'

/** Titlebar left-cluster `Parent chat / Child chat` navigation for the focused
 *  conversation. Parent fronts/loads the parent chat; Child opens the shared
 *  child-conversation picker (empty state when none). Labels show the real
 *  conversation names, falling back to the untitled placeholder. */
export function TitlebarSubagentNav() {
  const { t } = useI18n()
  const navigate = useNavigate()
  const focusedStoredSessionId = useStore($focusedStoredSessionId)
  const selectedStoredSessionId = useStore($selectedStoredSessionId)
  const activeSessionId = useStore($activeSessionId)
  const sessionTiles = useStore($sessionTiles)
  const sessions = useStore($sessions)
  const fallback = useStore($subagentConversationsFallback)
  const lastOpenedByParent = useStore($lastOpenedSubagentByParent)

  const currentStoredId = focusedStoredSessionId ?? selectedStoredSessionId ?? null
  const parentSessionId = subagentParentSessionId(currentStoredId, sessions, fallback)
  const runtimeId = runtimeIdForStoredSession(currentStoredId, {
    activeSessionId,
    selectedStoredSessionId,
    tiles: sessionTiles
  })
  const items = useSubagentConversations(currentStoredId, runtimeId)

  if (!currentStoredId) {
    return null
  }

  const titleFor = (sessionId: null | string | undefined, fallbackTitle?: string): string => {
    const row = sessionId ? sessions.find(session => sessionMatchesStoredId(session, sessionId)) : undefined

    return row?.title?.trim() || row?.preview?.trim() || fallbackTitle?.trim() || t.sidebar.row.untitledPlaceholder
  }

  const parentTitle = parentSessionId
    ? titleFor(parentSessionId, fallback[parentSessionId]?.title)
    : titleFor(currentStoredId, fallback[currentStoredId]?.title)

  const lastOpened = lastOpenedByParent[currentStoredId]
  const firstItem = items[0]
  let childTitle: string

  if (parentSessionId) {
    childTitle = titleFor(currentStoredId, fallback[currentStoredId]?.title)
  } else if (lastOpened) {
    const item = items.find(candidate => candidate.sessionId === lastOpened.sessionId)
    childTitle = titleFor(lastOpened.sessionId, lastOpened.title || item?.title)
  } else if (firstItem) {
    const firstName = firstItem.sessionId ? titleFor(firstItem.sessionId, firstItem.title) : firstItem.title
    childTitle = items.length === 1 ? firstName : `${firstName} +${items.length - 1}`
  } else {
    childTitle = t.subagentNav.noSubagents
  }

  const parentLabel = t.subagentNav.parentNamed(parentTitle)
  const childLabel = t.subagentNav.childNamed(childTitle)

  return (
    <div
      className="pointer-events-auto flex min-w-0 items-center gap-0.5 select-none"
      data-slot="titlebar-subagent-nav"
    >
      <Button
        aria-label={parentLabel}
        className={COMPACT_BUTTON_CLASS}
        disabled={!parentSessionId}
        onClick={() => {
          if (!parentSessionId) {
            return
          }

          triggerHaptic('selection')
          openSession(parentSessionId, navigate, 'in-place')
        }}
        size="micro"
        title={parentLabel}
        type="button"
        variant="ghost"
      >
        {parentTitle}
      </Button>
      <span aria-hidden className="shrink-0 text-[0.6875rem] leading-none text-(--ui-text-tertiary)">
        /
      </span>
      <SubagentConversationsMenu align="start" items={items} parentStoredId={currentStoredId}>
        <Button
          aria-label={childLabel}
          className={COMPACT_BUTTON_CLASS}
          size="micro"
          title={childLabel}
          type="button"
          variant="ghost"
        >
          {childTitle}
        </Button>
      </SubagentConversationsMenu>
    </div>
  )
}
