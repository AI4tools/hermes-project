import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  clampWheelStep,
  createSmoothScroll,
  hasInnerVerticalScroller,
  isDiscreteWheelNotch,
  SMOOTH_SCROLL_MAX_STEP,
  springStep,
  wheelPx
} from './smooth-scroll'

describe('springStep', () => {
  it('accelerates then converges on the target', () => {
    let position = 0
    let velocity = 0

    for (let i = 0; i < 200; i++) {
      const next = springStep(position, velocity, 400, 1 / 60, 260, 34, 6000)
      position = next.position
      velocity = next.velocity

      if (next.settled) {
        break
      }
    }

    expect(Math.round(position)).toBe(400)
    expect(velocity).toBe(0)
  })

  it('is faster when the target is far away but caps the velocity', () => {
    const near = springStep(0, 0, 40, 1 / 60, 260, 34, 6000)
    const far = springStep(0, 0, 4000, 1 / 60, 260, 34, 6000)

    expect(far.velocity).toBeGreaterThan(near.velocity)
    expect(far.velocity).toBeLessThanOrEqual(6000)
  })

  it('reports settled when already at the target', () => {
    const next = springStep(100, 0, 100, 1 / 60, 260, 34, 6000)

    expect(next.settled).toBe(true)
    expect(next.position).toBe(100)
  })

  it('never divides by a zero frame delta', () => {
    const next = springStep(0, 0, 100, 0, 260, 34, 6000)

    expect(Number.isFinite(next.position)).toBe(true)
    expect(Number.isFinite(next.velocity)).toBe(true)
  })
})

describe('wheelPx', () => {
  it('keeps pixel deltas unchanged', () => {
    expect(wheelPx({ deltaMode: 0, deltaY: 100 }, 800)).toBe(100)
  })

  it('scales line deltas like a text line', () => {
    expect(wheelPx({ deltaMode: 1, deltaY: 3 }, 800)).toBe(48)
  })

  it('scales page deltas by the viewport height', () => {
    expect(wheelPx({ deltaMode: 2, deltaY: 1 }, 900)).toBe(900)
  })
})

describe('wheel notch gating', () => {
  it('treats a line-mode delta as a mouse notch', () => {
    expect(isDiscreteWheelNotch({ deltaMode: 1, deltaY: 3 })).toBe(true)
  })

  it('treats a large pixel delta as a mouse notch', () => {
    expect(isDiscreteWheelNotch({ deltaMode: 0, deltaY: 100 })).toBe(true)
    expect(isDiscreteWheelNotch({ deltaMode: 0, deltaY: -100 })).toBe(true)
  })

  it('leaves trackpad-sized pixel deltas native', () => {
    expect(isDiscreteWheelNotch({ deltaMode: 0, deltaY: 8 })).toBe(false)
    expect(isDiscreteWheelNotch({ deltaMode: 0, deltaY: -49 })).toBe(false)
  })

  it('clamps one event to a screen-safe step in both directions', () => {
    expect(clampWheelStep(5000)).toBe(SMOOTH_SCROLL_MAX_STEP)
    expect(clampWheelStep(-5000)).toBe(-SMOOTH_SCROLL_MAX_STEP)
    expect(clampWheelStep(80)).toBe(80)
  })
})

describe('hasInnerVerticalScroller', () => {
  const sized = (el: HTMLElement, scrollHeight: number, clientHeight: number) => {
    Object.defineProperty(el, 'scrollHeight', { configurable: true, value: scrollHeight })
    Object.defineProperty(el, 'clientHeight', { configurable: true, value: clientHeight })

    return el
  }

  const nested = (overflowY: string, scrollHeight: number, clientHeight: number) => {
    const root = document.createElement('div')
    const block = sized(document.createElement('div'), scrollHeight, clientHeight)
    block.style.overflowY = overflowY
    const target = document.createElement('span')
    block.appendChild(target)
    root.appendChild(block)

    return { root, target }
  }

  it('lets a scrollable nested block own the wheel', () => {
    const { root, target } = nested('auto', 400, 120)

    expect(hasInnerVerticalScroller(target, root)).toBe(true)
  })

  it('does not claim a block that is not actually scrolling', () => {
    const { root, target } = nested('auto', 120, 120)

    expect(hasInnerVerticalScroller(target, root)).toBe(false)
  })

  it('ignores overflow-hidden content', () => {
    const { root, target } = nested('hidden', 400, 120)

    expect(hasInnerVerticalScroller(target, root)).toBe(false)
  })

  it('never treats the transcript root itself as nested', () => {
    const root = sized(document.createElement('div'), 4000, 800)
    root.style.overflowY = 'auto'

    expect(hasInnerVerticalScroller(root, root)).toBe(false)
  })

  it('is false for a non-element target', () => {
    const root = document.createElement('div')

    expect(hasInnerVerticalScroller(null, root)).toBe(false)
  })
})

/** A scrollable element jsdom will not scroll for us: geometry is ours. */
function scrollController({ clientHeight = 400, scrollHeight = 4000, top = 0 } = {}) {
  const el = document.createElement('div')
  let height = scrollHeight
  let currentTop = top

  Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => clientHeight })
  Object.defineProperty(el, 'scrollHeight', { configurable: true, get: () => height })
  Object.defineProperty(el, 'scrollTop', {
    configurable: true,
    get: () => currentTop,
    set: value => {
      currentTop = value
    }
  })

  return {
    el,
    height: () => height,
    top: () => currentTop,
    setTop: (value: number) => {
      currentTop = value
    },
    grow: (delta: number) => {
      height += delta
    }
  }
}

let frames: FrameRequestCallback[] = []
let frameClock = 0

function pumpFrame(between?: () => void): boolean {
  const next = frames.shift()

  if (!next) {
    return false
  }

  between?.()
  frameClock += 1000 / 60
  next(frameClock)

  return true
}

function settle(between?: () => void) {
  let steps = 0

  while (pumpFrame(between)) {
    steps += 1

    if (steps > 400) {
      throw new Error('smooth scroll did not settle')
    }
  }
}

beforeEach(() => {
  frames = []
  frameClock = 0
  vi.spyOn(globalThis, 'requestAnimationFrame').mockImplementation(callback => {
    frames.push(callback)

    return frames.length
  })
  vi.spyOn(globalThis, 'cancelAnimationFrame').mockImplementation(() => {
    frames = []
  })
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('createSmoothScroll', () => {
  it('keeps a wheel-up glide at its target while streaming grows the bottom', () => {
    const s = scrollController({ top: 3600 })
    const smooth = createSmoothScroll(s.el)
    s.el.addEventListener('wheel', smooth.onWheel, { passive: false })

    s.el.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -160 }))

    // Streamed content keeps growing at the bottom on every frame while the
    // upward glide runs. Growth alone must not shift the target toward it.
    settle(() => s.grow(120))

    expect(s.top()).toBe(3440)
    expect(frames).toHaveLength(0)
    smooth.dispose()
  })

  it('adopts browser scroll-anchoring drift and settles shifted by the same amount', () => {
    const s = scrollController({ top: 1000 })
    const smooth = createSmoothScroll(s.el)
    s.el.addEventListener('wheel', smooth.onWheel, { passive: false })

    s.el.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -160 }))
    expect(pumpFrame()).toBe(true)

    // Rows materialising above the viewport make the browser shift scrollTop
    // down by 200px without our writing it.
    const drifted = s.top()
    s.setTop(drifted + 200)

    settle()

    expect(s.top()).toBe(1040)
    smooth.dispose()
  })
})
