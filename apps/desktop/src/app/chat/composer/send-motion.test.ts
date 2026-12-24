import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { playComposerSendMotion } from './send-motion'

interface FakeAnimation {
  element: HTMLElement
  keyframes: Keyframe[]
  options: KeyframeAnimationOptions
  finish: ReturnType<typeof vi.fn>
  listeners: Map<string, Set<() => void>>
  emit: (event: 'finish' | 'cancel') => void
  animation: Animation
}

let animations: FakeAnimation[] = []

function rect(width: number, height: number): DOMRect {
  return {
    width,
    height,
    left: 10,
    top: 20,
    right: 10 + width,
    bottom: 20 + height,
    x: 10,
    y: 20,
    toJSON: () => ({})
  } as DOMRect
}

function makeEditor(text = 'hello world'): HTMLDivElement {
  const editor = document.createElement('div')

  editor.id = 'composer-editor'
  editor.setAttribute('data-slot', 'rich-input')
  editor.contentEditable = 'true'
  editor.textContent = text
  document.body.appendChild(editor)

  return editor
}

beforeEach(() => {
  animations = []

  Object.defineProperty(HTMLElement.prototype, 'animate', {
    configurable: true,
    value: function animate(this: HTMLElement, keyframes: Keyframe[], options: KeyframeAnimationOptions) {
      const listeners = new Map<string, Set<() => void>>()
      const emit = (event: 'finish' | 'cancel') => {
        listeners.get(event)?.forEach(listener => listener())
      }
      const finish = vi.fn(() => emit('finish'))
      const animation = {
        addEventListener: (event: string, listener: () => void) => {
          const set = listeners.get(event) ?? new Set()

          set.add(listener)
          listeners.set(event, set)
        },
        finish,
        playState: 'running'
      } as unknown as Animation
      const fake: FakeAnimation = {
        element: this,
        keyframes: [...keyframes],
        options,
        finish,
        listeners,
        emit,
        animation
      }

      animations.push(fake)

      return animation
    },
    writable: true
  })

  Object.defineProperty(HTMLElement.prototype, 'getBoundingClientRect', {
    configurable: true,
    value: () => rect(240, 40)
  })
})

afterEach(() => {
  document.body.innerHTML = ''
  Reflect.deleteProperty(HTMLElement.prototype, 'animate')
  Reflect.deleteProperty(HTMLElement.prototype, 'getBoundingClientRect')
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('playComposerSendMotion', () => {
  it('collapses a transient clone of the editor and removes it when the animation finishes', () => {
    const editor = makeEditor()

    playComposerSendMotion(editor)

    expect(animations).toHaveLength(1)

    const played = animations[0]
    const wrapper = played.element

    expect(wrapper).not.toBe(editor)
    expect(wrapper.parentElement).toBe(document.body)
    expect(wrapper.getAttribute('aria-hidden')).toBe('true')
    expect(wrapper.style.position).toBe('fixed')
    expect(wrapper.style.left).toBe('10px')
    expect(wrapper.style.top).toBe('20px')
    expect(wrapper.style.width).toBe('240px')
    expect(wrapper.style.height).toBe('40px')
    expect(wrapper.style.zIndex).toBe('9999')
    expect(wrapper.style.overflow).toBe('hidden')
    expect(wrapper.style.transformOrigin).toBe('center top')
    expect(wrapper.textContent).toBe('hello world')

    const clone = wrapper.firstElementChild as HTMLElement

    expect(clone).not.toBe(editor)
    expect(clone.getAttribute('id')).toBeNull()
    expect(clone.getAttribute('data-slot')).toBeNull()
    expect(clone.getAttribute('contenteditable')).toBe('false')
    expect(clone.tabIndex).toBe(-1)
    expect(clone.textContent).toBe('hello world')

    expect(played.keyframes).toEqual([
      { height: '40px', opacity: 1, transform: 'translateY(0)' },
      { height: '0px', opacity: 0, transform: 'translateY(-0.375rem)' }
    ])
    expect(played.options).toMatchObject({
      duration: 190,
      easing: 'cubic-bezier(0.4, 0, 0.2, 1)',
      fill: 'forwards'
    })

    played.emit('finish')
    expect(wrapper.isConnected).toBe(false)

    // Idempotent cleanup: a late safety timeout / cancel cannot throw.
    played.emit('cancel')
    expect(wrapper.isConnected).toBe(false)
  })

  it('finishes and removes the overlay from the safety timeout', () => {
    vi.useFakeTimers()

    const editor = makeEditor()

    playComposerSendMotion(editor)

    const played = animations[0]
    const wrapper = played.element

    expect(wrapper.isConnected).toBe(true)

    vi.advanceTimersByTime(450)

    expect(played.finish).toHaveBeenCalledTimes(1)
    expect(wrapper.isConnected).toBe(false)
  })

  it('does nothing when reduced motion is preferred', () => {
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: true })))

    const editor = makeEditor()

    playComposerSendMotion(editor)

    expect(animations).toHaveLength(0)
    expect(document.body.children).toHaveLength(1)
    expect(document.body.firstElementChild).toBe(editor)
  })

  it('does nothing for an empty editor', () => {
    const editor = makeEditor('   ')

    playComposerSendMotion(editor)

    expect(animations).toHaveLength(0)
    expect(document.body.children).toHaveLength(1)
  })

  it('does nothing when the editor has zero size', () => {
    Object.defineProperty(HTMLElement.prototype, 'getBoundingClientRect', {
      configurable: true,
      value: () => rect(0, 0)
    })

    const editor = makeEditor()

    playComposerSendMotion(editor)

    expect(animations).toHaveLength(0)
    expect(document.body.children).toHaveLength(1)
  })
})
