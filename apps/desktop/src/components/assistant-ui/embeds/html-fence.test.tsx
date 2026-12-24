import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { artifactsForSession, clearArtifactRegistry } from '@/store/artifacts'
import { $previewTabs } from '@/store/preview'
import { $activeSessionId, $selectedStoredSessionId } from '@/store/session'

import { HtmlFence } from './html-fence'

const HTML_DOC = `<!doctype html>
<html>
<head><title>Pomodoro Timer</title></head>
<body>
<h1>Pomodoro</h1>
<p>A tiny focus timer that counts down twenty-five minutes.</p>
<script>let seconds = 25 * 60; setInterval(() => { seconds -= 1 }, 1000)</script>
</body>
</html>`

const SMALL_SNIPPET = '<div class="widget">hi</div>'

const source = <pre data-testid="src">plain source</pre>

describe('HtmlFence', () => {
  beforeEach(() => {
    $activeSessionId.set('session-html-fence')
    $selectedStoredSessionId.set(null)
    window.localStorage.clear()
    clearArtifactRegistry()
  })

  afterEach(() => {
    cleanup()
    $activeSessionId.set(null)
    $selectedStoredSessionId.set(null)
    clearArtifactRegistry()
    window.localStorage.clear()
  })

  it('renders a live sandboxed iframe carrying the code and the theme prelude', async () => {
    const { container } = render(<HtmlFence code={HTML_DOC} language="html" source={source} streaming={false} />)

    const fence = container.querySelector('[data-slot="aui_html_fence"]')
    expect(fence).not.toBeNull()

    const iframe = container.querySelector('iframe')
    expect(iframe).not.toBeNull()
    expect(iframe?.getAttribute('sandbox')).toBe('allow-scripts')
    expect(iframe?.getAttribute('title')).toBe('Pomodoro Timer')

    const srcdoc = iframe?.getAttribute('srcdoc') ?? ''
    expect(srcdoc).toContain('<h1>Pomodoro</h1>')
    // The injected prelude is the app's theme bridge, not a bare srcdoc.
    expect(srcdoc).toContain('color-scheme:')
    expect(srcdoc).toContain('background:transparent')

    expect(container.textContent).toContain('Pomodoro Timer')
  })

  it('toggles from the live page back to the highlighted source', () => {
    const { container } = render(<HtmlFence code={HTML_DOC} language="html" source={source} streaming={false} />)

    expect(container.querySelector('iframe')).not.toBeNull()
    expect(container.querySelector('[data-testid="src"]')).toBeNull()

    const toggle = container.querySelector<HTMLButtonElement>('button[aria-pressed]')
    expect(toggle).not.toBeNull()

    fireEvent.click(toggle!)

    expect(container.querySelector('iframe')).toBeNull()
    expect(container.querySelector('[data-testid="src"]')).not.toBeNull()
    expect(toggle?.getAttribute('aria-pressed')).toBe('true')

    fireEvent.click(toggle!)

    expect(container.querySelector('iframe')).not.toBeNull()
  })

  it('registers a substantial document as an artifact without opening the rail', async () => {
    render(<HtmlFence code={HTML_DOC} language="html" source={source} streaming={false} />)

    const records = artifactsForSession('session-html-fence')
    expect(records).toHaveLength(1)
    expect(records[0]?.kind).toBe('html')
    expect($previewTabs.get()).toHaveLength(0)
  })

  it('shows the source and registers nothing while streaming', () => {
    const { container } = render(<HtmlFence code={HTML_DOC} language="html" source={source} streaming />)

    const fence = container.querySelector('[data-slot="aui_html_fence"]')
    expect(fence?.getAttribute('data-streaming')).toBe('true')
    expect(container.querySelector('[data-testid="src"]')).not.toBeNull()
    expect(container.querySelector('iframe')).toBeNull()
    expect(artifactsForSession('session-html-fence')).toHaveLength(0)
  })

  it('renders a small snippet inline without registering it', () => {
    const { container } = render(<HtmlFence code={SMALL_SNIPPET} language="html" source={source} streaming={false} />)

    expect(container.querySelector('iframe')).not.toBeNull()
    expect(artifactsForSession('session-html-fence')).toHaveLength(0)
    // Only the source toggle: no open-in-rail button without a record.
    expect(container.querySelectorAll('button')).toHaveLength(1)
  })
})
