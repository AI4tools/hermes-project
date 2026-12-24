import { atom } from 'nanostores'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { SessionInfo } from '@/types/hermes'

const mocks = vi.hoisted(() => ({
  focusOpenSession: vi.fn(),
  knownOwnerForSession: vi.fn(),
  openSessionTile: vi.fn(),
  revealTreePane: vi.fn()
}))

vi.mock('@/store/session-states', () => ({
  focusOpenSession: mocks.focusOpenSession,
  knownOwnerForSession: mocks.knownOwnerForSession,
  openSessionTile: mocks.openSessionTile
}))

vi.mock('@/store/session', () => ({
  $sessions: atom<SessionInfo[]>([]),
  sessionMatchesStoredId: (
    session: Pick<SessionInfo, '_lineage_ids' | '_lineage_root_id' | 'id'>,
    storedSessionId: string
  ) =>
    session.id === storedSessionId ||
    session._lineage_root_id === storedSessionId ||
    Boolean(session._lineage_ids?.includes(storedSessionId))
}))
vi.mock('@/components/pane-shell/tree/store', () => ({ revealTreePane: mocks.revealTreePane }))

import { $sessions } from '@/store/session'

import {
  $lastOpenedSubagentByParent,
  $subagentConversationsFallback,
  openSubagentConversation,
  rememberSubagentConversationLink,
  runtimeIdForStoredSession,
  subagentConversationsFor,
  subagentParentSessionId
} from './subagent-conversations'

const row = (id: string, overrides: Partial<SessionInfo> = {}): SessionInfo => ({
  cwd: null,
  ended_at: null,
  id,
  input_tokens: 0,
  is_active: false,
  last_active: 1,
  message_count: 0,
  model: null,
  output_tokens: 0,
  parent_session_id: null,
  preview: null,
  source: 'desktop',
  started_at: 1,
  title: null,
  tool_call_count: 0,
  ...overrides
})

afterEach(() => {
  $sessions.set([])
  $subagentConversationsFallback.set({})
  $lastOpenedSubagentByParent.set({})
  mocks.focusOpenSession.mockReset()
  mocks.knownOwnerForSession.mockReset()
  mocks.openSessionTile.mockReset()
  mocks.revealTreePane.mockReset()
})

describe('subagentConversationsFor', () => {
  it('merges live subagents with child rows and fallback links by child session id', () => {
    const sessions = [
      row('parent', { title: 'Parent' }),
      row('child-1', { parent_session_id: 'parent', source: 'subagent', title: 'Row title' }),
      row('child-2', { parent_session_id: 'parent', source: 'subagent', title: 'Finished child' }),
      row('foreign', { parent_session_id: 'other-parent', source: 'subagent', title: 'Foreign child' }),
      row('branch', { parent_session_id: 'parent', source: 'tui', title: 'Not a subagent' })
    ]

    const items = subagentConversationsFor({
      fallback: { 'child-3': { parentId: 'parent', title: 'Opened earlier' } },
      live: [
        {
          goal: 'Live goal',
          id: 'live-1',
          sessionId: 'child-1',
          status: 'running',
          stream: [{ text: 'Reading file' }]
        },
        { goal: 'Not listed yet', id: 'live-2', status: 'queued' },
        { goal: 'Duplicate', id: 'live-1', sessionId: 'child-1', status: 'running' }
      ],
      parentStoredId: 'parent',
      sessions
    })

    expect(items).toEqual([
      { activity: 'Reading file', key: 'session:child-1', sessionId: 'child-1', status: 'running', title: 'Live goal' },
      { key: 'live:live-2', status: 'queued', title: 'Not listed yet' },
      { key: 'session:child-2', sessionId: 'child-2', status: 'completed', title: 'Finished child' },
      { key: 'session:child-3', sessionId: 'child-3', status: 'completed', title: 'Opened earlier' }
    ])
  })

  it('prefers a live current tool over the last stream entry', () => {
    const items = subagentConversationsFor({
      live: [
        {
          currentTool: 'terminal("npm test")',
          goal: 'Run tests',
          id: 'live-1',
          sessionId: 'child-1',
          status: 'running',
          stream: [{ text: 'older line' }]
        }
      ],
      parentStoredId: 'parent',
      sessions: []
    })

    expect(items[0]?.activity).toBe('terminal("npm test")')
  })

  it('returns no children when there is no parent session', () => {
    const items = subagentConversationsFor({
      fallback: { child: { parentId: 'parent', title: 'Fallback' } },
      live: [],
      parentStoredId: null,
      sessions: [row('child', { parent_session_id: 'parent', source: 'subagent', title: 'Child' })]
    })

    expect(items).toEqual([])
  })
})

