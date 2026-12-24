import { useStore } from '@nanostores/react'
import { atom } from 'nanostores'
import { useMemo } from 'react'

import { revealTreePane } from '@/components/pane-shell/tree/store'
import { useSessionSlice } from '@/lib/use-session-slice'
import { $sessions, sessionMatchesStoredId } from '@/store/session'
import { isSessionOwnerRoute } from '@/store/session-request-router'
import {
  focusOpenSession,
  knownOwnerForSession,
  openSessionTile,
  type SessionTile,
  type SessionTileWorkspaceScope
} from '@/store/session-states'
import { $subagentsBySession, type SubagentStatus } from '@/store/subagents'
import type { SessionInfo } from '@/types/hermes'

export interface SubagentConversationLink {
  parentId: string
  title?: string
}

export interface LastOpenedSubagent {
  sessionId: string
  title?: string
}

/** Last-known parent for a child conversation opened from a roster — lets the
 *  titlebar navigate back even before the child's session row is listed. */
export const $subagentConversationsFallback = atom<Record<string, SubagentConversationLink>>({})

/** Most recently opened child per parent stored session — lets the titlebar
 *  child label stay on the conversation the user actually last opened. */
export const $lastOpenedSubagentByParent = atom<Record<string, LastOpenedSubagent>>({})

export function rememberSubagentConversationLink(
  childSessionId: string,
  parentSessionId: string,
  title?: string
): void {
  if (!childSessionId || !parentSessionId || childSessionId === parentSessionId) {
    return
  }

  const map = $subagentConversationsFallback.get()
  const previous = map[childSessionId]
  const nextTitle = title?.trim() || previous?.title

  if (previous && previous.parentId === parentSessionId && previous.title === nextTitle) {
    return
  }

  $subagentConversationsFallback.set({
    ...map,
    [childSessionId]: {
      parentId: parentSessionId,
      ...(nextTitle ? { title: nextTitle } : {})
    }
  })
}

export function subagentParentSessionId(
  storedSessionId: null | string | undefined,
  sessions: readonly SessionInfo[],
  fallback: Readonly<Record<string, SubagentConversationLink>> = $subagentConversationsFallback.get()
): null | string {
  if (!storedSessionId) {
    return null
  }

  const row = sessions.find(session => session.id === storedSessionId)

  if (row?.source === 'subagent' && row.parent_session_id) {
    return row.parent_session_id
  }

  return fallback[storedSessionId]?.parentId ?? null
}

export function runtimeIdForStoredSession(
  storedSessionId: null | string | undefined,
  sources: {
    activeSessionId: null | string
    selectedStoredSessionId: null | string
    tiles: readonly Pick<SessionTile, 'runtimeId' | 'storedSessionId'>[]
  }
): null | string {
  if (!storedSessionId) {
    return null
  }

  const tile = sources.tiles.find(candidate => candidate.storedSessionId === storedSessionId)

  if (tile?.runtimeId) {
    return tile.runtimeId
  }

  if (sources.activeSessionId && storedSessionId === sources.selectedStoredSessionId) {
    return sources.activeSessionId
  }

  return null
}

export interface SubagentConversationItem {
  key: string
  title: string
  status: SubagentStatus
  /** Child stored session id. Missing for a live row that has not reported one yet. */
  sessionId?: string
  activity?: string
}

interface LiveEntryLike {
  currentTool?: string
  goal?: string
  id: string
  sessionId?: string
  status: SubagentStatus
  stream?: readonly { text: string }[]
}

const liveActivity = (entry: LiveEntryLike): string | undefined =>
  entry.currentTool || entry.stream?.at(-1)?.text || undefined

/** Pure roster for a conversation: live subagents of its runtime + historical
 *  child session rows + fallback links recorded when a child was opened.
 *  Deduped by child stored session id; live rows without a session id stay
 *  visible but not openable. */
