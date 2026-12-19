import { describe, expect, it } from 'vitest'

import { capDisplayText, DISPLAY_LIMIT_CHARS, displayLimitNote } from './display-limit'

describe('capDisplayText', () => {
  it('returns short text untouched', () => {
    const result = capDisplayText('hello world', 100)

    expect(result.text).toBe('hello world')
    expect(result.hiddenChars).toBe(0)
  })

  it('returns empty text without complaint', () => {
    expect(capDisplayText('', 100)).toEqual({ text: '', hiddenChars: 0 })
  })

  it('leaves text at exactly the limit alone', () => {
    const text = 'a'.repeat(50)

    expect(capDisplayText(text, 50)).toEqual({ text, hiddenChars: 0 })
  })

  it('cuts on a newline boundary past half the limit', () => {
    const line = `${'x'.repeat(79)}\n`
    const text = line.repeat(40) // 3,200 chars, 40 lines
    const result = capDisplayText(text, 1_000)

    expect(result.hiddenChars).toBeGreaterThan(0)
    expect(result.text.endsWith('\n')).toBe(true)
    expect(result.text.length).toBeLessThanOrEqual(1_000)
    expect(result.text.length + result.hiddenChars).toBe(text.length)
  })

  it('falls back to a hard cut when there is no usable newline', () => {
    const text = 'y'.repeat(5_000)
    const result = capDisplayText(text, 1_000)

    expect(result.text.length).toBe(1_000)
    expect(result.hiddenChars).toBe(4_000)
  })

  it('treats a non-positive limit as "no cap"', () => {
    const text = 'z'.repeat(10)

    expect(capDisplayText(text, 0)).toEqual({ text, hiddenChars: 0 })
  })

  it('defaults to the shared 64k ceiling', () => {
    const text = 'a'.repeat(DISPLAY_LIMIT_CHARS + 5)
    const result = capDisplayText(text)

    expect(result.text.length).toBe(DISPLAY_LIMIT_CHARS)
    expect(result.hiddenChars).toBe(5)
  })
})

describe('displayLimitNote', () => {
  it('is empty when nothing was hidden', () => {
    expect(displayLimitNote(0)).toBe('')
  })

  it('states how much is hidden', () => {
    expect(displayLimitNote(1234)).toContain('1,234')
  })
})