describe('subagentParentSessionId', () => {
  it('resolves parents from subagent rows and fallback links', () => {
    const sessions = [
      row('parent'),
      row('child', { parent_session_id: 'parent', source: 'subagent' }),
      row('branch', { parent_session_id: 'parent', source: 'tui' })
    ]

    const fallback = {
      child: { parentId: 'fallback-parent' },
      unlisted: { parentId: 'parent' }
    }

    expect(subagentParentSessionId('child', sessions, fallback)).toBe('parent')
    expect(subagentParentSessionId('branch', sessions, fallback)).toBeNull()
    expect(subagentParentSessionId('unlisted', sessions, fallback)).toBe('parent')
    expect(subagentParentSessionId(null, sessions, fallback)).toBeNull()
  })
})

describe('runtimeIdForStoredSession', () => {
  it('uses the active runtime for main and the tile runtime for tile sessions', () => {
    expect(
      runtimeIdForStoredSession('main', {
        activeSessionId: 'rt-main',
        selectedStoredSessionId: 'main',
        tiles: []
      })
    ).toBe('rt-main')

    expect(
      runtimeIdForStoredSession('child', {
        activeSessionId: 'rt-main',
        selectedStoredSessionId: 'main',
        tiles: [{ runtimeId: 'rt-child', storedSessionId: 'child' }]
      })
    ).toBe('rt-child')

    expect(
      runtimeIdForStoredSession('child', {
        activeSessionId: 'rt-main',
        selectedStoredSessionId: 'main',
        tiles: []
      })
    ).toBeNull()
  })
})

describe('openSubagentConversation', () => {
  it('opens a child in the right tile pane with its owner route and remembers the parent', () => {
    mocks.focusOpenSession.mockReturnValue(null)
    mocks.knownOwnerForSession.mockImplementation((id: string) =>
      id === 'parent' ? { connectionId: 'conn-1', profile: 'work' } : undefined
    )

    openSubagentConversation('child-1', { parentSessionId: 'parent', title: 'Inspect' })

    expect(mocks.knownOwnerForSession).toHaveBeenCalledWith('parent')
    expect(mocks.openSessionTile).toHaveBeenCalledWith('child-1', 'right', undefined, null, {
      ownerRoute: { connectionId: 'conn-1', profile: 'work' },
      workspaceMode: 'sessions'
    })
    expect(mocks.revealTreePane).toHaveBeenCalledWith('session-tile:child-1')
    expect($subagentConversationsFallback.get()).toEqual({
      'child-1': { parentId: 'parent', title: 'Inspect' }
    })
    expect($lastOpenedSubagentByParent.get()).toEqual({
      parent: { sessionId: 'child-1', title: 'Inspect' }
    })
  })

  it('focuses an already-open child without creating a second tile', () => {
    mocks.focusOpenSession.mockReturnValue('tile')

    openSubagentConversation('child-2', { parentSessionId: 'parent' })

    expect(mocks.focusOpenSession).toHaveBeenCalledWith('child-2', { workspaceMode: 'sessions' })
    expect(mocks.openSessionTile).not.toHaveBeenCalled()
    expect(mocks.revealTreePane).not.toHaveBeenCalled()
    expect($lastOpenedSubagentByParent.get()).toEqual({ parent: { sessionId: 'child-2' } })
  })

  it('resolves the owner from the provided runtime session and supports local defaults', () => {
    mocks.focusOpenSession.mockReturnValue(null)
    mocks.knownOwnerForSession.mockReturnValue(undefined)

    openSubagentConversation('child-3', { ownerSessionId: 'runtime-1' })

    expect(mocks.knownOwnerForSession).toHaveBeenCalledWith('runtime-1')
    expect(mocks.openSessionTile).toHaveBeenCalledWith('child-3', 'right', undefined, null, {
      workspaceMode: 'sessions'
    })
    expect($lastOpenedSubagentByParent.get()).toEqual({})
  })

  it('remembers the last opened child per parent and resolves its title from the session row', () => {
    mocks.focusOpenSession.mockReturnValue('tile')

    $sessions.set([row('child-4', { title: 'Session child title' })])
    openSubagentConversation('child-4', { parentSessionId: 'parent' })
    openSubagentConversation('child-5', { parentSessionId: 'parent', title: 'Goal title' })

    expect($lastOpenedSubagentByParent.get()).toEqual({
      parent: { sessionId: 'child-5', title: 'Goal title' }
    })

    openSubagentConversation('child-4', { parentSessionId: 'parent' })

    expect($lastOpenedSubagentByParent.get()).toEqual({
      parent: { sessionId: 'child-4', title: 'Session child title' }
    })
    expect($subagentConversationsFallback.get()).toEqual({
      'child-4': { parentId: 'parent', title: 'Session child title' },
      'child-5': { parentId: 'parent', title: 'Goal title' }
    })
  })

  it('remembers fallback links once and ignores self links', () => {
    rememberSubagentConversationLink('child', 'parent', 'Child')
    const first = $subagentConversationsFallback.get()

    rememberSubagentConversationLink('child', 'parent', 'Child')
    expect($subagentConversationsFallback.get()).toBe(first)

    rememberSubagentConversationLink('parent', 'parent')
    expect($subagentConversationsFallback.get()).toBe(first)
  })
})
