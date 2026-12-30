import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import {
  copyFileSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync,
  rmSync, symlinkSync, writeFileSync
} from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { compileFunction } from 'node:vm'
import { Worker } from 'node:worker_threads'
import { buildWorker } from './build-worker.mjs'
import { verifyArchiveAccess, verifyArchivePages } from './archive-verify.mjs'
import { seedSource } from './fixture.mjs'
import { verifyPreferences } from './prefs-verify.mjs'
import { verifyConversationPrivacy } from './conversation-privacy-verify.mjs'
import { verifyLineage } from './verify-lineage.mjs'
import { verifyHistory } from './history-verify.mjs'
import { verifyWorktrees } from './worktree-verify.mjs'
import { verifyCatalogRetirements } from './catalog-verify.mjs'
import { verifyFolderOwnership } from './folder-ownership-verify.mjs'
import { verifyProjectRelationships } from './project-relationships-verify.mjs'
import { verifyGroupArchive } from './group-verify.mjs'
import { verifyContinueChat } from './continue-verify.mjs'

function load(root) {
  const require = createRequire(join(root, 'package.json'))
  const { outputFiles } = require('esbuild').buildSync({
    absWorkingDir: root, bundle: true, write: false, platform: 'node', format: 'cjs',
    packages: 'external', alias: { '#shared': join(root, 'src/shared') },
    stdin: {
      resolveDir: join(root, 'src/main/build-point-import'), loader: 'ts',
      contents: `
        export { LoadedCohortMigrationOperations } from '../persistence/loading-store/profile-loading/loaded-cohort-migrations'
        export { readPrivateConversations } from './conversation-privacy'
        export { assignCatalog } from './catalog'
        export { owners, findOwner } from './catalog-utils'
        export { mergeProjectHostSetupCompatibilityState } from '../persistence/tracking-repos/project-host-compatibility'
        export { collectTerminalPreviews } from './terminal-previews'
        export { prepareImport } from './prepare-import'
        export { saveCheckedCopy, pageRequest } from './archive-access'
        export { archivePage, archiveAttachment, attachmentName, createArchive } from './archive-store'
        export { knownImports, publish, readReceipt, requireArchive, filteredCopyId } from './publish'
        export { verifyInput } from './read-snapshot'
        export { migrateProfileStateToSqlite } from '../persistence/profile-state/startup/profile-state-migration'
        export { readProfileStateDomains } from '../persistence/profile-state/documents/profile-state-domain-reader'
        export { createDefaultLocalOrcaProfile } from '#shared/orca-profiles/orca-profiles'
      `
    }
  })
  const mod = { exports: {} }
  compileFunction(outputFiles[0].text, ['module','exports','require','__filename','__dirname'])(
    mod, mod.exports, require, join(root, 'import-check.cjs'), root)
  return mod.exports
}

function bytes(path) {
  const data = []
  for (const name of readdirSync(path, { recursive: true }).sort()) {
    const file = join(path, name)
    const stat = lstatSync(file)
    if (stat.isFile()) data.push([name, stat.mtimeMs, createHash('sha256').update(readFileSync(file)).digest('hex')])
  }
  return data
}

function folder(path) {
  mkdirSync(path, { recursive: true, mode: 0o700 })
  return path
}

