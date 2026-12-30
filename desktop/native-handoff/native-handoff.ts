import { createHash } from 'node:crypto'
import { constants, lstatSync, statSync, type Stats } from 'node:fs'
import { lstat, open, readlink, realpath, type FileHandle } from 'node:fs/promises'
import { userInfo } from 'node:os'
import { join } from 'node:path'
import { arch, execPath } from 'node:process'
import { runProcess, spawnProcess } from '@orca/process-host'
import type { MessageBoxOptions } from 'electron'

type Actions = {
  background: boolean
  quitting(): boolean
  report(message: string, detail: string): void
  confirm(options: MessageBoxOptions): Promise<{ response: number }>
}

const appId = 'io.github.kapilnchauhan77.buildpoint'
const supported = '0.6.0-preview.27'
const alias = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,62}$/
const manual = 'Open Build Point Native, choose Join shared thread, and paste the invitation there.'

function requireValid(ok: unknown): asserts ok {
  if (!ok) throw new Error('Native handoff unavailable')
}

function identityOf(info: Stats): string {
  return [info.dev, info.ino, info.size, info.ctimeMs, info.mtimeMs].join('/')
}

function environment(home: string) {
  const env: NodeJS.ProcessEnv = {
    HOME: home,
    PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
    SSH_ASKPASS_REQUIRE: 'never'
  }
  for (const key of [
    'SSH_AUTH_SOCK',
    'DISPLAY',
    'WAYLAND_DISPLAY',
    'XAUTHORITY',
    'XDG_RUNTIME_DIR',
    'DBUS_SESSION_BUS_ADDRESS',
    'LANG',
    'LC_CTYPE'
  ]) {
    const value = process.env[key]
    if (value) env[key] = value
  }
  return env
}

async function installedPeer(peer: string) {
  const mac = process.platform === 'darwin' && arch === 'arm64'
  requireValid(mac || (process.platform === 'linux' && arch === 'x64'))
  const { homedir: home, uid } = userInfo()
  requireValid(
    uid > 0 &&
      uid === process.getuid?.() &&
      process.env.HOME === home &&
      !process.env.BUILD_POINT_HOME &&
      (await realpath(home)) === home
  )

  const directory = async (base: string, ...parts: string[]) => {
    let path = base
    for (const part of parts) {
      path = join(path, part)
      const info = await lstat(path)
      requireValid(info.isDirectory() && info.uid === uid && !(info.mode & 0o022))
    }
    return path
  }
  const file = async <T>(
    path: string,
    max: number,
    executable: boolean,
    consume: (handle: FileHandle, size: number, info: Stats) => Promise<T>
  ) => {
    const handle = await open(
      path,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
    )
    try {
      const info = await handle.stat()
      requireValid(
        info.isFile() &&
          info.nlink === 1 &&
          info.uid === uid &&
          !(info.mode & 0o7022) &&
          (!executable || (info.mode & 0o777) === 0o700) &&
          info.size > 0 &&
          info.size <= max
      )
      return await consume(handle, info.size, info)
    } finally {
      await handle.close()
    }
  }
  const metadata = (path: string, max = 4096) =>
    file(path, max, false, async (handle, size) => {
      const bytes = Buffer.alloc(size)
      requireValid((await handle.read(bytes)).bytesRead === size)
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    })
  let binary = ''
  const digest = (path: string, executable = false) =>
    file(path, 256 * 1024 * 1024, executable, async (handle, size, info) => {
      if (executable) binary = identityOf(info)
      const hash = createHash('sha256')
      let count = 0
      for await (const chunk of handle.createReadStream({ autoClose: false, end: size - 1 })) {
        if (!count && executable) {
          requireValid(
            mac
              ? chunk.readUInt32LE(0) === 0xfeedfacf && chunk.readUInt32LE(4) === 0x0100000c
              : chunk.readUInt32BE(0) === 0x7f454c46 &&
                  chunk[4] === 2 &&
                  chunk.readUInt16LE(18) === 62
          )
        }
        count += chunk.length
        hash.update(chunk)
      }
      requireValid(count === size)
      return hash.digest('hex')
    })

  // Only a managed Desktop can hand off, and only to the other edition's standard install.
  await directory(home, '.')
  const desktop = mac
    ? await directory(home, 'Applications', 'Build Point.app', 'Contents')
    : await directory(home, '.local', 'opt', 'build-point', 'current')
  const desktopExe = mac
    ? join(await directory(desktop, 'MacOS'), 'Build Point')
    : join(desktop, 'build-point')
  requireValid(execPath === desktopExe)
  const self = await lstat(desktopExe)
  requireValid(self.isFile() && self.uid === uid && (self.mode & 0o7122) === 0o100)
  const assets = await directory(desktop, mac ? 'Resources' : 'resources')
  const identity = JSON.parse(await metadata(join(assets, 'build-point.json'), 16_384))
  requireValid(
    identity.appId === appId &&
      identity.name === 'Build Point' &&
      identity.repository === 'kapilnchauhan77/build-point'
  )

  const profile = await directory(home, '.local', 'share', 'build-point-native')
  const peers = (await metadata(join(profile, 'peers'), 8192))
    .split('\n')
    .map((line) => line.trim())
  requireValid(alias.test(peers[0]) && peer !== peers[0] && peers.slice(1).includes(peer))

  const env = environment(home)
  let program: string
  let tag: string
  let hash: string
  if (mac) {
    const bundle = await directory(home, 'Applications', 'Build Point Native.app')
    const contents = await directory(bundle, 'Contents')
    const resources = await directory(contents, 'Resources')
    program = join(await directory(contents, 'MacOS'), 'build-point')
    tag = (await metadata(join(resources, 'BuildPointNative.release'))).trimEnd()
    requireValid(
      tag.startsWith(supported + '-') &&
        /^[a-f0-9]{12}$/.test(tag.slice(supported.length + 1)) &&
        (await metadata(join(resources, 'VERSION'))).trimEnd() === supported &&
        (await metadata(join(resources, 'PLATFORM'))).trimEnd() === 'macos-arm64'
    )
    hash = await digest(program, true)
    const signed = await runProcess({
      program: '/usr/bin/codesign',
      args: ['--verify', '--deep', '--strict', '-R=identifier "' + appId + '.native"', bundle],
      env,
      cwd: home,
      timeoutMs: 10_000,
      maxOutputBytes: 1024,
      killOnOutputLimit: true
    })
    requireValid(signed.code === 0 && !signed.timedOut)
  } else {
    const base = await directory(home, '.local', 'opt', 'build-point-native')
    const current = join(base, 'current')
    const link = await lstat(current)
    requireValid(link.isSymbolicLink() && link.uid === uid)
    const target = await readlink(current)
    requireValid(/^releases\/[0-9a-z.-]+-[a-f0-9]{12}$/.test(target))
    tag = target.slice('releases/'.length)
    const release = await directory(base, 'releases', tag)
    const manifest = await metadata(join(release, 'SHA256SUMS'), 8192)
    const expected =
      supported + '-' + createHash('sha256').update(manifest).digest('hex').slice(0, 12)
    requireValid(
      tag === expected &&
        (await metadata(join(release, '.build-point-release'))).trimEnd() === tag &&
        (await metadata(join(release, 'VERSION'))).trimEnd() === supported &&
        (await metadata(join(release, 'PLATFORM'))).trimEnd() === 'linux-x86_64'
    )
    program = join(release, 'build-point')
    hash = await digest(program, true)
    const library = await digest(join(await directory(release, 'lib'), 'libwgpu_native.so'))
    const lines = manifest.split('\n')
    requireValid(
      lines.includes(hash + '  build-point') &&
        lines.includes(library + '  lib/libwgpu_native.so') &&
        lines.includes(
          createHash('sha256')
            .update(supported + '\n')
            .digest('hex') + '  VERSION'
        ) &&
        lines.includes(createHash('sha256').update('linux-x86_64\n').digest('hex') + '  PLATFORM')
    )
  }
  return { program, env, home, tag, hash, binary }
}

