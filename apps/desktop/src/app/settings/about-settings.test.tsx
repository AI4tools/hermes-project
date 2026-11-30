import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { atom } from 'nanostores'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { DesktopVersionInfo, HermesConnection } from '@/global'
import type * as SessionStore from '@/store/session'

import { AboutSettings } from './about-settings'

// The About panel used to render the upstream update cards (client + backend),
// their channel selector and the "check now" machinery. This fork serves its own
// channel, so the panel renders one card driven by window.hermesDesktop.appUpdate
// and never touches the upstream store. The upstream tests moved out with the
// upstream cards; what is asserted here is the shape this fork actually ships.

vi.mock('@/store/session', async (importOriginal): Promise<Record<string, unknown>> => {
  const actual = await importOriginal<typeof SessionStore>()
  const { atom: makeAtom } = await import('nanostores')

  return { ...actual, $connection: makeAtom<HermesConnection | null>(connection('local')) }
})

vi.mock('@/store/updates', async (): Promise<Record<string, unknown>> => {
  const { atom: makeAtom } = await import('nanostores')
  const version: DesktopVersionInfo = {
    appVersion: '0.1.8',
    clientVersion: '0.1.8',
    electronVersion: '44.10.2',
    nodeVersion: '24.12.0',
    platform: 'win32',
    hermesRoot: 'F:/app/office/hermes/hermes-agent',
    installId: 'test-install'
  }

  return {
    $desktopVersion: makeAtom<DesktopVersionInfo | null>(version),
    $updateApply: makeAtom({
      applying: false,
      stage: 'idle',
      message: '',
      percent: null,
      error: null,
      command: null,
      log: []
    }),
    $updateStatus: makeAtom(null),
    $backendUpdateStatus: makeAtom(null),
    $updateChecking: makeAtom(false),
    $backendUpdateChecking: makeAtom(false),
    $backendUpdateApply: makeAtom({
      applying: false,
      stage: 'idle',
      message: '',
      percent: null,
      error: null,
      command: null,
      log: []
    }),
    checkBackendUpdates: vi.fn(async () => null),
    checkUpdates: vi.fn(async () => null),
    refreshDesktopVersion: vi.fn(async () => null),
    setUpdateChannel: vi.fn(async () => null),
    startActiveUpdate: vi.fn(),
    sourceUpdateChannel: vi.fn(),
    sourceUpdateTrack: vi.fn(),
    openUpdateOverlayFor: vi.fn(),
    openUpdatesWindow: vi.fn()
  }
})

function connection(mode: 'local' | 'remote'): HermesConnection {
  return {
    baseUrl: 'http://gateway:9119',
    isFullscreen: false,
    mode,
    nativeOverlayWidth: 0,
    token: 'test-token',
    wsUrl: 'ws://gateway:9119',
    logs: [],
    windowButtonPosition: null
  }
}

const manifest = JSON.stringify({
  schema: 1,
  product: 'hermes-desktop',
  channel: 'stable',
  version: '0.1.9',
  asar: { url: 'https://example.com/app.asar', sha256: 'a'.repeat(64), size: 8838681 },
  needsFull: false
})

beforeEach(() => {
  ;(window as unknown as { hermesDesktop: Record<string, unknown> }).hermesDesktop = {
    ...(window as unknown as { hermesDesktop?: Record<string, unknown> }).hermesDesktop,
    appUpdate: {
      manifest: vi.fn(async () => ({ ok: true, url: 'x', text: manifest })),
      stage: vi.fn(async () => ({ ok: true })),
      pending: vi.fn(async () => null),
      applyNow: vi.fn(async () => ({ status: 'none' as const }))
    }
  }
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('AboutSettings (fork channel)', () => {
  it('renders the AI4tools update card and no upstream check surface', () => {
    render(<AboutSettings />)

    expect(screen.getByText('更新通道（AI4tools 构建版）')).toBeTruthy()
    expect(screen.getByRole('button', { name: '检查更新' })).toBeTruthy()
    // Upstream cards are gone: no "check now" buttons, no channel selector.
    expect(screen.queryByRole('combobox')).toBeNull()
    expect(screen.queryByText('无法连接更新服务器。')).toBeNull()
  })

  it('checks the published manifest and offers the newer build', async () => {
    render(<AboutSettings />)
    fireEvent.click(screen.getByRole('button', { name: '检查更新' }))

    await waitFor(() => {
      expect(screen.getByText(/发现 0\.1\.9/)).toBeTruthy()
    })
    expect(screen.getByRole('button', { name: '下载 0.1.9' })).toBeTruthy()
    expect(window.hermesDesktop?.appUpdate?.manifest).toHaveBeenCalledTimes(1)
  })
})