function verifyImportedChoices(api, work, source, target, project, fixture) {
  for (const kind of ['json', 'sqlite']) {
    const root = folder(join(work, 'detached-' + kind))
    const stage = folder(join(work, 'detached-profile-' + kind))
    const { id } = api.createDefaultLocalOrcaProfile(Date.now())
    const dir = folder(join(root, 'profiles', id))
    const dataFile = join(dir, 'orca-data.json')
    const databaseFile = join(dir, 'profile-state.db')
    const serializedState = JSON.stringify({
      schemaVersion: 1,
      settings: {
        editorFontSize: 17,
        agentDefaultSurface: 'chat',
        ...(kind === 'sqlite' ? { nativeChatResumeWorkOnRestart: false } : {}),
        codexShareHistoryAcrossAccounts: false,
        claudeOAuthUsageEnabled: false,
        nativeChatIdleCompaction: false,
        nativeChatInheritShellEnvironment: false,
        nativeChatShellEnvironmentVariables: ['OMIT_THIS_NAME'],
        nativeChatAutoContinueAfterUsageLimitDefaultedOn: true,
        nativeChatAutoContinueAfterUsageLimit: false,
        pluginSystemDefaultedOn: true,
        pluginSystemEnabled: false,
        nativeChatProviders: { claude: false, codex: true }
      },
      repos: [{ id: 'fa4e8d10-e82f-4000-866d-bfc6c78acceb', path: project, kind: 'git' }],
      bots: [{ id: 'bot', name: 'Test', chatSessionId: 'owner', folderWorkspaceId: 'shared' }],
      botShares: {
        bot: { shares: [{ kind: 'account', homeSessionId: 'fixture-session-codex' }] }
      }
    })
    writeFileSync(join(root, 'orca-profile-index.json'), JSON.stringify({
      schemaVersion: 1, activeProfileId: id, profiles: [{ id, kind: 'local', name: 'Local' }]
    }))
    writeFileSync(join(root, 'settings.json'), JSON.stringify({ 'editor.fontSize': 21 }))
    writeFileSync(join(dir, 'settings.json'), JSON.stringify({ 'editor.fontSize': 28 }))
    copyFileSync(join(source, 'agent-session-domain.db'), join(root, 'agent-session-domain.db'))
    if (kind === 'json') {
      writeFileSync(dataFile, serializedState)
    } else {
      api.migrateProfileStateToSqlite({
        profileId: id, dataFile, databaseFile, expectedLegacyJson: undefined, serializedState
      }).authority.close()
    }
    const snapshot = bytes(root)
    const { receipts } = api.prepareImport({ root, target, stage, action: 'preview', known: [] })
    const profile = receipts[0].profile
    const destination = join(stage, profile.id)
    const page = api.archivePage(destination, { action: 'list', query: '', offset: 0 })
    assert.deepEqual(page.results.map(r => r.provider), ['claude'])
    assert.equal(profile.report.unassigned, 1)
    const hidden = fixture.chats.find(chat => chat.provider === 'codex').search
    for (const [file] of bytes(destination)) {
      const content = readFileSync(join(destination, file))
      assert.ok(!content.includes(hidden) && !content.includes('fixture-session-codex'))
    }
    const domains = api.readProfileStateDomains(join(destination, 'profile-state.db'), profile.id, [
      'settings', 'chatUiLaunchTipAudience'
    ])
    assert.equal(domains.kind, 'values')
    const saved = Object.fromEntries(domains.values)
    const cohorts = new api.LoadedCohortMigrationOperations({ load: { requestSave() {} } })
    const audience = cohorts.captureChatUiLaunchTipAudience(saved)
    const restored = cohorts.carryChatUiChoices(saved, saved, audience)
    assert.equal(restored.settings.agentDefaultSurface, 'chat')
    assert.deepEqual(restored.settings.nativeChatProviders, { claude: false, codex: true })
    assert.equal(restored.settings.editorFontSize, 21)
    assert.equal(restored.settings.nativeChatResumeWorkOnRestart, false)
    assert.equal(restored.settings.codexShareHistoryAcrossAccounts, false)
    assert.equal(restored.settings.claudeOAuthUsageEnabled, false)
    assert.equal(restored.settings.nativeChatIdleCompaction, false)
    assert.equal(restored.settings.nativeChatInheritShellEnvironment, false)
    assert.ok(!JSON.stringify(restored.settings).includes('OMIT_THIS_NAME'))
    assert.equal(restored.settings.nativeChatAutoContinueAfterUsageLimit, false)
    assert.equal(restored.settings.nativeChatAutoContinueAfterUsageLimitDefaultedOn, true)
    assert.equal(restored.settings.pluginSystemEnabled, false)
    assert.equal(restored.settings.pluginSystemDefaultedOn, true)
    assert.deepEqual(bytes(root), snapshot)
  }
}

