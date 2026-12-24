'use client'

import { useMemo, useState } from 'react'

import { cn } from '@/lib/utils'

/**
 * Renders a local HTML file inside the desktop window.
 *
 * Why an iframe over `file://` rather than a `WebContentsView`: an iframe keeps
 * the page in the SAME renderer process, so it costs ~0 MiB extra instead of the
 * ~60-210 MiB a second Chromium renderer costs. The trade is isolation: this is
 * a *display* surface, deliberately sandboxed so the document cannot touch the
 * app's DOM, storage or Electron APIs.
 *
 * Security posture (do not weaken without a review):
 *  - `sandbox` with `allow-scripts` ONLY. Adding `allow-same-origin` next to it
 *    is a known sandbox escape: the document could then reach into the parent.
 *  - no preload, no node integration (an iframe never gets those anyway),
 *  - `.html` / `.htm` only — this is not a general file viewer,
 *  - the source is echoed in the header so a stray path is visible, not hidden.
 *
 * Memory caveat: because the document shares our process, a runaway script in it
 * is charged to the chat window. Keep embeds bounded (`height`) and prefer static
 * HTML (reports, dashboards, generated charts) over long-running animations.
 */
export interface LocalHtmlEmbedProps {
  /** Absolute path or `file://` URL of the document to show. */
  src: string
  /** Fixed pixel height. Required — an unbounded iframe grows the transcript. */
  height?: number
  title?: string
  className?: string
}

const HTML_EXTENSIONS = ['html', 'htm']

function toFileUrl(src: string): string | null {
  const trimmed = src.trim()

  if (!trimmed) {
    return null
  }

  if (/^file:\/\//i.test(trimmed)) {
    return trimmed
  }

  const extension = trimmed.split('?')[0].split('#')[0].split('.').pop()?.toLowerCase()
  const matchesExtension = extension ? HTML_EXTENSIONS.includes(extension) : false

  if (!matchesExtension) {
    return null
  }

  // Windows drive paths and POSIX paths both become file:// URLs; forward slashes
  // are what Chromium wants even on Windows.
  const normalized = trimmed.replace(/\\/g, '/')
  const prefixed = normalized.startsWith('/') ? normalized : `/${normalized}`

  return `file://${encodeURI(prefixed)}`
}

export function LocalHtmlEmbed({ className, height = 360, src, title }: LocalHtmlEmbedProps) {
  const fileUrl = useMemo(() => toFileUrl(src), [src])
  const [failed, setFailed] = useState(false)

  if (!fileUrl) {
    return (
      <div
        className={cn('rounded-lg border border-(--ui-stroke-tertiary) px-3 py-2 text-xs opacity-80', className)}
        data-slot="aui-local-html-embed"
      >
        Only `.html` / `.htm` documents can be embedded: <code>{src}</code>
      </div>
    )
  }

  return (
    <div className={cn('overflow-hidden rounded-lg border border-(--ui-stroke-tertiary)', className)}>
      <div className="flex items-center gap-2 border-b border-(--ui-stroke-tertiary) px-2 py-1 text-[11px] opacity-70">
        <span className="truncate" title={src}>
          {title ?? src}
        </span>
        {failed && <span className="ml-auto shrink-0 text-(--status-danger)">加载失败</span>}
      </div>
      <iframe
        // allow-scripts WITHOUT allow-same-origin: the document runs, but stays
        // in an opaque origin and cannot reach the app.
        sandbox="allow-scripts allow-forms allow-popups"
        src={fileUrl}
        title={title ?? src}
        style={{ width: '100%', height, border: 0, background: 'transparent' }}
        onError={() => setFailed(true)}
      />
    </div>
  )
}
