import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { atom } from 'nanostores'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type * as HermesModule from '@/hermes'
import type { SessionInfo } from '@/hermes'
import type * as SessionStore from '@/store/session'
import type * as SessionStatesStore from '@/store/session-states'

import { SidebarSessionRow } from './session-row'

afterEach(() => {
  cleanup()
})

// Exercises the REAL SessionActionsMenu inside the REAL row (no menu stub, no
// DropdownMenu mock) so a menu-item click that bubbles into the card row's
// resume onClick fails here — Radix portals the menu content, but React still
// propagates synthetic events through the logical parent (#85163).

vi.mock('@/i18n', () => ({
  useI18n: () => ({
    t: {
      common: { cancel: 'Cancel', close: 'Close', delete: 'Delete', save: 'Save' },
      assistant: {
        thread: {
          today: (time: string) => `Today, ${time}`,
          yesterday: (time: string) => `Yesterday, ${time}`
        }
      },
      sidebar: {
        messageCount: (count: number) => `${count} messages`,
        toolCallCount: (count: number) => `${count} tool calls`,
        projects: {
          menuAppearance: 'Appearance',
          moveFailed: 'Could not move session',
          moveNoProjects: 'No other projects',
          movedTo: (name: string) => `Moved to ${name}`,
          moveToProject: 'Move to project',
          noColor: 'No color'
        },
        row: {
          ageMin: 'm',
          ageNow: 'now',
          archive: 'Archive',
          backgroundRunning: 'Running in background',
          branchFrom: 'Branch from here',
          collapseBranches: 'Collapse branches',
          copyId: 'Copy ID',
          copyIdFailed: 'Failed to copy ID',
          deleteDesc: (title: string) => `Delete ${title}?`,
          deleteTitle: 'Delete session?',
          deleting: 'Deleting…',
          deleted: 'Session deleted',
          expandBranches: 'Expand branches',
          export: 'Export',
          finishedUnread: 'Finished',
          handoffOrigin: (platform: string) => `Started on ${platform}`,
          hideTabBar: 'Hide tab bar',
          messageCount: (count: number) => `${count} messages`,
          needsInput: 'Needs input',
          pin: 'Pin',
          rename: 'Rename',
          renameDesc: 'Leave empty to clear.',
          renameFailed: 'Rename failed',
          renameTitle: 'Rename session',
          renamed: 'Renamed',
          sessionActions: 'Session actions',
          sessionRunning: 'Running',
          unpin: 'Unpin',
          untitledPlaceholder: 'Untitled',
          waitingForAnswer: 'Waiting for answer'
        }
      },
      zones: { closeAll: 'Close all', closeOthers: 'Close others', closeToRight: 'Close to the right' }
    }
  })
}))
vi.mock('@/app/chat/profile-tag', () => ({ ProfileTag: () => null }))
vi.mock('@/app/chat/session-drag', () => ({ startSessionDrag: vi.fn() }))
vi.mock('@/hermes', async importOriginal => ({
  ...(await importOriginal<typeof HermesModule>()),
  renameSession: vi.fn(),
  setSessionUnreadRemote: vi.fn(() => Promise.resolve({ ok: true }))
}))
vi.mock('@/lib/haptics', () => ({ triggerHaptic: vi.fn() }))
vi.mock('@/lib/session-source', () => ({
  handoffOriginSource: () => null,
  sessionSourceLabel: () => ''
}))
vi.mock('@/lib/session-export', () => ({ exportSession: vi.fn() }))
vi.mock('@/lib/time', async importOriginal => ({
  ...(await importOriginal<Record<string, unknown>>()),
  coarseElapsed: () => ({ unit: 'minute' as const, value: 5 })
}))
vi.mock('@/lib/profile-color', () => ({ PROFILE_SWATCHES: [] }))
vi.mock('@/store/gateway', async importOriginal => ({
  ...(await importOriginal<Record<string, unknown>>()),
  activeGateway: vi.fn(() => null)
}))
vi.mock('@/store/notifications', () => ({ notify: vi.fn(), notifyError: vi.fn() }))
vi.mock('@/store/projects', async importOriginal => ({
  ...(await importOriginal<Record<string, unknown>>()),
  moveSessionToProject: vi.fn(),
  projectIdForCwd: vi.fn(() => null),
  projectRootCwd: vi.fn(() => '')
}))
vi.mock('@/store/session', async importOriginal => {
  const actual = await importOriginal<typeof SessionStore>()

  return { ...actual, $unreadFinishedSessionIds: atom<string[]>([]) }
})
vi.mock('@/store/session-states', async importOriginal => {
  const actual = await importOriginal<typeof SessionStatesStore>()

  return {
    ...actual,
    openSessionTile: vi.fn()
  }
})
vi.mock('@/store/windows', async importOriginal => ({
  ...(await importOriginal<Record<string, unknown>>()),
  canOpenSessionWindow: () => false,
  openSessionInNewWindow: vi.fn()
}))
vi.mock('./use-profile-prewarm', () => ({
  useProfilePrewarm: () => ({ cancelPrewarm: vi.fn(), notePointerMove: vi.fn(), startPrewarm: vi.fn() })
}))

