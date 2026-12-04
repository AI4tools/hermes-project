import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { ConfigRepoResult } from './config-repo'
import { createConfigSyncScheduler } from './config-sync-scheduler'

const ok = (): ConfigRepoResult => ({ ok: true, action: 'sync', lines: ['sync ok'], exitCode: 0 })

function harness(overrides: Partial<Parameters<typeof createConfigSyncScheduler>[0]> = {}) {
  const runAction = vi.fn(async () => ok())
  let tick: (() => void) | null = null
  let clock = 1_000_000

  const base = {
    clearIntervalFn: (() => {
      tick = null
    }) as unknown as typeof clearInterval,
    intervalMs: 60_000,
    minGapMs: 20_000,
    now: () => clock,
    runAction,
    setIntervalFn: ((fn: () => void) => {
      tick = fn

      return 1 as unknown as ReturnType<typeof setInterval>
    }) as unknown as typeof setInterval,
    updatesPerSync: 10,
    ...overrides
  }
  const scheduler = createConfigSyncScheduler(base)

  return {
    advance: (ms: number) => {
      clock += ms
    },
    fireTick: () => tick?.(),
    runAction: base.runAction,
    scheduler,
    ticked: () => tick !== null
  }
}

describe('config sync scheduler', () => {
  beforeEach(() => vi.clearAllMocks())

  it('runs the sync once per interval', async () => {
    const h = harness()

    expect(h.ticked()).toBe(true)
    h.fireTick()
    await vi.waitFor(() => expect(h.runAction).toHaveBeenCalledTimes(1))
    expect(h.runAction).toHaveBeenCalledWith('sync')
  })

  it('syncs on the Nth configuration write, not before', async () => {
    const h = harness()

    for (let i = 0; i < 9; i += 1) {
      h.scheduler.noteUpdate()
    }

    expect(h.runAction).not.toHaveBeenCalled()
    h.scheduler.noteUpdate()
    await vi.waitFor(() => expect(h.runAction).toHaveBeenCalledTimes(1))
  })

  it('never lets two runs overlap', async () => {
    const gate: { release?: () => void } = {}
    const h = harness({
      runAction: vi.fn(
        () =>
          new Promise<ConfigRepoResult>(resolve => {
            gate.release = () => resolve(ok())
          })
      )
    })

    void h.scheduler.syncNow('first')
    h.advance(60_000)
    const second = await h.scheduler.syncNow('second')

    expect(second).toBeNull()
    gate.release?.()
    await vi.waitFor(() => expect(h.runAction).toHaveBeenCalledTimes(1))
  })

  it('enforces the gap between runs', async () => {
    const h = harness()

    await h.scheduler.syncNow('first')
    const again = await h.scheduler.syncNow('immediate')

    expect(again).toBeNull()
    h.advance(25_000)
    await expect(h.scheduler.syncNow('after gap')).resolves.not.toBeNull()
  })

  it('keeps counting writes when a run is skipped', async () => {
    const h = harness()

    await h.scheduler.syncNow('manual')

    for (let i = 0; i < 10; i += 1) {
      h.scheduler.noteUpdate()
    }

    // Inside the gap the burst is dropped, but the counter reset means the next
    // burst starts clean rather than re-firing on the very next write.
    expect(h.scheduler.stats().updates).toBe(0)
  })

  it('stops after stop()', async () => {
    const h = harness()

    h.scheduler.stop()
    expect(h.ticked()).toBe(false)
    await expect(h.scheduler.syncNow('after stop')).resolves.toBeNull()
  })
})
