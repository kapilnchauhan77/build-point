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
  const stats = { threads: 0, rooms: 0, messages: 0, attachments: 0, attachment: 0, incomplete: 0, empty: 0 }
  const archive = api.createArchive(directory, directory, { track: () => false }, stats)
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
    // Same provider, same project. Only the first top-level prompt may
    // distinguish unnamed entries, with no mutation of the canonical title.
    const unnamed = (time, title = 'codex', room = false) =>
      archive.start({ title, provider: 'codex', updatedAt: time, closed: true }, 'Acacia', room)
    unnamed(500)
    add('system', 'system prefix')
    add('user', 'Review the orchard plan\nDo not promote the second line')
    add('assistant', 'different text')
    unnamed(501)
    add('user', 'Prepare a list for the théâtre')
    unnamed(502, 'My saved title')
    add('user', 'Keep my own title')
    unnamed(503, 'codex', true)
    add('user', 'Group guest post')
    unnamed(504)
    archive.append({ role: 'user', author: 'Subagent', text: 'Nested prompt' })
    add('user', 'Later prompt')
    unnamed(505)
    add('assistant', 'Choose an option')
    add('user', 'Answer to a question')
    unnamed(506)
    add('user', 'Build Point: you were just created. Start your first-run setup.')
    unnamed(507)
    add('user', '<context>do not promote</context>')
    unnamed(508)
    add('user', 'Bearer TEST_ONLY_DUMMY')
    unnamed(509)
    add('user', 'Read the report at /private/example')
    unnamed(510)
    add('user', 'Review \u202e this ' + 'word '.repeat(13) + '☘️'.repeat(12))
    unnamed(511)
    add('user', '检查两份备份文件的差异')
    unnamed(512)
    add('user', '')
    add('user', 'An unrelated later prompt')
    unnamed(513)
    add('tool', 'Tool output only')
    start('Absent uploads', 514)
    const uploadId = '2f0e2652-38fb-4976-8f26-ab9e34cd45b4'
    archive.append({
      role: 'user', text: 'Compare both examples',
      attachments: [{ uploadId, name: 'left.png' }, { uploadId, name: 'right.png' }]
    })
    add('assistant', 'Complete response')
    start('Complete sibling', 515)
    add('user', 'No files needed')
    archive.commit()
  } finally { archive.close() }
  const list = (query, offset = 0) => api.archivePage(directory, { action: 'list', query, offset })
  const messages = (thread, params = {}) =>
    api.archivePage(directory, { action: 'messages', thread, before: 0, ...params })
  const partial = list('Absent uploads').results[0]
  assert.equal(partial.incomplete, true)
  assert.equal(list('Complete sibling').results[0].incomplete, false)
  assert.equal(stats.attachment, 2)
  assert.equal(stats.attachments, 0)
  assert.equal(stats.incomplete, 1)
  const saved = messages(partial.id).results
  assert.deepEqual(saved.map(row => row.text), ['Compare both examples', 'Complete response'])
  assert.deepEqual(saved[0].attachments, [])
  const result = list('Acacia').results
  const byTime = (time) => result.find(row => row.updatedAt === time)
  assert.equal(result.length, 14)
  assert.equal(byTime(500).title, 'codex')
  assert.equal(byTime(500).firstPrompt, 'Review the orchard plan')
  assert.equal(byTime(501).firstPrompt, 'Prepare a list for the théâtre')
  assert.equal(byTime(500).closed, true)
  assert.equal(byTime(511).firstPrompt, '检查两份备份文件的差异')
  assert.ok(byTime(510).firstPrompt.length <= 86 && byTime(510).firstPrompt.isWellFormed())
  assert.match(byTime(510).firstPrompt, /^Review this .*☘️…$/u)
  for (const time of [502, 503, 504, 505, 506, 507, 508, 509, 512, 513]) {
    assert.equal('firstPrompt' in byTime(time), false)
  }
  assert.equal(list('my SAVED title').results[0].title, 'My saved title')
  assert.equal(list('Review the orchard plan').results[0].id, byTime(500).id)
  assert.equal(list('review this word').results[0].id, byTime(510).id)
  assert.equal(list('review this word', 1).results.length, 0)
  assert.equal(list('Acacia', 13).results[0].firstPrompt, byTime(500).firstPrompt)
  assert.equal(list('Do not promote the second line').results[0].id, byTime(500).id)
  assert.equal(list('codex').results[0].provider, 'codex')
  assert.deepEqual(list('Acacia').results, result)
  assert.ok(!JSON.stringify(result).includes('Do not promote the second line'))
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
