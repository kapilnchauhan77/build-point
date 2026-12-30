import { lstatSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const notice = 'Build Point terminal integration approved v1\n'
const file = (profile: string) => join(profile, 'terminal-integration-v1')

// Hook registration modifies provider configuration shared with other tools.
// Only an explicit choice in this desktop's own profile can opt in.
export function approved(profile: string): boolean {
  try {
    const info = lstatSync(file(profile))
    return (
      info.isFile() &&
      info.uid === process.getuid?.() &&
      (info.mode & 0o077) === 0 &&
      info.nlink === 1 &&
      info.size === notice.length &&
      readFileSync(file(profile), 'utf8') === notice
    )
  } catch {
    return false
  }
}

export function saveApproval(profile: string, allow: boolean): void {
  if (allow) {
    writeFileSync(file(profile), notice, { flag: 'wx', mode: 0o600 })
  } else if (approved(profile)) {
    unlinkSync(file(profile))
  }
  if (approved(profile) !== allow) {
    throw new Error('Unable to confirm terminal integration preferences')
  }
}

export function canConfigureHooks(): boolean {
  return (
    process.env.ORCA_BACKGROUND_LAUNCH !== '1' &&
    process.env.ORCA_ORCAD_SIDECAR !== '1' &&
    process.env.BUILD_POINT_ISOLATED_ROOMS !== '1' &&
    process.env.ORCA_E2E_HEADLESS !== '1' &&
    !process.argv.includes('--serve')
  )
}
