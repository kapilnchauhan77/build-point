import { join } from 'node:path'
import { homedir } from 'node:os'
import { isPlainRecord } from '#shared/validation/plain-record'
import type { ImportReport } from '#shared/build-point/orca-archive'
import { NEW_PROFILE_CHAT_UI_LAUNCH_TIP_AUDIENCE } from '#shared/feature-education/chat-ui-launch-tip-audience'
import { getDefaultPersistedState } from '#shared/orca-profiles/constants'
import { migrateProfileStateToSqlite } from '../persistence/profile-state/startup/profile-state-migration'
import { mapPreferences } from './prefs-map'
import { assignCatalog } from './catalog'
import { number, type Fields } from './catalog-utils'

export function prepareFreshProfile(
  dir: string,
  profileId: string,
  fields: Fields,
  blocked: string[],
  config: {
    settings?: ReadonlyMap<string, unknown>
    keybindings?: Record<string, unknown>
    warnings: number
  },
  flags: { linked: boolean; legacy: boolean }
): ImportReport {
  const mapped = mapPreferences(fields.get('settings'), config.settings, config.keybindings)
  const report: ImportReport = {
    projects: 0,
    paths: [],
    folders: 0,
    otherProjects: 0,
    unavailable: [],
    settings: Object.keys(mapped.settings).length,
    skippedSettings: mapped.skipped,
    providers: mapped.providers,
    accounts: mapped.accounts,
    threads: 0,
    previews: 0,
    rooms: 0,
    messages: 0,
    attachments: 0,
    bots: 0,
    incomplete: 0,
    unsupported: 0,
    empty: 0,
    attachment: 0,
    unassigned: 0,
    configWarnings: config.warnings,
    ...flags
  }
  const state = getDefaultPersistedState(homedir())
  // A newly created profile has no retired Chat UI toggle. Without this seed,
  // the first desktop load treats explicit provider choices as legacy defaults.
  state.chatUiLaunchTipAudience = NEW_PROFILE_CHAT_UI_LAUNCH_TIP_AUDIENCE
  // An imported profile already existed. As on an upgrade, a missing choice
  // keeps automatic recovery off. Never opt in above the local host default.
  state.settings = {
    ...state.settings,
    ...mapped.settings,
    nativeChatResumeWorkOnRestart:
      state.settings.nativeChatResumeWorkOnRestart === true &&
      mapped.settings.nativeChatResumeWorkOnRestart === true
  }
  const ui = fields.get('ui')
  if (isPlainRecord(ui)) {
    state.ui.sidebarWidth = Math.min(
      480,
      Math.max(180, number(ui.sidebarWidth, state.ui.sidebarWidth))
    )
    state.ui.rightSidebarWidth = Math.min(
      640,
      Math.max(240, number(ui.rightSidebarWidth, state.ui.rightSidebarWidth))
    )
    if (typeof ui.rightSidebarOpen === 'boolean') {
      state.ui.rightSidebarOpen = ui.rightSidebarOpen
    }
    if (ui.activityBarPosition === 'side' || ui.activityBarPosition === 'top') {
      state.ui.activityBarPosition = ui.activityBarPosition
    }
    if (
      ui.groupBy === 'repo' ||
      ui.groupBy === 'none' ||
      ui.groupBy === 'workspace-status' ||
      ui.groupBy === 'pr-status'
    ) {
      state.ui.groupBy = ui.groupBy
    }
    if (
      ui.sortBy === 'recent' ||
      ui.sortBy === 'name' ||
      ui.sortBy === 'smart' ||
      ui.sortBy === 'manual' ||
      ui.sortBy === 'repo'
    ) {
      state.ui.sortBy = ui.sortBy
    }
  }
  assignCatalog(state, fields, report, blocked)
  state.onboarding.closedAt = Date.now()
  state.onboarding.outcome = 'dismissed'
  state.onboarding.checklist.dismissed = true
  const migrated = migrateProfileStateToSqlite({
    profileId,
    dataFile: join(dir, 'orca-data.json'),
    databaseFile: join(dir, 'profile-state.db'),
    expectedLegacyJson: undefined,
    serializedState: JSON.stringify(state)
  })
  migrated.authority.close()
  return report
}
