// Synthetic input for the one-time importer. Never discover or open a desktop's profile.
import { lstatSync, mkdirSync, readdirSync, realpathSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { isAbsolute, join, resolve, sep } from 'node:path'
import { compileFunction } from 'node:vm'

const timestamp = Date.UTC(2026, 5, 12, 14)
const uploadId = 'a054f60d-f19c-4ee2-b681-581ad0672bcf'
const attachmentName = 'sample.png'
const canary = 'fixture-must-stay-in-orca-9831'
const project = 'Juniper'
const standalone = 'Juniper Lab'
const chats = [
  {
    title: 'Parser review',
    provider: 'claude',
    search: 'saffron-parcel-8472',
    prompt: 'Could you show a parser that keeps the original spacing?',
    answer:
      'Keep the spaces inside the quoted value.\n\n```ts\nconst label = "saffron-parcel-8472"\nconst parse = (line: string) => line.slice(1, -1)\n```'
  },
  {
    title: 'Renderer test',
    provider: 'codex',
    search: 'cobalt-orbit-5194',
    prompt: 'What should the empty state display?',
    answer:
      'Use a plain label when there are no matches.\n\n```ts\nconst label = "cobalt-orbit-5194"\nconst empty = "No matches"\n```'
  }
]

function checkPaths(root, projectDir) {
  if (!isAbsolute(root) || !isAbsolute(projectDir)) {
    throw new Error('Use absolute fixture paths')
  }
  const info = lstatSync(root)
  if (
    !info.isDirectory() ||
    info.mode & 0o077 ||
    info.uid !== process.getuid?.() ||
    realpathSync(root) !== root ||
    readdirSync(root).length
  ) {
    throw new Error('A private empty owned fixture directory is required')
  }
  if (
    root === projectDir ||
    root.startsWith(projectDir + sep) ||
    projectDir.startsWith(root + sep)
  ) {
    throw new Error('Keep the synthetic checkout separate from the source')
  }
  const dir = lstatSync(projectDir, { throwIfNoEntry: false })
  // The hidden Linux proof mounts its synthetic checkout at this exact guest-only location.
  if (!dir && projectDir === '/fixture/projects/Juniper') {
    return
  }
  if (
    !dir?.isDirectory() ||
    dir.uid !== info.uid ||
    realpathSync(projectDir) !== projectDir ||
    !lstatSync(join(projectDir, '.git')).isDirectory()
  ) {
    throw new Error('Use an owned local Git fixture')
  }
}

function pinned(stage) {
  const require = createRequire(join(stage, 'package.json'))
  const { buildSync } = require('esbuild')
  const compiled = buildSync({
    absWorkingDir: stage,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    write: false,
    packages: 'external',
    alias: { '#shared': join(stage, 'src/shared') },
    stdin: {
      loader: 'ts',
      resolveDir: join(stage, 'src/main'),
      contents: `
        export { getDefaultPersistedState } from '#shared/orca-profiles/constants'
        export { createDefaultLocalOrcaProfile, ORCA_PROFILE_INDEX_SCHEMA_VERSION } from '#shared/orca-profiles/orca-profiles'
        export { projectCompatibilityFromRepos } from '#shared/project/catalog/project-compatibility-merge'
        export { getRepoMainWorktreeId } from '#shared/worktree/id'
        export { buildStandaloneProjectRecord } from './persistence/tracking-repos/project-record-mutations'
        export { migrateProfileStateToSqlite } from './persistence/profile-state/startup/profile-state-migration'
        export { default as Database } from './sqlite/sync-database'
        export { migrateJournalDomainSchema } from './native-chat/agent-session-journal/database/journal-domain-migrations'
        export { agentSessionLeaseFixture, agentSessionRecordFixture } from '#shared/agent-session/lifecycle/records/agent-session-record.test-fixture'
        export { encodeAgentSessionRecord } from '#shared/agent-session/lifecycle/records/agent-session-record-stored-form'
        export { isPersistedAgentSessionRecord } from '#shared/agent-session/lifecycle/agent-session-record'
        export { codexProviderHandle } from '#shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle-encoding'
      `
    }
  })
  const module = { exports: {} }
  compileFunction(compiled.outputFiles[0].text, [
    'module',
    'exports',
    'require',
    '__filename',
    '__dirname'
  ])(module, module.exports, require, join(stage, 'fixture.cjs'), stage)
  return module.exports
}

function saveProfile(api, root, projectDir, profileId) {
  const state = api.getDefaultPersistedState(join(root, 'synthetic-home'))
  const repo = {
    id: 'fa4e8d10-e82f-4000-866d-bfc6c78acceb',
    path: projectDir,
    displayName: project,
    badgeColor: '#0f766e',
    kind: 'git',
    addedAt: timestamp
  }
  state.repos = [repo]
  Object.assign(state, api.projectCompatibilityFromRepos(state.repos))
  state.projects.push(
    api.buildStandaloneProjectRecord(
      state.projects,
      {
        id: 'proj_c7f4cd29-712e-45f2-aa8b-58404848fb07',
        displayName: standalone,
        members: [{ id: 'juniper-member', displayName: project, kind: 'git', repoId: repo.id }]
      },
      timestamp
    )
  )
  Object.assign(state.settings, {
    theme: 'light',
    editorFontSize: 17,
    defaultTuiAgent: 'claude',
    nativeChatProviders: { claude: true, codex: true },
    agentLaunchChoices: {
      claude: { model: 'sonnet', options: { effort: 'high' } },
      codex: { model: 'gpt-5.4', options: { effort: 'high' } }
    },
    nativeChatSessionOptions: {
      claude: { interactiveByAccount: { system: { model: 'sonnet' } } },
      codex: { interactive: { model: 'gpt-5.4' } }
    },
    githubToken: canary,
    opencodeSessionCookie: canary,
    agentDefaultEnv: { claude: { SYNTHETIC_IMPORT_TOKEN: canary } }
  })
  const profiles = join(root, 'profiles')
  const dir = join(profiles, profileId)
  mkdirSync(profiles, { mode: 0o700 })
  mkdirSync(dir, { mode: 0o700 })
  const { authority } = api.migrateProfileStateToSqlite({
    profileId,
    databaseFile: join(dir, 'profile-state.db'),
    dataFile: join(dir, 'orca-data.json'),
    serializedState: JSON.stringify(state),
    expectedLegacyJson: undefined
  })
  authority.close()
  return api.getRepoMainWorktreeId(repo)
}

const fresh = (path, bytes) => writeFileSync(path, bytes, { mode: 0o600, flag: 'wx' })

function saveChats(api, root, workspaceId) {
  const uploads = join(root, 'agent-session-attachments')
  const file = join(uploads, uploadId, attachmentName)
  mkdirSync(uploads, { mode: 0o700 })
  mkdirSync(join(uploads, uploadId), { mode: 0o700 })
  fresh(
    file,
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      'base64'
    )
  )
  const database = join(root, 'agent-session-domain.db')
  fresh(database, '')
  const db = new api.Database(database, { fileMustExist: true })
  try {
    api.migrateJournalDomainSchema(db)
    db.exec(`BEGIN;
      INSERT INTO agent_session_store_meta VALUES
        ('session_tabs_recorded','1'),('background_sessions_backfilled','1'),('background_sessions_rows','1')`)
    for (const [index, chat] of chats.entries()) {
      const sessionId = `fixture-session-${chat.provider}`
      const epoch = `fixture-epoch-${chat.provider}`
      const createdAt = timestamp + 10000 * (index + 1)
      const updatedAt = createdAt + 2000
      const lease = api.agentSessionLeaseFixture({
        sessionId,
        claimStatus: 'released',
        ownerProcess: null,
        reservedSpawnToken: null,
        provenHandleLinkId: null,
        claimKeyId: canary
      })
      const record = api.agentSessionRecordFixture(lease)
      record.location.workspaceId = workspaceId
      record.accountHome = {
        variable: chat.provider === 'codex' ? 'CODEX_HOME' : 'CLAUDE_CONFIG_DIR',
        path: join(root, 'synthetic-home', `.${chat.provider}`)
      }
      if (chat.provider === 'codex') {
        record.providerHandleChain[0].handle = api.codexProviderHandle('codex-fixture')
      }
      const stored = api.encodeAgentSessionRecord({
        ...record,
        provider: chat.provider,
        conversationName: chat.title,
        conversationNameSource: 'user',
        createdAt,
        updatedAt
      })
      if (!api.isPersistedAgentSessionRecord(stored)) {
        throw new Error('Fixture schema changed')
      }
      db.prepare('INSERT INTO agent_session_records(session_id,record_json) VALUES (?,?)').run(
        sessionId,
        JSON.stringify(stored)
      )
      db.prepare(`INSERT INTO journal_chat_state(session_id,workspace_id,epoch,last_sequence,last_activity_at)
        VALUES (?,?,?,2,?)`).run(sessionId, workspaceId, epoch, updatedAt)
      for (const [role, text, sequence, observedAt] of [
        ['user', chat.prompt, 1, createdAt],
        ['assistant', chat.answer, 2, updatedAt]
      ]) {
        const blocks = [{ type: 'text', text }]
        if (index === 0 && role === 'user') {
          blocks.push({ type: 'image-ref', path: file })
          db.prepare('INSERT INTO agent_session_attachment_claims VALUES(?,?,?)').run(
            uploadId,
            sessionId,
            createdAt
          )
        }
        const item = {
          itemId: `message-${sequence}`,
          revision: 1,
          sequence,
          observedAt,
          body: { kind: 'message', role, blocks, state: 'completed' }
        }
        db.prepare(`INSERT INTO journal_items
          (session_id,epoch,item_id,ordinal,revision,sequence,sequence_index,owner_fence,kind,message_role,payload_json)
          VALUES(?,?,?,?,1,?,0,0,'message',?,?)`).run(
          sessionId,
          epoch,
          item.itemId,
          sequence,
          sequence,
          role,
          JSON.stringify(item)
        )
      }
    }
    db.exec('COMMIT')
  } finally {
    db.close()
  }
}

