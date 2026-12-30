import assert from 'node:assert/strict'

import { lstatSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export async function verifyArchiveAccess(api, folder) {
  const base = { action: 'messages', thread: 1, before: 0 }
  for (const args of [{ after: 1 }, { around: 345 }, { before: 22 }, {}]) {
    assert.deepEqual(api.pageRequest({ ...base, ...args }), { ...base, ...args })
  }
  for (const args of [
    { after: 0 }, { around: -1 }, { after: 1, around: 2 }, { before: 1, after: 2 },
    { before: '0' }, { thread: 1.5 }, { around: Number.MAX_SAFE_INTEGER + 1 }
  ]) assert.throws(() => api.pageRequest({ ...base, ...args }), e => e.code === 'archive')
  for (const query of ['bad\0input', 'x'.repeat(201)]) {
    assert.throws(() => api.pageRequest({ action: 'list', query, offset: 0 }), e => e.code === 'archive')
  }
  const source = join(folder, 'upload')
  const output = join(folder, 'example.txt')
  writeFileSync(source, 'hello\n'.repeat(98_765))
  const expected = lstatSync(source, { bigint: true })
  const save = (path = output, active = true) =>
    api.saveCheckedCopy(source, path, expected, () => active)
  await assert.rejects(save(output, false), e => e.code === 'attachment')
  await save()
  assert.deepEqual(readFileSync(output), readFileSync(source))
  assert.equal(lstatSync(output).mode & 0o777, 0o600)
  await assert.rejects(save(), e => e.code === 'EEXIST')
  symlinkSync(output, join(folder, 'link'))
  await assert.rejects(save(join(folder, 'link')), e => e.code === 'EEXIST')
  writeFileSync(source, 'changed')
  await assert.rejects(save(join(folder, 'changed')), e => e.code === 'attachment')
  assert.ok(!lstatSync(join(folder, 'changed'), { throwIfNoEntry: false }))
  console.log('Message cursors and exclusive, private attachment saves passed')
}

export function verifyArchivePages(api, directory) {
  const stats = { threads: 0, rooms: 0, messages: 0, attachments: 0, incomplete: 0, empty: 0 }
  const archive = api.createArchive(directory, directory, {}, stats)
  const start = (title, updatedAt) =>
    archive.start({ title, provider: 'codex', updatedAt, closed: true }, 'Quartz')
  const add = (role, text) => archive.append({ role, text })
  try {
    start('Long thread', 10)
    for (let i = 0; i < 256; i++) add('user', 'row ' + i)
    add('assistant', 'x'.repeat(32_761) + 'silver-needle from the Café')
    for (let i = 0; i < 2300; i++) add('user', 'row ' + i)
    add('assistant', 'Final accessible answer')
    for (let i = 0; i < 83; i++) add('tool', 'unrelated command output ' + i)
    start('Overflow', 20)
    add('user', 'a'.repeat(32_767) + '🙂'.repeat(25_000) + ' tail')
    start('Punctuation', 30)
    add('assistant', 'literal %_! AND "quote"')
    for (let i = 0; i < 67; i++) {
      start('Paging ' + i, 41 + i)
      add('user', 'first sentence')
      add('assistant', 'second sentence')
    }
    archive.commit()
  } finally { archive.close() }
  const list = (query, offset = 0) => api.archivePage(directory, { action: 'list', query, offset })
  const messages = (thread, params = {}) =>
    api.archivePage(directory, { action: 'messages', thread, before: 0, ...params })
  const hits = list('SiLvEr-NeEdLe')
  assert.equal(hits.results.length, 1)
  const [{ id, match }] = hits.results
  assert.ok(match.snippet.includes('silver-needle'))
  assert.ok(match.snippet.length < 200)
  assert.equal(list('CAFE\u0301').results[0].match.message, match.message)
  assert.equal(list(' %_! AND "quote"').results.length, 1)
  assert.equal(list('first sentencesecond sentence').results.length, 0)
  assert.equal(list('paging').more, true)
  assert.equal(list('paging', 50).results.length, 17)
  assert.equal(list('paging', 50).more, false)
  const page = messages(id, { around: match.message })
  assert.equal(page.results.length, 40)
  assert.equal(page.more, true)
  assert.equal(page.newer, true)
  const pieces = page.results.filter(x => x.id === match.message || x.id === match.message - 1)
  assert.ok(pieces.map(x => x.text).join('').includes('silver-needle'))
  assert.equal(pieces[1].part, true)
  assert.equal(page.recent.length, 16)
  assert.equal(page.recent.at(-1).text, 'Final accessible answer')
  assert.equal(messages(id, { before: page.results[0].id }).results.at(-1).id, page.results[0].id - 1)
  assert.equal(messages(id, { after: page.results.at(-1).id }).results[0].id, page.results.at(-1).id + 1)
  const latest = messages(id)
  assert.ok(latest.results.every(x => x.role === 'tool'))
  assert.equal(latest.newer, false)
  assert.deepEqual(latest.recent, page.recent)
  const huge = list('Overflow').results[0]
  const recent = messages(huge.id).recent
  assert.equal(recent.length, 1)
  assert.ok(recent[0].text.endsWith('🙂 tail'))
  assert.ok(recent[0].text.length <= 14_000 && recent[0].text.isWellFormed())
  assert.throws(() => messages(huge.id, { around: match.message }), e => e.code === 'archive')
  console.log('Deep search, Unicode, pagination and recent context after long tool runs passed')
}
