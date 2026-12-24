import { describe, expect, it } from 'vitest'

import type { DesktopConnectionsRegistry } from '@/global'
import { makeSessionInfo } from '@/test/session-info'

import {
  buildGatewayOnlySessionGroups,
  buildGatewaySessionGroups,
  scopeGatewaySessionGroups
} from './gateway-group-model'

const registry = {
  version: 2,
  primary: 'local',
  secureTokenStorage: true,
  connections: [
    { id: 'local', label: 'This computer', kind: 'local', tokenSet: false, tokenPreview: null },
    { id: 'remote-1', label: 'Homelab', kind: 'remote', tokenSet: false, tokenPreview: null }
  ]
} as DesktopConnectionsRegistry

const rows = [
  makeSessionInfo({ id: 'a', connection_id: 'local', profile: 'default' }),
  makeSessionInfo({ id: 'b', connection_id: 'remote-1', profile: 'default' }),
  makeSessionInfo({ id: 'c', profile: 'default' }),
  makeSessionInfo({ id: 'd', connection_id: 'local', profile: undefined })
]

const members = (groups: ReturnType<typeof buildGatewaySessionGroups>) =>
  Object.fromEntries(groups.map(group => [group.id, group.sessions.map(session => session.id)]))

describe('buildGatewaySessionGroups', () => {
  it('keys groups by exact owner, so one profile name on two gateways stays two groups', () => {
    const groups = buildGatewaySessionGroups(rows, registry, {})

    expect(members(groups)).toEqual({
      [JSON.stringify(['local', 'default'])]: ['a', 'd'],
      [JSON.stringify(['remote-1', 'default'])]: ['b'],
      [JSON.stringify([null, 'default'])]: ['c']
    })

    for (const group of groups) {
      expect(group.sessions.every(session => (session.connection_id || null) === group.connectionId)).toBe(true)
    }
  })

  it('leaves legacy rows without a connection unassigned instead of guessing a gateway', () => {
    const legacy = buildGatewaySessionGroups(rows, registry, {}).find(group => group.connectionId === null)!

    expect(legacy.label).toBe(legacy.profile)
    expect(registry.connections.some(connection => legacy.label.includes(connection.label))).toBe(false)
  })
})

describe('scopeGatewaySessionGroups', () => {
  it('namespaces preference ids and keeps the gateway in labels only when owners mix gateways', () => {
    const recents = buildGatewaySessionGroups(rows, registry, {})
    const mixed = scopeGatewaySessionGroups(recents, 'messaging:telegram')
    const single = scopeGatewaySessionGroups(recents.slice(0, 1), 'messaging:telegram')

    expect(mixed.map(group => group.id).filter(id => recents.some(group => group.id === id))).toEqual([])
    expect(new Set(mixed.map(group => group.label)).size).toBe(mixed.length)
    expect(single[0].label).toBe(single[0].profile)
    expect(mixed.map(group => group.sessions)).toEqual(recents.map(group => group.sessions))
  })
})

describe('buildGatewayOnlySessionGroups', () => {
  const gatewayRegistry = {
    ...registry,
    connections: [
      ...registry.connections,
      { id: 'cloud-1', label: 'ECS Cloud', kind: 'cloud', tokenSet: false, tokenPreview: null }
    ]
  } as DesktopConnectionsRegistry

  const gatewayRows = [
    makeSessionInfo({ id: 'local-default', connection_id: 'local', profile: 'default' }),
    makeSessionInfo({ id: 'local-work', connection_id: 'local', profile: 'work' }),
    makeSessionInfo({ id: 'remote-default', connection_id: 'remote-1', profile: 'default' }),
    makeSessionInfo({ id: 'remote-work', connection_id: 'remote-1', profile: 'work' }),
    makeSessionInfo({ id: 'bare', profile: 'default' })
  ]

  it('groups every profile under its gateway, seeds empty gateways, and puts the active gateway first', () => {
    const groups = buildGatewayOnlySessionGroups(gatewayRows, gatewayRegistry, 'remote-1', 'Hermes host')

    expect(groups.map(group => group.connectionId)).toEqual(['remote-1', 'local', 'cloud-1'])
    expect(groups.map(group => group.id)).toEqual(
      ['remote-1', 'local', 'cloud-1'].map(id => JSON.stringify(['gateway', id]))
    )
    expect(groups.every(group => group.mode === 'gateway' && group.path === null)).toBe(true)
    expect(groups.map(group => group.label)).toEqual(['Homelab', 'This computer', 'ECS Cloud'])
    expect(groups.map(group => group.sessions.map(session => session.id))).toEqual([
      ['remote-default', 'remote-work'],
      ['local-default', 'local-work', 'bare'],
      []
    ])
  })

  it('keeps registry order when the active gateway is unknown and classifies bare rows to the primary pool', () => {
    const groups = buildGatewayOnlySessionGroups(gatewayRows, gatewayRegistry, null, 'Hermes host')

    expect(groups.map(group => group.connectionId)).toEqual(['local', 'remote-1', 'cloud-1'])
    expect(groups.find(group => group.connectionId === 'local')?.sessions.map(session => session.id)).toEqual([
      'local-default',
      'local-work',
      'bare'
    ])
  })

  it('falls back to the active gateway, then local, for untagged rows with no registry', () => {
    const active = buildGatewayOnlySessionGroups(
      [makeSessionInfo({ id: 'bare', profile: 'default' })],
      null,
      'remote-x',
      'This computer'
    )

    expect(active).toHaveLength(1)
    expect(active[0]).toMatchObject({
      connectionId: 'remote-x',
      id: JSON.stringify(['gateway', 'remote-x']),
      label: 'remote-x',
      mode: 'gateway'
    })

    const local = buildGatewayOnlySessionGroups(
      [makeSessionInfo({ id: 'bare', profile: 'default' })],
      null,
      null,
      'This computer'
    )

    expect(local[0]).toMatchObject({
      connectionId: 'local',
      id: JSON.stringify(['gateway', 'local']),
      label: 'This computer',
      mode: 'gateway'
    })
  })

  it('does not change profile grouping', () => {
    const profileGroups = buildGatewaySessionGroups(gatewayRows, gatewayRegistry, {})

    expect(profileGroups.every(group => group.mode === 'profile' && Boolean(group.profile))).toBe(true)
    expect(
      profileGroups.map(group => [group.connectionId, group.profile, group.sessions.map(session => session.id)])
    ).toContainEqual(['local', 'default', ['local-default']])
    expect(
      profileGroups.map(group => [group.connectionId, group.profile, group.sessions.map(session => session.id)])
    ).toContainEqual([null, 'default', ['bare']])
  })
})
