import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { randomUUID } from 'node:crypto'
import { stagedLoader } from '../dock/verify-source.mjs'

const tick = () => new Promise(r => setImmediate(r))

// A sender control learns only the platform, never another profile or grant.
async function fixture(stage, isServeMode = false, platform = 'linux', launch) {
  const isolated = !launch || launch.env.BUILD_POINT_ISOLATED_ROOMS === '1'
  const app = Object.assign(new EventEmitter(), { whenReady: async () => {}, isPackaged: launch?.packaged ?? true })
  const sender = Object.assign(new EventEmitter(), { mainFrame: {}, isDestroyed: () => false })
  const window = { webContents: sender, isDestroyed: () => false }
  const event = { sender, senderFrame: sender.mainFrame }
  const profile = { id: 'local-owner' }
  const origin = 'http://127.0.0.1:' + (isolated ? '1' : '') + (platform === 'linux' ? '6772' : '6773')
  const state = { isServeMode, activeOrcaProfile: { profile }, core: { runtimeRpc: { roomWebOrigin: () => origin } } }
  const link = origin + '/web-index.html?room=' + randomUUID() + '#' + 'G'.repeat(43)
  const incoming = platform === 'linux' ? link.replace('6772/', '6773/') : link.replace('6773/', '6772/')
  const f = { app, sender, event, profile, incoming, link, dialogs: [], transfers: [], opened: [],
    trusted:true, stopped:false, answer:0, beforeAnswer:()=>{} }
  const handlers = new Map()
  const modules = {
    electron: {
      app, ipcMain: { handle: (name, fn) => handlers.set(name,fn) },
      BrowserWindow: { fromWebContents: who => who === sender ? window : null },
      dialog: { showMessageBox: async (target, options) => {
        assert.equal(target,window)
        assert.equal(options.defaultId,0)
        assert.equal(options.cancelId,0)
        assert.equal(JSON.stringify(options).includes('127.0.0.1'),false)
        assert.equal(JSON.stringify(options).includes('G'.repeat(43)),false)
        f.dialogs.push(options)
        f.beforeAnswer()
        return { response: f.answer }
      }}
    },
    '../startup/main-process-state': { mainProcessState: state },
    '../window/app-window-registry': {
      focusedFullWindow: () => ({ window }),
      isFullTrustWindowSender: who => f.trusted && who === sender
    },
    './invitation-transport': {
      sendInvitation: async (...args) => { f.transfers.push(args); return true },
      startInvitationReceiver: (testing, accept) => {
        assert.equal(testing,isolated)
        f.receive=accept
        return () => { f.stopped=true }
      }
    },
    './room-dock-host': { joinDockedRoom: async (item) => f.opened.push(item) }
  }
  const service = stagedLoader(stage, modules, {platform, env: launch?.env ?? {}})('./invitation-service','main/menu/invitation-service.ts')
  if (launch) service.registerPairedInvitations()
  else service.registerPairedInvitations({ platform, host: platform === 'linux' ? 'mac' : 'linux', isolated:true })
  await tick()
  f.send=handlers.get('build-point:invite-send')
  f.target=handlers.get('build-point:invite-target')
  return f
}

