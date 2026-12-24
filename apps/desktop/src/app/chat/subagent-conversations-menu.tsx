import type { ReactNode } from 'react'

import { Codicon } from '@/components/ui/codicon'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { GlyphSpinner } from '@/components/ui/glyph-spinner'
import { useI18n } from '@/i18n'
import { triggerHaptic } from '@/lib/haptics'
import { cn } from '@/lib/utils'
import type { SubagentStatus } from '@/store/subagents'

import { openSubagentConversation, type SubagentConversationItem } from './subagent-conversations'

interface SubagentConversationsMenuProps {
  align?: 'center' | 'end' | 'start'
  children: ReactNode
  /** Trigger element — wrapped in a Radix menu trigger via `asChild`. */
  className?: string
  items: readonly SubagentConversationItem[]
  parentStoredId?: null | string
  side?: 'bottom' | 'left' | 'right' | 'top'
  sideOffset?: number
}

function statusLabelFor(status: SubagentStatus, copy: { done: string; failed: string; queued: string; running: string }) {
  if (status === 'running') {
    return copy.running
  }

  if (status === 'queued') {
    return copy.queued
  }

  if (status === 'completed') {
    return copy.done
  }

  return copy.failed
}

function StatusGlyph({ label, status }: { label: string; status: SubagentStatus }) {
  if (status === 'running' || status === 'queued') {
    return (
      <GlyphSpinner
        ariaLabel={label}
        className="shrink-0 text-[0.8rem] leading-none text-(--ui-purple)"
        spinner="braille"
      />
    )
  }

  if (status === 'completed') {
    return <Codicon className="shrink-0 text-emerald-600/85 dark:text-emerald-400/85" name="check" size="0.75rem" />
  }

  return <Codicon className="shrink-0 text-destructive" name="error" size="0.75rem" />
}

/** Child-conversation picker shared by the titlebar nav and the composer
 *  subagents pill. Selecting a row opens/focuses that child in the right pane. */
export function SubagentConversationsMenu({
  align = 'start',
  children,
  className,
  items,
  parentStoredId,
  side = 'bottom',
  sideOffset = 6
}: SubagentConversationsMenuProps) {
  const { t } = useI18n()

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
      <DropdownMenuContent
        align={align}
        aria-label={t.subagentNav.subagents}
        className={cn('max-w-80 min-w-56 p-1', className)}
        side={side}
        sideOffset={sideOffset}
      >
        {items.length === 0 ? (
          <div
            className="px-2.5 py-2 text-xs text-(--ui-text-tertiary)"
            data-slot="subagent-conversations-empty"
          >
            {t.subagentNav.noSubagents}
          </div>
        ) : (
          items.map(item => {
            const label = statusLabelFor(item.status, t.agents)

            return (
              <DropdownMenuItem
                className="gap-2 px-2.5 py-1.5"
                data-slot="subagent-conversation-item"
                disabled={!item.sessionId}
                key={item.key}
                onSelect={() => {
                  if (!item.sessionId) {
                    return
                  }

                  triggerHaptic('selection')
                  openSubagentConversation(item.sessionId, {
                    parentSessionId: parentStoredId,
                    title: item.title
                  })
                }}
              >
                <StatusGlyph label={label} status={item.status} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs text-foreground">{item.title}</span>
                  {item.activity && (
                    <span className="block truncate text-[0.65rem] text-(--ui-text-tertiary)">{item.activity}</span>
                  )}
                </span>
                <span className="ml-auto shrink-0 text-[0.65rem] text-(--ui-text-tertiary)">{label}</span>
              </DropdownMenuItem>
            )
          })
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
