// Target-based smooth scrolling for the transcript viewport.
//
// The previous attempt (smooth-wheel.ts) damped each wheel notch and wrote
// scrollTop from a second writer; use-stick-to-bottom owns that property, so
// every virtualized row that materialized re-applied its target and the view
// retreated notch by notch.
//
// This controller instead keeps ONE number — the target — and drives the
// viewport towards it with a spring (accelerate, peak, decelerate). When an
// external scroll adjustment (browser scroll anchoring, a materialised row
// above the viewport) actually moves the viewport, the drift is adopted by
// shifting the target; bottom growth alone leaves scrollTop unchanged, so it
// never pulls the target toward the bottom.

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
  gain: 1,
  stiffness: 260,
  damping: 40,
  maxVelocity: 2400
} as const

/** A real mouse notch. Below this (and pixel-mode) the input is a trackpad: the platform already
 *  smooths it, and damping it a second time is what made the view fly. */
export const SMOOTH_SCROLL_MIN_NOTCH = 50

/** One wheel event may contribute at most this many pixels, however fast the flick. */
export const SMOOTH_SCROLL_MAX_STEP = 160

/** How far ahead of the view a burst may accumulate, in viewport heights. */
export const SMOOTH_SCROLL_MAX_AHEAD_SCREENS = 0.8

export function isDiscreteWheelNotch(event: Pick<WheelEvent, 'deltaMode' | 'deltaY'>): boolean {
  return event.deltaMode === 1 || Math.abs(event.deltaY) >= SMOOTH_SCROLL_MIN_NOTCH
}

export function clampWheelStep(delta: number): number {
  return Math.max(-SMOOTH_SCROLL_MAX_STEP, Math.min(SMOOTH_SCROLL_MAX_STEP, delta))
}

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

/**
 * Is the wheel aimed at a nested vertical scroller (the thinking block, a code fence, a diff card)
 * rather than the transcript? Those keep their own native scrolling; swallowing their notches moved
 * the transcript instead and made the block feel frozen. Native overflow chaining still carries the
 * wheel to the transcript once the inner block reaches an edge.
 */
export function hasInnerVerticalScroller(target: EventTarget | null, root: HTMLElement): boolean {
  let node: Element | null = target instanceof Element ? target : null

  while (node && node !== root) {
    if (node instanceof HTMLElement) {
      const overflowY = getComputedStyle(node).overflowY

      if ((overflowY === 'auto' || overflowY === 'scroll') && node.scrollHeight > node.clientHeight + 1) {
        return true
      }
    }

    node = node.parentElement
  }

  return false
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

  // Reconcile against the viewport's ACTUAL position rather than height deltas.
  // Browser scroll anchoring (rows above the viewport materialising) and other
  // external writers move scrollTop without us; adopt that drift so the glide
  // stays where the viewer sees it. Streaming growth at the bottom leaves
  // scrollTop untouched, so the target is NOT shifted down toward it.
  const reconcile = () => {
    const actual = el.scrollTop
    const drift = actual - position

    if (Math.abs(drift) > 0.5) {
      target = clamp(target + drift)
      position = clamp(actual)
    }
  }

  const frame = (now: number) => {
    if (!running) {
      return
    }

    const dt = lastFrame ? (now - lastFrame) / 1000 : 1 / 60
    lastFrame = now
    position = clamp(position)
    target = clamp(target)
    reconcile()

    const next = springStep(position, velocity, target, dt, stiffness, damping, maxVelocity)
    position = clamp(next.position)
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
    raf = requestAnimationFrame(frame)
  }

  const onWheel = (event: WheelEvent) => {
    // Ctrl+wheel is zoom, shift+wheel is horizontal: both stay native.
    if (event.ctrlKey || event.shiftKey) {
      return
    }

    // A nested scroller (thinking block, code fence, diff card) owns its own wheel until it
    // hits an edge; preventDefault here would scroll the transcript under the pointer instead.
    if (hasInnerVerticalScroller(event.target, el)) {
      return
    }

    // Trackpad / inertia: the platform already smooths it. Damping it again compounded the
    // motion into a fly-away, so anything that is not a discrete notch stays native.
    if (!isDiscreteWheelNotch(event)) {
      return
    }

    const delta = clampWheelStep(wheelPx(event, el.clientHeight))

    if (!delta) {
      return
    }

    // A downward notch while the view is pinned to the bottom (a streaming turn's follow lock)
    // has nowhere to go; taking it over only fought the owner's re-pin and jumped the view.
    if (delta > 0 && el.scrollHeight - el.scrollTop - el.clientHeight <= 2) {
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

    // Cap how far one burst can run ahead of the view: a fast flick accumulated a target
    // several screens away and the spring then travelled there.
    const ahead = Math.max(160, el.clientHeight * SMOOTH_SCROLL_MAX_AHEAD_SCREENS)
    target = clamp(Math.min(Math.max(target + delta * gain, target - ahead), target + ahead))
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
