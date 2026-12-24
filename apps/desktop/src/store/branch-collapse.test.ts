import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { SessionInfo } from '@/types/hermes'

import { makeSessionInfo } from '../test/session-info'

const STORAGE_KEY = 'hermes.desktop.collapsedBranches.v1'

const session = (id: string, overrides: Partial<SessionInfo> = {}): SessionInfo =>
  makeSessionInfo({ id, ...overrides })

async function loadStore() {
  vi.resetModules()

  return import('./branch-collapse')
}

describe('branch collapse store', () => {
  beforeEach(() => {
    window.localStorage.clear()
  })

  afterEach(() => {
    window.localStorage.clear()
    vi.resetModules()
  })

  it('starts with no collapsed branches', async () => {
    const store = await loadStore()

    expect(store.$collapsedBranchIds.get()).toEqual([])
    expect(store.isBranchCollapsed(session('parent'))).toBe(false)
  })

  it('toggles a session key on and off', async () => {
    const store = await loadStore()
    const parent = session('parent')

    store.toggleBranchCollapsed(parent)
    expect(store.$collapsedBranchIds.get()).toEqual(['parent'])
    expect(store.isBranchCollapsed(parent)).toBe(true)

    store.toggleBranchCollapsed(parent)
    expect(store.$collapsedBranchIds.get()).toEqual([])
    expect(store.isBranchCollapsed(parent)).toBe(false)
    expect(window.localStorage.getItem(STORAGE_KEY)).toBeNull()
  })

  it('keys on the trimmed lineage root id with fallback to the session id', async () => {
    const store = await loadStore()
    const continued = session('tip', { _lineage_root_id: ' root ' })
    const plain = session('plain', { _lineage_root_id: '   ' })

    expect(store.branchCollapseKey(continued)).toBe('root')
    expect(store.branchCollapseKey(plain)).toBe('plain')
    expect(store.isBranchCollapsed(continued, ['root'])).toBe(true)
    expect(store.isBranchCollapsed(continued, ['tip'])).toBe(false)
    expect(store.isBranchCollapsed(plain, ['plain'])).toBe(true)

    store.toggleBranchCollapsed(continued)
    expect(store.$collapsedBranchIds.get()).toEqual(['root'])
  })

  it('round-trips through localStorage across module reloads', async () => {
    const first = await loadStore()

    first.toggleBranchCollapsed(session('one'))
    first.toggleBranchCollapsed(session('two', { _lineage_root_id: 'two-root' }))
    expect(JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? 'null')).toEqual(['one', 'two-root'])

    const second = await loadStore()

    expect(second.$collapsedBranchIds.get()).toEqual(['one', 'two-root'])
    expect(second.isBranchCollapsed(session('one'))).toBe(true)
    expect(second.isBranchCollapsed(session('tip', { _lineage_root_id: 'two-root' }))).toBe(true)

    second.toggleBranchCollapsed(session('one'))

    const third = await loadStore()

    expect(third.$collapsedBranchIds.get()).toEqual(['two-root'])
  })

  it.each(['{not json', '[]', '{}', 'null', '"parent"', '7'])(
    'ignores invalid stored value %s',
    async raw => {
      window.localStorage.setItem(STORAGE_KEY, raw)

      const store = await loadStore()

      expect(store.$collapsedBranchIds.get()).toEqual([])
    }
  )

  it('filters non-string and empty entries from a stored array', async () => {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(['parent', 1, '', null, 'other', '   ']))

    const store = await loadStore()

    expect(store.$collapsedBranchIds.get()).toEqual(['parent', 'other', '   '])
  })
})
