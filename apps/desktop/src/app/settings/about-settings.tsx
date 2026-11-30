import { useStore } from '@nanostores/react'
import { type ReactElement, useEffect } from 'react'

import { VersionHero } from '@/components/update-status'
import { VersionDetails } from '@/components/version-details'
import { useI18n } from '@/i18n'
import { RefreshCw } from '@/lib/icons'
import { $cloudOwnsUpdates } from '@/store/cloud-updates'
import { $connection } from '@/store/session'
import { $desktopVersion, refreshDesktopVersion } from '@/store/updates'

import { SectionHeading, SettingsContent } from './primitives'
import { SETTING_IDS, settingElementId } from './settings-manifest'
import { UninstallSection } from './uninstall-section'
import { UpdateChannelCard } from './update-channel-card'
import { useSettingDeepLink } from './use-setting-deep-link'

interface AboutSettingsProps {
  subpage?: string
}

export function AboutSettings({ subpage }: AboutSettingsProps = {}): ReactElement {
  useSettingDeepLink('about', page => subpage === undefined || page === subpage)

  if (subpage === 'uninstall') {
    return (
      <SettingsContent>
        <UninstallSection />
      </SettingsContent>
    )
  }

  return <AppUpdatesSettings includeUninstall={subpage === undefined} />
}

interface AppUpdatesSettingsProps {
  includeUninstall: boolean
}

function AppUpdatesSettings({ includeUninstall }: AppUpdatesSettingsProps): ReactElement {
  const { t } = useI18n()
  const version = useStore($desktopVersion)
  const connection = useStore($connection)
  const remote = connection?.mode === 'remote'
  // Hermes Cloud updates its agents itself: no checker, channel or Update button for what it owns.
  const cloudOwned = useStore($cloudOwnsUpdates)
  const showBackend = remote && !cloudOwned.backend

  // Refresh the running version when About opens or the active gateway changes.
  useEffect((): void => {
    // Only the running build's identity is refreshed here. The upstream update
    // checks (desktop AND backend) are deliberately not driven from this panel:
    // this fork is served by its own manifest, and the official check is what
    // produced the "GitHub API rate limit" banner.
    void refreshDesktopVersion()
  }, [connection])

  return (
    <SettingsContent>
      <VersionHero version={version} />
      <div className="mx-auto mt-4 w-full max-w-2xl">
        {!cloudOwned.client && (
          <>
            <SectionHeading icon={RefreshCw} title={t.settings.about.updates} />
            <div className="grid gap-3" id={settingElementId(SETTING_IDS.about.updates)}>
              {/* This fork ships its own channel: the update card reads
                  releases/latest/download/latest.json from AI4tools/hermes-project
                  and stages app.asar. The upstream cards are gone on purpose — they
                  queried the official stable channel through the anonymous GitHub
                  API (60 req/h, shared by the proxy IP), which is why this panel
                  used to show "cannot reach the update server". */}
              <UpdateChannelCard />
            </div>
          </>
        )}
        {version && <VersionDetails version={version} />}
        {includeUninstall && <UninstallSection />}
      </div>
    </SettingsContent>
  )
}
