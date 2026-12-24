import { type ThreadMessage } from '@assistant-ui/react'
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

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

const createdAt = new Date('2026-06-03T00:00:00.000Z')
const LONG_COMMAND = 'grep -R "reasoning-tool-pair" src --include="*.tsx" --line-number | head -20'

stubThreadEnvironment()
stubThreadViewportSize()

function assistantMessage(id: string, content: ThreadMessage['content']): ThreadMessage {
  return {
    id,
    role: 'assistant',
    content,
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

function reasoningPart(text = 'Weighing whether the pair renders beside its tool run.') {
  return {
    type: 'reasoning' as const,
    text,
    timestamp: createdAt.getTime() / 1000 + 1,
    completedAt: createdAt.getTime() / 1000 + 2
  }
}

function readCall(id: string, path: string) {
  return {
    type: 'tool-call' as const,
    toolCallId: id,
    toolName: 'read_file',
    args: { path },
    argsText: JSON.stringify({ path }),
    timestamp: createdAt.getTime() / 1000 + 3,
    completedAt: createdAt.getTime() / 1000 + 4,
    result: { content: 'export const Wiring = () => null' }
  }
}

function terminalCall(id: string, command: string) {
  return {
    type: 'tool-call' as const,
    toolCallId: id,
    toolName: 'terminal',
    args: { command },
    argsText: JSON.stringify({ command }),
    timestamp: createdAt.getTime() / 1000 + 5,
    completedAt: createdAt.getTime() / 1000 + 6,
    result: { exit_code: 0, stdout: 'ok' }
  }
}

// Reasoning immediately followed by a multi-tool activity run.
function pairedMessage(): ThreadMessage {
  return assistantMessage('assistant-pair-1', [
    reasoningPart(),
    readCall('read-1', '/repo/src/wiring.tsx'),
    terminalCall('term-1', LONG_COMMAND)
  ])
}

const Harness = ({ message }: { message: ThreadMessage }) => (
  <ThreadRuntime messages={[message]}>
    <Thread />
  </ThreadRuntime>
)

const PAIR = '[data-slot="aui_reasoning-tool-pair"]'

async function findPair(container: HTMLElement): Promise<HTMLElement> {
  await waitFor(() => expect(container.querySelector(PAIR)).not.toBeNull())

  return container.querySelector<HTMLElement>(PAIR)!
}

const leftButton = (pair: HTMLElement) =>
  pair.querySelector<HTMLButtonElement>('[data-pair-pane="reasoning"] [data-pair-header] button[aria-expanded]')!

const rightButton = (pair: HTMLElement) =>
  pair.querySelector<HTMLButtonElement>('[data-pair-pane="tool"] [data-pair-header] button[aria-expanded]')!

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

describe('reasoning immediately followed by a tool run', () => {
  it('renders one pair, both panes collapsed, with labels and tooltip', async () => {
    const { container } = render(<Harness message={pairedMessage()} />)
    const pair = await findPair(container)

    expect(container.querySelectorAll(PAIR)).toHaveLength(1)
    expect(pair.querySelector('.reasoning-tool-pair__grid')).not.toBeNull()

    const arrow = pair.querySelector('.reasoning-tool-pair__arrow')
    expect(arrow).not.toBeNull()
    expect(arrow?.getAttribute('aria-hidden')).toBe('true')
    expect(arrow?.textContent).toContain('→')

    const reasoningPane = pair.querySelector('[data-slot="aui_thinking-disclosure"][data-pair-pane="reasoning"]')
    expect(reasoningPane).not.toBeNull()
    const reasoningHeader = reasoningPane?.querySelector('[data-pair-header]')
    expect(reasoningHeader?.textContent).toContain('Thought')
    expect(leftButton(pair).getAttribute('aria-expanded')).toBe('false')

    const toolPane = pair.querySelector('[data-pair-pane="tool"]')
    expect(toolPane).not.toBeNull()
    const toolHeader = toolPane?.querySelector('[data-pair-header][data-tool-summary]')
    expect(toolHeader).not.toBeNull()
    expect(toolHeader?.textContent).toContain('Explored wiring.tsx, ran 1 command')
    expect(toolHeader?.getAttribute('title')).toContain(LONG_COMMAND)
    expect(rightButton(pair).getAttribute('aria-expanded')).toBe('false')

    expect(pair.querySelector('[data-pair-body="reasoning"]')).toBeNull()
    expect(pair.querySelector('[data-pair-body="tool"]')).toBeNull()
  })

  it('opens and closes each pane independently through its own store', async () => {
    const { container } = render(<Harness message={pairedMessage()} />)
    const pair = await findPair(container)

    fireEvent.click(leftButton(pair))

    await waitFor(() => expect(pair.querySelector('[data-pair-body="reasoning"]')).not.toBeNull())
    expect(pair.querySelector('[data-pair-body="reasoning"]')?.getAttribute('data-slot')).toBe('aui_thinking-body')
    expect(pair.querySelector('[data-pair-body="tool"]')).toBeNull()
    expect(leftButton(pair).getAttribute('aria-expanded')).toBe('true')
    expect(rightButton(pair).getAttribute('aria-expanded')).toBe('false')
    expect($transcriptOpenStates.get()['reasoning:assistant-pair-1:0']).toBe(true)
    expect($toolDisclosureStates.get()['tool-run:assistant-pair-1:read-1']).toBeUndefined()

    // A second independent action on the right pane leaves the left state alone.
    fireEvent.click(rightButton(pair))

    await waitFor(() => expect(pair.querySelector('[data-pair-body="tool"]')).not.toBeNull())
    expect(pair.querySelector('[data-pair-body="reasoning"]')).not.toBeNull()
    expect(pair.querySelectorAll('[data-pair-body="tool"] [data-tool-row]')).toHaveLength(2)
    expect(leftButton(pair).getAttribute('aria-expanded')).toBe('true')
    expect(rightButton(pair).getAttribute('aria-expanded')).toBe('true')
    expect($transcriptOpenStates.get()['reasoning:assistant-pair-1:0']).toBe(true)
    expect($toolDisclosureStates.get()['tool-run:assistant-pair-1:read-1']).toBe(true)
  })

  it('persists both open states across unmount and remount of the same message', async () => {
    const message = pairedMessage()
    const first = render(<Harness message={message} />)
    let pair = await findPair(first.container)

    fireEvent.click(leftButton(pair))
    fireEvent.click(rightButton(pair))

    await waitFor(() => {
      expect(leftButton(pair).getAttribute('aria-expanded')).toBe('true')
      expect(rightButton(pair).getAttribute('aria-expanded')).toBe('true')
      expect(pair.querySelector('[data-pair-body="reasoning"]')).not.toBeNull()
      expect(pair.querySelector('[data-pair-body="tool"]')).not.toBeNull()
    })

    first.unmount()

    const second = render(<Harness message={message} />)
    pair = await findPair(second.container)

    await waitFor(() => {
      expect(leftButton(pair).getAttribute('aria-expanded')).toBe('true')
      expect(rightButton(pair).getAttribute('aria-expanded')).toBe('true')
      expect(pair.querySelector('[data-pair-body="reasoning"]')).not.toBeNull()
      expect(pair.querySelector('[data-pair-body="tool"]')).not.toBeNull()
    })
  })
})

describe('units that must not pair', () => {
  it('leaves tool-only runs and standalone reasoning unpaired, keeping run summaries', async () => {
    const toolOnly = assistantMessage('assistant-tools-only', [
      readCall('read-a', '/repo/src/wiring.tsx'),
      terminalCall('term-a', 'ls -la'),
      { type: 'text', text: 'Moving on.' },
      readCall('read-b', '/repo/src/status.tsx'),
      terminalCall('term-b', 'pwd')
    ])
    const { container, rerender } = render(<Harness message={toolOnly} />)

    await waitFor(() => expect(container.querySelectorAll('[data-tool-summary]')).toHaveLength(2))
    expect(container.querySelector(PAIR)).toBeNull()
    expect(container.querySelectorAll('[data-tool-row]')).toHaveLength(0)

    const summaries = [...container.querySelectorAll('[data-tool-summary]')].map(node => node.textContent)
    expect(summaries[0]).toContain('Explored wiring.tsx, ran 1 command')
    expect(summaries[1]).toContain('Explored status.tsx, ran 1 command')

    // A tool-only run followed by reasoning stays standalone on both sides, folded by the outer activity layer.
    const toolThenReasoning = assistantMessage('assistant-tool-then-reasoning', [
      readCall('read-c', '/repo/src/wiring.tsx'),
      terminalCall('term-c', 'ls -la'),
      reasoningPart('Second-guessing the tool choice.')
    ])
    rerender(<Harness message={toolThenReasoning} />)

    const fold = await waitFor(() => {
      const node = container.querySelector('[data-slot="aui_activity-fold"]')
      expect(node).not.toBeNull()
      return node!
    })
    fireEvent.click(fold.querySelector('button[aria-expanded]')!)

    await waitFor(() => expect(container.querySelector('[data-tool-summary]')).not.toBeNull())
    expect(container.querySelector(PAIR)).toBeNull()
    expect(container.querySelector('[data-slot="aui_thinking-disclosure"]:not([data-pair-pane])')).not.toBeNull()

    // Reasoning on its own renders the standalone disclosure, never a pair.
    cleanup()
    const reasoningOnly = assistantMessage('assistant-reasoning-only', [reasoningPart('Thinking alone.')])
    const view = render(<Harness message={reasoningOnly} />)

    await waitFor(() => expect(view.container.querySelector('[data-slot="aui_thinking-disclosure"]')).not.toBeNull())
    expect(view.container.querySelector(PAIR)).toBeNull()
    expect(view.container.querySelector('[data-slot="aui_thinking-disclosure"]')?.hasAttribute('data-pair-pane')).toBe(
      false
    )
  })
})

describe('visibility fallbacks', () => {
  it('falls back to standalone tool activity when reasoning is hidden', async () => {
    setShowReasoningFromConfig(false)
    const { container } = render(<Harness message={pairedMessage()} />)

    await waitFor(() => expect(container.querySelector('[data-tool-summary]')).not.toBeNull())
    expect(container.querySelector(PAIR)).toBeNull()
    expect(container.querySelector('[data-slot="aui_thinking-disclosure"]')).toBeNull()
    expect(container.querySelector('[data-pair-pane="tool"]')).toBeNull()
    expect(container.querySelector('[data-pair-pane="reasoning"]')).toBeNull()
    expect(container.querySelector('[data-tool-summary]')?.textContent).toContain('Explored wiring.tsx, ran 1 command')
    expect(container.querySelectorAll('[data-tool-row]')).toHaveLength(0)

    fireEvent.click(container.querySelector('[data-tool-summary] button[aria-expanded]')!)

    await waitFor(() => expect(container.querySelectorAll('[data-tool-row]')).toHaveLength(2))
    expect(container.querySelector(PAIR)).toBeNull()
  })

  it('falls back to a standalone reasoning block when tool activity is off', async () => {
    setShowToolActivityFromConfig('off')
    const { container } = render(<Harness message={pairedMessage()} />)

    await waitFor(() => expect(container.querySelector('[data-slot="aui_thinking-disclosure"]')).not.toBeNull())
    expect(container.querySelector(PAIR)).toBeNull()
    expect(container.querySelector('[data-pair-pane="reasoning"]')).toBeNull()
    expect(container.querySelector('[data-pair-pane="tool"]')).toBeNull()
    expect(container.querySelector('[data-pair-body="tool"]')).toBeNull()
    expect(container.querySelector('[data-tool-summary]')).toBeNull()
    expect(container.querySelector('[data-tool-row]')).toBeNull()

    const disclosure = container.querySelector('[data-slot="aui_thinking-disclosure"]')!
    fireEvent.click(disclosure.querySelector('button[aria-expanded]')!)

    await waitFor(() => expect(container.querySelector('[data-slot="aui_thinking-body"]')).not.toBeNull())
    expect(container.querySelector('[data-slot="aui_reasoning-text"]')?.textContent).toContain(
      'Weighing whether the pair renders beside its tool run.'
    )
    expect(container.querySelector(PAIR)).toBeNull()
  })
})

describe('pair stylesheet contract', () => {
  const css = readFileSync(resolve(process.cwd(), 'src/styles.css'), 'utf8')

  it('makes the pair root an inline-size query container', () => {
    const rootRule = css.match(
      /\[data-slot='aui_reasoning-tool-pair'\]\s*\{[^}]*container-type:\s*inline-size;[^}]*container-name:\s*reasoning-tool-pair;[^}]*\}/
    )

    expect(rootRule).not.toBeNull()
  })

  it('lays headers out as a three-column grid with a 1fr auto 1fr track list', () => {
    const gridRule = css.match(
      /\.reasoning-tool-pair__grid\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)\s+auto\s+minmax\(0,\s*1fr\);[^}]*\}/
    )

    expect(gridRule).not.toBeNull()
  })

  it('spans a single open body across the full row', () => {
    const start = css.indexOf('.reasoning-tool-pair__grid:has(')
    expect(start).toBeGreaterThan(-1)

    const rule = css.slice(start, css.indexOf('}', start) + 1)

    expect(rule).toContain(".reasoning-tool-pair__grid:has([data-pair-body='reasoning']):not(:has([data-pair-body='tool']))")
    expect(rule).toContain(".reasoning-tool-pair__grid:has([data-pair-body='tool']):not(:has([data-pair-body='reasoning']))")
    expect(rule).toContain('grid-column: 1 / -1;')
  })

  it('caps pair body height and scrolls vertical overflow', () => {
    const start = css.indexOf("[data-slot='aui_reasoning-tool-pair'] [data-pair-pane] > [data-pair-body]")
    expect(start).toBeGreaterThan(-1)

    const rule = css.slice(start, css.indexOf('}', start) + 1)

    expect(rule).toMatch(/max-height:\s*min\([^;]+\);/)
    expect(rule).toContain('overflow-y: auto;')
  })

  it('stacks into a column and hides the arrow on narrow containers', () => {
    const start = css.indexOf('@container reasoning-tool-pair (max-width: 30rem)')
    expect(start).toBeGreaterThan(-1)

    const narrow = css.slice(start)

    expect(narrow).toMatch(/\.reasoning-tool-pair__grid\s*\{[^}]*flex-direction:\s*column;[^}]*\}/)
    expect(narrow).toMatch(/\.reasoning-tool-pair__arrow\s*\{[^}]*display:\s*none;[^}]*\}/)
  })
})

