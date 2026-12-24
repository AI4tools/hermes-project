import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { type EnterAnimationOptions, useEnterAnimation } from './use-enter-animation'

interface PlayedAnimation {
  keyframes: Keyframe[]
  options: KeyframeAnimationOptions
}

/**
 * Mounts one element through the hook and reports the animation it played, if
 * any. jsdom has no Web Animations API, so `animate` is the seam.
 */
function mountAnimated(
  enabled: boolean,
  animationKey?: string,
  options?: EnterAnimationOptions
): PlayedAnimation | undefined {
  let played: PlayedAnimation | undefined

  function Probe() {
    const ref = useEnterAnimation(enabled, animationKey, options)

    return <div ref={ref} />
  }

  // Defined rather than spied on: jsdom ships no Web Animations API at all, so
  // there is no `animate` to wrap.
  Object.defineProperty(HTMLElement.prototype, 'animate', {
    configurable: true,
    value: (keyframes: Keyframe[], options: KeyframeAnimationOptions) => {
      played = { keyframes, options }

      return {} as Animation
    },
    writable: true
  })
  render(<Probe />)

  return played
}

afterEach(() => {
  cleanup()
  Reflect.deleteProperty(HTMLElement.prototype, 'animate')
})

describe('useEnterAnimation', () => {
  it('plays once on mount', () => {
    const played = mountAnimated(true, 'plays-once')

    expect(played).toBeDefined()
    expect(played?.keyframes[0]).toMatchObject({ transform: 'translateY(0.375rem)' })
    expect(played?.keyframes[1]).toMatchObject({ transform: 'translateY(0)' })
    expect(played?.options).toMatchObject({
      duration: 180,
      easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
      fill: 'backwards'
    })
  })

  it('slides horizontally when axis is x, merging overrides with the defaults', () => {
    const played = mountAnimated(true, 'axis-x', { axis: 'x', distance: '0.5rem' })

    expect(played?.keyframes[0]).toEqual({ transform: 'translateX(0.5rem)' })
    expect(played?.keyframes[1]).toEqual({ transform: 'translateX(0)' })
    expect(played?.options).toMatchObject({
      duration: 180,
      easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
      fill: 'backwards'
    })

    for (const frame of played?.keyframes ?? []) {
      expect(frame).not.toHaveProperty('opacity')
    }
  })

  it('applies custom duration and easing', () => {
    const played = mountAnimated(true, 'custom-timing', {
      axis: 'x',
      distance: '0.75rem',
      duration: 220,
      easing: 'cubic-bezier(0.22, 1, 0.36, 1)'
    })

    expect(played?.keyframes[0]).toEqual({ transform: 'translateX(0.75rem)' })
    expect(played?.keyframes[1]).toEqual({ transform: 'translateX(0)' })
    expect(played?.options).toMatchObject({
      duration: 220,
      easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
      fill: 'backwards'
    })
  })

  it('stays out of the way when disabled', () => {
    expect(mountAnimated(false, 'disabled')).toBeUndefined()
  })

  // A key is only banked once the node survives a microtask, so that a mount
  // React immediately tears down doesn't burn it.
  it('does not replay for a key that already animated', async () => {
    expect(mountAnimated(true, 'replay')).toBeDefined()
    await Promise.resolve()

    expect(mountAnimated(true, 'replay')).toBeUndefined()
  })

  /**
   * Opacity on any keyframe, under a fill that holds while the document
   * timeline is paused (alt-tab, HUD hide, an unfocused window), pins the
   * node at that value — opening at 0 left subagent rows and thinking blocks
   * invisible (#105579). CSS already rests those surfaces at 0.67; the slide
   * is transform-only and fill is 'backwards', so the offset applies on the
   * first frame and then the effect releases instead of holding a filled
   * transform (and its compositor layer) for the life of the node.
   */
  it('never animates opacity, and does not hold a filled transform', () => {
    const played = mountAnimated(true, 'resting-opacity')

    expect(played?.options.fill).toBe('backwards')

    for (const frame of played?.keyframes ?? []) {
      expect(frame).not.toHaveProperty('opacity')
    }
  })

  it('adds no clipPath when revealHeight is unset', () => {
    const played = mountAnimated(true, 'no-reveal-clip')

    for (const frame of played?.keyframes ?? []) {
      expect(frame).not.toHaveProperty('clipPath')
      expect(frame).not.toHaveProperty('opacity')
    }
  })

  it('reveals by unclipping from revealHeight down to the full height', () => {
    const originalRect = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'getBoundingClientRect')

    Object.defineProperty(HTMLElement.prototype, 'getBoundingClientRect', {
      configurable: true,
      value: () => ({ height: 64 })
    })

    try {
      const played = mountAnimated(true, 'reveal-height', { revealHeight: '1.5rem' })

      // 1.5rem resolves against the root font size (16px fallback in jsdom):
      // 64 - 24 = 40px hidden at the bottom on the opening frame.
      expect(played?.keyframes).toEqual([
        { transform: 'translateY(0.375rem)', clipPath: 'inset(0px 0px 40px 0px)' },
        { transform: 'translateY(0)', clipPath: 'inset(0px 0px 0px 0px)' }
      ])
      expect(played?.options).toMatchObject({ fill: 'backwards' })

      for (const frame of played?.keyframes ?? []) {
        expect(frame).not.toHaveProperty('opacity')
      }
    } finally {
      if (originalRect) {
        Object.defineProperty(HTMLElement.prototype, 'getBoundingClientRect', originalRect)
      } else {
        Reflect.deleteProperty(HTMLElement.prototype, 'getBoundingClientRect')
      }
    }
  })
})
