import { useCallback, useRef } from 'react'

/**
 * One-shot enter animation via the Web Animations API.
 *
 * Returns a callback ref. The animation fires exactly once when the element
 * first attaches to the DOM and never replays for an already-mounted node —
 * this is deliberate. CSS-transition + `@starting-style` is fragile here
 * because:
 *   - Streaming deltas constantly invalidate ancestor state, which can
 *     re-trigger transitions on unrelated descendants.
 *   - `@starting-style` only covers DOM insertion / first-match, but any
 *     style restart during the message lifecycle replays the transition.
 *   - Some Chromium versions reset transitions when an attribute on an
 *     ancestor toggles, even if the descendant's properties never change.
 *
 * `el.animate(...)` runs against the element directly and is independent of
 * CSS rule churn — it plays once, finishes, and is done. If the element
 * unmounts and re-mounts, the callback ref runs again and replays it
 * (correct behaviour).
 *
 * `enabled` is captured at mount-time only — flipping it later doesn't
 * suddenly play the animation on existing nodes.
 */
const playedAnimationKeys = new Set<string>()
const playedAnimationOrder: string[] = []
const MAX_TRACKED_KEYS = 2048

function hasPlayedAnimation(key: string): boolean {
  return playedAnimationKeys.has(key)
}

function rememberPlayedAnimation(key: string): void {
  if (playedAnimationKeys.has(key)) {
    return
  }

  playedAnimationKeys.add(key)
  playedAnimationOrder.push(key)

  if (playedAnimationOrder.length > MAX_TRACKED_KEYS) {
    const evicted = playedAnimationOrder.shift()

    if (evicted) {
      playedAnimationKeys.delete(evicted)
    }
  }
}

function scheduleMicrotask(cb: () => void): void {
  if (typeof queueMicrotask === 'function') {
    queueMicrotask(cb)

    return
  }

  void Promise.resolve().then(cb)
}

export interface EnterAnimationOptions {
  /** Axis the element slides along. Defaults to `'y'`. */
  axis?: 'x' | 'y'
  /** Starting offset from rest, as a CSS length. Defaults to `'0.375rem'`. */
  distance?: string
  /** Duration in milliseconds. Defaults to `180`. */
  duration?: number
  /** CSS easing function. Defaults to `'cubic-bezier(0.16, 1, 0.3, 1)'`. */
  easing?: string
  /**
   * When set, the element additionally reveals by unclipping from a short top
   * strip of this CSS height (px or rem) to its full height. No opacity is
   * animated; the opening clip is applied only when the element is taller.
   */
  revealHeight?: string
}

const DEFAULT_ENTER_ANIMATION: Required<Omit<EnterAnimationOptions, 'revealHeight'>> = {
  axis: 'y',
  distance: '0.375rem',
  duration: 180,
  easing: 'cubic-bezier(0.16, 1, 0.3, 1)'
}

const REVEAL_HEIGHT_RE = /^\s*([0-9]*\.?[0-9]+)\s*(px|rem)\s*$/i

function resolveRevealPx(value: string): number {
  const match = REVEAL_HEIGHT_RE.exec(value)

  if (!match) {
    return 16
  }

  const amount = Number.parseFloat(match[1])

  if (match[2].toLowerCase() === 'px') {
    return amount
  }

  const rootSize =
    typeof window !== 'undefined'
      ? Number.parseFloat(window.getComputedStyle(document.documentElement).fontSize)
      : Number.NaN

  return amount * (Number.isFinite(rootSize) && rootSize > 0 ? rootSize : 16)
}

export function useEnterAnimation(
  enabled: boolean,
  animationKey?: string,
  options?: EnterAnimationOptions
): (el: HTMLElement | null) => void {
  const enabledRef = useRef(enabled)
  const keyRef = useRef(animationKey)
  const optionsRef = useRef(options)

  enabledRef.current = enabled
  keyRef.current = animationKey
  optionsRef.current = options

  return useCallback((el: HTMLElement | null) => {
    if (!el || !enabledRef.current || typeof window === 'undefined') {
      return
    }

    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      return
    }

    const key = keyRef.current

    if (key && hasPlayedAnimation(key)) {
      return
    }

    // Transform only. Opacity on ANY keyframe outranks the stylesheet while the
    // effect applies: `fill: 'both'` plus `opacity: 0` on the opening frame
    // pinned rows invisible whenever Chromium paused the document timeline
    // (alt-tab, a hidden window, an unfocused one) — the animation never runs,
    // and the backwards fill holds the opening frame (#105579). Naming 1 on
    // the way out has the inverse problem the comment below used to defend
    // against. CSS already rests these surfaces at 0.67, so the slide is
    // transform-only and fill is 'backwards': the offset applies on the first
    // frame and then the effect releases instead of holding a filled
    // transform (and its compositor layer) for the life of the node.
    //
    // The axis is configurable: tool/footer rows rise from below (the default
    // Y slide), while a newly sent user message enters from the right without
    // ever passing through opacity 0, so a hidden or paused window still shows
    // the row at its resting visibility.
    const options = optionsRef.current
    const axis = options?.axis ?? DEFAULT_ENTER_ANIMATION.axis
    const distance = options?.distance ?? DEFAULT_ENTER_ANIMATION.distance
    const duration = options?.duration ?? DEFAULT_ENTER_ANIMATION.duration
    const easing = options?.easing ?? DEFAULT_ENTER_ANIMATION.easing
    const translate = axis === 'x' ? 'translateX' : 'translateY'
    const frames: Keyframe[] = [{ transform: `${translate}(${distance})` }, { transform: `${translate}(0)` }]

    let clipped = false

    if (options?.revealHeight) {
      const revealPx = resolveRevealPx(options.revealHeight)
      const height = el.getBoundingClientRect().height

      if (height > revealPx + 1) {
        clipped = true
        frames[0] = { ...frames[0], clipPath: `inset(0px 0px ${Math.round(height - revealPx)}px 0px)` }
        frames[1] = { ...frames[1], clipPath: 'inset(0px 0px 0px 0px)' }
      }
    }

    const animation = el.animate(frames, {
      duration,
      easing,
      fill: 'backwards'
    })

    if (clipped && typeof animation?.finish === 'function') {
      // If the document timeline is paused the clip stays applied; finish the
      // one-shot effect (which releases the backwards fill) on a timer.
      const releaseTimer = window.setTimeout(() => {
        try {
          if (animation.playState !== 'finished') {
            animation.finish()
          }
        } catch {
          // Nothing else to do: the effect is one-shot and non-essential.
        }
      }, duration + 250)

      const clearRelease = () => window.clearTimeout(releaseTimer)

      if (typeof animation.addEventListener === 'function') {
        animation.addEventListener('finish', clearRelease)
        animation.addEventListener('cancel', clearRelease)
      }
    }

    if (key) {
      // In React StrictMode the first mount can be immediately torn down.
      // Only persist "played" once the element survives to the microtask tick.
      scheduleMicrotask(() => {
        if (el.isConnected) {
          rememberPlayedAnimation(key)
        }
      })
    }
  }, [])
}
