// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, it } from 'vitest'

import { SidebarProvider } from '@/components/ui/sidebar'
import type { HermesConnection } from '@/global'
import { $showAllGateways } from '@/store/all-gateways'
import { $connectionsRegistry } from '@/store/connection-registry-state'
import { setSidebarGrouping } from '@/store/layout'
import { $profiles, $showAllProfiles } from '@/store/profile'
import { $connection, $sessionProfilesUsage, $sessions, setSessionProfilesFailed } from '@/store/session'
import { makeSessionInfo } from '@/test/session-info'

import { $gatewayGroupCollapsed, $gatewayGroupOrder } from './gateway-group-preferences'

import { ChatSidebar } from './index'

const noop = () => {}

const noopAsync = async () => {}

const mount = () =>
  render(
    <MemoryRouter>
      <SidebarProvider>
        <ChatSidebar
          currentView="chat"
          onArchiveSession={noop}
          onBranchSession={noop}
          onDeleteSession={noop}
          onLoadMoreSessions={noop}
          onManageCronJob={noop}
          onNavigate={noop}
          onNewSessionInWorkspace={noop}
          onNewSessionSplit={noop}
          onResumeSession={noop}
          onRetrySessions={noopAsync}
          onTriggerCronJob={noopAsync}
        />
      </SidebarProvider>
    </MemoryRouter>
  )

const registry = (connections: Array<{ id: string; kind: 'cloud' | 'local' | 'remote'; label: string }>) =>
  ({
    version: 2,
    primary: 'local',
    secureTokenStorage: true,
    connections: connections.map(connection => ({
      ...connection,
      tokenPreview: null,
      tokenSet: false
    }))
  }) as NonNullable<typeof $connectionsRegistry.value>

const multiRegistry = registry([
  { id: 'local', label: 'This computer', kind: 'local' },
  { id: 'remote-1', label: 'Homelab', kind: 'remote' },
  { id: 'cloud-1', label: 'ECS Cloud', kind: 'cloud' }
])

const sectionIds = () =>
  [...window.document.querySelectorAll<HTMLElement>('[data-gateway-section]')].map(node => node.dataset.gatewaySection)

afterEach(() => {
  cleanup()
  $showAllGateways.set(true)
  $showAllProfiles.set(false)
  setSidebarGrouping('date')
  $connection.set(null)
  $connectionsRegistry.set(null)
  $sessions.set([])
  $profiles.set([])
  $sessionProfilesUsage.set({})
  setSessionProfilesFailed([])
  $gatewayGroupOrder.set([])
  $gatewayGroupCollapsed.set([])
})

it('shows every gateway as a top-level section in all-gateways mode regardless of grouping', () => {
  const now = Date.now() / 1000

  $showAllGateways.set(true)
  $connectionsRegistry.set(multiRegistry)
  $connection.set({ connectionId: 'remote-1', mode: 'remote' } as HermesConnection)
  $profiles.set([
    { name: 'default', is_default: true },
    { name: 'work', is_default: false }
  ] as typeof $profiles.value)
  // A non-profile grouping is overridden while all-gateways is on.
  setSidebarGrouping('project')
  $sessions.set([
    makeSessionInfo({
      id: 'remote-work',
      connection_id: 'remote-1',
      profile: 'work',
      title: 'remote work chat',
      last_active: now
    }),
    makeSessionInfo({
      id: 'local-default',
      connection_id: 'local',
      profile: 'default',
      title: 'local default chat',
      last_active: now - 1
    }),
    makeSessionInfo({ id: 'bare', profile: 'default', title: 'bare chat', last_active: now - 2 })
  ])

  mount()

  const sections = [...window.document.querySelectorAll<HTMLElement>('[data-gateway-section]')]

  expect(sections.map(node => node.dataset.gatewaySection)).toEqual([
    JSON.stringify(['gateway', 'remote-1']),
    JSON.stringify(['gateway', 'local']),
    JSON.stringify(['gateway', 'cloud-1'])
  ])
  // Gateway-only mode has no nested profile groups/headers.
  expect(window.document.querySelectorAll('[data-gateway-group]')).toHaveLength(0)

  const [remote, local, cloud] = sections
  expect(within(remote).getByText('Homelab')).toBeTruthy()
  expect(within(remote).getByText('remote work chat')).toBeTruthy()
  expect(within(local).getByText('This computer')).toBeTruthy()
  expect(within(local).getByText('local default chat')).toBeTruthy()
  expect(within(local).getByText('bare chat')).toBeTruthy()
  expect(within(cloud).getByText('ECS Cloud')).toBeTruthy()
})

it('restores the prior view when all gateways is turned off', () => {
  const now = Date.now() / 1000

  $showAllGateways.set(true)
  $connectionsRegistry.set(
    registry([
      { id: 'local', label: 'This computer', kind: 'local' },
      { id: 'remote-1', label: 'Homelab', kind: 'remote' }
    ])
  )
  $profiles.set([{ name: 'default', is_default: true }] as typeof $profiles.value)
  setSidebarGrouping('date')
  $sessions.set([
    makeSessionInfo({
      id: 'local-chat',
      connection_id: 'local',
      profile: 'default',
      title: 'local chat',
      last_active: now
    }),
    makeSessionInfo({
      id: 'remote-chat',
      connection_id: 'remote-1',
      profile: 'default',
      title: 'remote chat',
      last_active: now - 1
    })
  ])

  mount()
  expect(sectionIds()).toHaveLength(2)

  act(() => $showAllGateways.set(false))

  expect(sectionIds()).toHaveLength(0)
  expect(screen.getByText('local chat')).toBeTruthy()
  expect(screen.getByText('remote chat')).toBeTruthy()
})

it('keeps nested gateway/profile grouping when all gateways is off and grouping is profile', () => {
  const now = Date.now() / 1000

  $showAllGateways.set(false)
  $connectionsRegistry.set(
    registry([
      { id: 'local', label: 'This computer', kind: 'local' },
      { id: 'remote-1', label: 'Homelab', kind: 'remote' }
    ])
  )
  $profiles.set([
    { name: 'default', is_default: true },
    { name: 'work', is_default: false }
  ] as typeof $profiles.value)
  setSidebarGrouping('profile')
  $sessions.set([
    makeSessionInfo({
      id: 'local-default',
      connection_id: 'local',
      profile: 'default',
      title: 'local default chat',
      last_active: now
    }),
    makeSessionInfo({
      id: 'remote-work',
      connection_id: 'remote-1',
      profile: 'work',
      title: 'remote work chat',
      last_active: now - 1
    })
  ])

  mount()

  const groups = [...window.document.querySelectorAll<HTMLElement>('[data-gateway-group]')].map(
    node => node.dataset.gatewayGroup
  )

  expect(sectionIds()).toEqual(
    expect.arrayContaining([JSON.stringify(['gateway', 'local']), JSON.stringify(['gateway', 'remote-1'])])
  )
  expect(groups).toContain(JSON.stringify(['remote-1', 'work']))
  expect(groups.length).toBeGreaterThanOrEqual(2)
  expect(screen.getByText('local default chat')).toBeTruthy()
  expect(screen.getByText('remote work chat')).toBeTruthy()
  expect(screen.getAllByText('default').length).toBeGreaterThan(0)
  expect(screen.getAllByText('work').length).toBeGreaterThan(0)

  for (const group of window.document.querySelectorAll<HTMLElement>('[data-gateway-group]')) {
    expect(group.closest('[data-gateway-section]')).toBeTruthy()
  }
})
