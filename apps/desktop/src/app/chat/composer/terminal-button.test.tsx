// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { WritableAtom } from 'nanostores'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useSessionView } from '@/app/chat/session-view'

const mocks = vi.hoisted(() => ({
  toggleTerminalPane: vi.fn(),
  triggerHaptic: vi.fn(),
  visibleAtom: null as null | WritableAtom<boolean>
}))

vi.mock('@/app/chat/session-view', async () => {
  const { atom } = await import('nanostores')
  const $storedId = atom<null | string>('parent')

  return { useSessionView: () => ({ $storedId }) }
})

vi.mock('@/components/pane-shell/tree/store', async () => {
  const { atom } = await import('nanostores')
  const visible = atom(false)
  mocks.visibleAtom = visible

  return { $paneVisible: () => visible }
})

vi.mock('@/app/right-sidebar/terminal/reveal-focus', () => ({
  toggleTerminalPane: mocks.toggleTerminalPane
}))

vi.mock('@/lib/haptics', () => ({ triggerHaptic: mocks.triggerHaptic }))

import { TerminalButton } from './terminal-button'

const $storedId = useSessionView().$storedId as unknown as WritableAtom<null | string>
const $visible = () => mocks.visibleAtom!

beforeEach(() => {
  $storedId.set('parent')
  $visible().set(false)
  mocks.toggleTerminalPane.mockReset()
  mocks.triggerHaptic.mockReset()
})

afterEach(() => {
  cleanup()
})

describe('TerminalButton', () => {
  it('hides while there is no session', () => {
    $storedId.set(null)
    const { container } = render(<TerminalButton sessionId={null} />)

    expect(container.querySelector('[data-slot="composer-terminal-button"]')).toBeNull()
  })

  it('renders an accessible toggle that opens the terminal pane and haptics', () => {
    render(<TerminalButton sessionId="runtime-parent" />)

    const button = screen.getByRole('button', { name: 'Show terminal' })
    expect(button.getAttribute('data-slot')).toBe('composer-terminal-button')
    expect(button.getAttribute('title')).toBe('Show terminal')
    expect(button.getAttribute('aria-pressed')).toBe('false')
    expect(button.getAttribute('data-active')).toBeNull()

    fireEvent.click(button)

    expect(mocks.toggleTerminalPane).toHaveBeenCalledTimes(1)
    expect(mocks.triggerHaptic).toHaveBeenCalledWith('selection')
  })

  it('stays visible with only a stored session id', () => {
    render(<TerminalButton sessionId={null} />)

    expect(screen.getByRole('button', { name: 'Show terminal' })).toBeTruthy()
  })

  it('reflects the visible terminal as pressed with hide affordance', () => {
    $visible().set(true)
    render(<TerminalButton sessionId="runtime-parent" />)

    const button = screen.getByRole('button', { name: 'Hide terminal' })
    expect(button.getAttribute('aria-pressed')).toBe('true')
    expect(button.getAttribute('data-active')).toBe('true')
    expect(button.getAttribute('title')).toBe('Hide terminal')

    fireEvent.click(button)
    expect(mocks.toggleTerminalPane).toHaveBeenCalledTimes(1)
  })
})
