/**
 * Display-only capping for raw tool payloads.
 *
 * A single multi-megabyte tool result (a build log, a minified bundle dump) is
 * cheap in the store but expensive in the DOM: every character becomes text
 * nodes and layout boxes that stay alive for as long as the row is mounted.
 * Capping the *rendered* copy keeps the model's context untouched — the full
 * text is still what the agent saw and what the session stores; only the inline
 * dump is shortened, with the hidden length stated so nothing looks truncated
 * by accident.
 */
export const DISPLAY_LIMIT_CHARS = 64_000

export interface DisplayLimitResult {
  /** Text that may safely go into the DOM. */
  text: string
  /** Characters hidden from the DOM copy (0 when the text fits). */
  hiddenChars: number
}

export function capDisplayText(text: string, limit: number = DISPLAY_LIMIT_CHARS): DisplayLimitResult {
  if (!text || limit <= 0 || text.length <= limit) {
    return { text: text ?? '', hiddenChars: 0 }
  }

  // Prefer a newline boundary so the visible part ends on a whole line.
  const slice = text.slice(0, limit)
  const newline = String.fromCharCode(10)
  const lastBreak = slice.lastIndexOf(newline)
  const cut = lastBreak > limit * 0.5 ? lastBreak + 1 : limit

  return { text: text.slice(0, cut), hiddenChars: text.length - cut }
}

export function displayLimitNote(hiddenChars: number): string {
  return hiddenChars > 0 ? `… ${hiddenChars.toLocaleString()} more characters not shown inline` : ''
}
