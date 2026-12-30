// A restored project should open directly onto its files and threads. Keep
// onboarding, manual tips, user-initiated previews and permission prompts.
// Don't dismiss a card by writing a choice into any local or remote profile.
const renderer = 'src/renderer/src/'
const startup = renderer + 'app-shell/startup/'
const policy = startup + 'build-point-promotions.ts'
const policyImport = "import { offerStartupPromotions } from '@/app-shell/startup/build-point-promotions'\n"

export function prepareQuietStart({ edit, write }) {
  write(policy, 'export const offerStartupPromotions: boolean = false\n')

  // The product disables upstream telemetry in the main process. It must
  // never ask users to opt into collection that the app cannot enable.
  edit(renderer + 'app-shell/AppRootSurfaces.tsx', [
    ["import { TelemetryFirstLaunchSurface } from '../components/onboarding/telemetry/TelemetryFirstLaunchSurface'\n", ''],
    ['  const telemetryOptedIn = useAppStore(surfaceSettings.selectAppRootSurfaceTelemetryOptedIn)\n', ''],
    [`      {/* Mount once per session; the internal gate selects pre-telemetry users. */}
      <OverlayBoundary boundaryId="overlay.telemetry-first-launch" resetKey={telemetryOptedIn}>
        <TelemetryFirstLaunchSurface />
      </OverlayBoundary>
`, ''],
  ])

  edit(startup + 'use-onboarding-and-feature-tips.ts', [
    ['import { onOnboardingReopened }', policyImport + 'import { onOnboardingReopened }'],
    ['const needsBotTipCheck =\n', 'const needsBotTipCheck =\n    offerStartupPromotions &&\n'],
    ['if (!onboardingSettled) {', 'if (!offerStartupPromotions || !onboardingSettled) {'],
    ['if (!isMainWindow()) {', 'if (!offerStartupPromotions || !isMainWindow()) {'],
  ])
  edit(renderer + 'components/sidebar/unified-intro/UnifiedSidebarIntroHost.tsx', [
    ['import { offersUnifiedSidebar }', policyImport + 'import { offersUnifiedSidebar }'],
    ['if (blocked || sectionsPreviewed || !offersUnifiedSidebar(settings)) {',
     'if (!offerStartupPromotions || blocked || sectionsPreviewed || !offersUnifiedSidebar(settings)) {'],
  ])
  edit(renderer + 'components/bots/sidebar/sidebar-bots-card-pitch.ts', [
    ['import { selectProactiveSurfaceBusy }', policyImport + 'import { selectProactiveSurfaceBusy }'],
    ['const pitch =\n    persistedUIReady &&', 'const pitch =\n    offerStartupPromotions &&\n    persistedUIReady &&'],
  ])
}

export function verifyQuietStart(read, assert) {
  const root = read(renderer + 'app-shell/AppRootSurfaces.tsx')
  assert.doesNotMatch(root, /TelemetryFirstLaunchSurface|overlay\.telemetry-first-launch/)
  assert.match(root, /<PluginInstallTrustDialogHost \/>/)
  assert.match(root, /<FeatureTipsModal \/>/)
  assert.equal(read(policy).trim(), 'export const offerStartupPromotions: boolean = false')
  const tips = read(startup + 'use-onboarding-and-feature-tips.ts')
  assert.match(tips, /!offerStartupPromotions \|\| !isMainWindow\(\)/)
  assert.match(tips, /onOnboardingReopened\(setOnboarding\)/)
  const sidebar = read(renderer + 'components/sidebar/unified-intro/UnifiedSidebarIntroHost.tsx')
  assert.match(sidebar, /!offerStartupPromotions \|\| blocked \|\| sectionsPreviewed/)
  assert.match(sidebar, /<UnifiedSidebarOutroCard \/>/)
  assert.match(read(renderer + 'components/bots/sidebar/sidebar-bots-card-pitch.ts'),
    /const pitch =\s+offerStartupPromotions &&\s+persistedUIReady/)
}
