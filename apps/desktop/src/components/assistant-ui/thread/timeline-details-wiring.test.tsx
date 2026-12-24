import type { ThreadMessage } from '@assistant-ui/react'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { $displayTimestamps } from '@/store/display-timestamps'
import { setTimelineCategoryPrefs, setTimelineDetailLevel } from '@/store/timeline-details'
import { clearDismissedToolRows } from '@/store/tool-dismiss'
import { $toolDisclosureStates } from '@/store/tool-view'

import { stubThreadEnvironment, stubThreadViewportSize, ThreadRuntime } from '../test-utils'

import { Thread } from '.'

stubThreadEnvironment()
stubThreadViewportSize()

const createdAt = new Date('2026-05-01T00:00:00.000Z')
const diff = '--- a/demo.ts\n+++ b/demo.ts\n@@ -1 +1,2 @@\n-beforeEdit\n+afterEdit\n+addedLine'

$displayTimestamps.set(true)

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

function terminalCall(id: string, command: string) {
  return {
    type: 'tool-call' as const,
    toolCallId: id,
    toolName: 'terminal',
    args: { command },
    argsText: JSON.stringify({ command }),
    timestamp: createdAt.getTime() / 1000 + 1,
    completedAt: createdAt.getTime() / 1000 + 2,
    result: { exit_code: 0, stdout: 'ok' }
  }
}

function delegateCall(id: string, goal: string) {
  return {
    type: 'tool-call' as const,
    toolCallId: id,
    toolName: 'delegate_task',
    args: { tasks: [{ goal }] },
    argsText: JSON.stringify({ tasks: [{ goal }] }),
    timestamp: createdAt.getTime() / 1000 + 1,
    completedAt: createdAt.getTime() / 1000 + 2,
    result: { results: [{ status: 'ok', summary: 'done' }] }
  }
}

function renderThread(message: ThreadMessage) {
  return render(
    <ThreadRuntime messages={[message]}>
      <Thread />
    </ThreadRuntime>
  )
}

beforeEach(() => {
  setTimelineDetailLevel(1)
  $toolDisclosureStates.set({})
  clearDismissedToolRows()
})

afterEach(() => {
  cleanup()
  setTimelineDetailLevel(1)
  $toolDisclosureStates.set({})
  clearDismissedToolRows()
})

describe('timeline details visibility', () => {
  it('hides shell tool rows and run summaries when shell is hidden', async () => {
    const message = assistantMessage('assistant-shell-hidden', [
      terminalCall('term-a', 'ls'),
      terminalCall('term-b', 'pwd')
    ])
    const { container } = renderThread(message)

    expect(await screen.findByText('Ran 2 commands')).toBeTruthy()

    act(() => setTimelineCategoryPrefs('shell', { visible: false }))

    await waitFor(() => expect(container.querySelector('[data-tool-summary]')).toBeNull())
    expect(container.querySelectorAll('[data-tool-row]')).toHaveLength(0)
    expect(container.textContent).not.toContain('Ran 2 commands')

    cleanup()

    const single = renderThread(assistantMessage('assistant-shell-single', [terminalCall('term-c', 'ls')]))

    await act(async () => {
      await Promise.resolve()
    })
    expect(single.container.querySelectorAll('[data-tool-row]')).toHaveLength(0)
  })
})

describe('timeline details grouping', () => {
  it('renders consecutive shell calls as separate rows when shell grouping is off', async () => {
    setTimelineCategoryPrefs('shell', { group: false })

    const { container } = renderThread(
      assistantMessage('assistant-shell-ungrouped', [terminalCall('term-a', 'ls'), terminalCall('term-b', 'pwd')])
    )

    await waitFor(() => expect(container.querySelectorAll('[data-tool-row]')).toHaveLength(2))
    expect(container.querySelector('[data-tool-summary]')).toBeNull()
    expect(container.querySelector('[data-tool-group]')).toBeNull()
  })

  it('groups consecutive delegate_task calls unless subagent grouping is off', async () => {
    const grouped = renderThread(
      assistantMessage('assistant-subagent-grouped', [
        delegateCall('delegate-a', 'Alpha task'),
        delegateCall('delegate-b', 'Beta task')
      ])
    )

    expect(await screen.findByText('Delegated 2 tasks')).toBeTruthy()
    expect(grouped.container.querySelector('[data-tool-summary]')).not.toBeNull()

    cleanup()
    setTimelineCategoryPrefs('subagent', { group: false })

    const ungrouped = renderThread(
      assistantMessage('assistant-subagent-ungrouped', [
        delegateCall('delegate-c', 'Gamma task'),
        delegateCall('delegate-d', 'Delta task')
      ])
    )

    expect(await screen.findByText('Gamma task')).toBeTruthy()
    expect(screen.getByText('Delta task')).toBeTruthy()
    expect(ungrouped.container.querySelector('[data-tool-summary]')).toBeNull()
    expect(ungrouped.container.querySelector('[data-tool-group]')).toBeNull()

    act(() => setTimelineCategoryPrefs('subagent', { visible: false }))

    await waitFor(() => expect(ungrouped.container.textContent).not.toContain('Gamma task'))
    expect(ungrouped.container.textContent).not.toContain('Delta task')
  })
})

