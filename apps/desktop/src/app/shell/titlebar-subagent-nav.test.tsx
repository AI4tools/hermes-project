// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { WritableAtom } from 'nanostores'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { I18nProvider } from '@/i18n'
import { $activeSessionId, $selectedStoredSessionId, $sessions } from '@/store/session'
import { $subagentsBySession, upsertSubagent } from '@/store/subagents'
import { stubMenuDomApis, stubResizeObserver } from '@/test/jsdom'
import type { SessionInfo } from '@/types/hermes'

const mocks = vi.hoisted(() => ({
  focusOpenSession: vi.fn(),
  knownOwnerForSession: vi.fn(),
  openSession: vi.fn(),
  openSessionTile: vi.fn(),
  revealTreePane: vi.fn()
}))

vi.mock('@/app/open-session', () => ({ openSession: mocks.openSession }))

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

vi.mock('@/store/session-focus', async () => {
  const { atom, computed } = await import('nanostores')
  const { $selectedStoredSessionId } = await import('@/store/session')
  const $focusedTreePaneId = atom<null | string>(null)
  const TILE_PANE_PREFIX = 'session-tile:'

  return {
    $focusedStoredSessionId: computed([$focusedTreePaneId, $selectedStoredSessionId], (active, selected) =>
      active?.startsWith(TILE_PANE_PREFIX) ? active.slice(TILE_PANE_PREFIX.length) : selected
    ),
    $focusedTreePaneId
  }
})

import { $focusedTreePaneId as $focusedTreePaneIdMock } from '@/store/session-focus'

import {
  $lastOpenedSubagentByParent,
  $subagentConversationsFallback
} from '@/app/chat/subagent-conversations'

import { TitlebarSubagentNav } from './titlebar-subagent-nav'

const $focusedTreePaneId = $focusedTreePaneIdMock as unknown as WritableAtom<null | string>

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

function renderNav() {
  return render(
    <MemoryRouter>
      <I18nProvider configClient={null} initialLocale="en">
        <TitlebarSubagentNav />
      </I18nProvider>
    </MemoryRouter>
  )
}

beforeEach(() => {
  stubMenuDomApis()
  stubResizeObserver()
  $activeSessionId.set(null)
  $selectedStoredSessionId.set(null)
  $focusedTreePaneId.set(null)
  $sessions.set([])
  $subagentsBySession.set({})
  $subagentConversationsFallback.set({})
  $lastOpenedSubagentByParent.set({})
  mocks.focusOpenSession.mockReset()
  mocks.knownOwnerForSession.mockReset()
  mocks.openSession.mockReset()
  mocks.openSessionTile.mockReset()
  mocks.revealTreePane.mockReset()
})

afterEach(() => {
  cleanup()
})