function liveCopy(api, root, target, work, fixture) {
  const db = new DatabaseSync(join(root, 'agent-session-domain.db'))
  try {
    db.exec('PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0')
    db.prepare("UPDATE agent_session_records SET record_json=json_set(record_json, '$.conversationName', ?) WHERE session_id=?")
      .run('Only present in WAL', 'fixture-session-codex')
    assert.ok(lstatSync(join(root, 'agent-session-domain.db-wal')).size > 0)
    const before = bytes(root)
    const base = api.createDefaultLocalOrcaProfile(Date.now())
    const index = { schemaVersion: 1, activeProfileId: base.id, profiles: [base] }
    const path = join(target, 'orca-profile-index.json')
    const save = (file, value) => writeFileSync(file, JSON.stringify(value))
    save(path, index)
    const old = folder(join(target, 'profiles', base.id))
    writeFileSync(join(old, 'unchanged'), 'existing data')
    const snapshot = bytes(target)
    const stage = folder(join(work, 'preview'))
    const job = { root, target, stage, known: [], action: 'preview' }
    const { receipts, fence } = api.prepareImport(job)
    const { id, report } = receipts[0].profile
    assert.equal(receipts.length, 1)
    assert.notEqual(id, base.id)
    assert.deepEqual(bytes(target), snapshot)
    assert.deepEqual(bytes(root), before)
    assert.deepEqual(readdirSync(stage), [id])
    for (const metric of ['projects', 'threads', 'messages', 'attachments']) assert.equal(report[metric], fixture[metric])
    assert.equal(report.linked, true)
    assert.ok(report.providers.includes('claude') && report.providers.includes('codex'))
    api.verifyInput(fence)
    save(path, { ...index, profiles: [{ ...base, name: 'A renamed profile' }] })
    assert.throws(() => api.publish(target, stage, receipts, index, save), e => e.code === 'changed')
    save(path, { ...index, profiles: [base, { unsupported: true }] })
    assert.throws(() => api.publish(target, stage, receipts, index, save), e => e.code === 'changed')
    save(path, index)
    const restored = bytes(target)
    assert.throws(() => api.publish(target, stage, receipts, index, () => { throw new Error('disk full') }), /disk full/)
    assert.deepEqual(bytes(target), restored)
    assert.deepEqual(readdirSync(stage), [id])
    api.publish(target, stage, receipts, index, save)
    const updated = JSON.parse(readFileSync(path, 'utf8'))
    assert.equal(updated.activeProfileId, base.id)
    assert.deepEqual(updated.profiles[0], base)
    assert.equal(updated.profiles[1].kind, 'local')
    assert.equal(updated.profiles[1].cloud, undefined)
    assert.equal(readFileSync(join(old, 'unchanged'), 'utf8'), 'existing data')
    // An earlier profile's report can include accounts or paths since removed
    // from Orca. Even the worker's duplicate list must omit those details.
    const stored = join(target, 'profiles', id, 'build-point-import.json')
    const prior = api.readReceipt(target, id)
    const sensitive = { paths: ['/previous-private-folder'], accounts: ['previous-private-account'] }
    save(stored, { ...prior, profile: { ...prior.profile, report: { ...report, ...sensitive } } })
    const duplicates = api.knownImports(target, updated)
    const badge = { id, name: updated.profiles[1].name, existing: true }
    assert.deepEqual(duplicates, [{ source: prior.source, profile: badge }])
    const repeated = api.prepareImport({ ...job, known: duplicates })
    assert.deepEqual(repeated.receipts.map((item) => item.profile), [badge])
    assert.ok(!JSON.stringify(repeated).includes('previous-private-'))
    assert.throws(() => api.publish(target, stage, repeated.receipts, updated, save))
    assert.deepEqual(api.readReceipt(target, id).profile.report.paths, sensitive.paths)
    save(stored, prior)
    assert.deepEqual(readdirSync(stage), [])
    assert.throws(() => api.publish(target, stage, receipts, updated, save))
    const destination = join(target, 'profiles', id)
    const page = (q) => api.archivePage(destination, { action: 'list', query: q, offset: 0 })
    const domains = api.readProfileStateDomains(join(destination, 'profile-state.db'), id, ['repos', 'projects', 'settings'])
    assert.equal(domains.kind, 'values')
    assert.equal(domains.values.get('settings').editorFontSize, fixture.editorFontSize)
    assert.equal(domains.values.get('settings').theme, fixture.theme)
    assert.equal(domains.values.get('settings').nativeChatResumeWorkOnRestart, true)
    assert.equal(domains.values.get('projects')[1].members[0].repoId, domains.values.get('repos')[0].id)
    for (const [file] of bytes(destination)) {
      assert.ok(!readFileSync(join(destination, file)).includes('fixture-must-stay-in-orca-9831'))
    }
    assert.equal(page('Only present in WAL').results.length, 1)
    assert.equal(page('does not exist').results.length, 0)
    for (const chat of fixture.chats) {
      const found = page(chat.search)
      assert.equal(found.results.length, 1)
      const thread = found.results[0]
      assert.equal(thread.closed, true)
      const messages = api.archivePage(destination, { action: 'messages', thread: thread.id, before: 0 })
      assert.deepEqual(messages.results.map((x) => x.text), [chat.prompt, chat.answer])
    }
    assert.equal(api.attachmentName(destination, 1), fixture.attachmentName)
    const [image] = bytes(root).filter(([key]) => key.endsWith(fixture.attachmentName))
    assert.deepEqual(readFileSync(api.archiveAttachment(destination, 1)), readFileSync(join(root, image[0])))
    assert.throws(() => api.archiveAttachment(destination, -1))
    const manifest = join(destination, 'build-point-import.json')
    const fresh = api.readReceipt(target, id)
    assert.equal(fresh.version, 2)
    api.requireArchive(fresh, id, id)
    const locked = error => error.code === 'archive'
    assert.throws(() => api.requireArchive(fresh, id, base.id), locked)
    assert.throws(() => api.requireArchive(undefined, id, id), locked)
    save(manifest, { ...fresh, version: 3 })
    assert.throws(() => api.readReceipt(target, id), locked)
    save(manifest, { ...fresh, version: 1 })
    const legacyReceipt = api.readReceipt(target, id)
    assert.equal(legacyReceipt.version, 1)
    assert.throws(() => api.requireArchive(legacyReceipt, id, id), locked)
    const originals = bytes(destination)
    const known = api.knownImports(target, updated)
    assert.deepEqual(known, [])
    const replacement = api.prepareImport({ ...job, known })
    const [copy] = replacement.receipts
    assert.equal(copy.version, 2)
    assert.notEqual(copy.profile.id, id)
    assert.throws(() => api.publish(target, stage, [{ ...copy, version: 1 }], updated, save))
    api.publish(target, stage, replacement.receipts, updated, save)
    const next = JSON.parse(readFileSync(path, 'utf8'))
    assert.deepEqual(next.profiles.slice(0, 2), updated.profiles)
    assert.notEqual(next.profiles[1].name, next.profiles[2].name)
    assert.deepEqual(bytes(destination), originals)
    assert.deepEqual(api.knownImports(target, next).map(item => item.profile.id), [copy.profile.id])
    const activeLegacy = { ...next, activeProfileId: id }
    const match = copy.profile.id
    assert.equal(api.filteredCopyId(target, activeLegacy, legacyReceipt), match)
    assert.equal(api.filteredCopyId(target, activeLegacy, fresh), undefined)
    assert.equal(api.filteredCopyId(target, next, legacyReceipt), undefined)
    assert.equal(api.filteredCopyId(target, activeLegacy, undefined), undefined)
    assert.equal(api.filteredCopyId(target, activeLegacy, { ...legacyReceipt, source: 'a'.repeat(64) }), undefined)
    const withProfiles = (...profiles) => ({ ...activeLegacy, profiles })
    const [initial, oldProfile, filtered] = next.profiles
    assert.equal(api.filteredCopyId(target, withProfiles(initial, oldProfile), legacyReceipt), undefined)
    assert.equal(api.filteredCopyId(target, withProfiles(initial, oldProfile, { ...filtered, name: 'Renamed' }), legacyReceipt), match)
    assert.equal(api.filteredCopyId(target, withProfiles(initial, oldProfile, filtered, filtered), legacyReceipt), undefined)
    assert.equal(api.filteredCopyId(target, withProfiles(initial, oldProfile, { ...filtered, kind: 'cloud-linked' }), legacyReceipt), undefined)
    const copyReceipt = join(target, 'profiles', match, 'build-point-import.json')
    const originalCopy = readFileSync(copyReceipt)
    save(copyReceipt, { ...copy, version: 1 })
    assert.equal(api.filteredCopyId(target, activeLegacy, legacyReceipt), undefined)
    save(copyReceipt, { ...copy, profile: { ...copy.profile, id } })
    assert.equal(api.filteredCopyId(target, activeLegacy, legacyReceipt), undefined)
    writeFileSync(copyReceipt, originalCopy)
    assert.equal(api.filteredCopyId(target, activeLegacy, legacyReceipt), match)
    assert.throws(() => api.requireArchive(legacyReceipt, id, match), locked)
    assert.throws(() => api.requireArchive(copy, id, match), locked)
    assert.deepEqual(bytes(destination), originals)
    assert.deepEqual(bytes(root), before)
    db.exec('UPDATE agent_session_records SET record_json=record_json || char(32)')
    assert.throws(() => api.verifyInput(fence), (err) => err.code === 'changed')
  } finally {
    db.close()
  }
}

