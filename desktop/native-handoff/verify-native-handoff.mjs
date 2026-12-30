// Disposable files and a captured pipe. Never run a desktop binary, codesign or SSH.
import assert from 'node:assert/strict'
import * as crypto from 'node:crypto'
import { EventEmitter } from 'node:events'
import { constants, lstatSync } from 'node:fs'
import * as fs from 'node:fs/promises'
import { homedir } from 'node:os'
import * as path from 'node:path'

const version = '0.6.0-preview.27'
const credential = 'cd'.repeat(32)
const invite = 'buildpoint://studio/' + credential
const digest = (value) => crypto.createHash('sha256').update(value).digest('hex')

async function exercise(isolatedModule, home, mac) {
  const desktop = path.join(
    home,
    mac ? 'Applications/Build Point.app/Contents' : '.local/opt/build-point/current'
  )
  const assets = path.join(desktop, mac ? 'Resources' : 'resources')
  const execPath = path.join(desktop, mac ? 'MacOS/Build Point' : 'build-point')
  const peers = path.join(home, '.local/share/build-point-native/peers')
  const write = async (name, bytes, mode = 0o600) => {
    await fs.mkdir(path.dirname(name), { recursive: true, mode: 0o700 })
    await fs.writeFile(name, bytes, { mode })
  }
  await write(
    path.join(assets, 'build-point.json'),
    JSON.stringify({
      appId: 'io.github.kapilnchauhan77.buildpoint',
      name: 'Build Point',
      repository: 'kapilnchauhan77/build-point'
    })
  )
  await write(execPath, 'Desktop placeholder', 0o700)
  const trust = () => write(peers, 'laptop\nstudio\n')
  await trust()
  const image = Buffer.alloc(64)
  if (mac) {
    image.writeUInt32LE(0xfeedfacf, 0)
    image.writeUInt32LE(0x0100000c, 4)
  } else {
    image.writeUInt32BE(0x7f454c46, 0)
    image[4] = 2
    image.writeUInt16LE(62, 18)
  }
  const library = 'Synthetic library'
  const manifest =
    digest(image) +
    '  build-point\n' +
    digest(library) +
    '  lib/libwgpu_native.so\n' +
    digest(version + '\n') +
    '  VERSION\n' +
    digest('linux-x86_64\n') +
    '  PLATFORM\n'
  const tag = version + '-' + digest(manifest).slice(0, 12)
  const base = path.join(
    home,
    mac ? 'Applications/Build Point Native.app/Contents' : '.local/opt/build-point-native'
  )
  const release = mac ? base : path.join(base, 'releases', tag)
  const resources = mac ? path.join(release, 'Resources') : release
  const program = path.join(release, mac ? 'MacOS/build-point' : 'build-point')
  const install = async () => {
    await write(program, image, 0o700)
    await write(path.join(resources, 'VERSION'), version + '\n')
    await write(path.join(resources, 'PLATFORM'), mac ? 'macos-arm64\n' : 'linux-x86_64\n')
    await write(
      path.join(resources, mac ? 'BuildPointNative.release' : '.build-point-release'),
      tag + '\n'
    )
    if (!mac) {
      await write(path.join(release, 'lib/libwgpu_native.so'), library)
      await write(path.join(release, 'SHA256SUMS'), manifest)
      await fs.symlink('releases/' + tag, path.join(base, 'current'))
    }
  }
  const reports = [],
    prompts = [],
    checks = [],
    launches = [],
    contents = []
  let codeSigned = true
  let replaced = false
  let child
  const uid = (await fs.lstat(home)).uid
  const env = {
    HOME: home,
    PATH: '/untrusted',
    LD_PRELOAD: 'untrusted',
    OPENAI_API_KEY: 'untrusted'
  }
  const { handleNativeInvitation: handle } = isolatedModule(
    'menu/native-handoff.ts',
    mac ? 'darwin' : 'linux',
    env,
    {
      'node:fs': {
        constants,
        lstatSync: (file) => lstatSync(replaced && mac ? peers : file),
        statSync: (file) => {
          assert.equal(file, '/proc/123/exe')
          return lstatSync(replaced ? peers : program)
        }
      },
      'node:fs/promises': fs,
      'node:crypto': crypto,
      'node:path': path,
      'node:os': { userInfo: () => ({ uid, homedir: home }) },
      'node:process': { arch: mac ? 'arm64' : 'x64', execPath },
      '@orca/process-host': {
        async runProcess(spec) {
          checks.push(spec)
          return { code: codeSigned ? 0 : 1, timedOut: false }
        },
        spawnProcess(spec) {
          launches.push(spec)
          child = new EventEmitter()
          child.pid = 123
          child.unref = () => {}
          child.stdin = new EventEmitter()
          child.stdin.destroy = () => {
            child.destroyed = true
          }
          child.stdin.end = (bytes, done) => {
            contents.push(bytes.toString())
            done()
          }
          return child
        }
      }
    },
    console,
    uid
  )
  const options = {
    background: false,
    quitting: () => false,
    report: (...args) => reports.push(args),
    confirm: async (prompt) => {
      prompts.push(prompt)
      return { response: 1 }
    }
  }
  assert.equal(await handle('http://127.0.0.1:6772/web-index.html', options), false)
  assert.equal(await handle(invite, options), true)
  assert.equal(prompts.length, 0)
  assert.equal(launches.length, 0)
  await install()
  await fs.rename(execPath, execPath + '.removed')
  await handle(invite, options)
  await fs.rename(execPath + '.removed', execPath)
  for (const invalid of [
    ' ' + invite,
    invite + '\n\n',
    invite + '\0',
    invite + '?extra',
    invite + '\n' + invite,
    invite.replace(credential, credential.toUpperCase()),
    invite.replace('studio', '-alias'),
    invite.replace('studio', 'here'),
    invite.replace('studio', 'laptop'),
    invite.replace('studio', 'unknown'),
    invite.replace('studio', 'a'.repeat(64)),
    invite.replace('studio', 'studio@somewhere')
  ])
    assert.equal(await handle(invalid, options), true)
  await handle(invite, { ...options, background: true })
  await handle(invite, { ...options, quitting: () => true })
  env.BUILD_POINT_HOME = '/another-profile'
  await handle(invite, options)
  delete env.BUILD_POINT_HOME
  assert.equal(prompts.length, 0)
  assert.equal(launches.length, 0)
  if (mac) {
    codeSigned = false
    await handle(invite, options)
    codeSigned = true
    assert.equal(prompts.length, 0)
  } else {
    await write(path.join(release, 'lib/libwgpu_native.so'), 'altered')
    await handle(invite, options)
    await write(path.join(release, 'lib/libwgpu_native.so'), library)
    assert.equal(prompts.length, 0)
  }
  await fs.rename(program, program + '.saved')
  await fs.symlink(program + '.saved', program)
  await handle(invite, options)
  await fs.unlink(program)
  await fs.rename(program + '.saved', program)
  await fs.chmod(program, 0o777)
  await handle(invite, options)
  await fs.chmod(program, 0o700)
  assert.equal(prompts.length, 0)
  await handle(invite, { ...options, confirm: async () => ({ response: 0 }) })
  await handle(invite, {
    ...options,
    confirm: async () => {
      await write(peers, 'laptop\n')
      return { response: 1 }
    }
  })
  await trust()
  await handle(invite, {
    ...options,
    confirm: async () => {
      await write(program, Buffer.concat([image, Buffer.from('changed')]))
      return { response: 1 }
    }
  })
  await write(program, image, 0o700)
  assert.equal(launches.length, 0)

  await handle(invite + '\r\n', options)
  assert.equal(prompts.length, 1)
  assert.equal(prompts[0].defaultId, 0)
  assert.equal(prompts[0].cancelId, 0)
  assert.match(prompts[0].detail, /studio/)
  assert.equal(launches.length, 1)
  assert.equal(launches[0].program, program)
  assert.deepEqual(launches[0].args, ['--join-stdin'])
  assert.deepEqual(launches[0].stdio, ['pipe', 'ignore', 'ignore'])
  assert.deepEqual(contents, [invite + '\n'])
  assert(checks.every((check) => check.program === '/usr/bin/codesign'))
  assert.equal(checks.length > 0, mac)
  const before = reports.length
  child.stdin.emit('error', new Error(invite))
  child.emit('exit', 2)
  assert.equal(reports.length, before + 1)
  replaced = true
  await handle(invite, options)
  assert.equal(child.destroyed, true)
  assert.deepEqual(contents, [invite + '\n'])
  const publicData = JSON.stringify({ reports, prompts, checks, launches })
  assert(!publicData.includes(credential))
  assert(!publicData.includes('untrusted'))
}

export async function verifyNativeHandoff(isolatedModule) {
  for (const mac of [false, true]) {
    const home = await fs.realpath(await fs.mkdtemp(path.join(homedir(), '.cache/bp-handoff-')))
    try {
      await exercise(isolatedModule, home, mac)
    } finally {
      await fs.rm(home, { recursive: true, force: true })
    }
  }
  console.log('Native invitation identity, trust, consent and private stdin checks passed')
}
