import {
  MessagePrimitive,
  type ReasoningMessagePartComponent,
  type TextMessagePartProps,
  type ToolCallMessagePartProps,
  useAuiState,
  useMessagePartReasoning,
  useMessagePartText
} from '@assistant-ui/react'
import { useStore } from '@nanostores/react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { Children, type ComponentProps, type FC, type ReactNode, useEffect, useMemo, useRef, useState } from 'react'

import { useSessionView } from '@/app/chat/session-view'
import { CatalogInstallTool } from '@/components/assistant-ui/catalog-install-tool'
import { ClarifyTool } from '@/components/assistant-ui/clarify'
import { ConnectorExecution, ConnectorTool } from '@/components/assistant-ui/connector-tool'
import { MarkdownText, MarkdownTextContent } from '@/components/assistant-ui/markdown-text'
import { McpSetupTool } from '@/components/assistant-ui/mcp-setup-tool'
import { SetupBeatTool } from '@/components/assistant-ui/setup-beat/setup-beat-tool'
import { summarizeActivityCounts } from '@/components/assistant-ui/tool/run-summary'
import { FadeText } from '@/components/ui/fade-text'
import { setThemeCall } from '@/components/assistant-ui/theme-picker/args'
import { ThemeTool } from '@/components/assistant-ui/theme-picker/theme-tool'
import { AgentDeliveryNotice, deliveryTargetFromCommand } from '@/components/assistant-ui/thread/agent-delivery'
import { TimelineTimestamp } from '@/components/assistant-ui/thread/timeline-timestamp'
import { DelegateTool } from '@/components/assistant-ui/tool/delegate'
import { ToolFallback, ToolGroupSlot, ToolPairPane } from '@/components/assistant-ui/tool/fallback'
import { parseMaybeObject, toolCallFailed } from '@/components/assistant-ui/tool/fallback-model'
import { formatElapsed, useElapsedSeconds, useMeasuredDuration } from '@/components/chat/activity-timer'
import { ActivityTimerText } from '@/components/chat/activity-timer-text'
import { GeneratedImage } from '@/components/chat/generated-image-result'
import { SCAFFOLD_LABEL_CLASS, SCAFFOLD_META_CLASS, ScaffoldRow } from '@/components/chat/scaffold-row'
import { useI18n } from '@/i18n'
import { mcpTargets, toolLabels } from '@/lib/connector-tools'
import { generatedImageFromResult } from '@/lib/generated-images'
import { hasReadableReasoning, reasoningDisplayText } from '@/lib/reasoning-blocks'
import { isTodoToolName } from '@/lib/todos'
import { type CardToolName, isCardTool, isCardToolName } from '@/lib/tool-render-class'
import { useEnterAnimation } from '@/lib/use-enter-animation'
import { cn } from '@/lib/utils'
import { onboardingChatStore } from '@/store/onboarding-session'
import { $reasoningCollapsedByDefault, $showReasoning } from '@/store/reasoning-disclosure'
import { useForcedTextDirection } from '@/store/text-direction'
import { $timelineDetails, timelineToolCategory } from '@/store/timeline-details'
import { $showToolActivity } from '@/store/tool-activity'
import { $transcriptOpen, setTranscriptOpen } from '@/store/transcript-disclosure'

type TimelineToolCallProps = ToolCallMessagePartProps & { completedAt?: number; timestamp?: number }

// A call sealed without a result (turn stopped, completion event lost) is
// neither pending nor successful; only the generic row can say so.
const settledWithoutResult = ({ completedAt, result }: TimelineToolCallProps): boolean =>
  result === undefined && completedAt !== undefined

const ImageGenerateTool: FC<TimelineToolCallProps> = props => {
  const { args, completedAt, result, timestamp } = props
  const aspectRatio = typeof args?.aspect_ratio === 'string' ? args.aspect_ratio : undefined

  // The image card owns successful generations. Failed or malformed results
  // still need the normal tool row: it extracts the error text and gives the
  // user an honest, expandable failure rather than silently dropping the call.
  if (settledWithoutResult(props) || (result !== undefined && !generatedImageFromResult(result))) {
    return <ToolFallback {...props} />
  }

  return (
    <div className="mt-1.5">
      <TimelineTimestamp className="mb-0.5 block" completedAt={completedAt} timestamp={timestamp} />
      <GeneratedImage aspectRatio={aspectRatio} result={result} />
    </div>
  )
}

