import { Codecs, persistentAtom } from '@/lib/persisted'
import type { SessionInfo } from '@/types/hermes'

export const COLLAPSED_BRANCH_IDS_STORAGE_KEY = 'hermes.desktop.collapsedBranches.v1'

/**
 * Parent conversations whose branch children are folded in the sidebar.
 * Keys are the durable lineage root id (see {@link branchCollapseKey}), so a
 * collapsed branch cluster stays folded across auto-compression id rotations.
 */
export const $collapsedBranchIds = persistentAtom<string[]>(
  COLLAPSED_BRANCH_IDS_STORAGE_KEY,
  [],
  Codecs.stringArray
)

type BranchKeySession = Pick<SessionInfo, '_lineage_root_id' | 'id'>

/** Stable collapse key for a branch parent — same lineage rule as `sessionPinId`. */
export function branchCollapseKey(session: BranchKeySession): string {
  return session._lineage_root_id?.trim() || session.id
}

export function isBranchCollapsed(
  session: BranchKeySession,
  ids: readonly string[] = $collapsedBranchIds.get()
): boolean {
  return ids.includes(branchCollapseKey(session))
}

export function toggleBranchCollapsed(session: BranchKeySession): void {
  const key = branchCollapseKey(session)
  const current = $collapsedBranchIds.get()

  $collapsedBranchIds.set(
    current.includes(key) ? current.filter(id => id !== key) : [...current, key]
  )
}