describe('timeline details disclosure defaults', () => {
  it('defaults file-edit diffs to collapsed or expanded from the edit collapse preference', async () => {
    setTimelineCategoryPrefs('edit', { collapse: true })

    const collapsed = renderThread(
      assistantMessage('assistant-edit-collapsed', [
        {
          type: 'tool-call',
          toolCallId: 'patch-collapsed',
          toolName: 'patch',
          args: { path: '/repo/demo.ts' },
          argsText: '{}',
          result: { success: true, path: '/repo/demo.ts', inline_diff: diff }
        }
      ])
    )

    await waitFor(() => expect(collapsed.container.querySelector('[data-tool-row]')).not.toBeNull())
    expect(collapsed.container.querySelector('[data-tool-row]')?.hasAttribute('data-tool-open')).toBe(false)
    expect(collapsed.container.textContent).not.toContain('afterEdit')

    cleanup()
    setTimelineCategoryPrefs('edit', { collapse: false })

    const expanded = renderThread(
      assistantMessage('assistant-edit-expanded', [
        {
          type: 'tool-call',
          toolCallId: 'patch-expanded',
          toolName: 'patch',
          args: { path: '/repo/demo.ts' },
          argsText: '{}',
          result: { success: true, path: '/repo/demo.ts', inline_diff: diff }
        }
      ])
    )

    await waitFor(() =>
      expect(expanded.container.querySelector('[data-tool-row][data-file-edit][data-tool-open]')).not.toBeNull()
    )
    expect(expanded.container.textContent).toContain('afterEdit')
  })
})

describe('timeline details reasoning', () => {
  function reasoningMessage(id: string): ThreadMessage {
    return assistantMessage(id, [
      { type: 'reasoning', text: 'First thought.' },
      { type: 'reasoning', text: 'Second thought.' }
    ])
  }

  it('hides thinking when the category is hidden and splits disclosures when grouping is off', async () => {
    const { container } = renderThread(reasoningMessage('assistant-thinking-hidden'))

    await waitFor(() => expect(container.querySelectorAll('[data-slot="aui_thinking-disclosure"]')).toHaveLength(1))

    act(() => setTimelineCategoryPrefs('thinking', { visible: false }))

    await waitFor(() => expect(container.querySelectorAll('[data-slot="aui_thinking-disclosure"]')).toHaveLength(0))
    expect(container.textContent).not.toContain('First thought.')

    act(() => setTimelineCategoryPrefs('thinking', { visible: true, group: false }))

    await waitFor(() => expect(container.querySelectorAll('[data-slot="aui_thinking-disclosure"]')).toHaveLength(2))
  })
})

describe('timeline details notices and notes', () => {
  it('hides background results when notices are hidden', async () => {
    const systemMessage = {
      id: 'system-notice-hidden',
      role: 'system',
      content: [{ type: 'text', text: '1 background agent finished' }],
      createdAt,
      metadata: {
        custom: { timelineTimestamp: createdAt.getTime() / 1000, asyncResult: 'background report' }
      }
    } as unknown as ThreadMessage

    const { container } = renderThread(systemMessage)

    expect(container.querySelector('[data-slot="aui_background-result"]')).not.toBeNull()

    act(() => setTimelineCategoryPrefs('notices', { visible: false }))

    await waitFor(() => expect(container.querySelector('[data-slot="aui_background-result"]')).toBeNull())
    expect(container.textContent).not.toContain('1 background agent finished')
  })

  it('hides agent-message notes and delivery notices when notes are hidden', async () => {
    const note = renderThread({
      id: 'user-agent-note-hidden',
      role: 'user',
      content: [{ type: 'text', text: 'Message from 🤖 Hermes: hello' }],
      createdAt,
      metadata: { custom: {} }
    } as unknown as ThreadMessage)

    await waitFor(() => expect(note.container.querySelector('[data-slot="aui_agent-message-note"]')).not.toBeNull())

    act(() => setTimelineCategoryPrefs('notes', { visible: false }))

    await waitFor(() => expect(note.container.querySelector('[data-slot="aui_agent-message-note"]')).toBeNull())

    cleanup()
    setTimelineDetailLevel(1)

    const delivery = renderThread(
      assistantMessage('assistant-delivery-hidden', [
        {
          type: 'tool-call',
          toolCallId: 'delivery-1',
          toolName: 'terminal',
          args: { command: 'hermes -p turqoise chat -q "Message from 🤖 Hermes: hi"' },
          argsText: '{}',
          result: { exit_code: 0, output: 'ok' }
        }
      ])
    )

    await waitFor(() =>
      expect(delivery.container.querySelector('[data-slot="aui_agent-delivery-notice"]')).not.toBeNull()
    )

    act(() => setTimelineCategoryPrefs('notes', { visible: false }))

    await waitFor(() => expect(delivery.container.querySelector('[data-slot="aui_agent-delivery-notice"]')).toBeNull())
  })
})