const DelegateToolPart: FC<TimelineToolCallProps> = props => {
  // A call that failed outright dispatched nothing — there are no children to
  // list, only an error. The generic row extracts and expands it properly.
  //
  // The gateway carries that failure inside `result` (a rejected batch answers
  // `{"error": ...}`, never the top-level error that sets isError), so the body
  // has to be read too. Without it a rejected batch still listed one row per
  // goal it was handed — rows a sibling retry's live children then matched by
  // goal text, so the same subagents painted twice.
  if (toolCallFailed(props) || settledWithoutResult(props)) {
    return <ToolFallback {...props} />
  }

  return (
    <>
      <TimelineTimestamp className="mb-0.5 block" completedAt={props.completedAt} timestamp={props.timestamp} />
      <DelegateTool args={props.args} result={props.result} toolCallId={props.toolCallId} />
    </>
  )
}

const ClarifyToolPart: FC<TimelineToolCallProps> = props => {
  // Stopped on this question, never answered: history. ClarifyTool reads
  // the session's live clarify request, so a later turn's question would
  // otherwise paint onto this row as a second live card.
  if (settledWithoutResult(props)) {
    return <ToolFallback {...props} />
  }

  return (
    <>
      <TimelineTimestamp className="mb-0.5 block" completedAt={props.completedAt} timestamp={props.timestamp} />
      <ClarifyTool {...props} />
    </>
  )
}

const ThemeToolPart: FC<TimelineToolCallProps> = props => {
  if (settledWithoutResult(props)) {
    return <ToolFallback {...props} />
  }

  return (
    <>
      <TimelineTimestamp className="mb-0.5 block" completedAt={props.completedAt} timestamp={props.timestamp} />
      <ThemeTool {...props} />
    </>
  )
}

const SetupBeatToolPart: FC<TimelineToolCallProps> = props => {
  if (settledWithoutResult(props)) {
    return <ToolFallback {...props} />
  }

  return <SetupBeatTool {...props} />
}

const ConnectionsToolPart: FC<TimelineToolCallProps> = props =>
  mcpTargets(props.toolName, props.args).length > 0 ? <McpSetupTool {...props} /> : <ConnectorTool {...props} />

const TOOL_CARDS: Record<CardToolName, FC<TimelineToolCallProps>> = {
  clarify: ClarifyToolPart,
  delegate_task: DelegateToolPart,
  image_generate: ImageGenerateTool,
  manage_catalog: CatalogInstallTool,
  manage_connections: ConnectionsToolPart,
  set_theme: ThemeToolPart,
  setup_beat: SetupBeatToolPart
}

// A failure the user still has to see. The gateway's tool.complete carries the
// failure inside `result`, never as the top-level error that sets isError, so
// this reads the body like the run summary does. A non-zero exit_code counts
// too, matching the gateway's _tool_result_needs_user, which forwards terminal
// {output, exit_code: 1, error: null} even with display.tool_progress off.
const failedCallNeedsUser = (part: TimelineToolCallProps): boolean => {
  const exitCode = parseMaybeObject(part.result).exit_code

  return toolCallFailed(part) || (typeof exitCode === 'number' && exitCode !== 0)
}

