import { atom, computed, onStop, type ReadableAtom } from 'nanostores'

type TranscriptOpenStates = Record<string, boolean>

const TRANSCRIPT_OPEN_STORAGE_KEY = 'hermes.desktop.transcriptOpen.v1'
const MAX_ENTRIES = 300

export const $transcriptOpenStates = atom<TranscriptOpenStates>(loadTranscriptOpenStates())
const transcriptOpenCache = new Map<string, ReadableAtom<boolean | undefined>>()

$transcriptOpenStates.subscribe(persistTranscriptOpenStates)

export function $transcriptOpen(id: string): ReadableAtom<boolean | undefined> {
  let cached = transcriptOpenCache.get(id)

  if (!cached) {
    cached = computed($transcriptOpenStates, states => states[id])
    onStop(cached, () => {
      if (transcriptOpenCache.get(id) === cached) {
        transcriptOpenCache.delete(id)
      }
    })
    transcriptOpenCache.set(id, cached)
  }

  return cached
}

function loadTranscriptOpenStates(): TranscriptOpenStates {
  if (typeof window === 'undefined') {
    return {}
  }

  try {
    const raw = window.localStorage.getItem(TRANSCRIPT_OPEN_STORAGE_KEY)

    if (!raw) {
      return {}
    }

    const parsed = JSON.parse(raw) as unknown

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {}
    }

    return Object.fromEntries(
      Object.entries(parsed as Record<string, unknown>)
        .filter((entry): entry is [string, boolean] => typeof entry[0] === 'string' && typeof entry[1] === 'boolean')
        .slice(-MAX_ENTRIES)
    )
  } catch {
    return {}
  }
}

function persistTranscriptOpenStates(states: TranscriptOpenStates) {
  if (typeof window === 'undefined') {
    return
  }

  try {
    const entries = Object.entries(states).slice(-MAX_ENTRIES)

    window.localStorage.setItem(TRANSCRIPT_OPEN_STORAGE_KEY, JSON.stringify(Object.fromEntries(entries)))
  } catch {
    // Transcript disclosure is a local UI preference; ignore storage failures.
  }
}

export function setTranscriptOpen(id: string, open: boolean) {
  if (!id) {
    return
  }

  const current = $transcriptOpenStates.get()

  if (current[id] === open) {
    return
  }

  // Re-insert at the end so capacity eviction drops the least recently toggled
  // entry instead of the earliest written.
  const next = { ...current }

  delete next[id]
  next[id] = open
  $transcriptOpenStates.set(next)
}