const session = {
  cwd: '/tmp/project',
  handoff_platform: null,
  handoff_state: null,
  id: 's1',
  last_active: 0,
  message_count: 1,
  profile: 'default',
  started_at: 0,
  title: 'Archive me'
} as SessionInfo

describe('SidebarSessionRow actions', () => {
  it.each(['Enter', ' '])('opens the native actions menu with %j and restores focus on Escape', async key => {
    const onResume = vi.fn()
    render(
      <SidebarSessionRow
        isPinned={false}
        isSelected={false}
        onArchive={vi.fn()}
        onDelete={vi.fn()}
        onPin={vi.fn()}
        onResume={onResume}
        onToggleUnread={vi.fn()}
        session={session}
        unread={false}
      />
    )

    const trigger = screen.getByRole('button', { name: 'Session actions' })
    trigger.focus()
    fireEvent.keyDown(trigger, { key })

    const archive = await screen.findByRole('menuitem', { name: 'Archive' })
    fireEvent.keyDown(archive, { key: 'Escape' })

    await waitFor(() => {
      expect(screen.queryByRole('menu')).toBeNull()
      expect(globalThis.document.activeElement).toBe(trigger)
    })
    expect(onResume).not.toHaveBeenCalled()
  })

  it('archives an Inbox card without also resuming it (#85163)', async () => {
    const onArchive = vi.fn()
    const onResume = vi.fn()

    render(
      <SidebarSessionRow
        card
        isPinned={false}
        isSelected={false}
        onArchive={onArchive}
        onDelete={vi.fn()}
        onPin={vi.fn()}
        onResume={onResume}
        onToggleUnread={vi.fn()}
        session={session}
        unread={false}
      />
    )

    // Full mouse gesture (pointerDown/up + click) — the same sequence Radix
    // listens for on the trigger and the menu items.
    const trigger = screen.getByRole('button', { name: 'Session actions' })
    fireEvent.pointerDown(trigger, { button: 0, pointerType: 'mouse' })
    fireEvent.pointerUp(trigger, { button: 0, pointerType: 'mouse' })
    fireEvent.click(trigger)

    const archive = await screen.findByRole('menuitem', { name: 'Archive' })
    fireEvent.pointerDown(archive, { button: 0, pointerType: 'mouse' })
    fireEvent.pointerUp(archive, { button: 0, pointerType: 'mouse' })
    fireEvent.click(archive)

    expect(onArchive).toHaveBeenCalledTimes(1)
    expect(onResume).not.toHaveBeenCalled()
  })
})