const ChainToolFallback: FC<TimelineToolCallProps> = props => {
  const showToolActivity = useStore($showToolActivity)
  const timelineDetails = useStore($timelineDetails)
  const { categories } = timelineDetails

  // todo parts are hoisted to a dedicated panel above the message content.
  if (isTodoToolName(props.toolName)) {
    return null
  }

  // An inter-agent delivery run through the terminal tool renders as the
  // compact "Messaged X" / "Message from X" notices, not a transcript row
  // (Grok-bots parity; the receiving side already renders notices via
  // AGENT_MESSAGE_RE). Non-delivery terminal calls fall through unchanged.
  if (props.toolName === 'terminal' && !props.isError && !settledWithoutResult(props)) {
    const command = typeof props.args?.command === 'string' ? props.args.command : ''

    if (deliveryTargetFromCommand(command)) {
      return categories.notes.visible && categories.shell.visible ? <AgentDeliveryNotice {...props} /> : null
    }
  }

  // A reaction's UI is the emoji landing on the bubble (message.reaction
  // event) — a "React To Message" tool block next to it would be the agent
  // narrating its own tapback. Failures still render so they're debuggable.
  if (props.toolName === 'react_to_message' && !props.isError) {
    return null
  }

  if (isCardToolName(props.toolName)) {
    if (props.toolName === 'delegate_task' && !categories.subagent.visible) {
      return null
    }

    const ToolCard = TOOL_CARDS[props.toolName]

    return <ToolCard {...props} />
  }

  // Category visibility applies to every non-card tool row, including failed
  // calls: hiding a category is an explicit user choice.
  if (!categories[timelineToolCategory(props.toolName)].visible) {
    return null
  }

  // A reloaded transcript holds the model's own call: set_theme reached through the tool_call bridge.
  if (setThemeCall(props.toolName, props.args)) {
    return <ThemeToolPart {...props} />
  }

  if (toolLabels(props.args).length > 0) {
    return <ConnectorExecution {...props} />
  }

  // The tool feed (reads, searches, commands) follows display.tool_progress,
  // never show_reasoning. Cards, approvals, and failed calls the user must act
  // on remain regardless.
  if (!showToolActivity && !failedCallNeedsUser(props) && !isCardTool(props.toolName)) {
    return null
  }

  return <ToolFallback {...props} />
}

// Match the compact terminal/log viewers rather than the full thread's slack.
const PREVIEW_RELOCK_THRESHOLD_PX = 24

type TimelineTextPartProps = TextMessagePartProps & { completedAt?: number; timestamp?: number }

const TimelineMarkdownText: FC<TimelineTextPartProps> = ({ completedAt, timestamp }) => {
  const { text } = useMessagePartText()

  // assistant-ui adds an empty continuation after a tool starts. It is not
  // prose yet and must not create paragraph spacing above pending approvals.
  if (!text.trim()) {
    return null
  }

  return (
    <>
      <TimelineTimestamp className="mb-0.5 block" completedAt={completedAt} timestamp={timestamp} />
      <MarkdownText />
    </>
  )
}