export async function seedSource(stage, root, projectDir) {
  checkPaths(root, projectDir)
  const api = pinned(resolve(stage))
  checkPaths(root, projectDir)
  const profile = {
    ...api.createDefaultLocalOrcaProfile(timestamp),
    name: 'Orca Lab',
    kind: 'cloud-linked',
    avatar: { kind: 'initials', initials: 'OL', color: 'neutral' },
    cloud: {
      userId: 'synthetic-orca-lab',
      cloudProfileId: 'synthetic-cloud-profile',
      email: 'lab@example.invalid',
      displayName: 'Orca Lab',
      linkedAt: timestamp
    }
  }
  const workspaceId = saveProfile(api, root, projectDir, profile.id)
  saveChats(api, root, workspaceId)
  fresh(
    join(root, 'orca-profile-index.json'),
    JSON.stringify({
      schemaVersion: api.ORCA_PROFILE_INDEX_SCHEMA_VERSION,
      activeProfileId: profile.id,
      profiles: [profile]
    })
  )
  return {
    profileId: profile.id,
    profileName: profile.name,
    project,
    standalone,
    projects: 2,
    threads: 2,
    messages: 4,
    attachments: 1,
    attachmentName,
    theme: 'light',
    editorFontSize: 17,
    chats: structuredClone(chats)
  }
}
