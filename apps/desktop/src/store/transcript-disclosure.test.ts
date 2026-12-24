import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const STORAGE_KEY = 'hermes.desktop.transcriptOpen.v1'

// Mount and unmount exactly as a rendered row does: subscribe (useStore)
// then unsubscribe (unmount).
const mountAndUnmount = (atom: { subscribe: (listener: () => void) => () => void }) => {
  const unsubscribe = atom.subscribe(() => undefined)
  unsubscribe()
}

describe('transcript disclosure persistence', () => {
  beforeEach(() => {
    window.localStorage.clear()
    vi.resetModules()
  })

  afterEach(() => {
    window.localStorage.clear()
    vi.resetModules()
  })

  it('reads undefined for an id that was never set', async () => {
    const { $transcriptOpen } = await import('./transcript-disclosure')

    expect($transcriptOpen('reasoning:msg-1:0').get()).toBeUndefined()
  })

  it('stores explicit open and closed states in localStorage', async () => {
    const { $transcriptOpen, setTranscriptOpen } = await import('./transcript-disclosure')

    setTranscriptOpen('reasoning:msg-1:0', true)
    expect($transcriptOpen('reasoning:msg-1:0').get()).toBe(true)
    expect(JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? '{}')).toMatchObject({
      'reasoning:msg-1:0': true
    })

    setTranscriptOpen('reasoning:msg-1:0', false)
    expect($transcriptOpen('reasoning:msg-1:0').get()).toBe(false)
    expect(window.localStorage.getItem(STORAGE_KEY)).toContain('"reasoning:msg-1:0":false')
  })

  it('keeps only the 300 most recently written entries', async () => {
    const { setTranscriptOpen } = await import('./transcript-disclosure')

    for (let i = 0; i < 301; i++) {
      setTranscriptOpen(`reasoning:msg-${i}:0`, true)
    }

    const stored = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? '{}') as Record<string, boolean>
    const keys = Object.keys(stored)

    expect(keys).toHaveLength(300)
    expect(stored['reasoning:msg-0:0']).toBeUndefined()
    expect(stored['reasoning:msg-1:0']).toBe(true)
    expect(stored['reasoning:msg-300:0']).toBe(true)
  })
})

describe('$transcriptOpen cache', () => {
  beforeEach(() => {
    window.localStorage.clear()
    vi.resetModules()
  })

  afterEach(() => {
    window.localStorage.clear()
    vi.resetModules()
  })

  it('keeps a stable identity while the row is subscribed', async () => {
    const { $transcriptOpen } = await import('./transcript-disclosure')
    const unsubscribe = $transcriptOpen('reasoning:stable:0').subscribe(() => undefined)

    try {
      expect($transcriptOpen('reasoning:stable:0')).toBe($transcriptOpen('reasoning:stable:0'))
    } finally {
      unsubscribe()
    }
  })

  it('releases the cache entry once its row unmounts', async () => {
    const { $transcriptOpen } = await import('./transcript-disclosure')
    const row = $transcriptOpen('reasoning:evicted:0')

    mountAndUnmount(row)

    expect($transcriptOpen('reasoning:evicted:0')).not.toBe(row)
  })
})
