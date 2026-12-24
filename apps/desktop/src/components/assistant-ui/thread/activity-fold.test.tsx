import { type ThreadMessage } from '@assistant-ui/react'
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { MotionGlobalConfig } from 'motion/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { summarizeActivityCounts } from '@/components/assistant-ui/tool/run-summary'
import { $displayTimestamps } from '@/store/display-timestamps'
import { clearAllPrompts } from '@/store/prompts'
import { $reasoningCollapsedByDefault, setShowReasoningFromConfig } from '@/store/reasoning-disclosure'
import { $activeSessionId } from '@/store/session'
import { setShowToolActivityFromConfig } from '@/store/tool-activity'
import { clearDismissedToolRows } from '@/store/tool-dismiss'
import { $toolDisclosureStates } from '@/store/tool-view'
import { $transcriptOpenStates } from '@/store/transcript-disclosure'

import { stubThreadEnvironment, stubThreadViewportSize, ThreadRuntime } from '../test-utils'
import { Thread } from '../thread'

// Timeline timestamps are part of the scaffold copy under test.
$displayTimestamps.set(true)

// The collapse assertion waits for AnimatePresence to unmount the exit body;
// jsdom has no layout animation, so let motion complete exits immediately.
MotionGlobalConfig.skipAnimations = true

const createdAt = new Date('2026-06-03T00:00:00.000Z')
const base = createdAt.getTime() / 1000
const FOLD = '[data-slot="aui_activity-fold"]'
const BODY = '[data-slot="aui_activity-body"]'
const PAIR = '[data-slot="aui_reasoning-tool-pair"]'
const SUMMARY_KEY = 'activity:assistant-activity-1:0'
const SUMMARY_TEXT = 'Used 5 thoughts, 2 commands, 1 analysis, 1 edit, 1 search'

stubThreadEnvironment()
stubThreadViewportSize()

function assistantMessage(id: string, content: unknown[]): ThreadMessage {
  return {
    id,
    role: 'assistant',
    content: content as ThreadMessage['content'],
    status: { type: 'complete', reason: 'stop' },
    createdAt,
    metadata: {
      unstable_state: null,
      unstable_annotations: [],
      unstable_data: [],
      steps: [],
      custom: {}
    }
  } as unknown as ThreadMessage
}

function reasoningPart(text: string) {
  return {
    type: 'reasoning' as const,
    text,
    timestamp: base + 1,
    completedAt: base + 2
  }
}

function toolPart(id: string, toolName: string, args: Record<string, unknown>, result: unknown) {
  return {
    type: 'tool-call' as const,
    toolCallId: id,
    toolName,
    args,
    argsText: JSON.stringify(args),
    timestamp: base + 3,
    completedAt: base + 4,
    result
  }
}

// Five consecutive reasoning + tool pairs: terminal x2, vision_analyze, patch,
// search_files. The chain is long enough to fold behind one summary row.
function multiPairMessage(): ThreadMessage {
  return assistantMessage('assistant-activity-1', [
    reasoningPart('Checking the workspace first.'),
    toolPart('term-1', 'terminal', { command: 'ls -la' }, { exit_code: 0, stdout: 'ok' }),
    reasoningPart('Running the checks.'),
    toolPart('term-2', 'terminal', { command: 'pnpm test' }, { exit_code: 0, stdout: 'ok' }),
    reasoningPart('Reading the screenshot.'),
    toolPart('vision-1', 'vision_analyze', { image_url: 'shot.png' }, { success: true, analysis: 'plain' }),
    reasoningPart('Patching the wiring.'),
    toolPart(
      'patch-1',
      'patch',
      { path: '/repo/src/wiring.tsx', old_string: 'a', new_string: 'b' },
      { success: true, inline_diff: '--- a/src/wiring.tsx\n+++ b/src/wiring.tsx\n@@ -1 +1 @@\n-a\n+b' }
    ),
    reasoningPart('Searching for other callers.'),
    toolPart('search-1', 'search_files', { query: 'wiring' }, { hits: [] })
  ])
}

function singlePairMessage(): ThreadMessage {
  return assistantMessage('assistant-single-1', [
    reasoningPart('One thought beside one call.'),
    toolPart('term-only', 'terminal', { command: 'pwd' }, { exit_code: 0, stdout: '/repo' })
  ])
}

const Harness = ({ message }: { message: ThreadMessage }) => (
  <ThreadRuntime messages={[message]}>
    <Thread />
  </ThreadRuntime>
)

const summaryButton = (root: ParentNode) =>
  root.querySelector<HTMLButtonElement>('[data-activity-summary] button[aria-expanded]')

beforeEach(() => {
  clearAllPrompts()
  clearDismissedToolRows()
  $displayTimestamps.set(true)
  $reasoningCollapsedByDefault.set(true)
  setShowReasoningFromConfig(true)
  setShowToolActivityFromConfig(undefined)
  $activeSessionId.set('sess-1')
  $transcriptOpenStates.set({})
  $toolDisclosureStates.set({})
})

afterEach(() => {
  cleanup()
  clearAllPrompts()
  clearDismissedToolRows()
  $activeSessionId.set(null)
  $transcriptOpenStates.set({})
  $toolDisclosureStates.set({})
})