function legacy(api, root, target, work, project) {
  const folderName = join(work, 'older')
  const data = join(folder(folderName), 'orca-data.json')
  const job = { root: folderName, target, stage: folder(join(work,'legacy')), known: [], action: 'preview' }
  symlinkSync(join(root, 'orca-profile-index.json'), data)
  assert.throws(() => api.prepareImport(job), (e) => e.code === 'unsafe')
  rmSync(data)
  writeFileSync(data, JSON.stringify({ schemaVersion: 1, settings: { theme: 'dark' }, repos: [
    { id: 'x', path: project, kind: 'folder', hookSettings: { setup: 'must stay inert' } },
    { id: 'y', path: project, executionHostId: 'runtime:other', connectionId: null },
    { id: 'z', path: join(project, 'missing') }
  ] }))
  const dataFile = join(folderName, 'profile-state.db')
  writeFileSync(dataFile + '.authority', '')
  assert.throws(() => api.prepareImport(job), (e) => e.code === 'invalid')
  rmSync(dataFile + '.authority')
  const copy = api.prepareImport(job)
  const { report } = copy.receipts[0].profile
  assert.equal(report.legacy, true)
  assert.equal(report.projects, 1)
  assert.equal(report.otherProjects, 2)
  assert.throws(() => api.prepareImport({ ...job, root: target }), (e) => e.code === 'unsafe')
}

