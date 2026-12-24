import { type Atom } from 'nanostores'

import { type Codec, persistentAtom } from '@/lib/persisted'
import { isFileEditTool } from '@/lib/tool-render-class'
import { setReasoningCollapsedByDefault } from '@/store/reasoning-disclosure'

export type TimelineCategory = 'shell' | 'edit' | 'thinking' | 'subagent' | 'notices' | 'otherTools' | 'notes'

export interface TimelineCategoryPrefs {
  visible: boolean
  group: boolean
  collapse: boolean
}

export interface TimelineDetailsState {
  level: number
  categories: Record<TimelineCategory, TimelineCategoryPrefs>
}

/** Number of detail presets: 0 minimal … 3 full. */
export const TIMELINE_DETAIL_LEVELS = 4

const STORAGE_KEY = 'hermes.desktop.timelineDetails.v1'
const DEFAULT_LEVEL = 1
const TIMELINE_CATEGORIES: readonly TimelineCategory[] = [
  'shell',
  'edit',
  'thinking',
  'subagent',
  'notices',
  'otherTools',
  'notes'
]

function defaultCategories(): Record<TimelineCategory, TimelineCategoryPrefs> {
  return {
    shell: { visible: true, group: true, collapse: true },
    edit: { visible: true, group: true, collapse: false },
    thinking: { visible: true, group: true, collapse: true },
    subagent: { visible: true, group: true, collapse: false },
    notices: { visible: true, group: true, collapse: false },
    otherTools: { visible: true, group: true, collapse: true },
    notes: { visible: true, group: false, collapse: false }
  }
}

function defaultState(): TimelineDetailsState {
  return { level: DEFAULT_LEVEL, categories: defaultCategories() }
}

function presetState(level: number): TimelineDetailsState {
  switch (level) {
    case 0:
      return {
        level: 0,
        categories: {
          shell: { visible: false, group: true, collapse: true },
          edit: { visible: false, group: true, collapse: true },
          thinking: { visible: false, group: true, collapse: true },
          subagent: { visible: true, group: true, collapse: true },
          notices: { visible: false, group: true, collapse: true },
          otherTools: { visible: false, group: true, collapse: true },
          notes: { visible: false, group: true, collapse: true }
        }
      }
    case 2:
      return {
        level: 2,
        categories: {
          shell: { visible: true, group: true, collapse: false },
          edit: { visible: true, group: true, collapse: false },
          thinking: { visible: true, group: true, collapse: false },
          subagent: { visible: true, group: true, collapse: false },
          notices: { visible: true, group: true, collapse: false },
          otherTools: { visible: true, group: true, collapse: false },
          notes: { visible: true, group: false, collapse: false }
        }
      }
    case 3:
      return {
        level: 3,
        categories: {
          shell: { visible: true, group: false, collapse: false },
          edit: { visible: true, group: false, collapse: false },
          thinking: { visible: true, group: false, collapse: false },
          subagent: { visible: true, group: false, collapse: false },
          notices: { visible: true, group: false, collapse: false },
          otherTools: { visible: true, group: false, collapse: false },
          notes: { visible: true, group: false, collapse: false }
        }
      }
    default:
      return defaultState()
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isTimelineCategory(value: unknown): value is TimelineCategory {
  return typeof value === 'string' && (TIMELINE_CATEGORIES as readonly string[]).includes(value)
}

function decodeState(raw: unknown): TimelineDetailsState {
  const defaults = defaultCategories()

  if (!isRecord(raw)) {
    return { level: DEFAULT_LEVEL, categories: defaults }
  }

  const level =
    typeof raw.level === 'number' &&
    Number.isInteger(raw.level) &&
    raw.level >= 0 &&
    raw.level < TIMELINE_DETAIL_LEVELS
      ? raw.level
      : DEFAULT_LEVEL
  const storedCategories = isRecord(raw.categories) ? raw.categories : {}

  const categories = Object.fromEntries(
    TIMELINE_CATEGORIES.map(category => {
      const fallback = defaults[category]
      const stored = storedCategories[category]

      if (!isRecord(stored)) {
        return [category, { ...fallback }]
      }

      return [
        category,
        {
          visible: typeof stored.visible === 'boolean' ? stored.visible : fallback.visible,
          group: typeof stored.group === 'boolean' ? stored.group : fallback.group,
          collapse: typeof stored.collapse === 'boolean' ? stored.collapse : fallback.collapse
        }
      ]
    })
  ) as Record<TimelineCategory, TimelineCategoryPrefs>

  return { level, categories }
}

const stateCodec: Codec<TimelineDetailsState> = {
  decode: raw => decodeState(JSON.parse(raw) as unknown),
  encode: value => JSON.stringify(value)
}

const $timelineDetailsState = persistentAtom<TimelineDetailsState>(STORAGE_KEY, defaultState(), stateCodec)

export const $timelineDetails: Atom<TimelineDetailsState> = $timelineDetailsState

export function setTimelineDetailLevel(level: number): void {
  const clamped = Number.isFinite(level)
    ? Math.min(TIMELINE_DETAIL_LEVELS - 1, Math.max(0, Math.trunc(level)))
    : DEFAULT_LEVEL
  const preset = presetState(clamped)

  $timelineDetailsState.set(preset)
  setReasoningCollapsedByDefault(preset.categories.thinking.collapse)
}

export function setTimelineCategoryPrefs(category: TimelineCategory, patch: Partial<TimelineCategoryPrefs>): void {
  if (!isTimelineCategory(category)) {
    return
  }

  const current = $timelineDetailsState.get()
  const fallback = defaultCategories()[category]
  const base = current.categories[category] ?? fallback
  const input: Record<string, unknown> = isRecord(patch) ? patch : {}
  const next: TimelineCategoryPrefs = {
    visible: typeof input.visible === 'boolean' ? input.visible : base.visible,
    group: typeof input.group === 'boolean' ? input.group : base.group,
    collapse: typeof input.collapse === 'boolean' ? input.collapse : base.collapse
  }

  $timelineDetailsState.set({
    ...current,
    categories: { ...current.categories, [category]: next }
  })

  if (category === 'thinking' && typeof input.collapse === 'boolean') {
    setReasoningCollapsedByDefault(next.collapse)
  }
}

export function timelineToolCategory(toolName: string): 'shell' | 'edit' | 'subagent' | 'otherTools' {
  if (toolName === 'delegate_task') {
    return 'subagent'
  }

  if (isFileEditTool(toolName)) {
    return 'edit'
  }

  if (toolName === 'terminal' || toolName === 'execute_code') {
    return 'shell'
  }

  return 'otherTools'
}
