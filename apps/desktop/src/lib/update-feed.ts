/**
 * Release manifest ("latest.json") parsing + comparison for the AI4tools channel.
 *
 * The desktop build publishes one manifest per release; this module is the pure
 * half of the in-app updater — it never touches the network, so the parsing,
 * validation and version comparison are all unit-testable.
 *
 * Shape (written by `scripts/ai4tools/build-release.ps1` and, in CI, by the
 * GitHub Actions release step):
 *
 *   {
 *     "schema": 1,
 *     "product": "hermes-desktop",
 *     "channel": "stable",
 *     "version": "0.1.3",
 *     "tag": "v0.1.3",
 *     "builtAt": "2026-11-30T…Z",
 *     "commit": "<40 hex>",
 *     "asar": { "url": "…/app.asar", "sha256": "<64 hex>", "size": 8838681 },
 *     "full": { "url": "…/hermes-desktop-0.1.3-win-x64.zip", "sha256": "…", "size": … },
 *     "needsFull": false
 *   }
 *
 * `asar` is the delta asset (the only file that changes between builds of the
 * same Electron version); `full` is the whole unpacked package and is only
 * downloaded when `needsFull` is true (Electron/native bump).
 */

export interface ReleaseAsset {
  url: string
  sha256: string
  size: number
}

export interface ReleaseManifest {
  schema: number
  product: string
  channel: string
  version: string
  tag?: string
  builtAt?: string
  commit?: string
  asar: ReleaseAsset
  /** 整包：resources/ 的 zip（asar + app.asar.unpacked + stamp）。有它就走它。 */
  resources?: ReleaseAsset
  full?: ReleaseAsset
  needsFull: boolean
  notes?: string
}

/** Why a manifest was rejected — surfaced verbatim in the update card. */
export type ManifestProblem =
  | 'not-json'
  | 'schema'
  | 'product'
  | 'version'
  | 'asar'
  | 'full'

export type ManifestResult =
  | { ok: true; manifest: ReleaseManifest }
  | { ok: false; problem: ManifestProblem; detail?: string }

const HEX64 = /^[a-f0-9]{64}$/
const SEMVER = /^(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function asset(value: unknown): ReleaseAsset | null {
  if (!isRecord(value)) {
    return null
  }

  const { url, sha256, size } = value

  if (typeof url !== 'string' || !/^https:\/\//.test(url)) {
    return null
  }

  if (typeof sha256 !== 'string' || !HEX64.test(sha256.toLowerCase())) {
    return null
  }

  if (typeof size !== 'number' || !Number.isFinite(size) || size <= 0) {
    return null
  }

  return { url, sha256: sha256.toLowerCase(), size }
}

/**
 * Validate a manifest downloaded from the feed. Rejects anything the updater
 * could not safely act on, so a broken or truncated publish can never be torn
 * into a partial download.
 */
export function parseReleaseManifest(input: unknown): ManifestResult {
  const raw = typeof input === 'string' ? tryJson(input) : input

  if (!isRecord(raw)) {
    return { ok: false, problem: 'not-json' }
  }

  if (raw.schema !== 1) {
    return { ok: false, problem: 'schema', detail: String(raw.schema) }
  }

  if (raw.product !== 'hermes-desktop') {
    return { ok: false, problem: 'product', detail: String(raw.product) }
  }

  if (typeof raw.version !== 'string' || !SEMVER.test(raw.version)) {
    return { ok: false, problem: 'version', detail: String(raw.version) }
  }

  const asar = asset(raw.asar)

  if (!asar) {
    return { ok: false, problem: 'asar' }
  }

  const needsFull = raw.needsFull === true
  const full = asset(raw.full)

  if (needsFull && !full) {
    return { ok: false, problem: 'full' }
  }

  return {
    ok: true,
    manifest: {
      schema: 1,
      product: 'hermes-desktop',
      channel: typeof raw.channel === 'string' && raw.channel ? raw.channel : 'stable',
      version: raw.version,
      tag: typeof raw.tag === 'string' ? raw.tag : undefined,
      builtAt: typeof raw.builtAt === 'string' ? raw.builtAt : undefined,
      commit: typeof raw.commit === 'string' ? raw.commit : undefined,
      asar,
      full: full ?? undefined,
      needsFull,
      notes: typeof raw.notes === 'string' ? raw.notes : undefined
    }
  }
}

function tryJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

/** Numeric triple of a `MAJOR.MINOR.PATCH` version, or null when unparseable. */
export function versionTriple(version: string): [number, number, number] | null {
  const match = SEMVER.exec(version.trim())

  if (!match) {
    return null
  }

  return [Number(match[1]), Number(match[2]), Number(match[3])]
}

/**
 * Is `candidate` newer than `current`?
 *
 * Pre-release/build suffixes are ignored for the comparison (0.1.3+build.7 ==
 * 0.1.3): the channel publishes plain releases, and a suffix must never make the
 * updater offer the same build twice.
 */
export function isNewerVersion(candidate: string, current: string): boolean {
  const a = versionTriple(candidate)
  const b = versionTriple(current)

  if (!a || !b) {
    return false
  }

  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) {
      return a[i] > b[i]
    }
  }

  return false
}

/** What the update card should say for a manifest vs the running build. */
export type UpdateVerdict =
  | { kind: 'up-to-date'; version: string }
  | { kind: 'available'; manifest: ReleaseManifest; delta: boolean }
  | { kind: 'unknown'; reason: 'current-version' }

export function updateVerdict(manifest: ReleaseManifest, currentVersion: string | null | undefined): UpdateVerdict {
  if (!currentVersion || !versionTriple(currentVersion)) {
    return { kind: 'unknown', reason: 'current-version' }
  }

  if (!isNewerVersion(manifest.version, currentVersion)) {
    return { kind: 'up-to-date', version: currentVersion }
  }

  return { kind: 'available', manifest, delta: !manifest.needsFull }
}

/** Bytes -> "8.4 MB" for progress copy; keeps one decimal under 100 MB. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return '0 MB'
  }

  const mb = bytes / 1048576

  return `${mb < 100 ? mb.toFixed(1) : Math.round(mb)} MB`
}