function mixedStorage(api, work, target, project) {
  const id = api.createDefaultLocalOrcaProfile(Date.now()).id
  const root = folder(join(work, 'both-formats'))
  const dir = folder(join(root, 'profiles', id))
  const dataFile = join(dir, 'orca-data.json')
  const databaseFile = join(dir, 'profile-state.db')
  const serializedState = JSON.stringify({
    schemaVersion: 1, settings: { theme: 'light' }, repos: [{ id: 'local', path: project, kind: 'folder' }]
  })
  const expectedLegacyJson = '\uFEFF' + serializedState + '\n'
  writeFileSync(dataFile, expectedLegacyJson)
  writeFileSync(join(root, 'orca-profile-index.json'), JSON.stringify({
    schemaVersion: 1, activeProfileId: id, profiles: [{ id, kind: 'local', name: 'Legacy' }]
  }))
  api.migrateProfileStateToSqlite({ profileId: id, dataFile, databaseFile, expectedLegacyJson, serializedState }).authority.close()
  const preview = name => api.prepareImport({ root, target, action: 'preview', known: [], stage: folder(join(work, name)) })
  const before = bytes(root)
  const matching = preview('accepted-pair')
  assert.equal(matching.receipts[0].profile.report.projects, 1)
  assert.deepEqual(bytes(root), before)
  api.verifyInput(matching.fence)
  writeFileSync(dataFile, serializedState)
  assert.throws(() => api.verifyInput(matching.fence), e => e.code === 'changed')
  assert.throws(() => preview('diverged-pair'), e => e.code === 'diverged')
  rmSync(dataFile)
  const sqliteOnly = preview('current-db')
  api.verifyInput(sqliteOnly.fence)
  writeFileSync(dataFile, expectedLegacyJson)
  assert.throws(() => api.verifyInput(sqliteOnly.fence), e => e.code === 'changed')
}

