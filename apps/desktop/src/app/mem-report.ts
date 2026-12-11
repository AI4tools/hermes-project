/**
 * Renderer memory probe (opt-in, read-only).
 *
 * The renderer is the largest single consumer in the desktop app (a long session
 * pushes it past 1 GiB while an empty window sits near 210 MiB), yet nothing inside
 * it is observable from outside: there is no debug port in a normal build. This
 * reports the three numbers that decide where to optimise — JS heap, DOM size and
 * transcript length — so a change can be judged instead of guessed.
 *
 * Enabled only when the preload exposed `memProbe` (HERMES_RENDERER_MEM_PROBE=1).
 * It sends one sample immediately and then every 60 s; it never reads app state
 * beyond `document`, never blocks and never throws.
 */

export type RendererMemSample = {
  heapUsedMiB: number | null
  heapTotalMiB: number | null
  domNodes: number
  transcriptItems: number
  route: string
  visible: boolean
}

const INTERVAL_MS = 60_000

function collect(): RendererMemSample {
  const perf = performance as Performance & {
    memory?: { usedJSHeapSize: number; totalJSHeapSize: number }
  }
  const memory = perf.memory

  return {
    heapUsedMiB: memory ? +(memory.usedJSHeapSize / 1048576).toFixed(1) : null,
    heapTotalMiB: memory ? +(memory.totalJSHeapSize / 1048576).toFixed(1) : null,
    domNodes: document.getElementsByTagName('*').length,
    transcriptItems: document.querySelectorAll('[data-transcript-item]').length,
    route: location.hash || location.pathname,
    visible: document.visibilityState === 'visible'
  }
}

/** Start reporting if the bridge exposes it; returns a stop function either way. */
export function startRendererMemProbe(): () => void {
  // The bridge type is generated from preload; use a narrow cast so the probe never
  // becomes a reason for the desktop type surface to change.
  const bridge = (window.hermesDesktop as { memProbe?: { report: (s: Record<string, unknown>) => void } } | undefined)?.memProbe
  if (!bridge) return () => {}

  const send = () => {
    try {
      bridge.report(collect() as unknown as Record<string, unknown>)
    } catch {
      // a probe must never affect the app
    }
  }

  send()
  const timer = window.setInterval(send, INTERVAL_MS)
  return () => window.clearInterval(timer)
}