function launch(
  target: Awaited<ReturnType<typeof installedPeer>>,
  invitation: string,
  failure: () => void
) {
  const child = spawnProcess({
    program: target.program,
    args: ['--join-stdin'],
    env: target.env,
    cwd: target.home,
    detached: true,
    stdio: ['pipe', 'ignore', 'ignore']
  })
  child.once('error', failure)
  child.once('exit', (code) => {
    if (code !== null && code !== 0) failure()
  })
  child.unref()
  const input = child.stdin
  requireValid(input)
  const bytes = Buffer.from(invitation + '\n')
  input.on('error', () => {
    bytes.fill(0)
    failure()
  })
  try {
    // Detect a replaced executable before sending even one byte to the child.
    requireValid(child.pid && identityOf(lstatSync(target.program)) === target.binary)
    if (process.platform === 'linux') {
      requireValid(identityOf(statSync('/proc/' + child.pid + '/exe')) === target.binary)
    }
    input.end(bytes, () => bytes.fill(0))
  } catch {
    bytes.fill(0)
    input.destroy()
    failure()
  }
}

let pending = false

/** Consume only Native links. The HTTP room parser still handles ordinary Desktop requests. */
export async function handleNativeInvitation(value: string, actions: Actions): Promise<boolean> {
  if (!value.trimStart().startsWith('buildpoint://')) return false
  if (pending || actions.background || actions.quitting()) return true
  const invitation = value.replace(/\r?\n$/, '')
  const match = /^buildpoint:\/\/([a-zA-Z0-9][a-zA-Z0-9._-]{0,62})\/[a-f0-9]{64}$/.exec(invitation)
  const peer = match?.[1]
  if (!peer || peer === 'here') {
    actions.report(
      peer ? 'Local Build Point Native invitation' : 'Check the Build Point Native invitation',
      manual
    )
    return true
  }
  pending = true
  try {
    const before = await installedPeer(peer)
    if (actions.quitting()) return true
    const choice = await actions.confirm({
      type: 'question',
      title: 'Build Point',
      message: 'Open this thread in Build Point Native?',
      detail:
        'Build Point Native will receive the private invitation for this thread and use your existing SSH login for “' +
        peer +
        '”. The host decides whether you can read or contribute. No message will be posted.',
      buttons: ['Cancel', 'Open in Build Point Native'],
      defaultId: 0,
      cancelId: 0,
      noLink: true
    })
    if (choice.response !== 1 || actions.quitting()) return true
    const after = await installedPeer(peer)
    requireValid(
      before.program === after.program &&
        before.hash === after.hash &&
        before.tag === after.tag &&
        before.binary === after.binary
    )
    if (actions.quitting()) return true
    let reported = false
    launch(after, invitation, () => {
      if (!reported && !actions.quitting())
        actions.report('Build Point Native could not open this invitation', manual)
      reported = true
    })
  } catch {
    if (!actions.quitting())
      actions.report('Check the Build Point Native installation and trusted peer', manual)
  } finally {
    pending = false
  }
  return true
}
