import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { attachSmoothWheel, SMOOTH_WHEEL_EASE, SMOOTH_WHEEL_NOTCH_THRESHOLD, wheelDeltaPx } from './smooth-wheel'

/** A scrollable element jsdom will not scroll for us: geometry is ours. */
function scroller({ clientHeight = 400, scrollHeight = 4000 } = {}) {
  const el = document.createElement('div')
  let top = 0

  Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => clientHeight })
  Object.defineProperty(el, 'scrollHeight', { configurable: true, get: () => scrollHeight })
  Object.defineProperty(el, 'scrollTop', {
    configurable: true,
    get: () => top,
    set: value => {
      top = value
    }
  })
  document.body.append(el)

  return {
    el,
    top: () => top,
    setTop: (value: number) => {
      top = value
    }
  }
}

let frames: FrameRequestCallback[] = []

function pump(times: number) {
  for (let i = 0; i < times; i++) {
    const next = frames.shift()

    if (!next) {
      return
    }

    next(0)
  }
}

beforeEach(() => {
  frames = []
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

describe('attachSmoothWheel', () => {
  it('takes a discrete notch and glides toward it over several frames', () => {
    const s = scroller()
    s.setTop(1000)
    const detach = attachSmoothWheel(s.el)

    const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -100 })
    s.el.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)

    pump(1)
    // One frame closes SMOOTH_WHEEL_EASE of the distance: partial, not the whole jump.
    expect(s.top()).toBeCloseTo(1000 - 100 * SMOOTH_WHEEL_EASE, 1)

    pump(30)
    expect(s.top()).toBe(900)

    detach()
  })

  it('leaves continuous (trackpad-sized) input to the platform', () => {
    const s = scroller()
    const detach = attachSmoothWheel(s.el)
    const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -8 })

    s.el.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(false)
    expect(frames).toHaveLength(0)

    detach()
  })

  it('honors the notch threshold at its boundary', () => {
    const s = scroller()
    const detach = attachSmoothWheel(s.el)
    const below = new WheelEvent('wheel', {
      bubbles: true,
      cancelable: true,
      deltaY: -(SMOOTH_WHEEL_NOTCH_THRESHOLD - 1)
    })
    const at = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -SMOOTH_WHEEL_NOTCH_THRESHOLD })

    s.el.dispatchEvent(below)
    s.el.dispatchEvent(at)
    expect(below.defaultPrevented).toBe(false)
    expect(at.defaultPrevented).toBe(true)

    detach()
  })

  it('accumulates a burst from the pending target', () => {
    const s = scroller()
    s.setTop(1000)
    const detach = attachSmoothWheel(s.el)

    s.el.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -100 }))
    pump(1)
    const afterFirstFrame = s.top()
    s.el.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -100 }))
    pump(40)

    expect(afterFirstFrame).toBeGreaterThan(900)
    expect(s.top()).toBe(800)

    detach()
  })

  it('clamps to the scroll range', () => {
    const s = scroller()
    const detach = attachSmoothWheel(s.el)

    s.el.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -100 }))
    pump(30)
    expect(s.top()).toBe(0)

    s.setTop(4200)
    s.el.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 500 }))
    pump(30)
    // 4000 content - 400 viewport: the last reachable pixel.
    expect(s.top()).toBe(3600)

    detach()
  })

  it('cancels a running glide on pointer/key input', () => {
    const s = scroller()
    const detach = attachSmoothWheel(s.el)

    s.setTop(1000)
    s.el.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -300 }))
    pump(1)
    const frozen = s.top()
    s.el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    pump(30)

    expect(s.top()).toBe(frozen)

    detach()
  })

  it('reports each accepted impulse before the first frame', () => {
    const s = scroller()
    const impulses: number[] = []
    const detach = attachSmoothWheel(s.el, { onImpulse: delta => impulses.push(delta) })

    s.el.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 120 }))
    expect(impulses).toEqual([120])
    s.el.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 4 }))
    expect(impulses).toEqual([120])

    detach()
  })

  it('leaves a notch aimed at a nested vertical scroller to that scroller', () => {
    const s = scroller()
    const inner = document.createElement('div')

    inner.style.overflowY = 'auto'
    Object.defineProperty(inner, 'clientHeight', { configurable: true, get: () => 200 })
    Object.defineProperty(inner, 'scrollHeight', { configurable: true, get: () => 1000 })
    s.el.append(inner)

    const detach = attachSmoothWheel(s.el)
    const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -100 })

    inner.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(false)
    expect(frames).toHaveLength(0)

    detach()
  })

  it('stops handling events once detached', () => {
    const s = scroller()
    const detach = attachSmoothWheel(s.el)
    detach()

    const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -100 })

    s.el.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(false)
  })
})

describe('wheelDeltaPx', () => {
  it('converts line and page deltas into pixels', () => {
    const line = new WheelEvent('wheel', { deltaY: -3, deltaMode: 1 })
    const page = new WheelEvent('wheel', { deltaY: 1, deltaMode: 2 })
    const pixel = new WheelEvent('wheel', { deltaY: 100, deltaMode: 0 })

    expect(wheelDeltaPx(line, 400)).toBe(-48)
    expect(wheelDeltaPx(page, 400)).toBe(400)
    expect(wheelDeltaPx(pixel, 400)).toBe(100)
  })
})