describe('activity fold for multi-pair chains', () => {
  it('rests collapsed behind one summary row with no body or pairs mounted', async () => {
    const { container } = render(<Harness message={multiPairMessage()} />)

    await waitFor(() => expect(container.querySelector(FOLD)).not.toBeNull())

    expect(container.querySelectorAll(FOLD)).toHaveLength(1)
    const header = container.querySelector<HTMLElement>('[data-activity-summary][data-conversation-scaffold]')
    expect(header).not.toBeNull()
    expect(header?.getAttribute('title')).toContain(SUMMARY_TEXT)
    expect(header?.textContent).toContain(SUMMARY_TEXT)
    expect(summaryButton(container)?.getAttribute('aria-expanded')).toBe('false')
    expect(container.querySelector(BODY)).toBeNull()
    expect(container.querySelectorAll(PAIR)).toHaveLength(0)
  })

  it('opens to five collapsed pairs, persists the open fold, then collapses again', async () => {
    const message = multiPairMessage()
    const first = render(<Harness message={message} />)

    await waitFor(() => expect(first.container.querySelector(FOLD)).not.toBeNull())

    fireEvent.click(summaryButton(first.container)!)

    await waitFor(() => expect(first.container.querySelector(BODY)).not.toBeNull())
    expect(summaryButton(first.container)?.getAttribute('aria-expanded')).toBe('true')
    expect($transcriptOpenStates.get()[SUMMARY_KEY]).toBe(true)

    const pairs = first.container.querySelectorAll(PAIR)
    expect(pairs).toHaveLength(5)
    const pairButtons = [...pairs].flatMap(pair => [...pair.querySelectorAll('[data-pair-header] button[aria-expanded]')])
    expect(pairButtons).toHaveLength(10)
    expect(pairButtons.every(button => button.getAttribute('aria-expanded') === 'false')).toBe(true)

    // Inner pairs still toggle independently while the outer fold stays open.
    fireEvent.click(pairButtons[0])

    await waitFor(() => expect(pairs[0].querySelector('[data-pair-body="reasoning"]')).not.toBeNull())
    expect(first.container.querySelector(BODY)).not.toBeNull()
    expect(pairs[0].querySelector('[data-pair-body="tool"]')).toBeNull()

    first.unmount()

    const second = render(<Harness message={message} />)

    await waitFor(() => expect(second.container.querySelector(BODY)).not.toBeNull())
    expect(summaryButton(second.container)?.getAttribute('aria-expanded')).toBe('true')
    expect(second.container.querySelectorAll(PAIR)).toHaveLength(5)
    expect($transcriptOpenStates.get()[SUMMARY_KEY]).toBe(true)

    fireEvent.click(summaryButton(second.container)!)

    await waitFor(
      () => {
        expect(second.container.querySelector(BODY)).toBeNull()
        expect(second.container.querySelectorAll(PAIR)).toHaveLength(0)
      },
      { timeout: 2000 }
    )
    expect(summaryButton(second.container)?.getAttribute('aria-expanded')).toBe('false')
    expect($transcriptOpenStates.get()[SUMMARY_KEY]).toBe(false)
  })

  it('leaves a single-pair chain unfolded', async () => {
    const { container } = render(<Harness message={singlePairMessage()} />)

    await waitFor(() => expect(container.querySelector(PAIR)).not.toBeNull())
    expect(container.querySelectorAll(PAIR)).toHaveLength(1)
    expect(container.querySelector(FOLD)).toBeNull()
    expect(container.querySelector('[data-activity-summary]')).toBeNull()
  })

  it('renders no activity fold when reasoning is hidden', async () => {
    setShowReasoningFromConfig(false)
    const { container } = render(<Harness message={multiPairMessage()} />)

    await waitFor(() => expect(container.querySelector('[data-tool-row]')).not.toBeNull())
    expect(container.querySelector(FOLD)).toBeNull()
    expect(container.querySelector('[data-activity-summary]')).toBeNull()
    expect(container.querySelectorAll(PAIR)).toHaveLength(0)
    expect(container.querySelector('[data-slot="aui_thinking-disclosure"]')).toBeNull()
  })

  it('renders no activity fold when tool activity is off', async () => {
    setShowToolActivityFromConfig('off')
    const { container } = render(<Harness message={multiPairMessage()} />)

    await waitFor(() => expect(container.querySelector('[data-slot="aui_thinking-disclosure"]')).not.toBeNull())
    expect(container.querySelector(FOLD)).toBeNull()
    expect(container.querySelector('[data-activity-summary]')).toBeNull()
    expect(container.querySelectorAll(PAIR)).toHaveLength(0)
    expect(container.querySelector('[data-pair-pane]')).toBeNull()
    expect(container.querySelectorAll('[data-slot="aui_thinking-disclosure"]')).toHaveLength(5)
  })
})

describe('summarizeActivityCounts', () => {
  it('buckets every tool name into commands, analyses, edits, or searches', () => {
    expect(
      summarizeActivityCounts(['terminal', 'execute_code', 'vision_analyze', 'patch', 'search_files', 'read_file'])
    ).toEqual({ commands: 2, analyses: 1, edits: 1, searches: 2 })
  })
})
