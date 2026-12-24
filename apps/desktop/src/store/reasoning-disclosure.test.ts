import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { localShowReasoning } from './reasoning-disclosure'

const NEW_KEY = 'hermes.desktop.reasoning.collapsedByDefault.v2'
const LEGACY_KEY = 'hermes.desktop.reasoning.collapsedByDefault'

describe('localShowReasoning', () => {
  it('reads the local per-platform key over the global one', () => {
    expect(localShowReasoning({ show_reasoning: true, platforms: { cli: { show_reasoning: false } } })).toBe(false)
    expect(localShowReasoning({ show_reasoning: false, platforms: { cli: { show_reasoning: true } } })).toBe(true)
  })

  it('falls back to the global key, and ignores other platforms', () => {
    expect(localShowReasoning({ show_reasoning: false })).toBe(false)
    expect(localShowReasoning({ show_reasoning: true, platforms: { telegram: { show_reasoning: false } } })).toBe(true)
    expect(localShowReasoning(undefined)).toBeUndefined()
  })
})

describe('reasoning collapsed by default preference', () => {
  beforeEach(() => {
    window.localStorage.clear()
    vi.resetModules()
  })

  afterEach(() => {
    window.localStorage.clear()
    vi.resetModules()
  })

  it('starts collapsed by default', async () => {
    const { $reasoningCollapsedByDefault } = await import('./reasoning-disclosure')

    expect($reasoningCollapsedByDefault.get()).toBe(true)
  })

  it('ignores the legacy stored false default', async () => {
    window.localStorage.setItem(LEGACY_KEY, 'false')

    const { $reasoningCollapsedByDefault } = await import('./reasoning-disclosure')

    expect($reasoningCollapsedByDefault.get()).toBe(true)
  })

  it('persists an explicit choice under the versioned key', async () => {
    const first = await import('./reasoning-disclosure')

    first.setReasoningCollapsedByDefault(false)
    expect(window.localStorage.getItem(NEW_KEY)).toBe('false')

    vi.resetModules()
    const second = await import('./reasoning-disclosure')

    expect(second.$reasoningCollapsedByDefault.get()).toBe(false)
  })
})
