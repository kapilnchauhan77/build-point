import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { lstatSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { compileFunction } from 'node:vm'

export function verifyManagedTerminal(stage) {
  if (process.platform !== 'linux') return
  const require = createRequire(join(stage, 'package.json'))
  const code = require('esbuild').buildSync({
    absWorkingDir: stage,
    alias: { '#shared': join(stage, 'src/shared') },
    entryPoints: ['src/main/cli/launchers/linux-terminal-orca-cli-shim.ts'],
    bundle: true, write: false, platform: 'node', target: 'node22', format: 'cjs',
    external: ['electron']
  }).outputFiles[0].text
  const mod = { exports: {} }
  compileFunction(code, ['module', 'exports', 'require', '__dirname', '__filename'])(
    mod, mod.exports, require, stage, join(stage, 'package.json')
  )
  const make = mod.exports.ensureLinuxTerminalOrcaCliShimDir
  const root = mkdtempSync(join(tmpdir(), 'bp terminal-'))
  try {
    const userDataPath = join(root, 'profile')
    const resourcesPath = join(root, "Desktop's resources")
    const opts = { userDataPath, resourcesPath, appImagePath: null }
    assert.equal(make(opts), null)
    mkdirSync(join(resourcesPath, 'bin'), { recursive: true })
    const cli = join(resourcesPath, 'bin', 'orca-ide')
    writeFileSync(cli, '#!/bin/sh\nprintf "bundled %s %s" "$1" "$2"\n', { mode: 0o755 })
    const shims = make(opts)
    assert(shims && shims.startsWith(userDataPath + '/'))
    const env = { HOME: root, PATH: shims + ':/usr/bin:/bin' }
    for (const name of ['build-point-cli', 'orca-ide', 'orca']) {
      assert(lstatSync(join(shims, name)).isFile())
      assert.equal(execFileSync(name, ['claude-teams', 'one two'], {
        env, cwd: root, encoding: 'utf8', timeout: 3000
      }), 'bundled claude-teams one two')
    }
    assert.equal(make(opts), shims)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
  console.log('Branded and compatible CLI commands in managed Linux terminals passed')
}
