import { describe, expect, it } from 'vitest'

import { springStep, wheelPx } from './smooth-scroll'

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
