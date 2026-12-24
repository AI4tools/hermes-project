// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { WritableAtom } from 'nanostores'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useSessionView } from '@/app/chat/session-view'
import { $subagentConversationsFallback } from '@/app/chat/subagent-conversations'
import { $sessions } from '@/store/session'
import { $subagentsBySession, upsertSubagent } from '@/store/subagents'
import { stubMenuDomApis, stubResizeObserver } from '@/test/jsdom'
import type { SessionInfo } from '@/types/hermes'

const mocks = vi.hoisted(() => ({
  focusOpenSession: vi.fn(),
  knownOwnerForSession: vi.fn(),
  openSessionTile: vi.fn(),
  revealTreePane: vi.fn()
}))

vi.mock('@/app/chat/session-view', async () => {
  const { atom } = await import('nanostores')
  const $storedId = atom<null | string>('parent')

  return { useSessionView: () => ({ $storedId }) }
})

vi.mock('@/store/session-states', async () => {
  const { atom } = await import('nanostores')

  return {
    $sessionTiles: atom([]),
    focusOpenSession: mocks.focusOpenSession,
    knownOwnerForSession: mocks.knownOwnerForSession,
    openSessionTile: mocks.openSessionTile
  }
})

vi.mock('@/components/pane-shell/tree/store', () => ({ revealTreePane: mocks.revealTreePane }))

import { SubagentButton } from './subagent-button'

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

const $storedId = useSessionView().$storedId as unknown as WritableAtom<null | string>

beforeEach(() => {
  stubMenuDomApis()
  stubResizeObserver()
  $storedId.set('parent')
  $sessions.set([])
  $subagentsBySession.set({})
  $subagentConversationsFallback.set({})
  mocks.focusOpenSession.mockReset()
  mocks.knownOwnerForSession.mockReset()
  mocks.openSessionTile.mockReset()
  mocks.revealTreePane.mockReset()
})

afterEach(() => {
  cleanup()
})

describe('SubagentButton', () => {
  it('hides while there is no session', () => {
    $storedId.set(null)
    const { container } = render(<SubagentButton sessionId={null} />)

    expect(container.querySelector('[data-slot="composer-subagent-button"]')).toBeNull()
  })

  it('shows a count badge and opens the selected child in the right pane', async () => {
    $sessions.set([
      row('parent', { title: 'Parent' }),
      row('child-history', { parent_session_id: 'parent', source: 'subagent', title: 'Old child' })
    ])
    upsertSubagent('runtime-parent', {
      child_session_id: 'child-live',
      goal: 'Live child',
      status: 'running',
      subagent_id: 'live-1'
    })
    mocks.focusOpenSession.mockReturnValue(null)

    render(<SubagentButton sessionId="runtime-parent" />)

    const trigger = screen.getByRole('button', { name: /Subagents/ })
    expect(trigger.querySelector('[data-slot="composer-subagent-count"]')?.textContent).toBe('1/2')

    fireEvent.keyDown(trigger, { key: 'Enter' })

    const liveItem = await screen.findByRole('menuitem', { name: /Live child/ })
    expect(screen.getByRole('menuitem', { name: /Old child/ })).toBeTruthy()

    fireEvent.click(liveItem)

    expect(mocks.openSessionTile).toHaveBeenCalledWith('child-live', 'right', undefined, null, {
      workspaceMode: 'sessions'
    })
    expect(mocks.revealTreePane).toHaveBeenCalledWith('session-tile:child-live')
  })

  it('shows the empty state when there are no subagents', async () => {
    render(<SubagentButton sessionId="runtime-empty" />)

    fireEvent.keyDown(screen.getByRole('button', { name: /Subagents/ }), { key: 'Enter' })

    expect(await screen.findByText('No subagents')).toBeTruthy()
  })

  it('keeps a live subagent without a session id visible but disabled', async () => {
    upsertSubagent('runtime-parent', { goal: 'Unlinked child', status: 'queued', subagent_id: 'live-no-session' })
    render(<SubagentButton sessionId="runtime-parent" />)

    fireEvent.keyDown(screen.getByRole('button', { name: /Subagents/ }), { key: 'Enter' })

    const item = await screen.findByRole('menuitem', { name: /Unlinked child/ })
    expect(item.getAttribute('aria-disabled')).toBe('true')

    fireEvent.click(item)
    expect(mocks.openSessionTile).not.toHaveBeenCalled()
  })
})

it('keeps the trigger count in sync with live store changes', () => {
  render(<SubagentButton sessionId="runtime-parent" />)
  expect(screen.getByRole('button', { name: /Subagents/ }).querySelector('[data-slot="composer-subagent-count"]')).toBeNull()

  act(() => {
    upsertSubagent('runtime-parent', { child_session_id: 'child', goal: 'New child', status: 'running', subagent_id: 'live' })
  })

  expect(
    screen.getByRole('button', { name: /Subagents/ }).querySelector('[data-slot="composer-subagent-count"]')?.textContent
  ).toBe('1/1')
})
