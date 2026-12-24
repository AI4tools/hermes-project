import { useStore } from '@nanostores/react'
import { useState } from 'react'

import { useSessionView } from '@/app/chat/session-view'
import { Button } from '@/components/ui/button'
import { Codicon } from '@/components/ui/codicon'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { releaseTypingFocus } from '@/components/ui/keyboard-first'
import { Tip } from '@/components/ui/tooltip'
import { ChevronDown } from '@/lib/icons'
import { cn } from '@/lib/utils'
import { $sessionModeBySession, type SessionMode, setSessionMode } from '@/store/session-mode'

const PILL = cn(
  'h-(--composer-control-size) shrink-0 gap-1 rounded-md px-2 text-xs font-normal',
  'text-(--ui-text-tertiary) hover:bg-(--chrome-action-hover) hover:text-foreground'
)

const MODES: ReadonlyArray<{ description: string; label: string; value: SessionMode }> = [
  { description: 'Full tools: edit, terminal, run.', label: 'Code', value: 'code' },
  { description: 'Research and propose only.', label: 'Plan', value: 'plan' }
]

/**
 * Code / Plan selector for the composer.
 *
 * Plan removes the mutating tools agent-side (writes, terminal, code execution, browser automation,
 * delegation) while keeping reads and research. The switch is persisted per session and the agent is
 * rebuilt, so it applies from the NEXT message — a running turn finishes with the posture it started
 * with.
 */
export function ModePill({ disabled }: { disabled?: boolean }) {
  const sessionId = useStore(useSessionView().$runtimeId)
  const modes = useStore($sessionModeBySession)
  const [pending, setPending] = useState(false)
  const [open, setOpen] = useState(false)
  const mode: SessionMode = (sessionId && modes[sessionId]) || 'code'
  const tip =
    mode === 'plan'
      ? 'Plan mode: research and propose only. Applies to your next message.'
      : 'Code mode: full tools (edit, terminal, run).'

  // Closing the menu ends its claim on the keyboard: Radix restores focus to
  // this pill (a toolbar button), so without the release the Enter that
  // committed a mode also swallows whatever you type next.
  const setMenuOpen = (next: boolean) => {
    setOpen(next)

    if (!next) {
      releaseTypingFocus()
    }
  }

  const choose = (next: SessionMode) => {
    setMenuOpen(false)

    if (!sessionId || pending || next === mode) {
      return
    }

    setPending(true)
    void setSessionMode(sessionId, next)
      .catch(() => undefined)
      .finally(() => setPending(false))
  }

  return (
    <DropdownMenu onOpenChange={setMenuOpen} open={open}>
      <Tip label={tip} side="top">
        <DropdownMenuTrigger asChild>
          <Button
            aria-label={tip}
            className={PILL}
            data-mode={mode}
            data-testid="mode-pill"
            disabled={disabled || !sessionId || pending}
            type="button"
            variant="ghost"
          >
            <span>{mode === 'plan' ? 'Plan' : 'Code'}</span>
            <ChevronDown className="size-2.5 shrink-0 opacity-50" />
          </Button>
        </DropdownMenuTrigger>
      </Tip>
      <DropdownMenuContent align="start" className="w-48" side="top" sideOffset={8}>
        <DropdownMenuLabel>Mode</DropdownMenuLabel>
        {MODES.map(option => (
          <DropdownMenuItem
            className="items-start gap-2"
            data-testid={`mode-option-${option.value}`}
            disabled={pending}
            key={option.value}
            onSelect={() => choose(option.value)}
          >
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="text-xs text-foreground">{option.label}</span>
              <span className="text-[0.6875rem] leading-snug text-(--ui-text-tertiary)">
                {option.description}
              </span>
            </span>
            {mode === option.value && (
              <Codicon className="ml-auto shrink-0 text-foreground" name="check" size="0.75rem" />
            )}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
