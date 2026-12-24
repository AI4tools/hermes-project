// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { $activeSessionId } from '@/store/session'
import { $sessionModeBySession, setSessionMode } from '@/store/session-mode'
import { stubMenuDomApis, stubResizeObserver } from '@/test/jsdom'

import { ModePill } from './mode-pill'

vi.mock('@/store/session-mode', async importOriginal => {
  const actual = await importOriginal<typeof import('@/store/session-mode')>()

  return { ...actual, setSessionMode: vi.fn(() => Promise.resolve()) }
})

const setSessionModeMock = vi.mocked(setSessionMode)

beforeAll(() => {
  stubResizeObserver()
  stubMenuDomApis()
})

beforeEach(() => {
  setSessionModeMock.mockReset()
  setSessionModeMock.mockResolvedValue(undefined)
  $activeSessionId.set('runtime-1')
  $sessionModeBySession.set({ 'runtime-1': 'code' })
})

afterEach(() => {
  cleanup()
  $activeSessionId.set(null)
  $sessionModeBySession.set({})
})

function openMenu() {
  fireEvent.keyDown(screen.getByTestId('mode-pill'), { key: 'Enter' })
}

describe('ModePill', () => {
  it('renders the current mode', () => {
    const { unmount } = render(<ModePill />)

    const codePill = screen.getByTestId('mode-pill')
    expect(codePill.getAttribute('data-mode')).toBe('code')
    expect(codePill.textContent).toBe('Code')
    unmount()

    $sessionModeBySession.set({ 'runtime-1': 'plan' })
    render(<ModePill />)

    const planPill = screen.getByTestId('mode-pill')
    expect(planPill.getAttribute('data-mode')).toBe('plan')
    expect(planPill.textContent).toBe('Plan')
  })

  it('opens a dropdown listing Code and Plan with the current mode checked', async () => {
    render(<ModePill />)
    openMenu()

    const codeItem = await screen.findByRole('menuitem', { name: /Code/ })
    const planItem = screen.getByRole('menuitem', { name: /Plan/ })

    expect(codeItem).toBeTruthy()
    expect(planItem).toBeTruthy()
    expect(codeItem.querySelector('.codicon-check')).not.toBeNull()
    expect(planItem.querySelector('.codicon-check')).toBeNull()
  })

  it('selecting another mode calls setSessionMode for this session', async () => {
    render(<ModePill />)
    openMenu()

    const planItem = await screen.findByRole('menuitem', { name: /Plan/ })
    fireEvent.click(planItem)

    await waitFor(() => expect(setSessionModeMock).toHaveBeenCalledWith('runtime-1', 'plan'))
    expect(setSessionModeMock).toHaveBeenCalledTimes(1)
  })

  it('selecting the current mode only closes the menu', async () => {
    render(<ModePill />)
    openMenu()

    const codeItem = await screen.findByRole('menuitem', { name: /Code/ })
    fireEvent.click(codeItem)

    await waitFor(() => expect(screen.queryByRole('menuitem')).toBeNull())
    expect(setSessionModeMock).not.toHaveBeenCalled()
  })
})
