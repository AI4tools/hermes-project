import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'

import { I18nProvider, TRANSLATIONS, useI18n } from '@/i18n'
import type { I18nContextValue } from '@/i18n'
import { $showAllGateways } from '@/store/all-gateways'
import { $connectionsRegistry } from '@/store/connection-registry-state'
import { $interfaceMode } from '@/store/interface-mode'
import {
  $sidebarListGroupIds,
  $sidebarOrdering,
  $sidebarStatusFilter,
  resetSidebarView,
  setSidebarGrouping,
  setSidebarOrdering
} from '@/store/layout'
import { $profiles, $showAllProfiles } from '@/store/profile'

import { SidebarFilterMenu } from './filter-menu'

let i18n: I18nContextValue

function Menu() {
  i18n = useI18n()

  return <SidebarFilterMenu />
}

afterEach(() => {
  cleanup()
  resetSidebarView()
  $showAllGateways.set(true)
  $showAllProfiles.set(false)
  $connectionsRegistry.set(null)
  $profiles.set([])
})

it('translates the live filter menu while preserving selected values and the current grouping order', async () => {
  $interfaceMode.set('advanced')
  setSidebarGrouping('date')
  setSidebarOrdering('manual')
  $sidebarListGroupIds.set(['today'])
  render(
    <I18nProvider configClient={null} initialLocale="zh">
      <Menu />
    </I18nProvider>
  )
  const zh = TRANSLATIONS.zh.sidebar.filter
  fireEvent.keyDown(screen.getByRole('button', { name: zh.filters }), { key: 'Enter' })
  const group = screen.getByRole('menuitem', { name: new RegExp(zh.grouping) })
  fireEvent.keyDown(group, { key: 'ArrowRight' })
  expect(screen.getByRole('menuitemradio', { name: zh.updated }).getAttribute('aria-checked')).toBe('true')
  fireEvent.keyDown(screen.getByRole('menuitemradio', { name: zh.updated }), { key: 'Escape' })
  fireEvent.keyDown(screen.getByRole('button', { name: zh.filters }), { key: 'Enter' })
  fireEvent.keyDown(screen.getByRole('menuitem', { name: zh.status }), { key: 'ArrowRight' })
  fireEvent.click(screen.getByRole('menuitemcheckbox', { name: zh.needsInput }))
  expect($sidebarStatusFilter.get()).toContain('needs-input')
  await act(() => i18n.setLocale('ja'))
  const ja = TRANSLATIONS.ja.sidebar.filter
  expect(screen.getByText(TRANSLATIONS.ja.sidebar.profileRail)).toBeTruthy()
  expect(screen.getByText(TRANSLATIONS.ja.sidebar.markAllRead)).toBeTruthy()
  expect(screen.queryByText(TRANSLATIONS.en.sidebar.profileRail)).toBeNull()
  expect(screen.queryByText(TRANSLATIONS.en.sidebar.markAllRead)).toBeNull()
  fireEvent.keyDown(screen.getByRole('menuitem', { name: ja.status }), { key: 'ArrowRight' })
  expect(screen.getByRole('menuitemcheckbox', { name: ja.needsInput }).getAttribute('aria-checked')).toBe('true')
  expect(screen.queryByRole('menuitemcheckbox', { name: zh.needsInput })).toBeNull()
  expect($sidebarOrdering.get()).toBe('manual')
})

const registryWith = (ids: string[]) =>
  ({
    version: 2,
    primary: ids[0],
    secureTokenStorage: true,
    connections: ids.map(id => ({
      id,
      kind: 'remote',
      label: id,
      tokenPreview: null,
      tokenSet: false
    }))
  }) as NonNullable<typeof $connectionsRegistry.value>

const openMenu = (label: string) => {
  fireEvent.keyDown(screen.getByRole('button', { name: label }), { key: 'Enter' })
}

it('toggles all gateways with multiple connections and hides the all-profiles checkbox while it is on', () => {
  $interfaceMode.set('advanced')
  $connectionsRegistry.set(registryWith(['local', 'remote-1']))
  $showAllGateways.set(false)
  $showAllProfiles.set(false)
  $profiles.set([
    { name: 'default', is_default: true },
    { name: 'work', is_default: false }
  ] as typeof $profiles.value)
  render(
    <I18nProvider configClient={null} initialLocale="en">
      <Menu />
    </I18nProvider>
  )

  openMenu(TRANSLATIONS.en.sidebar.filter.filters)

  const allGateways = screen.getByRole('menuitemcheckbox', { name: TRANSLATIONS.en.profiles.allGateways })

  expect(TRANSLATIONS.en.profiles.allGateways).toBe('Show all gateways')
  expect(allGateways.getAttribute('aria-checked')).toBe('false')
  expect(screen.getByRole('menuitemcheckbox', { name: TRANSLATIONS.en.profiles.allProfiles })).toBeTruthy()

  fireEvent.click(allGateways)
  expect($showAllGateways.get()).toBe(true)
  expect(
    screen.getByRole('menuitemcheckbox', { name: TRANSLATIONS.en.profiles.allGateways }).getAttribute('aria-checked')
  ).toBe('true')
  expect(screen.queryByRole('menuitemcheckbox', { name: TRANSLATIONS.en.profiles.allProfiles })).toBeNull()

  fireEvent.click(screen.getByRole('menuitemcheckbox', { name: TRANSLATIONS.en.profiles.allGateways }))
  expect($showAllGateways.get()).toBe(false)
  expect(screen.getByRole('menuitemcheckbox', { name: TRANSLATIONS.en.profiles.allProfiles })).toBeTruthy()
})

it('hides the all-gateways toggle when only one gateway is registered', () => {
  $interfaceMode.set('advanced')
  $connectionsRegistry.set(registryWith(['local']))
  $showAllGateways.set(true)
  $showAllProfiles.set(false)
  render(
    <I18nProvider configClient={null} initialLocale="zh">
      <Menu />
    </I18nProvider>
  )

  openMenu(TRANSLATIONS.zh.sidebar.filter.filters)

  expect(screen.queryByRole('menuitemcheckbox', { name: TRANSLATIONS.zh.profiles.allGateways })).toBeNull()
  expect(TRANSLATIONS.zh.profiles.allGateways).toBe('显示所有网关')
})
