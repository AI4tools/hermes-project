import { beforeEach, describe, expect, it } from 'vitest'

import {
  $recentlyVisibleSessions,
  noteSessionVisible,
  SESSION_MOUNT_LIMIT,
  sessionPaneShouldMount
} from './session-mount-lru'

describe('session mount LRU', () => {
  beforeEach(() => $recentlyVisibleSessions.set([]))

  it('keeps the most recently viewed sessions, newest first', () => {
    noteSessionVisible('a')
    noteSessionVisible('b')
    noteSessionVisible('a')

    expect($recentlyVisibleSessions.get()).toEqual(['a', 'b'])
  })

  it('caps the remembered set', () => {
    for (const id of ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']) {
      noteSessionVisible(id)
    }

    const recent = $recentlyVisibleSessions.get()

    expect(recent).toHaveLength(SESSION_MOUNT_LIMIT)
    expect(recent[0]).toBe('h')
    expect(recent).not.toContain('a')
  })

  it('always mounts a visible pane, and a hidden one only while recent', () => {
    noteSessionVisible('recent')

    expect(sessionPaneShouldMount('anything', true, [])).toBe(true)
    expect(sessionPaneShouldMount('recent', false, $recentlyVisibleSessions.get())).toBe(true)
    expect(sessionPaneShouldMount('old', false, $recentlyVisibleSessions.get())).toBe(false)
    expect(SESSION_MOUNT_LIMIT).toBe(6)
  })
})
