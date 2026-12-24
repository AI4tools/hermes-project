import { atom } from 'nanostores'

import { persistStore } from '@/lib/persist-store'
import { persistBoolean, storedBoolean } from '@/lib/storage'

const SHOW_ALL_GATEWAYS_STORAGE_KEY = 'hermes.desktop.showAllGateways'

/** Desktop-local multi-gateway view preference. On by default: a window with
 *  more than one registered gateway shows every gateway's conversations
 *  together (grouped by gateway) and listens to all kept gateway sockets. */
export const $showAllGateways = atom(storedBoolean(SHOW_ALL_GATEWAYS_STORAGE_KEY, true))

persistStore(
  $showAllGateways,
  (value, options) => persistBoolean(SHOW_ALL_GATEWAYS_STORAGE_KEY, value, options),
  true
)

export function setShowAllGateways(value: boolean): void {
  $showAllGateways.set(value)
}

export function toggleShowAllGateways(): void {
  $showAllGateways.set(!$showAllGateways.get())
}
