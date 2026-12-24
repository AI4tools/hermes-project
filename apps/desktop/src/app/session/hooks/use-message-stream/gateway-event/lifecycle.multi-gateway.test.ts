import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { DesktopConnectionKind, DesktopConnectionsRegistry } from '@/global'
import { $showAllGateways } from '@/store/all-gateways'
import { $connectionsRegistry } from '@/store/connection-registry-state'
import {
  $cronChangeTick,
  $gatewayReadyAt,
  $pairingChangeTick,
  $petChange,
  $platformsChangeTick,
  $projectsChangeTick,
  $sessionsChangeTick,
  $setupReadyTick,
  resetLiveSync
} from '@/store/live-sync'
import { ingestBackendSkin } from '@/themes/backend-sync'

import { handleLifecycleEvent } from './lifecycle'
import type { GatewayEventContext } from './types'

vi.mock('@/themes/backend-sync', () => ({
  ingestBackendSkin: vi.fn()
}))

function makeRegistry(ids: string[], primary = ids[0] ?? 'local'): DesktopConnectionsRegistry {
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

function lifecycleContext(event: Record<string, unknown>, fromActiveSource = false): GatewayEventContext {
  const payload = event.payload as GatewayEventContext['payload']

  return {
    deps: {} as GatewayEventContext['deps'],
    event: event as unknown as GatewayEventContext['event'],
    explicitSid: '',
    fromActiveSource: () => fromActiveSource,
    isActiveEvent: false,
    occurredAt: 1_700_000_000,
    payload,
    scheduleConfigRefresh: vi.fn(),
    sessionId: null
  }
}

function resetLifecycleState(): void {
  resetLiveSync()
  $showAllGateways.set(true)
  $connectionsRegistry.set(null)
  $cronChangeTick.set(0)
  $sessionsChangeTick.set(0)
  $platformsChangeTick.set(0)
  $projectsChangeTick.set(0)
  $pairingChangeTick.set(0)
  $petChange.set({ tick: 0 })
  $setupReadyTick.set(0)
  $gatewayReadyAt.set(null)
  vi.mocked(ingestBackendSkin).mockClear()
}

describe('lifecycle multi-gateway sessions.changed broadcasts', () => {
  beforeEach(resetLifecycleState)

  afterEach(() => {
    resetLifecycleState()
    vi.restoreAllMocks()
  })

  it('accepts sessions.changed from another registered gateway while the all-gateways view is on', () => {
    $connectionsRegistry.set(makeRegistry(['local', 'cloud']))

    expect(
      handleLifecycleEvent(lifecycleContext({ type: 'sessions.changed', connectionId: 'cloud', profile: 'default' }))
    ).toBe(true)
    expect($sessionsChangeTick.get()).toBe(1)
  })

  it('accepts a registered local connection when another gateway is the active source', () => {
    $connectionsRegistry.set(makeRegistry(['cloud', 'local'], 'cloud'))

    handleLifecycleEvent(lifecycleContext({ type: 'sessions.changed', connectionId: 'local', profile: 'default' }))

    expect($sessionsChangeTick.get()).toBe(1)
  })

  it('ignores another gateway when the all-gateways view is off', () => {
    $showAllGateways.set(false)
    $connectionsRegistry.set(makeRegistry(['local', 'cloud']))

    handleLifecycleEvent(lifecycleContext({ type: 'sessions.changed', connectionId: 'cloud', profile: 'default' }))

    expect($sessionsChangeTick.get()).toBe(0)
  })

  it('ignores broadcasts when the registry has a single connection or is missing', () => {
    $connectionsRegistry.set(makeRegistry(['local']))

    handleLifecycleEvent(lifecycleContext({ type: 'sessions.changed', connectionId: 'local', profile: 'default' }))
    expect($sessionsChangeTick.get()).toBe(0)

    $connectionsRegistry.set(null)

    handleLifecycleEvent(lifecycleContext({ type: 'sessions.changed', connectionId: 'local', profile: 'default' }))
    expect($sessionsChangeTick.get()).toBe(0)
  })

  it('ignores unknown or untagged connection ids from a non-active source', () => {
    $connectionsRegistry.set(makeRegistry(['local', 'cloud']))

    handleLifecycleEvent(lifecycleContext({ type: 'sessions.changed', connectionId: 'unknown', profile: 'default' }))
    handleLifecycleEvent(lifecycleContext({ type: 'sessions.changed', profile: 'default' }))

    expect($sessionsChangeTick.get()).toBe(0)
  })

  it('keeps accepting the active source without the multi-gateway view', () => {
    $showAllGateways.set(false)

    handleLifecycleEvent(
      lifecycleContext({ type: 'sessions.changed', connectionId: 'local', profile: 'default' }, true)
    )

    expect($sessionsChangeTick.get()).toBe(1)
  })
})

describe('lifecycle multi-gateway non-session broadcasts', () => {
  beforeEach(resetLifecycleState)

  afterEach(() => {
    resetLifecycleState()
    vi.restoreAllMocks()
  })

  it('keeps pet/cron/projects/platforms/pairing broadcasts active-source-only', () => {
    $connectionsRegistry.set(makeRegistry(['local', 'cloud']))

    const secondary = (type: string, payload: unknown = undefined) =>
      handleLifecycleEvent(lifecycleContext({ type, connectionId: 'cloud', payload }))

    secondary('pet.changed', { enabled: true })
    secondary('cron.changed')
    secondary('projects.changed')
    secondary('platforms.changed')
    secondary('pairing.changed')

    expect($petChange.get().tick).toBe(0)
    expect($cronChangeTick.get()).toBe(0)
    expect($projectsChangeTick.get()).toBe(0)
    expect($platformsChangeTick.get()).toBe(0)
    expect($pairingChangeTick.get()).toBe(0)

    handleLifecycleEvent(lifecycleContext({ type: 'cron.changed', connectionId: 'local' }, true))
    expect($cronChangeTick.get()).toBe(1)
  })

  it('does not run active-only gateway.ready side effects from a secondary gateway', () => {
    $connectionsRegistry.set(makeRegistry(['local', 'cloud']))

    handleLifecycleEvent(
      lifecycleContext({
        type: 'gateway.ready',
        connectionId: 'cloud',
        profile: 'default',
        payload: { change_events: true, skin: { id: 'secondary-skin' } }
      })
    )

    expect($gatewayReadyAt.get()).toBeNull()

    handleLifecycleEvent(
      lifecycleContext(
        {
          type: 'gateway.ready',
          connectionId: 'local',
          profile: 'default',
          payload: { change_events: true, skin: { id: 'primary-skin' } }
        },
        true
      )
    )

    expect($gatewayReadyAt.get()).not.toBeNull()
  })

  it('does not apply skin.changed from a secondary gateway', () => {
    $connectionsRegistry.set(makeRegistry(['local', 'cloud']))
    vi.mocked(ingestBackendSkin).mockClear()

    handleLifecycleEvent(
      lifecycleContext({
        type: 'skin.changed',
        connectionId: 'cloud',
        payload: { id: 'secondary-skin' }
      })
    )

    expect(ingestBackendSkin).not.toHaveBeenCalled()

    const skin = { id: 'primary-skin' } as never

    handleLifecycleEvent(
      lifecycleContext(
        {
          type: 'skin.changed',
          connectionId: 'local',
          payload: skin
        },
        true
      )
    )

    expect(ingestBackendSkin).toHaveBeenCalledWith(skin, { apply: true })
  })
})
