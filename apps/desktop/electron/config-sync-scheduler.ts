/**
 * Periodic config-repo sync.
 *
 * Two triggers, one mechanism:
 *   • every minute (``intervalMs``, ``HERMES_CONFIG_SYNC_INTERVAL_MS``), and
 *   • every N configuration writes (``updatesPerSync``,
 *     ``HERMES_CONFIG_SYNC_UPDATES_PER``), so a burst of settings edits lands in
 *     one push instead of a dozen.
 *
 * The rule about *which* side wins lives in the script (``config-repo.ps1
 * -Action sync``): the newer side wins. This module only decides **when** to
 * run it, and never lets two runs overlap — a push that outlives the interval
 * must not be joined by a second one.
 */
import type { ConfigRepoResult } from './config-repo'

export interface ConfigSyncSchedulerOptions {
  runAction: (action: 'sync') => Promise<ConfigRepoResult>
  /** Wall-clock cadence. Default 60 s. */
  intervalMs?: number
  /** Configuration writes between forced syncs. Default 10. */
  updatesPerSync?: number
  /** Floor between two runs, so a burst cannot hammer git. Default 20 s. */
  minGapMs?: number
  /** Called with every result that actually ran (never for skipped runs). */
  notify?: (result: ConfigRepoResult) => void
  setIntervalFn?: typeof setInterval
  clearIntervalFn?: typeof clearInterval
  now?: () => number
}

export interface ConfigSyncScheduler {
  /** Record one configuration write. Syncs immediately once the budget is spent. */
  noteUpdate: () => void
  /** Run now (skipped when a run is in flight or inside the gap). */
  syncNow: (reason: string) => Promise<ConfigRepoResult | null>
  stop: () => void
  stats: () => { updates: number; running: boolean; lastAt: number; lastOk: boolean | null }
}

function envInt(name: string, fallback: number): number {
  const raw = Number(process.env[name])

  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : fallback
}

export function createConfigSyncScheduler(
  options: ConfigSyncSchedulerOptions
): ConfigSyncScheduler {
  const intervalMs = options.intervalMs ?? envInt('HERMES_CONFIG_SYNC_INTERVAL_MS', 60_000)
  const updatesPerSync = options.updatesPerSync ?? envInt('HERMES_CONFIG_SYNC_UPDATES_PER', 10)
  const minGapMs = options.minGapMs ?? 20_000
  const now = options.now ?? Date.now
  const setTimer = options.setIntervalFn ?? setInterval
  const clearTimer = options.clearIntervalFn ?? clearInterval

  let updates = 0
  let running = false
  let lastAt = 0
  let lastOk: boolean | null = null
  let stopped = false

  const syncNow = async (reason: string): Promise<ConfigRepoResult | null> => {
    if (stopped || running) {
      return null
    }

    if (lastAt && now() - lastAt < minGapMs) {
      return null
    }

    running = true

    try {
      const result = await options.runAction('sync')

      lastAt = now()
      lastOk = result.ok
      options.notify?.(result)

      return result
    } catch (error) {
      lastAt = now()
      lastOk = false
      options.notify?.({
        ok: false,
        action: 'sync',
        lines: [],
        exitCode: null,
        error: error instanceof Error ? error.message : String(error)
      })

      return null
    } finally {
      running = false
    }
  }

  const timer = setTimer(() => {
    // A sync that is already running is this tick's answer: the next minute
    // covers whatever the current one could not.
    void syncNow('interval')
  }, intervalMs)

  return {
    noteUpdate: () => {
      updates += 1

      if (updates >= updatesPerSync) {
        updates = 0
        void syncNow('updates')
      }
    },
    stop: () => {
      stopped = true
      clearTimer(timer)
    },
    syncNow,
    stats: () => ({ updates, running, lastAt, lastOk })
  }
}