describe('TitlebarSubagentNav', () => {
  it('renders nothing without a focused session', () => {
    const { container } = renderNav()

    expect(container.querySelector('[data-slot="titlebar-subagent-nav"]')).toBeNull()
  })

  it('disables Parent chat for a top-level chat and enables it for a subagent child', () => {
    $selectedStoredSessionId.set('parent')
    const { rerender } = renderNav()

    const topLevelParent = screen.getByRole('button', { name: 'Parent chat: Untitled session' }) as HTMLButtonElement

    expect(topLevelParent.disabled).toBe(true)
    expect(screen.getByRole('button', { name: 'Child chat: No subagents' })).toBeTruthy()

    $sessions.set([
      row('parent', { title: 'Parent' }),
      row('child', { parent_session_id: 'parent', source: 'subagent', title: 'Child' })
    ])
    $selectedStoredSessionId.set('child')

    rerender(
      <MemoryRouter>
        <I18nProvider configClient={null} initialLocale="en">
          <TitlebarSubagentNav />
        </I18nProvider>
      </MemoryRouter>
    )

    const parent = screen.getByRole('button', { name: 'Parent chat: Parent' }) as HTMLButtonElement
    expect(parent.disabled).toBe(false)
    expect(screen.getByRole('button', { name: 'Child chat: Child' })).toBeTruthy()

    fireEvent.click(parent)

    expect(mocks.openSession).toHaveBeenCalledWith('parent', expect.any(Function), 'in-place')
  })

  it('shows the focused chat name when it is the parent and the child name when it is a child', () => {
    $sessions.set([
      row('parent', { title: 'Planning chat' }),
      row('child', { parent_session_id: 'parent', source: 'subagent', title: 'Research child' })
    ])
    $selectedStoredSessionId.set('parent')
    const { rerender } = renderNav()

    const parentButton = screen.getByRole('button', { name: 'Parent chat: Planning chat' })
    const childButton = screen.getByRole('button', { name: 'Child chat: Research child' })
    expect(parentButton).toBeTruthy()
    expect(childButton).toBeTruthy()
    // Visible labels are the conversation names alone; the parent/child role
    // stays in the accessible name and tooltip only.
    expect(parentButton.textContent).toBe('Planning chat')
    expect(childButton.textContent).toBe('Research child')

    $selectedStoredSessionId.set('child')
    rerender(
      <MemoryRouter>
        <I18nProvider configClient={null} initialLocale="en">
          <TitlebarSubagentNav />
        </I18nProvider>
      </MemoryRouter>
    )

    expect(screen.getByRole('button', { name: 'Parent chat: Planning chat' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Child chat: Research child' })).toBeTruthy()
  })

  it('falls back to a remembered parent link when the child row is not listed yet', () => {
    $sessions.set([row('parent', { title: 'Remembered parent' })])
    $selectedStoredSessionId.set('child-unlisted')
    $subagentConversationsFallback.set({ 'child-unlisted': { parentId: 'parent', title: 'Child' } })
    renderNav()

    expect(screen.getByRole('button', { name: 'Parent chat: Remembered parent' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Child chat: Child' })).toBeTruthy()

    const parent = screen.getByRole('button', { name: 'Parent chat: Remembered parent' }) as HTMLButtonElement
    expect(parent.disabled).toBe(false)

    fireEvent.click(parent)

    expect(mocks.openSession).toHaveBeenCalledWith('parent', expect.any(Function), 'in-place')
  })

  it('opens the child picker with live and historical children and opens the chosen child in the right pane', async () => {
    $selectedStoredSessionId.set('parent')
    $activeSessionId.set('runtime-parent')
    $sessions.set([
      row('parent', { title: 'Parent' }),
      row('child-history', { parent_session_id: 'parent', source: 'subagent', title: 'History child' })
    ])
    upsertSubagent('runtime-parent', {
      child_session_id: 'child-live',
      goal: 'Inspect the repo',
      status: 'running',
      subagent_id: 'live-1'
    })
    mocks.focusOpenSession.mockReturnValue(null)

    renderNav()

    expect(screen.getByRole('button', { name: 'Parent chat: Parent' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Child chat: Inspect the repo +1' })).toBeTruthy()

    fireEvent.keyDown(screen.getByRole('button', { name: /^Child chat:/ }), { key: 'Enter' })

    const liveItem = await screen.findByRole('menuitem', { name: /Inspect the repo/ })
    expect(screen.getByRole('menuitem', { name: /History child/ })).toBeTruthy()

    fireEvent.click(liveItem)

    expect(mocks.openSessionTile).toHaveBeenCalledWith('child-live', 'right', undefined, null, {
      workspaceMode: 'sessions'
    })
    expect(mocks.revealTreePane).toHaveBeenCalledWith('session-tile:child-live')
    expect($subagentConversationsFallback.get()).toEqual({
      'child-live': { parentId: 'parent', title: 'Inspect the repo' }
    })
    expect($lastOpenedSubagentByParent.get()).toEqual({
      parent: { sessionId: 'child-live', title: 'Inspect the repo' }
    })
    expect(await screen.findByRole('button', { name: 'Child chat: Inspect the repo' })).toBeTruthy()
  })

  it('shows the empty state when the current chat has no subagents', async () => {
    $selectedStoredSessionId.set('parent')
    renderNav()

    expect(screen.getByRole('button', { name: 'Child chat: No subagents' })).toBeTruthy()

    fireEvent.keyDown(screen.getByRole('button', { name: /^Child chat:/ }), { key: 'Enter' })

    await waitFor(() => {
      expect(document.querySelector('[data-slot="subagent-conversations-empty"]')?.textContent).toBe('No subagents')
    })
  })
})
