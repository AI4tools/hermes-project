/**
 * Damped wheel scrolling for the transcript viewport.
 *
 * The platform does not smooth a wheel notch here. Measured on this build:
 * `scrollTo({ behavior: 'smooth' })` moved 2327px in a SINGLE frame (the Blink
 * ScrollAnimator produced no interpolated steps), so every notch lands as one
 * hard jump — 3 lines (~100px at Windows' default wheel setting) in one write.
 * On a high-refresh panel that reads as "顿挫" even when the frame is cheap.
 *
 * So the viewport takes discrete notches itself: each accepted impulse becomes
 * a target and a rAF loop closes the remaining distance geometrically (~8
 * frames). Continuous input (trackpad inertia, high-frequency small deltas) is
 * left entirely to the platform — damping that twice would only add lag.
 *
 * Contract with the transcript's scroll owner:
 * - It never invents a position. It only interpolates toward a target the wheel
 *   already implied, clamped to the current scroll range.
 * - `onImpulse` fires BEFORE the first frame, so the caller can break
 *   stick-to-bottom's follow lock (a wheel-up is reading intent) instead of
 *   letting a resize re-pin the view mid-glide.
 * - Pointer, touch and key input cancel a glide immediately: a user who grabs
 *   the scrollbar must never fight an animation left over from their last
 *   notch.
 */

/**
 * Default threshold, in CSS px.
 *
 * Windows' default wheel setting (3 lines, `SPI_GETWHEELSCROLLLINES`) arrives as
 * ~100px per notch, so 90 catches a real mouse notch while leaving a precision
 * touchpad's small, high-frequency deltas — which already carry the platform's
 * own inertia — untouched. Damping those would only add lag.
 */
export const SMOOTH_WHEEL_NOTCH_THRESHOLD = 90

/** Fraction of the remaining distance closed per frame. 0.3 ≈ 8 frames to settle. */
export const SMOOTH_WHEEL_EASE = 0.3

/** How far one wheel burst may accumulate ahead of the view, in viewport heights. */
const DEFAULT_MAX_BURST_SCREENS = 2

/** Height assumed for DOM_DELTA_LINE notch math (providers rarely send it). */
const LINE_PX = 16

/** Distance not yet closed counts as settled below this, in CSS px. */
const SETTLE_PX = 0.5

export interface SmoothWheelOptions {
  /** Deltas smaller than this are treated as continuous input, not a notch. */
  notchThreshold?: number
  /** Fraction of the remaining distance closed per frame, clamped to [0.12, 0.6]. */
  ease?: number
  /** Cap on accumulated distance for one burst, in viewport heights. */
  maxBurstScreens?: number
  /** Called once per accepted impulse, before the first animation frame. */
  onImpulse?: (deltaY: number, event: WheelEvent) => void
}

/** Convert a wheel event's delta into CSS pixels for the given viewport. */
export function wheelDeltaPx(event: WheelEvent, viewportHeight: number): number {
  // 1 = DOM_DELTA_LINE, 2 = DOM_DELTA_PAGE, 0 = DOM_DELTA_PIXEL.
  if (event.deltaMode === 1) {
    return event.deltaY * LINE_PX
  }

  if (event.deltaMode === 2) {
    return event.deltaY * viewportHeight
  }

  return event.deltaY
}

/**
 * Is the wheel aimed at a nested vertical scroller (a long code block, a diff
 * card) rather than the transcript? Those keep their own native scrolling; the
 * damped driver must not swallow their notches and move the transcript instead.
 */
function hasInnerVerticalScroller(target: EventTarget | null, root: HTMLElement): boolean {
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

/**
 * Attach damped wheel scrolling to `element`. Returns the detach function; the
 * element keeps its own native scroll behaviour for every event that is not
 * accepted as a discrete notch.
 */
export function attachSmoothWheel(element: HTMLElement, options: SmoothWheelOptions = {}): () => void {
  const notchThreshold = options.notchThreshold ?? SMOOTH_WHEEL_NOTCH_THRESHOLD
  const ease = Math.min(0.6, Math.max(0.12, options.ease ?? SMOOTH_WHEEL_EASE))
  const maxBurstScreens = Math.max(1, options.maxBurstScreens ?? DEFAULT_MAX_BURST_SCREENS)

  let target: number | null = null
  let frame = 0

  const rule = () => Math.max(0, element.scrollHeight - element.clientHeight)

  const cancel = () => {
    if (frame) {
      cancelAnimationFrame(frame)
    }

    frame = 0
    target = null
  }

  const settle = () => {
    frame = 0

    if (target === null) {
      return
    }

    const limit = rule()
    const destination = Math.min(limit, Math.max(0, target))
    const remaining = destination - element.scrollTop

    if (Math.abs(remaining) <= SETTLE_PX) {
      element.scrollTop = destination
      target = null

      return
    }

    element.scrollTop += remaining * ease
    frame = requestAnimationFrame(settle)
  }

  const onWheel = (event: WheelEvent) => {
    // Someone else already claimed this event (a nested scroller, a gesture).
    if (event.defaultPrevented) {
      return
    }

    const limit = rule()

    if (limit <= 0) {
      return
    }

    const delta = wheelDeltaPx(event, element.clientHeight)

    // Continuous input: the platform's own inertia is better than ours.
    if (Math.abs(delta) < notchThreshold) {
      return
    }

    // A nested scroller under the pointer owns the notch.
    if (hasInnerVerticalScroller(event.target, element)) {
      return
    }

    event.preventDefault()
    options.onImpulse?.(delta, event)

    // Accumulate from the pending target, not from the current position, so a
    // fast burst glides a proportional distance instead of lobbing the view
    // forward in one jump after the first glide ends.
    const origin = target ?? element.scrollTop
    const burst = element.clientHeight * maxBurstScreens
    const next = Math.min(origin + burst, Math.max(origin - burst, origin + delta))

    target = Math.min(limit, Math.max(0, next))

    if (!frame) {
      frame = requestAnimationFrame(settle)
    }
  }

  element.addEventListener('wheel', onWheel, { passive: false })
  element.addEventListener('pointerdown', cancel, { passive: true })
  element.addEventListener('touchstart', cancel, { passive: true })
  element.addEventListener('keydown', cancel)

  return () => {
    cancel()
    element.removeEventListener('wheel', onWheel)
    element.removeEventListener('pointerdown', cancel)
    element.removeEventListener('touchstart', cancel)
    element.removeEventListener('keydown', cancel)
  }
}