describe('SidebarSessionRow close button', () => {
  const renderCloseRow = (
    props: {
      card?: boolean
      isSelected?: boolean
      onArchive?: () => void
      onDelete?: () => void
      onResume?: () => void
      onToggleUnread?: () => void
    } = {}
  ) =>
    render(
      <SidebarSessionRow
        card={props.card}
        isPinned={false}
        isSelected={props.isSelected ?? false}
        onArchive={props.onArchive ?? vi.fn()}
        onDelete={props.onDelete ?? vi.fn()}
        onPin={vi.fn()}
        onResume={props.onResume ?? vi.fn()}
        onToggleUnread={props.onToggleUnread ?? vi.fn()}
        session={session}
        unread={false}
      />
    )

  it.each([
    { card: false, isSelected: false },
    { card: false, isSelected: true },
    { card: true, isSelected: false },
    { card: true, isSelected: true }
  ])('renders an accessible close button on every row (card=$card, selected=$isSelected)', props => {
    renderCloseRow(props)

    const close = screen.getByRole('button', { name: 'Close' })
    expect(close.hasAttribute('data-session-close')).toBe(true)
    expect(close.getAttribute('title')).toBe('Close')
    expect(close.getAttribute('type')).toBe('button')
  })

  it('archives the row via onArchive without firing other row actions', () => {
    const onArchive = vi.fn()
    const onDelete = vi.fn()
    const onResume = vi.fn()
    const onToggleUnread = vi.fn()
    renderCloseRow({ onArchive, onDelete, onResume, onToggleUnread })

    const close = screen.getByRole('button', { name: 'Close' })
    fireEvent.pointerDown(close, { button: 0, pointerType: 'mouse' })
    fireEvent.click(close)

    expect(onArchive).toHaveBeenCalledTimes(1)
    expect(onResume).not.toHaveBeenCalled()
    expect(onDelete).not.toHaveBeenCalled()
    expect(onToggleUnread).not.toHaveBeenCalled()
  })

  it('archives a selected card row without resuming it', () => {
    const onArchive = vi.fn()
    const onResume = vi.fn()
    renderCloseRow({ card: true, isSelected: true, onArchive, onResume })

    fireEvent.click(screen.getByRole('button', { name: 'Close' }))

    expect(onArchive).toHaveBeenCalledTimes(1)
    expect(onResume).not.toHaveBeenCalled()
  })

  it('keeps the selected-row x shortcut archiving the row', () => {
    const onArchive = vi.fn()
    renderCloseRow({ isSelected: true, onArchive })

    fireEvent.keyDown(document.body, { key: 'x' })

    expect(onArchive).toHaveBeenCalledTimes(1)
  })

  it('ignores the x shortcut on unselected rows', () => {
    const onArchive = vi.fn()
    renderCloseRow({ isSelected: false, onArchive })

    fireEvent.keyDown(document.body, { key: 'x' })

    expect(onArchive).not.toHaveBeenCalled()
  })

  it('ignores the x shortcut while a text field owns the keystroke', () => {
    const onArchive = vi.fn()
    renderCloseRow({ isSelected: true, onArchive })

    const input = document.createElement('input')
    document.body.appendChild(input)
    fireEvent.keyDown(input, { key: 'x' })
    input.remove()

    expect(onArchive).not.toHaveBeenCalled()
  })
})

