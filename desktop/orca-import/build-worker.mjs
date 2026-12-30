// Bundle off the regular desktop graph. Import-only parsers should not change the cost of opening a chat.
import assert from 'node:assert/strict'
import { createRequire, isBuiltin } from 'node:module'
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'

export function buildWorker(stage, output) {
  const require = createRequire(join(stage, 'package.json'))
  const { outputFiles, metafile } = require('esbuild').buildSync({
    absWorkingDir: stage,
    entryPoints: ['src/main/build-point-import/import-worker-entry.ts'],
    bundle: true,
    platform: 'node',
    // jsonc-parser's UMD wrapper obscures its local requires. Bundle the ESM implementation.
    mainFields: ['module', 'main'],
    target: 'node24',
    format: 'cjs',
    minify: true,
    write: false,
    metafile: true,
    alias: { '#shared': join(stage, 'src/shared') },
    external: ['electron']
  })
  assert.equal(outputFiles.length, 1)
  const [result] = Object.values(metafile.outputs)
  assert.ok(result.bytes < 2 * 1024 * 1024, 'Import worker exceeds 2 MiB')
  for (const dependency of result.imports) {
    assert.ok(isBuiltin(dependency.path), 'Unexpected desktop dependency in import worker: ' + dependency.path)
  }
  assert.ok(!Object.keys(metafile.inputs).some((p) => /test-fixture|\/renderer\/|\.test\./.test(p)))
  mkdirSync(dirname(output), { recursive: true, mode: 0o700 })
  writeFileSync(output, outputFiles[0].contents, { mode: 0o600 })
  console.log('Isolated one-time import worker', result.bytes, 'bytes')
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  if (process.argv.length !== 3) throw new Error('Provide the staged desktop source')
  const stage = realpathSync(process.argv[2])
  buildWorker(stage, join(stage, 'out/main/build-point-import-entry.js'))
}