function multipleProfiles(api, work, root, fixture) {
  const indexFile = join(root, 'orca-profile-index.json')
  const a = JSON.parse(readFileSync(indexFile, 'utf8'))
  const id = 'local-other'
  const profile = folder(join(root, 'profiles', id))
  const checkout = folder(join(work, 'second-checkout'))
  const repoId = 'ae857574-517a-479e-82c2-78fe38691247'
  const store = join(profile, 'orca-data.json')
  const db = new DatabaseSync(join(root, 'agent-session-domain.db'))
  const split = 'fixture-session-codex'
  const state = db.prepare('SELECT workspace_id FROM journal_chat_state WHERE session_id=?').get(split)
  const previousId = state.workspace_id.split('::')[0]
  const workspace = state.workspace_id.replace(previousId, repoId)
  try {
    db.prepare('UPDATE journal_chat_state SET workspace_id=? WHERE session_id=?').run(workspace, split)
    db.prepare('UPDATE agent_session_records SET record_json=replace(record_json,?,?) WHERE session_id=?')
      .run(state.workspace_id, workspace, split)
  } finally { db.close() }
  const save = (path, item) => writeFileSync(path, JSON.stringify(item))
  const data = {
    settings: { theme: 'dark' },
    repos: [{ id: repoId, path: checkout, displayName: 'Second checkout', kind: 'folder' }]
  }
  save(store, data)
  // Names collide on purpose. Report and publish by opaque id, never by display name.
  save(indexFile, { ...a, profiles: [...a.profiles, { id, name: fixture.profileName, kind: 'local' }] })
  const before = bytes(root)
  const target = folder(join(work, 'two-target'))
  const old = api.createDefaultLocalOrcaProfile(Date.now())
  const index = { schemaVersion: 1, activeProfileId: old.id, profiles: [old] }
  const targetIndex = join(target, 'orca-profile-index.json')
  save(targetIndex, index)
  const stage = folder(join(work, 'two-review'))
  const job = { action: 'preview', root, target, stage, known: [] }
  const { receipts } = api.prepareImport(job)
  assert.equal(receipts.length, 2)
  const owners = receipts.map(item => item.profile)
  assert.deepEqual(owners.map(p => p.report.threads), [1, 1])
  assert.deepEqual(owners.map(p => p.report.messages), [2, 2])
  for (const [i, item] of owners.entries()) {
    const page = api.archivePage(join(stage, item.id), { action: 'list', query: '', offset: 0 })
    assert.equal(page.results.length, 1)
    assert.equal(page.results[0].provider, i === 1 ? 'codex' : 'claude')
  }
  const [selected] = api.publish(target, stage, [receipts[1]], index, save)
  const next = JSON.parse(readFileSync(targetIndex))
  assert.equal(next.profiles.length, 2)
  assert.equal(next.activeProfileId, old.id)
  assert.equal(next.profiles[1].id, selected.id)
  assert.deepEqual(readdirSync(stage), [owners[0].id])
  const known = api.knownImports(target, next)
  const again = folder(join(work, 'two-retry'))
  const nextPreview = api.prepareImport({ ...job, stage: again, known })
  assert.deepEqual(nextPreview.receipts.map(item => !!item.profile.existing), [false, true])
  const [other] = api.publish(target, again, [nextPreview.receipts[0]], next, save)
  assert.notEqual(other.name, selected.name)
  assert.equal(JSON.parse(readFileSync(targetIndex)).profiles.length, 3)
  assert.deepEqual(before, bytes(root))
  save(store, { ...data, repos: [...data.repos,
    { id: previousId, path: folder(join(work, 'ambiguous')), kind: 'folder' }] })
  const ambiguous = api.prepareImport({ ...job, stage: folder(join(work, 'two-overlap')) })
  assert.deepEqual(ambiguous.receipts.map(item => item.profile.report.threads), [0, 1])
  assert.deepEqual(ambiguous.receipts.map(item => item.profile.report.unassigned), [1, 1])
  console.log('Two identically named profiles, selective publication and ambiguous workspaces passed')
}

