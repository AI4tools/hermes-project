'use client'

import { useStore } from '@nanostores/react'
import { type ReactNode, useEffect, useState } from 'react'

import { useSessionView } from '@/app/chat/session-view'
import { Codicon } from '@/components/ui/codicon'
import { useI18n } from '@/i18n'
import { detectArtifact } from '@/lib/artifact-detect'
import { $artifactRegistry, artifactsForSession, openArtifact, upsertArtifact } from '@/store/artifacts'

import { InlineHtmlFrame } from '../inline-preview-directive'
import { RichBoundary } from './rich-boundary'

interface HtmlFenceProps {
  code: string
  language: string
  /** The plain/highlighted source renderer to fall back to. */
  source: ReactNode
  streaming: boolean
}

/**
 * ```html fence — rendered LIVE inline in the assistant message instead of as
 * an artifact card. The frame is the same theme-bridged, sandboxed,
 * content-height renderer `::preview` uses, so a generated page (timer,
 * dashboard, widget) is immediately usable where the model put it.
 *
 * Substantial pages still register as artifacts (versioned) on completion so
 * the right rail can open them; registration alone never opens the rail. A
 * small inline button toggles back to the highlighted source, and the page
 * itself can also be re-opened from the artifact registry.
 *
 * While the fence is still streaming the source is shown instead: remounting
 * an iframe per token would flash blank and run half-written scripts.
 */
export function HtmlFence({ code, language, source, streaming }: HtmlFenceProps) {
  const { t } = useI18n()
  const view = useSessionView()
  const runtimeId = useStore(view.$runtimeId)
  const storedId = useStore(view.$storedId)
  // Subscribed so the open button appears as soon as the completion effect
  // registers the record.
  useStore($artifactRegistry)
  const [showSource, setShowSource] = useState(false)

  const sessionId = storedId || runtimeId || ''
  const trimmed = code.trim()
  const detection = detectArtifact('html', code)

  useEffect(() => {
    if (!streaming && detection && sessionId && trimmed) {
      upsertArtifact(sessionId, detection, trimmed)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- detection derives from code
  }, [detection?.kind, detection?.language, detection?.title, sessionId, streaming, trimmed])

  if (streaming) {
    return (
      <div data-slot="aui_html_fence" data-streaming="true">
        {source}
      </div>
    )
  }

  const record = artifactsForSession(sessionId).find(
    candidate => candidate.kind === 'html' && candidate.versions.some(version => version.content === trimmed)
  )

  const open = () => {
    if (!sessionId || !trimmed || !detection) {
      return
    }

    const result = upsertArtifact(sessionId, detection, trimmed)

    if (!result) {
      return
    }

    const versionIndex = result.record.versions.findIndex(version => version.content === trimmed)

    openArtifact(result.artifactId, versionIndex === -1 ? undefined : versionIndex)
  }

  return (
    <div className="my-2 w-full" data-slot="aui_html_fence">
      <div className="mb-1 flex items-center gap-1.5 text-[length:var(--conversation-tool-font-size)] text-muted-foreground">
        <Codicon name="browser" />
        <span className="min-w-0 truncate">{detection?.title || t.artifactCard.kind.html}</span>
        <span className="flex-1" />
        <button
          aria-label={showSource ? t.preview.renderedPreview : t.preview.source}
          aria-pressed={showSource}
          className="rounded-md p-0.5 hover:bg-accent hover:text-foreground"
          onClick={() => setShowSource(value => !value)}
          title={showSource ? t.preview.renderedPreview : t.preview.source}
          type="button"
        >
          <Codicon name={showSource ? 'eye' : 'code'} />
        </button>
        {record && (
          <button
            aria-label={t.artifactCard.open}
            className="rounded-md p-0.5 hover:bg-accent hover:text-foreground"
            onClick={open}
            title={t.artifactCard.open}
            type="button"
          >
            <Codicon name="link-external" />
          </button>
        )}
      </div>
      {showSource ? (
        source
      ) : (
        <RichBoundary fallback={source} resetKey={code} streaming={streaming}>
          <InlineHtmlFrame doc={code} title={detection?.title || language} initialHeight={null} />
        </RichBoundary>
      )}
    </div>
  )
}
