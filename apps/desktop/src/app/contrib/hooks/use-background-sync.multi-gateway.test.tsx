import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { DesktopAgentRoster, DesktopConnectionKind, DesktopConnectionsRegistry } from '@/global'
import { createClientSessionState } from '@/lib/chat-runtime'
import { $showAllGateways } from '@/store/all-gateways'
import { $connectionsRegistry } from '@/store/connection-registry-state'
import { $fleetRoster } from '@/store/fleet-roster'
import type * as GatewayStore from '@/store/gateway'
import { $changeEventsAvailable, $sessionsChangeTick, resetLiveSync } from '@/store/live-sync'
import { $onBattery } from '@/store/power'
import {
  $activeSessionId,
  $connection,
  $selectedStoredSessionId,
  $unreadFinishedSessionIds,
  setSessions
} from '@/store/session'
import {
  $sessionStates,
  $workingSessionIds,
  clearAllSessionStates,
  publishSessionState,
  reconcileBusyStatesOnReconnect
} from '@/store/session-states'
import { $unreadFinishedMarkers } from '@/store/session-unread'

import {
  rehydrateLiveSessionStatuses,
  resetLiveRuntimeTracking,
  resetTypingActivityTracking,
  useBackgroundSync
} from './use-background-sync'

const routed = vi.hoisted(() => ({
  requestGatewayForAgent: vi.fn()
}))

vi.mock('@/store/gateway', async importOriginal => ({
  ...(await importOriginal<typeof GatewayStore>()),
  requestGatewayForAgent: routed.requestGatewayForAgent
}))

const noop = () => undefined

function makeRegistry(ids: string[], primary = 'local'): DesktopConnectionsRegistry {
  return {
    version: 2,
    primary,
    secureTokenStorage: false,
    connections: ids.map(id => ({
      id,
      kind: (id === 'local' ? 'local' : 'cloud') as DesktopConnectionKind,
      label: id,
      tokenSet: false,
      tokenPreview: null
    }))
  }
}

function makeRoster(profilesByConnection: Record<string, string[]>): DesktopAgentRoster {
  return {
    agents: Object.entries(profilesByConnection).flatMap(([connectionId, profiles]) =>
      profiles.map(profile => ({
        connectionId,
        connectionKind: (connectionId === 'local' ? 'local' : 'cloud') as DesktopConnectionKind,
        connectionLabel: connectionId,
        profile,
        handle: `${profile}@${connectionId}`
      }))
    ),
    sources: []
  }
}

interface RenderSyncOptions {
  activeConnectionId?: string
  activeGatewayProfile?: string
  requestGateway?: (...args: unknown[]) => Promise<unknown>
}

function renderSync({
  activeConnectionId = 'local',
  activeGatewayProfile = 'default',
  requestGateway = async () => ({ sessions: [] })
}: RenderSyncOptions = {}) {
  return renderHook(() =>
    useBackgroundSync({
      activeConnectionId,
      activeGatewayProfile,
      activeIsMessaging: false,
      activeSessionId: null,
      activeStoredSessionId: null,
      freshDraftReady: false,
      gatewayState: 'open',
      refreshActiveTranscript: noop,
      refreshCronJobs: noop,
      refreshCurrentModel: noop,
      refreshHermesConfig: noop,
      refreshMessagingSessions: noop,
      refreshSessions: noop,
      requestGateway: requestGateway as never,
      updateSessionState: noop as never
    })
  )
}

function resetSyncState(): void {
  $showAllGateways.set(true)
  $connectionsRegistry.set(null)
  $fleetRoster.set(null)
  $changeEventsAvailable.set(false)
  $sessionsChangeTick.set(0)
  $onBattery.set(false)
  $activeSessionId.set(null)
  $selectedStoredSessionId.set(null)
  $connection.set(null)
  $unreadFinishedSessionIds.set([])
  $unreadFinishedMarkers.set({})
  setSessions([])
  clearAllSessionStates()
  resetLiveSync()
  resetLiveRuntimeTracking()
  resetTypingActivityTracking()
  routed.requestGatewayForAgent.mockReset()
}

