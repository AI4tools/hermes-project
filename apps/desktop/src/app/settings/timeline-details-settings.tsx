import { useStore } from '@nanostores/react'

import { Button } from '@/components/ui/button'
import { Codicon } from '@/components/ui/codicon'
import { Slider } from '@/components/ui/slider'
import { Switch } from '@/components/ui/switch'
import { useI18n } from '@/i18n'
import { triggerHaptic } from '@/lib/haptics'
import { cn } from '@/lib/utils'
import { $reasoningCollapsedByDefault, setReasoningCollapsedByDefault } from '@/store/reasoning-disclosure'
import {
  $timelineDetails,
  setTimelineCategoryPrefs,
  setTimelineDetailLevel,
  TIMELINE_DETAIL_LEVELS,
  type TimelineCategory
} from '@/store/timeline-details'

const CATEGORY_ORDER: readonly TimelineCategory[] = [
  'shell',
  'edit',
  'thinking',
  'subagent',
  'notices',
  'otherTools',
  'notes'
]

const LEVEL_KEYS = ['minimal', 'balanced', 'detailed', 'full'] as const

const GROUPABLE: ReadonlySet<TimelineCategory> = new Set(['shell', 'subagent', 'otherTools'])
const COLLAPSIBLE: ReadonlySet<TimelineCategory> = new Set(['shell', 'edit', 'thinking', 'otherTools'])

const CATEGORY_GRID = 'grid grid-cols-[minmax(0,1fr)_3.5rem_3.5rem] items-center gap-2'

export interface TimelineDetailsSettingsProps {
  /** DOM id placed on the Thinking row so the legacy reasoning deep link still lands on it. */
  thinkingRowId?: string
}

/**
 * Timeline details: the transcript's activity verbosity preset plus per-category
 * visibility, grouping, and collapse switches. Messages themselves always stay.
 */
export function TimelineDetailsSettings({ thinkingRowId }: TimelineDetailsSettingsProps = {}) {
  const { t } = useI18n()
  const copy = t.settings.appearance.timelineDetails
  const state = useStore($timelineDetails)
  const reasoningCollapsed = useStore($reasoningCollapsedByDefault)
  const activeLevel = Math.min(TIMELINE_DETAIL_LEVELS - 1, Math.max(0, Math.round(state.level)))
  const activeLevelKey = LEVEL_KEYS[activeLevel]

  return (
    <section className="my-3 rounded-lg border border-(--ui-stroke-tertiary) bg-(--ui-bg-quinary) p-3">
      <h3 className="text-[length:var(--conversation-text-font-size)] font-medium text-foreground">{copy.title}</h3>
      <p className="mt-1 text-[length:var(--conversation-caption-font-size)] leading-(--conversation-caption-line-height) text-(--ui-text-tertiary)">
        {copy.desc}
      </p>

      <div className="mt-3">
        <Slider
          aria-label={copy.title}
          aria-valuetext={copy.levels[activeLevelKey]}
          className="w-full"
          max={TIMELINE_DETAIL_LEVELS - 1}
          min={0}
          onChange={event => {
            triggerHaptic('selection')
            setTimelineDetailLevel(Number(event.target.value))
          }}
          step={1}
          value={activeLevel}
        />
        <div className="mt-1.5 grid grid-cols-4 gap-1 text-center text-[length:var(--conversation-caption-font-size)]">
          {LEVEL_KEYS.map((key, index) => (
            <span
              className={cn(
                index === activeLevel ? 'font-medium text-foreground' : 'text-(--ui-text-tertiary)',
                index === 0 && 'text-left',
                index === LEVEL_KEYS.length - 1 && 'text-right'
              )}
              key={key}
            >
              {copy.levels[key]}
            </span>
          ))}
        </div>
        <p
          aria-live="polite"
          className="mt-1 text-[length:var(--conversation-caption-font-size)] leading-(--conversation-caption-line-height) text-(--ui-text-tertiary)"
        >
          {copy.levelDescriptions[activeLevelKey]}
        </p>
        <p className="mt-1 text-[length:var(--conversation-caption-font-size)] leading-(--conversation-caption-line-height) text-(--ui-text-tertiary)">
          {copy.custom}
        </p>
      </div>

      <div className="mt-3 overflow-hidden rounded-lg border border-(--ui-stroke-tertiary)">
        <div
          className={cn(
            CATEGORY_GRID,
            'border-b border-(--ui-stroke-tertiary) px-3 py-2 text-[length:var(--conversation-caption-font-size)] font-medium text-(--ui-text-tertiary)'
          )}
        >
          <span />
          <span className="text-center">{copy.group}</span>
          <span className="text-center">{copy.collapse}</span>
        </div>

        {CATEGORY_ORDER.map((category, index) => {
          const label = copy.categories[category]
          const prefs = state.categories[category]
          const groupable = GROUPABLE.has(category)
          const collapsible = COLLAPSIBLE.has(category)
          const collapseChecked = category === 'thinking' ? reasoningCollapsed : prefs.collapse

          return (
            <div
              className={cn(
                CATEGORY_GRID,
                'px-3 py-2',
                index < CATEGORY_ORDER.length - 1 && 'border-b border-(--ui-stroke-tertiary)'
              )}
              data-timeline-category={category}
              id={category === 'thinking' ? thinkingRowId : undefined}
              key={category}
            >
              <div className="flex min-w-0 items-center gap-2">
                <Button
                  aria-label={`${label} · ${prefs.visible ? copy.hide : copy.show}`}
                  aria-pressed={prefs.visible}
                  className="size-6 shrink-0 text-(--ui-text-secondary) hover:text-foreground"
                  onClick={() => {
                    triggerHaptic('selection')
                    setTimelineCategoryPrefs(category, { visible: !prefs.visible })
                  }}
                  size="icon-xs"
                  type="button"
                  variant="ghost"
                >
                  <Codicon name={prefs.visible ? 'eye' : 'eye-closed'} size="0.875rem" />
                </Button>
                <span
                  className={cn(
                    'min-w-0 truncate text-[length:var(--conversation-text-font-size)]',
                    prefs.visible ? 'text-foreground' : 'text-(--ui-text-tertiary)'
                  )}
                >
                  {label}
                </span>
              </div>

              <div className="flex justify-center">
                {groupable && (
                  <Switch
                    aria-label={`${label} · ${copy.group}`}
                    checked={prefs.group}
                    onCheckedChange={checked => {
                      triggerHaptic('selection')
                      setTimelineCategoryPrefs(category, { group: checked })
                    }}
                  />
                )}
              </div>

              <div className="flex justify-center">
                {collapsible && (
                  <Switch
                    aria-label={`${label} · ${copy.collapse}`}
                    checked={collapseChecked}
                    onCheckedChange={checked => {
                      triggerHaptic('selection')

                      if (category === 'thinking') {
                        setReasoningCollapsedByDefault(checked)
                        setTimelineCategoryPrefs('thinking', { collapse: checked })
                      } else {
                        setTimelineCategoryPrefs(category, { collapse: checked })
                      }
                    }}
                  />
                )}
              </div>
            </div>
          )
        })}
      </div>
    </section>
  )
}
