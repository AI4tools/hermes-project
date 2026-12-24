import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { SessionInfo } from '@/hermes'
import { $collapsedBranchIds } from '@/store/branch-collapse'

import { makeSessionInfo } from '../../../test/session-info'

import { SidebarSessionsSection } from './sessions-section'

vi.mock('./session-row', () => ({
  SidebarSessionRow: (props: {
    branchCollapsed?: boolean
    hasBranches?: boolean
    onToggleBranches?: () => void
    session: SessionInfo
  }) => (
    <button
      data-branch-collapsed={props.branchCollapsed ? 'true' : undefined}
      data-has-branches={props.hasBranches ? 'true' : undefined}
      disabled={!props.onToggleBranches}
      onClick={props.onToggleBranches}
      type="button"
    >
      {props.session.id}
    </button>
  )
}))

vi.mock('@/i18n', () => ({
  useI18n: () => ({
    t: {
      common: { cancel: 'Cancel' },
      desktop: {},
      sidebar: {
        dateDivider: {
          earlier: 'Earlier',
          earlierThisMonth: 'Earlier this month',
          lastMonth: 'Last month',
          lastWeek: 'Last week',
          older: 'Older',
          thisMonth: 'This month',
          thisWeek: 'This week',
          today: 'Today',
          yesterday: 'Yesterday'
        },
        nav: { 'new-session': 'New session' },
        noSessions: 'No sessions yet'
      }
    }
  })
}))

const parent = makeSessionInfo({
  id: 'parent',
  last_active: 100,
  message_count: 1,
  source: 'cli',
  title: 'Parent chat'
})

const branch = makeSessionInfo({
  _branched_from: 'parent',
  id: 'branch',
  last_active: 90,
  message_count: 1,
  parent_session_id: 'parent',
  source: 'cli',
  title: 'Branch chat'
})

const renderSection = (sessions: SessionInfo[], extra: Partial<Parameters<typeof SidebarSessionsSection>[0]> = {}) => {
  const noop = vi.fn()

  return render(
    <SidebarSessionsSection
      activeSessionId={null}
      emptyState={null}
      label="Recents"
      onArchiveSession={noop}
      onDeleteSession={noop}
      onResumeSession={noop}
      onToggle={noop}
      onTogglePin={noop}
      onToggleUnread={noop}
      open
      pinned={false}
      sessions={sessions}
      {...extra}
    />
  )
}

describe('SidebarSessionsSection branch collapse', () => {
  beforeEach(() => {
    $collapsedBranchIds.set([])
  })

  afterEach(() => {
    cleanup()
    $collapsedBranchIds.set([])
  })

  it('hides branch rows when the parent is folded and restores them on toggle', () => {
    renderSection([parent, branch])

    const parentRow = screen.getByRole('button', { name: 'parent' })

    expect(parentRow.getAttribute('data-has-branches')).toBe('true')
    expect(parentRow.hasAttribute('data-branch-collapsed')).toBe(false)
    expect(screen.queryByRole('button', { name: 'branch' })).not.toBeNull()

    fireEvent.click(parentRow)

    expect($collapsedBranchIds.get()).toEqual(['parent'])
    expect(screen.queryByRole('button', { name: 'branch' })).toBeNull()
    expect(screen.getByRole('button', { name: 'parent' }).getAttribute('data-branch-collapsed')).toBe('true')

    fireEvent.click(screen.getByRole('button', { name: 'parent' }))

    expect($collapsedBranchIds.get()).toEqual([])
    expect(screen.queryByRole('button', { name: 'branch' })).not.toBeNull()
    expect(screen.getByRole('button', { name: 'parent' }).hasAttribute('data-branch-collapsed')).toBe(false)
  })

  it('does not render a toggle for rows without branches', () => {
    const leaf = makeSessionInfo({
      id: 'leaf',
      last_active: 100,
      message_count: 1,
      source: 'cli',
      title: 'Leaf chat'
    })

    renderSection([leaf])

    const leafRow = screen.getByRole('button', { name: 'leaf' })

    expect(leafRow.hasAttribute('data-has-branches')).toBe(false)
    expect(leafRow.hasAttribute('data-branch-collapsed')).toBe(false)
    expect((leafRow as HTMLButtonElement).disabled).toBe(true)
  })
})
