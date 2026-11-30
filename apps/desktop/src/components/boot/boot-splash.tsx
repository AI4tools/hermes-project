import { memo } from 'react'

import './boot-splash.css'

/**
 * Launch screen: a block grid that fills as the boot phases complete, over a
 * thin progress bar.
 *
 * Why a grid of blocks instead of a spinner: the boot sequence is not one
 * unknown wait — it is a fixed ladder (resolve backend → start gateway → load
 * transcript). Blocks give the reader a count ("7 of 24") and the bar gives a
 * fraction, which is the same language Unity/Photoshop use for their splash:
 * small tiles lighting up, a single bar underneath, one line of copy.
 *
 * Pure presentational: the caller owns the phase/progress values (they come
 * from `hermes:boot-progress`), so this never reads state on its own.
 */

export interface BootSplashProps {
  /** Phase id from the boot-progress payload, e.g. `backend.resolve`. */
  phase: string
  /** 0–100; values outside the range are clamped. */
  progress: number
  /** Human copy for the current step, e.g. "启动后端…". */
  message?: string
  /** Error copy; when set the grid stops and the error block is shown instead. */
  error?: string | null
  /** Extra controls rendered under the error copy (retry / rollback). */
  actions?: React.ReactNode
}

const COLUMNS = 6
const ROWS = 4
const BLOCKS = COLUMNS * ROWS

/** Squares lit for a progress value. At least one lit once boot has started. */
export function litBlocks(progress: number): number {
  if (!Number.isFinite(progress) || progress <= 0) {
    return 0
  }

  return Math.min(BLOCKS, Math.max(1, Math.round((Math.min(progress, 100) / 100) * BLOCKS)))
}

export const BootSplash = memo(function BootSplash({
  phase,
  progress,
  message,
  error = null,
  actions
}: BootSplashProps) {
  const lit = litBlocks(progress)
  const clamped = Math.max(0, Math.min(100, Number.isFinite(progress) ? progress : 0))

  return (
    <div
      aria-busy={!error}
      className="boot-splash"
      data-phase={phase}
      data-slot="boot-splash"
      role="status"
    >
      <div aria-hidden className="boot-splash__grid" style={{ gridTemplateColumns: `repeat(${COLUMNS}, 1fr)` }}>
        {Array.from({ length: BLOCKS }, (_, index) => (
          <span
            // Fixed positional grid: identity is the slot, not the content.
            key={index}
            className={index < lit ? 'boot-splash__cell is-lit' : 'boot-splash__cell'}
            data-index={index}
          />
        ))}
      </div>

      <div className="boot-splash__bar" aria-hidden>
        <span className="boot-splash__bar-fill" style={{ width: `${clamped}%` }} />
      </div>

      <p className="boot-splash__copy">{error ?? message ?? '正在启动…'}</p>
      <p className="boot-splash__meta">
        {blocksLabel(lit)}
        {error ? '' : ` · ${Math.round(clamped)}%`}
      </p>

      {error && actions ? <div className="boot-splash__actions">{actions}</div> : null}
    </div>
  )
})

function blocksLabel(lit: number): string {
  return `${lit}/${BLOCKS}`
}