export async function verifyInvitations(stage) {
  for (const platform of ['linux', 'darwin']) {
    const peer = platform === 'linux' ? 'Mac' : 'Linux'
    const paired = { BUILD_POINT_SSH_HOST: peer.toLowerCase() }
    const sandbox = { ORCA_BACKGROUND_LAUNCH: '1', BUILD_POINT_ISOLATED_ROOMS: '1' }
    for (const [env, enabled, packaged] of [
      [paired, true], [paired, false, false], [{}, false],
      [{...paired, ORCA_ORCAD_SIDECAR:'1'}, false],
      [{...paired, ORCA_BACKGROUND_LAUNCH:'1'}, false],
      [{...paired, BUILD_POINT_ISOLATED_ROOMS:'1'}, false],
      ...['ORCA_E2E_HEADLESS', 'ORCA_E2E_HEADFUL'].flatMap(key => [
        [{...paired, [key]:'1'}, false],
        [{...paired, [key]:'1', ...sandbox}, true]
      ])
    ]) {
      const run = await fixture(stage, false, platform, {env, packaged})
      assert.equal(typeof run.receive === 'function', enabled)
      assert.equal(await run.target(run.event, run.link), enabled ? peer : null)
      assert.equal(await run.send(run.event, run.link), enabled ? 'cancelled' : 'unavailable')
      assert.equal(run.transfers.length,0)
      assert.equal(run.dialogs.length,enabled ? 1 : 0)
      run.app.emit('will-quit')
    }
  }
  const headless = await fixture(stage, true)
  assert.equal(headless.receive,undefined)
  assert.equal(await headless.target(headless.event,headless.link),null)
  assert.equal(await headless.send(headless.event,headless.link),'unavailable')
  headless.app.emit('will-quit')
  const darwin = await fixture(stage, false, 'darwin')
  assert.equal(await darwin.target(darwin.event,darwin.link),'Linux')
  darwin.answer=1
  assert.equal(await darwin.send(darwin.event,darwin.link),'sent')
  assert.deepEqual(darwin.transfers[0].slice(0,3),['linux',darwin.link,true])
  assert.equal(darwin.receive(darwin.incoming),true)
  await tick()
  assert.equal(darwin.opened[0].invitation.host,'linux')
  darwin.app.emit('will-quit')
  const f = await fixture(stage)
  const { link, incoming, receive, target, event, send, app } = f
  for (const bad of [null,'',incoming,link+'x',link+'\n',link.replace('127.0.0.1','localhost'),
    link.replace('16772','6772'),link.replace('?room','?more=1&room'),link.replace('/web','/a/../web')]) {
    assert.equal(await target(event,bad),null)
    assert.equal(await send(event,bad),'unavailable')
  }
  assert.equal(await target({...event,senderFrame:{}},link),null)
  assert.equal(await send({...event,senderFrame:{}},link),'unavailable')
  f.trusted=false
  assert.equal(await send(event,link),'unavailable')
  assert.equal(receive(incoming),false)
  f.trusted=true
  assert.equal(await target(event,link),'Mac')
  assert.equal(f.dialogs.length,0)
  assert.equal(await send(event,link),'cancelled')
  assert.equal(f.transfers.length,0)
  f.answer=1
  f.beforeAnswer=()=>{ f.profile.id='other' }
  assert.equal(await send(event,link),'cancelled')
  assert.equal(f.transfers.length,0)
  f.profile.id='local-owner'; f.beforeAnswer=()=>{}
  assert.equal(await send(event,link),'sent')
  assert.equal(f.transfers.length,1)
  assert.deepEqual(f.transfers[0].slice(0,3), ['mac',link,true])
  assert.equal(receive(link),false)
  assert.equal(receive(incoming+'#extra'),false)
  f.answer=0
  assert.equal(receive(incoming),true)
  assert.equal(receive(incoming),false)
  await tick()
  assert.equal(f.opened.length,0)
  app.emit('will-quit')
  assert.equal(f.stopped,true)
  assert.equal(receive(incoming),false)
  assert.equal(await send(event,link),'unavailable')
  for (const change of ['none','navigate','quit','untrust','profile']) {
    const next=await fixture(stage)
    next.answer=1
    next.beforeAnswer=()=>{
      if(change==='navigate') next.sender.emit('did-start-navigation')
      if(change==='quit') next.app.emit('will-quit')
      if(change==='untrust') next.trusted=false
      if(change==='profile') next.profile.id='elsewhere'
    }
    assert.equal(next.receive(next.incoming),true)
    await tick()
    assert.equal(next.opened.length,change==='none'?1:0)
    if(change==='none'){
      assert.equal(next.opened[0].invitation.address.href,next.incoming)
      assert.equal(next.opened[0].sender,next.sender)
    }
    next.app.emit('will-quit')
  }
}