async function verifyWorker(stage, work, root, target) {
  const entry = join(work, 'import.cjs')
  buildWorker(stage, entry)
  const run = (workerData) => new Promise((resolve, reject) => {
    const worker = new Worker(entry, { workerData, execArgv: [] })
    let message
    worker.once('message', (m) => { message = m })
    worker.once('error', reject)
    worker.once('exit', (code) => {
      if (!code && message?.ok) resolve(message.result)
      else reject(new Error('Import worker failed: ' + (message?.code ?? code)))
    })
  })
  const folderName = folder(join(work, 'worker'))
  const result = await run({ action: 'preview', root, target, known: [], stage: folderName })
  const [item] = result.receipts
  assert.equal(item.profile.report.messages, 4)
  await run({ action: 'verify', fence: result.fence })
  const page = await run({
    action: 'query', directory: join(folderName, item.profile.id),
    query: { action: 'list', query: 'saffron-parcel-8472', offset: 0 }
  })
  assert.equal(page.results.length, 1)
}

export async function verifyImport(stage) {
  verifyPreferences(stage)
  await verifyHistory(stage)
  await verifyGroupArchive(stage)
  await verifyContinueChat(stage)
  const api = load(stage)
  const work = mkdtempSync(join(realpathSync(tmpdir()), 'bp-import-verification-'))
  try {
    await verifyArchiveAccess(api, folder(join(work, 'archive-access')))
    verifyArchivePages(api, folder(join(work, 'archive-pages')))
    const root = folder(join(work, 'source'))
    const target = folder(join(work, 'target'))
    const project = folder(join(work, 'checkout'))
    folder(join(project, '.git'))
    verifyWorktrees(api, project)
    verifyCatalogRetirements(api, work)
    verifyFolderOwnership(api, project)
    verifyProjectRelationships(api, project)
    const fixture = await seedSource(stage, root, project)
    verifyImportedChoices(api, work, root, target, project, fixture)
    verifyConversationPrivacy(api, work)
    await verifyLineage(api, stage, work, project)
    await verifyWorker(stage, work, root, target)
    liveCopy(api, root, target, work, fixture)
    legacy(api, root, target, work, project)
    mixedStorage(api, work, target, project)
    multipleProfiles(api, work, root, fixture)
    console.log('Private one-time import, WAL, search, drafts, profile integrity, ownership and rollback passed')
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  if (process.argv.length !== 3) throw new Error('Provide the staged desktop source directory')
  await verifyImport(realpathSync(process.argv[2]))
}
