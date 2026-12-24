import { atom } from 'nanostores'

/**
 * How many hidden session panes stay mounted.
 *
 * Every opened session tile keeps its ChatView (transcript, stream subscriptions, markdown
 * cache) alive while another tab is in front. Past a handful that idle cost dominates the app's
 * memory, and hidden tiles only need to *look* warm. This keeps the most recently viewed ones
 * mounted; the rest unmount and rehydrate from the backend when revealed (their drafts, queue and
 * scroll target already persist outside React).
 */
export const SESSION_MOUNT_LIMIT = 6

/** Most recently *visible* session ids, newest first. */
export const $recentlyVisibleSessions = atom<string[]>([])

export function noteSessionVisible(sessionId: string): void {
  if (!sessionId) {
    return
  }

  const previous = $recentlyVisibleSessions.get()

  if (previous[0] === sessionId) {
    return
  }

  $recentlyVisibleSessions.set([sessionId, ...previous.filter(id => id !== sessionId)].slice(0, SESSION_MOUNT_LIMIT))
}

/** Visible panes always render; a hidden pane renders only while it is one of the recent ones. */
export function sessionPaneShouldMount(sessionId: string, visible: boolean, recent = $recentlyVisibleSessions.get()): boolean {
  return visible || recent.includes(sessionId)
}
