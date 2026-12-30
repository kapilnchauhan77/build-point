// Transform only the staged modules under test. Each fixture supplies an explicit import map
// so an accidental dependency on Electron, files, SSH, or an app service fails closed.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { compileFunction } from 'node:vm'

export function stagedLoader(stage, dependencies, runtime = process) {
  const project = join(import.meta.dirname, '../..')
  const deps = existsSync(join(project, 'node_modules/esbuild/package.json')) ? project : stage
  const require = createRequire(join(deps, 'package.json'))
  const { transformSync } = require('esbuild')
  return (name, file) => {
    const text = readFileSync(join(stage, 'src', file), 'utf8')
    const { code } = transformSync(text, {
      loader: file.endsWith('.tsx') ? 'tsx' : 'ts',
      sourcefile: file,
      jsx: 'automatic',
      format: 'cjs',
      target: 'node22'
    })
    const mod = { exports: {} }
    compileFunction(code, ['module', 'exports', 'process', 'require'], { filename: file })(
      mod,
      mod.exports,
      runtime,
      (dependency) => {
        if (dependency === 'zod') return require('zod')
        assert(Object.hasOwn(dependencies, dependency), 'Unexpected dependency ' + dependency)
        return dependencies[dependency]
      }
    )
    dependencies[name] = mod.exports
    return mod.exports
  }
}