const ThinkingDisclosure: FC<{
  children: ReactNode
  completedAt?: number
  messageRunning?: boolean
  pair?: boolean
  pending?: boolean
  timestamp?: number
  // Required: the block's duration is remembered against this key, so a
  // component that mounts after the block finished can still report it.
  timerKey: string
}> = ({ children, completedAt, messageRunning = false, pair = false, pending = false, timestamp, timerKey }) => {
  const { t } = useI18n()
  const sessionId = useStore(useSessionView().$runtimeId)
  const onboardingChat = useStore(useMemo(() => onboardingChatStore(sessionId), [sessionId]))
  // The first-run chat rests reasoning collapsed: its cards and short replies carry the run.
  const reasoningCollapsedByDefault = useStore($reasoningCollapsedByDefault) || onboardingChat
  // `undefined` = no explicit user toggle yet. Reasoning rests collapsed until
  // the user opens it; the live-preview branch below only runs when the user
  // has explicitly turned the collapsed-by-default preference off. The toggle
  // is persisted per block (timerKey) so it survives remounts and restarts.
  const userOpen = useStore($transcriptOpen(timerKey))
  const elapsed = useElapsedSeconds(pending, timerKey)
  const thoughtFor = useMeasuredDuration(pending, timerKey)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const contentRef = useRef<HTMLDivElement | null>(null)
  const enterRef = useEnterAnimation(messageRunning, timerKey)
  const reduced = useReducedMotion()
  // A live preview that later settles must not unmount its body — that is the
  // "turn settled and everything jumped" shift. Latch that we showed one so
  // the clip stays. Groups that mount already complete (earlier thoughts in
  // a still-running turn) never latch, so they stay collapsed.
  const [sawLivePreview, setSawLivePreview] = useState(false)

  // Not while collapsed: a block that never showed a preview must not open when the preference lifts.
  if (pending && !sawLivePreview && !reasoningCollapsedByDefault) {
    setSawLivePreview(true)
  }

  // The collapsed-by-default preference outranks the latch: it opts out of
  // live previews entirely, so there is nothing to hold open.
  const showPreview = !reasoningCollapsedByDefault && (pending || sawLivePreview)
  const open = userOpen ?? showPreview
  const isPreview = userOpen === undefined && showPreview

  // Three ways a finished block can report itself. With a measured duration it
  // says so, unless the timer's whole seconds round it to "0s" — accurate and
  // useless — in which case it just says it was quick. With no duration at all
  // it still has to read as finished; a turn that ended must not go on saying
  // "Thinking".
  let thoughtLabel = t.assistant.thread.thinking

  if (pair) {
    // The paired header is a terse two-up entry: settled says what it was,
    // pending says what it is. The standalone block keeps the duration label.
    if (!pending) {
      thoughtLabel = t.assistant.thread.thought
    }
  } else if (!pending) {
    if (thoughtFor === null) {
      thoughtLabel = t.assistant.thread.thought
    } else if (thoughtFor < 1) {
      thoughtLabel = t.assistant.thread.thoughtBriefly
    } else {
      thoughtLabel = t.assistant.thread.thoughtFor(formatElapsed(thoughtFor))
    }
  }

  // Follow new tokens until the user scrolls up to read earlier reasoning.
  useEffect(() => {
    if (!isPreview) {
      return
    }

    const el = scrollRef.current
    const content = contentRef.current

    if (!el || !content) {
      return
    }

    // Height-gated: the observer also fires when the container's WIDTH changes
    // (sidebar sash drag resizes every message), and pinning there forces a
    // scrollHeight read+write per preview per frame. Only actual content
    // growth needs the pin; the height rides the RO entry, reflow-free.
    let lastHeight = -1
    let following = true

    const trackScroll = () => {
      following = el.scrollHeight - el.scrollTop - el.clientHeight < PREVIEW_RELOCK_THRESHOLD_PX
    }

    const pin = (entries: readonly ResizeObserverEntry[]) => {
      const height = entries[entries.length - 1]?.borderBoxSize?.[0]?.blockSize ?? -1
      const grew = height < 0 || height > lastHeight
      lastHeight = height

      if (grew && following) {
        el.scrollTop = el.scrollHeight
      }
    }

    // No sync pin(): the observer's guaranteed initial delivery runs it with
    // layout already clean (still before paint), avoiding a forced reflow.
    const observer = new ResizeObserver(pin)
    observer.observe(content)
    el.addEventListener('scroll', trackScroll, { passive: true })

    return () => {
      observer.disconnect()
      el.removeEventListener('scroll', trackScroll)
    }
    // Re-run when the disclosure toggles so the observer attaches to the new
    // DOM after expand/collapse (refs are conditionally rendered on `open`).
  }, [isPreview, open])

  const header = (
    <ScaffoldRow
      onToggle={() => setTranscriptOpen(timerKey, !open)}
      open={open}
      trailing={
        <span className="flex shrink-0 items-center gap-1.5">
          <TimelineTimestamp className={SCAFFOLD_META_CLASS} completedAt={completedAt} timestamp={timestamp} />
          {pending && <ActivityTimerText className={SCAFFOLD_META_CLASS} seconds={elapsed} />}
        </span>
      }
    >
      <span className={cn(SCAFFOLD_LABEL_CLASS, pending && 'shimmer')}>{thoughtLabel}</span>
    </ScaffoldRow>
  )

  return (
    <div
      className={
        pair
          ? 'contents'
          : 'text-[length:var(--conversation-tool-font-size)] text-(--ui-text-tertiary)'
      }
      data-conversation-scaffold={pair ? undefined : ''}
      data-pair-pane={pair ? 'reasoning' : undefined}
      data-slot="aui_thinking-disclosure"
      ref={pair ? undefined : enterRef}
    >
      {pair ? (
        <div className="min-w-0" data-conversation-scaffold="" data-pair-header="" ref={enterRef}>
          {header}
        </div>
      ) : (
        header
      )}
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            animate={{ height: 'auto', opacity: 1 }}
            className={cn(
              // Body sits flush with the "Thinking" header — no left indent —
              // and inherits the disclosure-level opacity fade defined in
              // styles.css (~0.67 at rest, 1 on hover/focus). overflow-auto so
              // the max-h-40 preview is a real scroller, not a clip.
              // Even a body that fits must hand vertical input to the thread.
              'mt-0.5 w-full min-w-0 max-w-full overflow-auto overscroll-x-contain overscroll-y-auto wrap-anywhere pb-1',
              isPreview && 'max-h-40'
            )}
            data-conversation-scaffold={pair ? '' : undefined}
            data-pair-body={pair ? 'reasoning' : undefined}
            data-slot="aui_thinking-body"
            exit={{ height: 0, opacity: 0 }}
            initial={{ height: 0, opacity: 0 }}
            key="thinking-body"
            ref={scrollRef}
            style={{ overflow: open ? undefined : 'hidden' }}
            transition={{ duration: reduced ? 0 : 0.22, ease: [0.16, 1, 0.3, 1] }}
          >
            <div ref={contentRef}>{children}</div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

// Self-gate "Thinking…" on this message's own reasoning parts. Reading
// `thread.isRunning` directly would flicker shimmer/timer on every old
// assistant whenever the external-store runtime clears+reimports its
// repository (one ref-identity bump per streaming delta).
//
// Shared by the standalone group and the side-by-side pair so both decide
// visibility and pending state identically: a reasoning range with no readable
// text renders no Thinking header anywhere.
function useReasoningGroup(startIndex: number, endIndex: number) {
  const showReasoningPref = useStore($showReasoning)
  const timelineDetails = useStore($timelineDetails)
  const thinking = timelineDetails.categories.thinking
  const showReasoning = showReasoningPref && thinking.visible
  const messageId = useAuiState(s => s.message.id)
  const messageRunning = useAuiState(s => s.message.status?.type === 'running')

  const pending = useAuiState(
    s =>
      s.thread.isRunning &&
      s.message.status?.type === 'running' &&
      s.message.parts
        .slice(Math.max(0, startIndex), endIndex + 1)
        .some(p => p?.type === 'reasoning' && p.status?.type !== 'complete')
  )

  // A reasoning group with no readable text is pure noise — drop the whole
  // "Thinking" disclosure rather than leave an empty header eating a row. This
  // applies live too: encrypted/spinner-coerced reasoning (Opus reasoning max)
  // never carries visible text, and the bottom-of-thread loader already signals
  // "thinking", so an empty header is never wanted. Real reasoning surfaces the
  // instant its first token lands. Readable is what the body renders: a part
  // holding only reasoning wrapper tags or zero-width characters would expand
  // to nothing.
  const hasContent = useAuiState(s =>
    s.message.parts
      .slice(Math.max(0, startIndex), endIndex + 1)
      .some(p => p?.type === 'reasoning' && typeof p.text === 'string' && hasReadableReasoning(p.text))
  )

  const timestamp = useAuiState(s =>
    s.message.parts.slice(Math.max(0, startIndex), endIndex + 1).reduce<number | undefined>((earliest, part) => {
      const value = part.type === 'reasoning' ? (part as { timestamp?: number }).timestamp : undefined

      return value === undefined ? earliest : earliest === undefined ? value : Math.min(earliest, value)
    }, undefined)
  )

  const completedAt = useAuiState(s =>
    s.message.parts.slice(Math.max(0, startIndex), endIndex + 1).reduce<number | undefined>((latest, part) => {
      const value = part.type === 'reasoning' ? (part as { completedAt?: number }).completedAt : undefined

      return value === undefined ? latest : latest === undefined ? value : Math.max(latest, value)
    }, undefined)
  )

  return {
    completedAt,
    hasContent,
    messageId,
    messageRunning,
    pending,
    showReasoning,
    thinking,
    timestamp
  }
}

const ReasoningAccordionGroup: FC<{ children?: ReactNode; endIndex: number; startIndex: number }> = ({
  children,
  endIndex,
  startIndex
}) => {
  const { completedAt, hasContent, messageId, messageRunning, pending, showReasoning, thinking, timestamp } =
    useReasoningGroup(startIndex, endIndex)

  if (!hasContent || !showReasoning) {
    return null
  }

  if (!thinking.group) {
    return (
      <>
        {Children.toArray(children).map((child, index) => (
          <ThinkingDisclosure
            completedAt={completedAt}
            key={index}
            messageRunning={messageRunning}
            pending={pending}
            timerKey={`reasoning:${messageId}:${startIndex}:${index}`}
            timestamp={timestamp}
          >
            {child}
          </ThinkingDisclosure>
        ))}
      </>
    )
  }

  return (
    // Keyed per block, not per message: the timer registry hands every caller
    // of a key the same origin, so a turn that thinks three separate times used
    // to measure the second and third blocks from the first one's start and
    // report the running total as each block's duration.
    <ThinkingDisclosure
      completedAt={completedAt}
      messageRunning={messageRunning}
      pending={pending}
      timerKey={`reasoning:${messageId}:${startIndex}`}
      timestamp={timestamp}
    >
      {children}
    </ThinkingDisclosure>
  )
}

const ReasoningToolPair: FC<{
  reasonEnd: number
  reasonStart: number
  reasoningChildren: ReactNode
  toolChildren: ReactNode
  toolEnd: number
  toolStart: number
}> = ({ reasonEnd, reasonStart, reasoningChildren, toolChildren, toolEnd, toolStart }) => {
  const { completedAt, hasContent, messageId, messageRunning, pending, showReasoning, timestamp } =
    useReasoningGroup(reasonStart, reasonEnd)
  const showToolActivity = useStore($showToolActivity)

  // Hidden/unreadable reasoning or a silenced tool feed means there is nothing
  // to pair: fall back to the standalone components so preferences keep their
  // existing behaviour (no empty Thinking header, no tool chrome when off).
  if (!hasContent || !showReasoning || !showToolActivity) {
    return (
      <>
        <ReasoningAccordionGroup endIndex={reasonEnd} startIndex={reasonStart}>
          {reasoningChildren}
        </ReasoningAccordionGroup>
        <ToolGroupSlot endIndex={toolEnd} startIndex={toolStart}>
          {toolChildren}
        </ToolGroupSlot>
      </>
    )
  }

  return (
    <div className="reasoning-tool-pair" data-slot="aui_reasoning-tool-pair">
      <div className="reasoning-tool-pair__grid">
        <ThinkingDisclosure
          completedAt={completedAt}
          messageRunning={messageRunning}
          pair
          pending={pending}
          timerKey={`reasoning:${messageId}:${reasonStart}`}
          timestamp={timestamp}
        >
          {reasoningChildren}
        </ThinkingDisclosure>
        <span aria-hidden="true" className="reasoning-tool-pair__arrow">
          →
        </span>
        <ToolPairPane endIndex={toolEnd} startIndex={toolStart}>
          {toolChildren}
        </ToolPairPane>
      </div>
    </div>
  )
}

type ChainUnit = { end: number; kind: 'reasoning' | 'tool'; start: number }

// Partition a scoped signature (part type, plus toolCallId for tool calls)
// into contiguous reasoning and tool units. Consecutive parts of the same kind
// stay one unit; a reasoning unit followed immediately by a tool unit pairs.
function splitChainUnits(signature: string, offset: number): ChainUnit[] {
  const segments = signature.split('\u0000')
  const units: ChainUnit[] = []

  segments.forEach((segment, index) => {
    if (!segment) {
      return
    }

    const kind: ChainUnit['kind'] = segment.startsWith('tool-call:') ? 'tool' : 'reasoning'
    const position = offset + index
    const last = units.at(-1)

    if (last && last.kind === kind) {
      last.end = position
    } else {
      units.push({ end: position, kind, start: position })
    }
  })

  return units
}

// Rebuild a range's leaf children from the scoped signature. Tool leaves key
// off their toolCallId so a settled run rehydrated under different indices
// still matches its live row; everything else keys by index.
function chainLeaves(signature: string, offset: number): ReactNode[] {
  const segments = signature.split('\u0000')

  return segments.flatMap((segment, index) => {
    if (!segment) {
      return []
    }

    const position = offset + index
    const toolCallId = segment.startsWith('tool-call:') ? segment.slice('tool-call:'.length) : ''
    const key = toolCallId ? `tool-call:${toolCallId}` : `${segment}:${position}`

    return [
      <MessagePrimitive.PartByIndex
        components={MESSAGE_PARTS_COMPONENTS}
        index={position}
        key={key}
      />
    ]
  })
}

const ActivityFold: FC<{
  analysisCount: number
  children: ReactNode
  commandCount: number
  editCount: number
  live: boolean
  messageId: string
  searchCount: number
  startIndex: number
  thoughtCount: number
}> = ({
  analysisCount,
  children,
  commandCount,
  editCount,
  live,
  messageId,
  searchCount,
  startIndex,
  thoughtCount
}) => {
  const { t } = useI18n()
  const timerKey = `activity:${messageId}:${startIndex}`
  const userOpen = useStore($transcriptOpen(timerKey))
  // Default collapsed: the outer fold summarizes a long chain; its inner
  // pairs/standalones only mount when the user opens it.
  const open = userOpen ?? false
  const enterRef = useEnterAnimation(live, timerKey)
  const reduced = useReducedMotion()
  const summary = t.assistant.thread.activitySummary(
    thoughtCount,
    commandCount,
    analysisCount,
    editCount,
    searchCount
  )

  return (
    <div
      className="text-[length:var(--conversation-tool-font-size)] text-(--ui-text-tertiary)"
      data-slot="aui_activity-fold"
      ref={enterRef}
    >
      <div data-conversation-scaffold="" data-activity-summary="" title={summary}>
        <ScaffoldRow onToggle={() => setTranscriptOpen(timerKey, !open)} open={open}>
          <FadeText className={cn(SCAFFOLD_LABEL_CLASS, 'truncate')}>
            {live ? <span className="shimmer">{summary}</span> : summary}
          </FadeText>
        </ScaffoldRow>
      </div>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            animate={{ height: 'auto', opacity: 1 }}
            className="mt-0.5 grid min-w-0 max-w-full gap-(--scaffold-block-gap)"
            data-slot="aui_activity-body"
            exit={{ height: 0, opacity: 0 }}
            initial={{ height: 0, opacity: 0 }}
            key="activity-body"
            transition={{ duration: reduced ? 0 : 0.22, ease: [0.16, 1, 0.3, 1] }}
          >
            {children}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

// One consecutive reasoning/tool-call range. Splits into adjacent units and
// renders each reasoning unit paired with the tool unit that immediately
// follows it; a reasoning- or tool-only unit stays standalone.
const ReasoningToolChain: FC<{ endIndex: number; startIndex: number }> = ({ endIndex, startIndex }) => {
  const signature = useAuiState(s =>
    s.message.parts
      .slice(Math.max(0, startIndex), endIndex + 1)
      .map(part => {
        if (part.type !== 'tool-call') {
          return part.type
        }

        const toolCallId = (part as { toolCallId?: string }).toolCallId ?? ''

        return `tool-call:${toolCallId}`
      })
      .join('\u0000')
  )

  const units = useMemo(() => splitChainUnits(signature, startIndex), [signature, startIndex])
  const leaves = useMemo(() => chainLeaves(signature, startIndex), [signature, startIndex])

  const messageId = useAuiState(s => s.message.id)
  const toolNamesSignature = useAuiState(s =>
    s.message.parts
      .slice(Math.max(0, startIndex), endIndex + 1)
      .map(p => (p.type === 'tool-call' ? ((p as { toolName?: string }).toolName ?? '') : ''))
      .join('\u0000')
  )
  const live = useAuiState(
    s =>
      s.thread.isRunning &&
      s.message.status?.type === 'running' &&
      s.message.parts
        .slice(Math.max(0, startIndex), endIndex + 1)
        .some(p => {
          const status = (p as { status?: { type?: string } })?.status?.type

          return status === 'running' || status === 'streaming'
        })
  )
  const showReasoningPref = useStore($showReasoning)
  const timelineDetails = useStore($timelineDetails)
  const showToolActivity = useStore($showToolActivity)
  const outerFoldEnabled = showReasoningPref && timelineDetails.categories.thinking.visible && showToolActivity
  const counts = useMemo(
    () => summarizeActivityCounts(toolNamesSignature.split('\u0000').filter(Boolean)),
    [toolNamesSignature]
  )

  if (!signature || units.length === 0) {
    return null
  }

  const nodes: ReactNode[] = []

  const sliceLeaves = (unit: ChainUnit): ReactNode[] =>
    leaves.slice(unit.start - startIndex, unit.end - startIndex + 1)

  for (let i = 0; i < units.length; i++) {
    const unit = units[i]

    if (unit.kind === 'reasoning') {
      const reasoningLeaves = sliceLeaves(unit)
      const next = units[i + 1]

      if (next && next.kind === 'tool') {
        nodes.push(
          <ReasoningToolPair
            key={`pair:${unit.start}`}
            reasonEnd={unit.end}
            reasonStart={unit.start}
            reasoningChildren={reasoningLeaves}
            toolChildren={sliceLeaves(next)}
            toolEnd={next.end}
            toolStart={next.start}
          />
        )
        i++
        continue
      }

      nodes.push(
        <ReasoningAccordionGroup endIndex={unit.end} key={`reasoning:${unit.start}`} startIndex={unit.start}>
          {reasoningLeaves}
        </ReasoningAccordionGroup>
      )
      continue
    }

    nodes.push(
      <ToolGroupSlot endIndex={unit.end} key={`tool:${unit.start}`} startIndex={unit.start}>
        {sliceLeaves(unit)}
      </ToolGroupSlot>
    )
  }

  if (outerFoldEnabled && nodes.length >= 2) {
    const thoughtCount = units.filter(unit => unit.kind === 'reasoning').length

    return (
      <ActivityFold
        analysisCount={counts.analyses}
        commandCount={counts.commands}
        editCount={counts.edits}
        live={live}
        messageId={messageId}
        searchCount={counts.searches}
        startIndex={startIndex}
        thoughtCount={thoughtCount}
      >
        {nodes}
      </ActivityFold>
    )
  }

  return <>{nodes}</>
}

// Renders the message's parts while grouping adjacent reasoning/tool-call
// ranges into side-by-side pairs. Subscribes only to the part-type signature,
// so per-token text deltas neither recompute the grouping nor re-render leaves
// (each leaf is still a `MessagePrimitive.PartByIndex` over the module-level
// component registry).
export const TimelineMessageParts: FC = () => {
  const typeSignature = useAuiState(s => s.message.parts.map(part => part.type).join('\u0000'))

  const nodes = useMemo(() => {
    if (!typeSignature) {
      return null
    }

    const types = typeSignature.split('\u0000')
    const rendered: ReactNode[] = []
    let index = 0

    while (index < types.length) {
      const type = types[index]

      if (type === 'reasoning' || type === 'tool-call') {
        let end = index

        while (end + 1 < types.length && (types[end + 1] === 'reasoning' || types[end + 1] === 'tool-call')) {
          end++
        }

        rendered.push(<ReasoningToolChain endIndex={end} key={`chain:${index}`} startIndex={index} />)
        index = end + 1
        continue
      }

      rendered.push(
        <MessagePrimitive.PartByIndex
          components={MESSAGE_PARTS_COMPONENTS}
          index={index}
          key={`part:${index}`}
        />
      )
      index++
    }

    return rendered
  }, [typeSignature])

  if (!typeSignature) {
    return null
  }

  return <>{nodes}</>
}

// Read the part from context, same contract as MarkdownText's
// useMessagePartText — the reasoning-only smoothing wrapper (removed) stalled
// the char-reveal at empty, blanking the widget.
const ReasoningTextPart: ReasoningMessagePartComponent = () => {
  const { status, text } = useMessagePartReasoning()
  const messageRunning = useAuiState(s => s.message.status?.type === 'running')

  // The group above already hides grouped parts; this covers a Reasoning part
  // rendered without a ReasoningGroup wrapper (assistant-ui drops the group
  // when a ChainOfThought component is registered).
  const showReasoningPref = useStore($showReasoning)
  const timelineDetails = useStore($timelineDetails)
  const textDirection = useForcedTextDirection()

  if (!showReasoningPref || !timelineDetails.categories.thinking.visible) {
    return null
  }

  return (
    <MarkdownTextContent
      containerClassName="text-xs leading-snug text-muted-foreground/85"
      containerProps={{ 'data-slot': 'aui_reasoning-text' } as ComponentProps<'div'>}
      isRunning={status.type === 'running' || messageRunning}
      scratchpad
      text={reasoningDisplayText(text)}
      textDirection={textDirection}
    />
  )
}

// Module-level constant so the `components` prop on `MessagePrimitive.Parts`
// has a stable identity across renders. Without this every AssistantMessage
// render would create a fresh `components` object, invalidating the memo on
// `MessagePrimitivePartByIndex` and forcing every tool/reasoning child to
// re-render on every streaming delta. Memo invalidation alone doesn't
// remount, but combined with the previous ToolFallback group-swap it was a
// big chunk of the per-delta work.
export const MESSAGE_PARTS_COMPONENTS = {
  Reasoning: ReasoningTextPart,
  ReasoningGroup: ReasoningAccordionGroup,
  Text: TimelineMarkdownText,
  ToolGroup: ToolGroupSlot,
  tools: { Fallback: ChainToolFallback }
} as const
