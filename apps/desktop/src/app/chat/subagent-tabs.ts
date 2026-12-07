import { openSessionTile } from '@/store/session-states'
import { $activeSessionId, $sessions } from '@/store/session'

/**
 * Sub-agent tabs.
 *
 * `delegate_task` runs each child as its own session whose row carries
 * `parent_session_id`. The sidebar deliberately keeps those rows out of the
 * list, so the only way to read a sub-agent's conversation was the steer/stop
 * chip in the composer. This module mirrors them into the tab strip: every new
 * child of the focused session opens one tile, once.
 */
const opened = new Set<string>()

export function resetSubagentTabMemory(): void {
  opened.clear()
}

/** Open a tile for each child of `activeId` that has not been opened yet. */
export function openSubagentTabs(activeId: string | null = $activeSessionId.get()): void {
  if (!activeId) return

  for (const session of $sessions.get()) {
    if (session.parent_session_id !== activeId || opened.has(session.id)) continue

    opened.add(session.id)
    openSessionTile(session.id)
  }
}

let wired = false

/** Subscribe once: any session-list change re-checks the focused session. */
export function wireSubagentTabs(): void {
  if (wired) return

  wired = true
  $sessions.subscribe(() => openSubagentTabs())
  $activeSessionId.subscribe(id => openSubagentTabs(id))
}
