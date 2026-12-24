// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const STORAGE_KEY = 'hermes.desktop.timelineDetails.v1'
const REASONING_KEY = 'hermes.desktop.reasoning.collapsedByDefault.v2'

async function loadScene() {
  vi.resetModules()
  const [{ I18nProvider }, component, timeline, reasoning] = await Promise.all([
    import('@/i18n'),
    import('./timeline-details-settings'),
    import('@/store/timeline-details'),
    import('@/store/reasoning-disclosure')
  ])

  return {
    I18nProvider,
    TimelineDetailsSettings: component.TimelineDetailsSettings,
    timeline,
    reasoning
  }
}

type Scene = Awaited<ReturnType<typeof loadScene>>

function renderPanel(scene: Scene, props: { thinkingRowId?: string } = {}) {
  const Provider = scene.I18nProvider
  const Panel = scene.TimelineDetailsSettings

  return render(
    <Provider configClient={null} initialLocale="en">
      <Panel {...props} />
    </Provider>
  )
}

describe('TimelineDetailsSettings', () => {
  beforeEach(() => {
    window.localStorage.clear()
  })

  afterEach(() => {
    cleanup()
    window.localStorage.clear()
    vi.resetModules()
  })

  it('renders the title, detail slider, and category table with scoped switches', async () => {
    const scene = await loadScene()
    renderPanel(scene)

    expect(screen.getByText('Timeline details')).toBeTruthy()
    expect(screen.getByText('Choose how much activity shows in the transcript. Messages stay visible.')).toBeTruthy()
    expect(screen.getByText('Customize how each activity category is grouped and collapsed.')).toBeTruthy()
    expect(screen.getByText('Group')).toBeTruthy()
    expect(screen.getByText('Collapse')).toBeTruthy()

    const slider = screen.getByRole('slider', { name: 'Timeline details' }) as HTMLInputElement
    expect(slider.value).toBe('1')
    expect(slider.min).toBe('0')
    expect(slider.max).toBe('3')
    expect(slider.step).toBe('1')
    expect(slider.getAttribute('aria-valuetext')).toBe('Balanced')
    expect(screen.getByText('Minimal')).toBeTruthy()
    expect(screen.getByText('Detailed')).toBeTruthy()
    expect(screen.getByText('Full')).toBeTruthy()

    for (const label of ['Shell', 'Edit', 'Thinking', 'Subagents', 'Notices', 'Other tools', 'Notes']) {
      expect(screen.getByText(label)).toBeTruthy()
    }

    expect(screen.getByRole('switch', { name: 'Shell · Group' })).toBeTruthy()
    expect(screen.getByRole('switch', { name: 'Subagents · Group' })).toBeTruthy()
    expect(screen.getByRole('switch', { name: 'Other tools · Group' })).toBeTruthy()
    expect(screen.queryByRole('switch', { name: 'Edit · Group' })).toBeNull()
    expect(screen.queryByRole('switch', { name: 'Notices · Group' })).toBeNull()
    expect(screen.queryByRole('switch', { name: 'Notes · Group' })).toBeNull()

    expect(screen.getByRole('switch', { name: 'Shell · Collapse' })).toBeTruthy()
    expect(screen.getByRole('switch', { name: 'Edit · Collapse' })).toBeTruthy()
    expect(screen.getByRole('switch', { name: 'Thinking · Collapse' })).toBeTruthy()
    expect(screen.getByRole('switch', { name: 'Other tools · Collapse' })).toBeTruthy()
    expect(screen.queryByRole('switch', { name: 'Subagents · Collapse' })).toBeNull()
    expect(screen.queryByRole('switch', { name: 'Notices · Collapse' })).toBeNull()
    expect(screen.queryByRole('switch', { name: 'Notes · Collapse' })).toBeNull()

    expect(screen.getAllByRole('switch')).toHaveLength(7)
  })

  it('toggles category visibility and aria-pressed through the eye button', async () => {
    const scene = await loadScene()
    renderPanel(scene)

    const eye = screen.getByRole('button', { name: 'Shell · Hide' })
    expect(eye.getAttribute('aria-pressed')).toBe('true')

    fireEvent.click(eye)

    expect(scene.timeline.$timelineDetails.get().categories.shell.visible).toBe(false)

    const hiddenEye = screen.getByRole('button', { name: 'Shell · Show' })
    expect(hiddenEye.getAttribute('aria-pressed')).toBe('false')
    expect(screen.getByRole('button', { name: 'Edit · Hide' }).getAttribute('aria-pressed')).toBe('true')

    fireEvent.click(hiddenEye)
    expect(scene.timeline.$timelineDetails.get().categories.shell.visible).toBe(true)
    expect(screen.getByRole('button', { name: 'Shell · Hide' }).getAttribute('aria-pressed')).toBe('true')
  })

  it('updates grouping and collapse preferences from their switches', async () => {
    const scene = await loadScene()
    renderPanel(scene)

    fireEvent.click(screen.getByRole('switch', { name: 'Shell · Group' }))
    expect(scene.timeline.$timelineDetails.get().categories.shell.group).toBe(false)
    expect(screen.getByRole('switch', { name: 'Shell · Group' }).getAttribute('aria-checked')).toBe('false')

    fireEvent.click(screen.getByRole('switch', { name: 'Other tools · Collapse' }))
    expect(scene.timeline.$timelineDetails.get().categories.otherTools.collapse).toBe(false)
    expect(screen.getByRole('switch', { name: 'Other tools · Collapse' }).getAttribute('aria-checked')).toBe('false')

    fireEvent.click(screen.getByRole('switch', { name: 'Edit · Collapse' }))
    expect(scene.timeline.$timelineDetails.get().categories.edit.collapse).toBe(true)
    expect(screen.getByRole('switch', { name: 'Edit · Collapse' }).getAttribute('aria-checked')).toBe('true')
  })

  it('binds the thinking collapse switch to the reasoning disclosure preference', async () => {
    const scene = await loadScene()
    renderPanel(scene)

    const thinking = screen.getByRole('switch', { name: 'Thinking · Collapse' })
    expect(thinking.getAttribute('aria-checked')).toBe('true')

    fireEvent.click(thinking)

    expect(scene.reasoning.$reasoningCollapsedByDefault.get()).toBe(false)
    expect(scene.timeline.$timelineDetails.get().categories.thinking.collapse).toBe(false)
    expect(screen.getByRole('switch', { name: 'Thinking · Collapse' }).getAttribute('aria-checked')).toBe('false')

    act(() => scene.reasoning.setReasoningCollapsedByDefault(true))
    expect(screen.getByRole('switch', { name: 'Thinking · Collapse' }).getAttribute('aria-checked')).toBe('true')
  })

  it('applies a preset when the detail slider changes', async () => {
    const scene = await loadScene()
    renderPanel(scene)

    const slider = screen.getByRole('slider', { name: 'Timeline details' })

    fireEvent.change(slider, { target: { value: '0' } })

    expect(scene.timeline.$timelineDetails.get().level).toBe(0)
    expect(scene.timeline.$timelineDetails.get().categories.shell.visible).toBe(false)
    expect(scene.timeline.$timelineDetails.get().categories.subagent.visible).toBe(true)
    expect(slider.getAttribute('aria-valuetext')).toBe('Minimal')
    expect(screen.getByRole('button', { name: 'Shell · Show' }).getAttribute('aria-pressed')).toBe('false')

    fireEvent.change(slider, { target: { value: '3' } })

    expect(scene.timeline.$timelineDetails.get().level).toBe(3)
    expect(scene.timeline.$timelineDetails.get().categories.shell).toEqual({
      visible: true,
      group: false,
      collapse: false
    })
    expect(scene.reasoning.$reasoningCollapsedByDefault.get()).toBe(false)
    expect(slider.getAttribute('aria-valuetext')).toBe('Full')
    expect(screen.getByRole('button', { name: 'Shell · Hide' }).getAttribute('aria-pressed')).toBe('true')
  })

  it('restores stored prefs and supports the thinking row deep-link id', async () => {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        level: 2,
        categories: {
          shell: { visible: false, group: false },
          edit: { visible: false }
        }
      })
    )
    window.localStorage.setItem(REASONING_KEY, 'false')

    const scene = await loadScene()
    renderPanel(scene, { thinkingRowId: 'setting-field-appearance.reasoning-collapsed' })

    expect((screen.getByRole('slider', { name: 'Timeline details' }) as HTMLInputElement).value).toBe('2')
    expect(screen.getByRole('button', { name: 'Shell · Show' }).getAttribute('aria-pressed')).toBe('false')
    expect(screen.getByRole('button', { name: 'Edit · Show' }).getAttribute('aria-pressed')).toBe('false')
    expect(screen.getByRole('button', { name: 'Notices · Hide' }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('switch', { name: 'Shell · Group' }).getAttribute('aria-checked')).toBe('false')
    expect(screen.getByRole('switch', { name: 'Thinking · Collapse' }).getAttribute('aria-checked')).toBe('false')

    const thinkingRow = document.getElementById('setting-field-appearance.reasoning-collapsed')
    expect(thinkingRow?.getAttribute('data-timeline-category')).toBe('thinking')
  })
})
