// Target-based smooth scrolling for the transcript viewport.
//
// The previous attempt (smooth-wheel.ts) damped each wheel notch and wrote
// scrollTop from a second writer; use-stick-to-bottom owns that property, so
// every virtualized row that materialized re-applied its target and the view
// retreated notch by notch.
//
// This controller instead keeps ONE number — the target — and drives the
// viewport towards it with a spring (accelerate, peak, decelerate). When the
// content height changes mid-flight (a row materialises), the target is shifted
// by the same delta, so the animation never fights the owner's anchoring.

export interface SmoothScrollOptions {
  /** Multiplier applied to the wheel delta. 1 = native page, 1.4 = a bit further. */
  gain?: number
  /** Spring stiffness (acceleration). Higher = snappier. */
  stiffness?: number
  /** Spring damping. Higher = less overshoot / more drag. */
  damping?: number
  /** Velocity ceiling in px/s, so a fast flick cannot teleport. */
  maxVelocity?: number
}

export interface SmoothScroll {
  /** Attach the `wheel` listener (passive:false; it preventDefaults what it consumes). */
  onWheel: (event: WheelEvent) => void
  /** Abort the animation and hand the viewport back to the owner. */
  cancel: () => void
  /** Detach listeners and stop the loop. */
  dispose: () => void
}

export const SMOOTH_SCROLL_DEFAULTS = {
  gain: 1.4,
  stiffness: 260,
  damping: 34,
  maxVelocity: 6000
} as const

/** One spring step. Pure, so the physics are unit-testable without a DOM. */
export function springStep(
  position: number,
  velocity: number,
  target: number,
  dt: number,
  stiffness: number,
  damping: number,
  maxVelocity = Number.POSITIVE_INFINITY
): { position: number; velocity: number; settled: boolean } {
  const clampedDt = Math.min(0.05, Math.max(0.001, dt))
  let v = velocity + (target - position) * stiffness * clampedDt - velocity * damping * clampedDt
  v = Math.max(-maxVelocity, Math.min(maxVelocity, v))
  const nextPosition = position + v * clampedDt
  const settled = Math.abs(target - nextPosition) < 0.5 && Math.abs(v) < 0.5

  return { position: settled ? target : nextPosition, velocity: settled ? 0 : v, settled }
}

/** Wheel delta in CSS px, normalising line/page modes like native does. */
export function wheelPx(event: Pick<WheelEvent, 'deltaMode' | 'deltaY'>, viewportHeight: number): number {
  if (event.deltaMode === 1) {
    return event.deltaY * 16
  }

  if (event.deltaMode === 2) {
    return event.deltaY * Math.max(1, viewportHeight)
  }

  return event.deltaY
}

export function createSmoothScroll(el: HTMLElement, options: SmoothScrollOptions = {}): SmoothScroll {
  const gain = options.gain ?? SMOOTH_SCROLL_DEFAULTS.gain
  const stiffness = options.stiffness ?? SMOOTH_SCROLL_DEFAULTS.stiffness
  const damping = options.damping ?? SMOOTH_SCROLL_DEFAULTS.damping
  const maxVelocity = options.maxVelocity ?? SMOOTH_SCROLL_DEFAULTS.maxVelocity

  const reducedMotion =
    typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)

  let target = el.scrollTop
  let position = el.scrollTop
  let velocity = 0
  let raf = 0
  let running = false
  let lastFrame = 0
  let lastHeight = el.scrollHeight

  const maxScroll = () => Math.max(0, el.scrollHeight - el.clientHeight)
  const clamp = (value: number) => Math.min(maxScroll(), Math.max(0, value))

  const stop = () => {
    running = false

    if (raf) {
      cancelAnimationFrame(raf)
      raf = 0
    }
  }

  const cancel = () => {
    stop()
    velocity = 0
    target = el.scrollTop
    position = el.scrollTop
  }

  // A row materialising above the viewport grows scrollHeight; shifting the
  // target by the same delta keeps the animation anchored where the user aimed
  // instead of letting the owner's restore drag it backwards.
  const syncAnchor = () => {
    const height = el.scrollHeight

    if (height === lastHeight) {
      return
    }

    const delta = height - lastHeight
    lastHeight = height

    if (running) {
      target = clamp(target + delta)
    }
  }

  const frame = (now: number) => {
    if (!running) {
      return
    }

    const dt = lastFrame ? (now - lastFrame) / 1000 : 1 / 60
    lastFrame = now
    syncAnchor()

    const next = springStep(position, velocity, target, dt, stiffness, damping, maxVelocity)
    position = next.position
    velocity = next.velocity
    el.scrollTop = position

    if (next.settled) {
      stop()
      lastFrame = 0

      return
    }

    raf = requestAnimationFrame(frame)
  }

  const start = () => {
    if (running) {
      return
    }

    running = true
    lastFrame = 0
    lastHeight = el.scrollHeight
    raf = requestAnimationFrame(frame)
  }

  const onWheel = (event: WheelEvent) => {
    // Ctrl+wheel is zoom, shift+wheel is horizontal: both stay native.
    if (event.ctrlKey || event.shiftKey) {
      return
    }

    const delta = wheelPx(event, el.clientHeight)

    if (!delta) {
      return
    }

    event.preventDefault()

    if (reducedMotion) {
      el.scrollTop = clamp(el.scrollTop + delta * gain)

      return
    }

    if (!running) {
      position = el.scrollTop
      target = position
      velocity = 0
    }

    target = clamp(target + delta * gain)
    start()
  }

  return {
    cancel,
    dispose: () => {
      stop()
    },
    onWheel
  }
}
