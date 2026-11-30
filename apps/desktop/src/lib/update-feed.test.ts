import { describe, expect, it } from 'vitest'

import {
  formatBytes,
  isNewerVersion,
  parseReleaseManifest,
  updateVerdict,
  versionTriple
} from './update-feed'

const SHA = 'a'.repeat(64)
const SHA_B = 'b'.repeat(64)

function manifest(overrides: Record<string, unknown> = {}) {
  return {
    schema: 1,
    product: 'hermes-desktop',
    channel: 'stable',
    version: '0.1.3',
    tag: 'v0.1.3',
    asar: { url: 'https://example.com/app.asar', sha256: SHA, size: 8838681 },
    full: { url: 'https://example.com/pkg.zip', sha256: SHA_B, size: 259_000_000 },
    needsFull: false,
    ...overrides
  }
}

describe('parseReleaseManifest', () => {
  it('accepts a well-formed manifest from a string or an object', () => {
    expect(parseReleaseManifest(manifest()).ok).toBe(true)
    const viaText = parseReleaseManifest(JSON.stringify(manifest()))
    expect(viaText.ok).toBe(true)
    if (viaText.ok) {
      expect(viaText.manifest.version).toBe('0.1.3')
      expect(viaText.manifest.asar.size).toBe(8838681)
      expect(viaText.manifest.needsFull).toBe(false)
    }
  })

  it('rejects garbage, wrong product and non-semver versions', () => {
    expect(parseReleaseManifest('not json').ok).toBe(false)
    expect(parseReleaseManifest(null).ok).toBe(false)
    expect(parseReleaseManifest(manifest({ product: 'other' }))).toMatchObject({ ok: false, problem: 'product' })
    expect(parseReleaseManifest(manifest({ version: 'latest' }))).toMatchObject({ ok: false, problem: 'version' })
    expect(parseReleaseManifest(manifest({ schema: 2 }))).toMatchObject({ ok: false, problem: 'schema' })
  })

  it('rejects an unusable asar asset (bad hash, bad size, non-https url)', () => {
    expect(parseReleaseManifest(manifest({ asar: { url: 'https://x/app.asar', sha256: 'short', size: 1 } }))).toMatchObject({
      ok: false,
      problem: 'asar'
    })
    expect(parseReleaseManifest(manifest({ asar: { url: 'https://x/app.asar', sha256: SHA, size: 0 } }))).toMatchObject({
      ok: false,
      problem: 'asar'
    })
    expect(parseReleaseManifest(manifest({ asar: { url: 'http://x/app.asar', sha256: SHA, size: 10 } }))).toMatchObject({
      ok: false,
      problem: 'asar'
    })
  })

  it('requires the full asset when the release says needsFull', () => {
    expect(parseReleaseManifest(manifest({ needsFull: true, full: undefined }))).toMatchObject({
      ok: false,
      problem: 'full'
    })
  })
})

describe('version comparison', () => {
  it('parses triples and ignores suffixes', () => {
    expect(versionTriple('0.1.3')).toEqual([0, 1, 3])
    expect(versionTriple('0.1.3+build.7')).toEqual([0, 1, 3])
    expect(versionTriple('v0.1.3')).toBeNull()
  })

  it('orders versions numerically, not lexically', () => {
    expect(isNewerVersion('0.1.10', '0.1.9')).toBe(true)
    expect(isNewerVersion('0.2.0', '0.1.99')).toBe(true)
    expect(isNewerVersion('1.0.0', '0.9.9')).toBe(true)
    expect(isNewerVersion('0.1.9', '0.1.10')).toBe(false)
    expect(isNewerVersion('0.1.3', '0.1.3')).toBe(false)
    expect(isNewerVersion('0.1.3+build.7', '0.1.3')).toBe(false)
  })

  it('reports unknown when the running build carries no version', () => {
    const parsed = parseReleaseManifest(manifest())

    if (!parsed.ok) {
      throw new Error('fixture should parse')
    }

    expect(updateVerdict(parsed.manifest, null)).toEqual({ kind: 'unknown', reason: 'current-version' })
    expect(updateVerdict(parsed.manifest, '0.1.3')).toEqual({ kind: 'up-to-date', version: '0.1.3' })
    expect(updateVerdict(parsed.manifest, '0.1.2')).toMatchObject({ kind: 'available', delta: true })
  })

  it('flags a whole-package update when the manifest says needsFull', () => {
    const parsed = parseReleaseManifest(manifest({ needsFull: true }))

    if (!parsed.ok) {
      throw new Error('fixture should parse')
    }

    expect(updateVerdict(parsed.manifest, '0.1.2')).toMatchObject({ kind: 'available', delta: false })
  })
})

describe('formatBytes', () => {
  it('keeps one decimal under 100 MB and rounds above', () => {
    expect(formatBytes(8838681)).toBe('8.4 MB')
    expect(formatBytes(0)).toBe('0 MB')
    expect(formatBytes(259 * 1024 * 1024)).toBe('259 MB')
  })
})
