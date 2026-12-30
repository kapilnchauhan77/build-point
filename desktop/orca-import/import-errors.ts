export const failures = {
  missing:
    'No Orca profile was found here. Choose the Orca data folder containing orca-profile-index.json or orca-data.json.',
  unsafe:
    'Choose a local Orca data folder with regular files. Links, nested app data and unsupported files cannot be imported.',
  changed: 'Orca data changed during the import. Quit Orca, then review a new preview.',
  reconcile:
    'Orca has unresolved chat history from an older version. Open the latest Orca, let it finish recovering chats, check your history, then quit Orca and preview again.',
  diverged:
    'Orca’s current and legacy profile files disagree. Open Orca to resolve the conflict, quit it, then preview again.',
  invalid:
    'This copy of Orca data is damaged or uses an unsupported version. Open it in Orca first, then try again.',
  large:
    'This import exceeds the local snapshot limit. Use a smaller profile or free up storage and try again.',
  space: 'There is not enough free space for the import. Free up disk space and try again.',
  expired: 'This preview is no longer available. Review the import again.',
  busy: 'Another import is in progress. Finish that import first.',
  policy: 'Import is available in the local desktop when local profiles are allowed.',
  exists: 'A file with this name already exists. Choose a new name to save a copy.',
  attachment: 'The attachment could not be saved. Check the file and destination, then try again.',
  archive: 'This history could not be read. Reopen the imported profile and try again.',
  failed: 'The import could not finish. Check your disk space and file access, then try again.'
} as const

export type FailureCode = keyof typeof failures

export class ImportFailure extends Error {
  constructor(readonly code: FailureCode) {
    super(failures[code])
  }
}

export function failureCode(error: unknown, fallback: FailureCode = 'failed'): FailureCode {
  if (error instanceof ImportFailure) {
    return error.code
  }
  if (error instanceof Error && 'code' in error) {
    if (error.code === 'ENOSPC' || error.code === 'ERR_SQLITE_FULL') {
      return 'space'
    }
    if (error.code === 'ERR_SQLITE_ERROR') {
      return 'invalid'
    }
  }
  return fallback
}
