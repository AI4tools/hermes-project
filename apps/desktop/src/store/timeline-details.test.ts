import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const STORAGE_KEY = 'hermes.desktop.timelineDetails.v1'
const REASONING_KEY = 'hermes.desktop.reasoning.collapsedByDefault.v2'

async function loadStore() {
  vi.resetModules()
  const timeline = await import('./timeline-details')
  const reasoning = await import('./reasoning-disclosure')

  return { ...timeline, ...reasoning }
}

const DEFAULT_CATEGORIES = {
  shell: { visible: true, group: true, collapse: true },
  edit: { visible: true, group: true, collapse: false },
  thinking: { visible: true, group: true, collapse: true },
  subagent: { visible: true, group: true, collapse: false },
  notices: { visible: true, group: true, collapse: false },
  otherTools: { visible: true, group: true, collapse: true },
  notes: { visible: true, group: false, collapse: false }
} as const

describe('timeline details store', () => {
  beforeEach(() => {
    window.localStorage.clear()
  })

  afterEach(() => {
    window.localStorage.clear()
    vi.resetModules()
  })

  it('starts at the balanced level with the default per-category prefs', async () => {
    const store = await loadStore()

    expect(store.TIMELINE_DETAIL_LEVELS).toBe(4)
    expect(store.$timelineDetails.get()).toEqual({ level: 1, categories: DEFAULT_CATEGORIES })
    expect(store.$reasoningCollapsedByDefault.get()).toBe(true)
  })

  it('persists category tweaks and levels in localStorage and restores them', async () => {
    const first = await loadStore()

    first.setTimelineDetailLevel(3)
    first.setTimelineCategoryPrefs('shell', { visible: false })

    const stored = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? 'null')
    expect(stored.level).toBe(3)
    expect(stored.categories.shell).toEqual({ visible: false, group: false, collapse: false })

    const second = await loadStore()

    expect(second.$timelineDetails.get().level).toBe(3)
    expect(second.$timelineDetails.get().categories.shell).toEqual({ visible: false, group: false, collapse: false })
    expect(second.$reasoningCollapsedByDefault.get()).toBe(false)
  })

  it('merges missing fields and ignores invalid values and unknown categories', async () => {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        level: 99,
        categories: {
          shell: { visible: false },
          edit: { visible: 'nope', group: false },
          bogus: { visible: false, group: false, collapse: false }
        },
        unknown: true
      })
    )

    const store = await loadStore()
    const state = store.$timelineDetails.get()

    expect(state.level).toBe(1)
    expect(state.categories.shell).toEqual({ visible: false, group: true, collapse: true })
    expect(state.categories.edit).toEqual({ visible: true, group: false, collapse: false })
    expect(state.categories.thinking).toEqual(DEFAULT_CATEGORIES.thinking)
    expect(state.categories.notes).toEqual(DEFAULT_CATEGORIES.notes)
    expect(Object.keys(state.categories).sort()).toEqual(Object.keys(DEFAULT_CATEGORIES).sort())
    expect(state).not.toHaveProperty('unknown')
  })

  it('falls back to defaults for malformed or non-object storage', async () => {
    for (const raw of ['{not json', '[]', 'null', '"level"', '7']) {
      window.localStorage.setItem(STORAGE_KEY, raw)
      const store = await loadStore()

      expect(store.$timelineDetails.get()).toEqual({ level: 1, categories: DEFAULT_CATEGORIES })
    }

    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ level: 1.5, categories: [] }))
    expect((await loadStore()).$timelineDetails.get()).toEqual({ level: 1, categories: DEFAULT_CATEGORIES })
  })

  it('shallow-merges category patches and ignores unknown categories', async () => {
    const store = await loadStore()

    store.setTimelineCategoryPrefs('shell', { visible: false })
    expect(store.$timelineDetails.get().categories.shell).toEqual({
      visible: false,
      group: true,
      collapse: true
    })

    store.setTimelineCategoryPrefs('shell', { group: false })
    expect(store.$timelineDetails.get().categories.shell).toEqual({
      visible: false,
      group: false,
      collapse: true
    })

    const before = store.$timelineDetails.get()
    store.setTimelineCategoryPrefs('bogus' as never, { visible: false })

    expect(store.$timelineDetails.get()).toBe(before)
    expect(Object.keys(store.$timelineDetails.get().categories)).toHaveLength(7)
  })

  it('syncs thinking collapse with the reasoning disclosure preference', async () => {
    const store = await loadStore()

    store.setTimelineCategoryPrefs('thinking', { collapse: false })

    expect(store.$timelineDetails.get().categories.thinking.collapse).toBe(false)
    expect(store.$reasoningCollapsedByDefault.get()).toBe(false)
    expect(window.localStorage.getItem(REASONING_KEY)).toBe('false')

    store.setTimelineCategoryPrefs('thinking', { visible: false })
    expect(store.$reasoningCollapsedByDefault.get()).toBe(false)

    store.setTimelineCategoryPrefs('thinking', { collapse: true })
    expect(store.$timelineDetails.get().categories.thinking.collapse).toBe(true)
    expect(store.$reasoningCollapsedByDefault.get()).toBe(true)
    expect(window.localStorage.getItem(REASONING_KEY)).toBe('true')
  })

  it('applies the minimal preset at level 0', async () => {
    const store = await loadStore()

    store.setTimelineDetailLevel(0)
    const state = store.$timelineDetails.get()

    expect(state.level).toBe(0)
    expect(state.categories).toEqual({
      shell: { visible: false, group: true, collapse: true },
      edit: { visible: false, group: true, collapse: true },
      thinking: { visible: false, group: true, collapse: true },
      subagent: { visible: true, group: true, collapse: true },
      notices: { visible: false, group: true, collapse: true },
      otherTools: { visible: false, group: true, collapse: true },
      notes: { visible: false, group: true, collapse: true }
    })
    expect(store.$reasoningCollapsedByDefault.get()).toBe(true)
  })

  it('restores the balanced preset at level 1', async () => {
    const store = await loadStore()

    store.setTimelineDetailLevel(3)
    store.setTimelineDetailLevel(1)

    expect(store.$timelineDetails.get()).toEqual({ level: 1, categories: DEFAULT_CATEGORIES })
    expect(store.$reasoningCollapsedByDefault.get()).toBe(true)
  })

  it('applies the detailed preset at level 2', async () => {
    const store = await loadStore()

    store.setTimelineDetailLevel(2)
    const state = store.$timelineDetails.get()

    expect(state.level).toBe(2)
    expect(state.categories).toEqual({
      shell: { visible: true, group: true, collapse: false },
      edit: { visible: true, group: true, collapse: false },
      thinking: { visible: true, group: true, collapse: false },
      subagent: { visible: true, group: true, collapse: false },
      notices: { visible: true, group: true, collapse: false },
      otherTools: { visible: true, group: true, collapse: false },
      notes: { visible: true, group: false, collapse: false }
    })
    expect(store.$reasoningCollapsedByDefault.get()).toBe(false)
  })

  it('applies the complete preset at level 3', async () => {
    const store = await loadStore()

    store.setTimelineDetailLevel(3)
    const state = store.$timelineDetails.get()

    expect(state.level).toBe(3)
    for (const prefs of Object.values(state.categories)) {
      expect(prefs).toEqual({ visible: true, group: false, collapse: false })
    }

    expect(store.$reasoningCollapsedByDefault.get()).toBe(false)
  })

  it('clamps out-of-range levels to 0..3', async () => {
    const store = await loadStore()

    store.setTimelineDetailLevel(-4)
    expect(store.$timelineDetails.get().level).toBe(0)

    store.setTimelineDetailLevel(99)
    expect(store.$timelineDetails.get().level).toBe(3)

    store.setTimelineDetailLevel(Number.NaN)
    expect(store.$timelineDetails.get().level).toBe(1)
  })

  it('classifies tools into timeline categories without touching state', async () => {
    const store = await loadStore()
    const before = store.$timelineDetails.get()

    expect(store.timelineToolCategory('delegate_task')).toBe('subagent')
    expect(store.timelineToolCategory('edit_file')).toBe('edit')
    expect(store.timelineToolCategory('patch')).toBe('edit')
    expect(store.timelineToolCategory('write_file')).toBe('edit')
    expect(store.timelineToolCategory('terminal')).toBe('shell')
    expect(store.timelineToolCategory('execute_code')).toBe('shell')
    expect(store.timelineToolCategory('read_file')).toBe('otherTools')
    expect(store.timelineToolCategory('web_search')).toBe('otherTools')
    expect(store.$timelineDetails.get()).toBe(before)
  })
})
