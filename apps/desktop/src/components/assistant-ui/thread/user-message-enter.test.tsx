import { AssistantRuntimeProvider, type ThreadMessage, useExternalStoreRuntime } from '@assistant-ui/react'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { stubThreadEnvironment, stubThreadViewportSize, userMessage } from '../test-utils'

import { Thread } from '.'

stubThreadEnvironment()
stubThreadViewportSize()

interface CapturedAnimation {
  element: HTMLElement
  keyframes: Keyframe[]
  options: KeyframeAnimationOptions
}

let animations: CapturedAnimation[] = []

// jsdom has no Web Animations API; capture what the enter hook plays so we can
// assert both the axis and the exact element it attached to.
beforeEach(() => {
  animations = []

  Object.defineProperty(HTMLElement.prototype, 'animate', {
    configurable: true,
    value: function animate(this: HTMLElement, keyframes: Keyframe[], options: KeyframeAnimationOptions) {
      animations.push({ element: this, keyframes: [...keyframes], options })

      return { cancel() {}, finished: Promise.resolve() } as unknown as Animation
    },
    writable: true
  })
})

afterEach(() => {
  cleanup()
  Reflect.deleteProperty(HTMLElement.prototype, 'animate')
})

function RunningHarness({ isRunning, messages }: { isRunning: boolean; messages: ThreadMessage[] }) {
  const runtime = useExternalStoreRuntime<ThreadMessage>({
    messages,
    isRunning,
    onNew: async () => {}
  })

  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <Thread />
    </AssistantRuntimeProvider>
  )
}

function userRootAnimations(messageId: string) {
  return animations.filter(
    ({ element }) =>
      element.getAttribute('data-slot') === 'aui_user-message-root' &&
      element.getAttribute('data-message-id') === messageId
  )
}

describe('user message send animation', () => {
  it('slides the latest user message in from the right while the turn runs', async () => {
    render(<RunningHarness isRunning messages={[userMessage('enter-running-1', 'hello from the composer')]} />)

    await screen.findByText('hello from the composer')

    const played = userRootAnimations('enter-running-1')

    expect(played.length).toBeGreaterThan(0)
    expect(played[0].keyframes[0]).toEqual({ transform: 'translateX(0.75rem)' })
    expect(played[0].keyframes[1]).toEqual({ transform: 'translateX(0)' })
    expect(played[0].options).toMatchObject({
      duration: 260,
      easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
      fill: 'backwards'
    })

    for (const frame of played[0].keyframes) {
      expect(frame).not.toHaveProperty('opacity')
    }
  })

  it('does not animate historical user messages when the thread is idle', async () => {
    render(<RunningHarness isRunning={false} messages={[userMessage('enter-history-1', 'loaded from history')]} />)

    await screen.findByText('loaded from history')

    expect(userRootAnimations('enter-history-1')).toHaveLength(0)
  })

  it('animates only the latest user message in a running thread', async () => {
    render(
      <RunningHarness
        isRunning
        messages={[userMessage('enter-older-1', 'older prompt'), userMessage('enter-latest-1', 'latest prompt')]}
      />
    )

    await screen.findByText('older prompt')
    await screen.findByText('latest prompt')

    expect(userRootAnimations('enter-older-1')).toHaveLength(0)
    expect(userRootAnimations('enter-latest-1').length).toBeGreaterThan(0)
  })
})