describe('useBackgroundSync multi-gateway live statuses', () => {
  beforeEach(() => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(true)
    resetSyncState()
  })

  afterEach(() => {
    cleanup()
    resetSyncState()
    vi.restoreAllMocks()
  })

  it('polls another registered gateway and publishes its working session', async () => {
    $connectionsRegistry.set(makeRegistry(['local', 'cloud']))
    routed.requestGatewayForAgent.mockImplementation(
      async (connectionId: string, profile: string, method: string) =>
        connectionId === 'cloud' && profile === 'default' && method === 'session.active_list'
          ? {
              sessions: [
                {
                  id: 'rt-cloud',
                  last_active: Date.now() / 1000,
                  session_key: 'stored-cloud',
                  status: 'working'
                }
              ]
            }
          : { sessions: [] }
    )

    const activeRequest = vi.fn(async () => ({ sessions: [] }))
    renderSync({ requestGateway: activeRequest })

    await waitFor(() => {
      expect($sessionStates.get()['rt-cloud']?.busy).toBe(true)
    })

    expect(activeRequest).toHaveBeenCalled()
    expect(routed.requestGatewayForAgent).toHaveBeenCalledWith('cloud', 'default', 'session.active_list', {})
    expect($sessionStates.get()['rt-cloud']?.storedSessionId).toBe('stored-cloud')
    expect($workingSessionIds.get()).toContain('stored-cloud')

    routed.requestGatewayForAgent.mockClear()

    await act(async () => {
      $sessionsChangeTick.set(1)
    })

    await waitFor(() => {
      expect(routed.requestGatewayForAgent).toHaveBeenCalledWith('cloud', 'default', 'session.active_list', {})
    })
  })

  it('does not poll another gateway when the all-gateways view is off', async () => {
    $showAllGateways.set(false)
    $connectionsRegistry.set(makeRegistry(['local', 'cloud']))

    const activeRequest = vi.fn(async () => ({ sessions: [] }))
    renderSync({ requestGateway: activeRequest })

    await waitFor(() => {
      expect(activeRequest).toHaveBeenCalled()
    })
    await act(async () => {
      await Promise.resolve()
    })

    expect(routed.requestGatewayForAgent).not.toHaveBeenCalled()
  })

  it('does not poll another gateway when only one connection is registered', async () => {
    $connectionsRegistry.set(makeRegistry(['local']))

    const activeRequest = vi.fn(async () => ({ sessions: [] }))
    renderSync({ requestGateway: activeRequest })

    await waitFor(() => {
      expect(activeRequest).toHaveBeenCalled()
    })
    await act(async () => {
      await Promise.resolve()
    })

    expect(routed.requestGatewayForAgent).not.toHaveBeenCalled()
  })

  it('starts polling other gateways as soon as the all-gateways view turns on', async () => {
    $showAllGateways.set(false)
    $connectionsRegistry.set(makeRegistry(['local', 'cloud']))
    routed.requestGatewayForAgent.mockResolvedValue({ sessions: [] })

    const activeRequest = vi.fn(async () => ({ sessions: [] }))
    renderSync({ requestGateway: activeRequest })

    await waitFor(() => {
      expect(activeRequest).toHaveBeenCalled()
    })
    expect(routed.requestGatewayForAgent).not.toHaveBeenCalled()

    await act(async () => {
      $showAllGateways.set(true)
    })

    await waitFor(() => {
      expect(routed.requestGatewayForAgent).toHaveBeenCalledWith('cloud', 'default', 'session.active_list', {})
    })
  })

  it('polls every deduplicated roster profile on another gateway', async () => {
    $connectionsRegistry.set(makeRegistry(['local', 'cloud']))
    $fleetRoster.set(makeRoster({ cloud: ['default', 'work', 'work', 'helper'], local: ['default', 'work'] }))
    routed.requestGatewayForAgent.mockResolvedValue({ sessions: [] })

    renderSync()

    await waitFor(() => {
      expect(routed.requestGatewayForAgent).toHaveBeenCalledTimes(3)
    })

    const calls = (routed.requestGatewayForAgent.mock.calls as unknown[][]).map(call => call.slice(0, 4))
    expect(calls.map(call => `${call[0]}:${call[1]}:${call[2]}`).sort()).toEqual([
      'cloud:default:session.active_list',
      'cloud:helper:session.active_list',
      'cloud:work:session.active_list'
    ])
    expect(calls.every(call => JSON.stringify(call[3]) === '{}')).toBe(true)
  })

  it('keeps the active gateway status when another gateway request fails', async () => {
    $connectionsRegistry.set(makeRegistry(['local', 'cloud']))
    routed.requestGatewayForAgent.mockRejectedValue(new Error('gateway offline'))

    const activeRequest = vi.fn(async () => ({
      sessions: [
        {
          id: 'rt-active',
          last_active: Date.now() / 1000,
          session_key: 'stored-active',
          status: 'working'
        }
      ]
    }))
    renderSync({ requestGateway: activeRequest })

    await waitFor(() => {
      expect($sessionStates.get()['rt-active']?.busy).toBe(true)
    })

    expect($workingSessionIds.get()).toContain('stored-active')
    expect($sessionStates.get()['rt-active']?.storedSessionId).toBe('stored-active')
  })

  it('only the active snapshot confirms parked reconnect completions', () => {
    publishSessionState('rt-parked', {
      ...createClientSessionState('stored-parked'),
      busy: true,
      sawAssistantPayload: true
    })

    reconcileBusyStatesOnReconnect()
    expect($unreadFinishedSessionIds.get()).not.toContain('stored-parked')

    // A secondary gateway's snapshot carries no verdict on the primary's
    // parked completion, so it must not light the unread dot.
    rehydrateLiveSessionStatuses({ sessions: [] }, Date.now(), 'cloud:default', $sessionStates.get(), false)
    expect($unreadFinishedSessionIds.get()).not.toContain('stored-parked')

    rehydrateLiveSessionStatuses({ sessions: [] }, Date.now(), 'default', $sessionStates.get())
    expect($unreadFinishedSessionIds.get()).toContain('stored-parked')
  })
})