export function subagentConversationsFor({
  fallback = {},
  live,
  parentStoredId,
  sessions
}: {
  fallback?: Readonly<Record<string, SubagentConversationLink>>
  live: readonly LiveEntryLike[]
  parentStoredId: null | string | undefined
  sessions: readonly SessionInfo[]
}): SubagentConversationItem[] {
  const items: SubagentConversationItem[] = []
  const seen = new Set<string>()

  for (const entry of live) {
    const childId = entry.sessionId || undefined

    if (childId) {
      if (seen.has(childId)) {
        continue
      }

      seen.add(childId)
    }

    const row = childId ? sessions.find(session => session.id === childId) : undefined

    items.push({
      key: childId ? `session:${childId}` : `live:${entry.id}`,
      title: entry.goal?.trim() || row?.title?.trim() || 'Subagent',
      status: entry.status,
      ...(childId ? { sessionId: childId } : {}),
      ...(liveActivity(entry) ? { activity: liveActivity(entry) } : {})
    })
  }

  if (!parentStoredId) {
    return items
  }

  for (const row of sessions) {
    if (row.source !== 'subagent' || row.parent_session_id !== parentStoredId || seen.has(row.id)) {
      continue
    }

    seen.add(row.id)
    items.push({
      key: `session:${row.id}`,
      title: row.title?.trim() || 'Subagent',
      status: 'completed',
      sessionId: row.id
    })
  }

  for (const [childId, link] of Object.entries(fallback)) {
    if (link.parentId !== parentStoredId || seen.has(childId)) {
      continue
    }

    seen.add(childId)
    items.push({
      key: `session:${childId}`,
      title: link.title?.trim() || 'Subagent',
      status: 'completed',
      sessionId: childId
    })
  }

  return items
}

export function useSubagentConversations(
  parentStoredId: null | string | undefined,
  runtimeId: null | string | undefined
): SubagentConversationItem[] {
  const sessions = useStore($sessions)
  const fallback = useStore($subagentConversationsFallback)
  const live = useSessionSlice($subagentsBySession, runtimeId ?? null)

  return useMemo(
    () =>
      subagentConversationsFor({
        fallback,
        live,
        parentStoredId,
        sessions
      }),
    [fallback, live, parentStoredId, sessions]
  )
}

export interface OpenSubagentConversationOptions {
  /** Runtime id used to resolve the owning backend when the stored parent id is unknown. */
  ownerSessionId?: null | string
  /** Stored id of the parent conversation (recorded for titlebar parent navigation). */
  parentSessionId?: null | string
  title?: string
}

/** Open a child conversation in the right-hand tile pane (or focus it when it is
 *  already on screen). Never opens an OS window and never replaces main. */
export function openSubagentConversation(
  childSessionId: string,
  options: OpenSubagentConversationOptions = {}
): void {
  if (!childSessionId) {
    return
  }

  const parentSessionId = options.parentSessionId?.trim() || undefined

  if (parentSessionId) {
    const previous = $lastOpenedSubagentByParent.get()[parentSessionId]
    const rememberedTitle =
      previous?.sessionId === childSessionId && previous.title ? previous.title : undefined
    const title =
      options.title?.trim() ||
      $sessions.get().find(session => sessionMatchesStoredId(session, childSessionId))?.title?.trim() ||
      rememberedTitle

    rememberSubagentConversationLink(childSessionId, parentSessionId, title)

    if (previous?.sessionId !== childSessionId || previous?.title !== title) {
      $lastOpenedSubagentByParent.set({
        ...$lastOpenedSubagentByParent.get(),
        [parentSessionId]: { sessionId: childSessionId, ...(title ? { title } : {}) }
      })
    }
  }

  const owner =
    knownOwnerForSession(parentSessionId ?? options.ownerSessionId ?? childSessionId) ??
    knownOwnerForSession(childSessionId)
  const ownerRoute = isSessionOwnerRoute(owner) ? owner : undefined
  const workspaceScope: SessionTileWorkspaceScope = {
    workspaceMode: 'sessions',
    ...(ownerRoute ? { ownerRoute } : {})
  }

  if (focusOpenSession(childSessionId, workspaceScope)) {
    return
  }

  openSessionTile(childSessionId, 'right', undefined, null, workspaceScope)
  revealTreePane(`session-tile:${childSessionId}`)
}