describe('SidebarSessionRow branch collapse menu item', () => {
  const renderBranchRow = (
    props: {
      branchCollapsed?: boolean
      card?: boolean
      hasBranches?: boolean
      onArchive?: () => void
      onDelete?: () => void
      onPin?: () => void
      onResume?: () => void
      onToggleBranches?: () => void
      onToggleUnread?: () => void
    } = {}
  ) =>
    render(
      <SidebarSessionRow
        branchCollapsed={props.branchCollapsed}
        card={props.card}
        hasBranches={props.hasBranches}
        isPinned={false}
        isSelected={false}
        onArchive={props.onArchive ?? vi.fn()}
        onDelete={props.onDelete ?? vi.fn()}
        onPin={props.onPin ?? vi.fn()}
        onResume={props.onResume ?? vi.fn()}
        onToggleBranches={props.onToggleBranches}
        onToggleUnread={props.onToggleUnread ?? vi.fn()}
        session={session}
        unread={false}
      />
    )

  const openActionsMenu = () => {
    const trigger = screen.getByRole('button', { name: 'Session actions' })
    fireEvent.pointerDown(trigger, { button: 0, pointerType: 'mouse' })
    fireEvent.pointerUp(trigger, { button: 0, pointerType: 'mouse' })
    fireEvent.click(trigger)
  }

  it.each([false, true])('renders no standalone branch toggle button (card=%s)', card => {
    renderBranchRow({ card, hasBranches: true, onToggleBranches: vi.fn() })

    expect(document.querySelector('[data-branch-toggle]')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Collapse branches' })).toBeNull()
  })

  it.each([false, true])(
    'offers Collapse branches in the kebab menu and toggles once without resuming (card=%s)',
    async card => {
      const onArchive = vi.fn()
      const onDelete = vi.fn()
      const onPin = vi.fn()
      const onResume = vi.fn()
      const onToggleBranches = vi.fn()
      const onToggleUnread = vi.fn()

      renderBranchRow({ card, hasBranches: true, onArchive, onDelete, onPin, onResume, onToggleBranches, onToggleUnread })

      openActionsMenu()

      const item = await screen.findByRole('menuitem', { name: 'Collapse branches' })
      fireEvent.pointerDown(item, { button: 0, pointerType: 'mouse' })
      fireEvent.pointerUp(item, { button: 0, pointerType: 'mouse' })
      fireEvent.click(item)

      expect(onToggleBranches).toHaveBeenCalledTimes(1)
      expect(onResume).not.toHaveBeenCalled()
      expect(onArchive).not.toHaveBeenCalled()
      expect(onDelete).not.toHaveBeenCalled()
      expect(onPin).not.toHaveBeenCalled()
      expect(onToggleUnread).not.toHaveBeenCalled()
    }
  )

  it('offers Expand branches when the branches are collapsed', async () => {
    const onToggleBranches = vi.fn()
    renderBranchRow({ branchCollapsed: true, hasBranches: true, onToggleBranches })

    openActionsMenu()

    const item = await screen.findByRole('menuitem', { name: 'Expand branches' })
    expect(screen.queryByRole('menuitem', { name: 'Collapse branches' })).toBeNull()

    fireEvent.click(item)

    expect(onToggleBranches).toHaveBeenCalledTimes(1)
  })

  it('updates the branch menu item when the memoized row re-renders with a new collapse state', async () => {
    const onToggleBranches = vi.fn()
    const { rerender } = renderBranchRow({ branchCollapsed: false, hasBranches: true, onToggleBranches })

    rerender(
      <SidebarSessionRow
        branchCollapsed
        hasBranches
        isPinned={false}
        isSelected={false}
        onArchive={vi.fn()}
        onDelete={vi.fn()}
        onPin={vi.fn()}
        onResume={vi.fn()}
        onToggleBranches={onToggleBranches}
        onToggleUnread={vi.fn()}
        session={session}
        unread={false}
      />
    )

    openActionsMenu()

    expect(await screen.findByRole('menuitem', { name: 'Expand branches' })).toBeTruthy()
    expect(screen.queryByRole('menuitem', { name: 'Collapse branches' })).toBeNull()
  })

  it('hides the branch menu item on rows without branches', async () => {
    renderBranchRow({ hasBranches: false, onToggleBranches: vi.fn() })

    openActionsMenu()
    await screen.findByRole('menuitem', { name: 'Archive' })

    expect(screen.queryByRole('menuitem', { name: 'Collapse branches' })).toBeNull()
    expect(screen.queryByRole('menuitem', { name: 'Expand branches' })).toBeNull()
  })

  it('hides the branch menu item when no toggle handler is wired', async () => {
    renderBranchRow({ hasBranches: true })

    openActionsMenu()
    await screen.findByRole('menuitem', { name: 'Archive' })

    expect(screen.queryByRole('menuitem', { name: 'Collapse branches' })).toBeNull()
    expect(screen.queryByRole('menuitem', { name: 'Expand branches' })).toBeNull()
  })
})
