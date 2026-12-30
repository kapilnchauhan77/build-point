// Exercise the two picker hooks in memory. Never import the renderer, open a profile,
// or give the hooks a real catalog, folder API, navigation function or provider.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { compileFunction } from 'node:vm'
import * as pairing from './project-pair.ts'
import * as matching from './existing-group.ts'

export async function verifyGroupAction(root, { group, homes, state, bots, picked }) {
  const ts = createRequire(root + '/package.json')('typescript-api')
  function hook(name) {
    const fileName = name + '.tsx'
    const input = readFileSync(new URL(fileName, import.meta.url), 'utf8')
    const { outputText } = ts.transpileModule(input, {
      fileName,
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.ReactJSX
      }
    })
    return compileFunction(outputText, ['exports', 'require', 'window'])
  }
  const pairHook = hook('use-project-pair')
  const roomHook = hook('use-existing-group')
  const scenarios = [
    'shortcut',
    'noOwner',
    'changedMode',
    'manual',
    'reverse',
    'missing',
    'extra',
    'remote',
    'busy',
    'profile',
    'revoked',
    'seat',
    'denied',
    'archive',
    'ambiguous',
    'aborted',
    'superseded',
    'rejected'
  ]
  for (const scenario of scenarios) {
    const cells = []
    let cursor = 0
    const calls = [],
      routes = [],
      closed = [],
      notices = [],
      cleanup = []
    const snapshot = { ...state, folderWorkspaces: homes }
    let moved = false
    const list = scenario === 'ambiguous' ? [group, { ...group, id: 'also' }] : [group]
    const props = {
      manual: picked,
      reverse: picked.toReversed(),
      missing: picked.slice(1),
      extra: [...picked, 'local\0c'],
      remote: ['runtime:peer\0a', picked[1]]
    }
    const jsx = (type, fields) => ({ type, ...fields })
    const register = (fn) => cleanup.push(fn())
    const button = 'button'
    const modules = {
      './project-pair': pairing,
      './existing-group': matching,
      'react/jsx-runtime': { jsx, jsxs: jsx },
      react: {
        useEffect: register,
        useLayoutEffect: register,
        useState: (value) => {
          const i = cursor++
          return [
            cells[i] ?? value,
            (next) => {
              cells[i] = next
            }
          ]
        },
        useRef: (current) => ({ current }),
        useSyncExternalStore: (_subscribe, read) => read()
      },
      sonner: { toast: { info: (v) => notices.push(v) } },
      '#shared/collections/subscribe-to-nothing': { subscribeToNothing: () => () => {} },
      '#shared/concurrency/abort-signal-reason': { waitForPromiseWithSignal: (p) => p },
      '@/app-shell/platform/web-client-location': { isWebClientLocation: () => false },
      '@/components/ui/button': { Button: button },
      '@/i18n/use-translate': {
        useTranslate: () => (_id, text, vars) =>
          text.replace(/\{\{(\w+)\}\}/g, (_, key) => vars[key])
      },
      '@/store': { useAppStore: { getState: () => snapshot } },
      '@/store/use-app-store-keys': {
        useAppStoreFieldsWhen: (enabled) => (enabled ? snapshot : null),
        useAppStoreKeyWhen: (enabled, key) => (enabled ? snapshot[key] : null)
      },
      '@/lib/agent-session/open/bot-thread-open-lifecycle': { cancelPendingBotThreadOpen() {} },
      '@/lib/agent-session/open/chat-open-intent': {
        watchChatOpenIntent: () => ({ moved: () => moved, stop() {} })
      },
      '@/lib/bot-catalog': {
        readBotsEnabled: () => true,
        readHostBots: () => bots,
        useHostBots: () => bots
      },
      '@/lib/bot-catalog-snapshot': {
        readBotHostListed: () => true,
        readBotHostState: () => 'live'
      },
      '@/lib/bot-group-catalog-snapshot': {
        readBotGroups: () => list,
        subscribeToBotGroupChanges: () => () => {},
        readBotGroupHostListed: () => true
      },
      '@/lib/bot-group-list': { readBotGroupsForOpen: async () => list },
      '@/lib/bot-group-catalog': {
        openBotGroupRoom: async (row, id, label, isCurrent, signal) => {
          routes.push([row.id, id, label, isCurrent(), signal.aborted])
          return scenario !== 'rejected'
        }
      },
      '@/lib/bot-hosts': {
        botRefKey: (entry) => entry.hostId + '\0' + entry.id,
        callBotRpc: async (host, method) => {
          calls.push([host.hostId, method])
          if (method === 'bots.list') {
            const roster =
              scenario === 'changedMode'
                ? bots.map((entry) => ({ ...entry, permissionMode: 'full-access' }))
                : bots
            return { bots: roster, botsEnabled: scenario !== 'denied' }
          }
          if (method !== 'bots.groups.list') throw Error('Unexpected operation')
          const changed = {
            ...group,
            members: group.members.map((m) => ({ ...m, sessionId: m.sessionId + 'x' }))
          }
          return { groups: scenario === 'revoked' ? [] : scenario === 'seat' ? [changed] : list }
        }
      }
    }
    const env = {
      buildPointRooms: scenario === 'noOwner' ? undefined : {},
      api: {
        folderWorkspaces: {
          list: async () =>
            scenario === 'archive' ? homes.map((h) => ({ ...h, isArchived: true })) : homes
        }
      }
    }
    const load = (name) => {
      assert.ok(Object.hasOwn(modules, name), name)
      return modules[name]
    }
    const pairExports = {}
    modules['./use-existing-group'] = {}
    roomHook(modules['./use-existing-group'], load, env)
    pairHook(pairExports, load, env)
    let selected = scenario === 'shortcut' ? [] : (props[scenario] ?? picked)
    const render = () => {
      cursor = 0
      return pairExports.useProjectPair('forest', bots, selected, (next) => {
        selected = next
      })
    }
    if (scenario === 'shortcut') {
      const first = render()
      assert.equal(first.existing.action(false, assert.fail), null)
      first.action(false, '').onClick()
      assert.deepEqual(selected, picked)
      assert.deepEqual([calls, routes], [[], []])
    }
    const result = render()
    if (scenario === 'shortcut')
      assert.match(result.summary, /In a new group.*Wren.*@everyone.*Falcon/)
    const action = result.existing.action(scenario === 'busy', () => closed.push(true))
    assert.deepEqual([calls, routes, closed], [[], [], []])
    if (['missing', 'extra', 'remote', 'ambiguous', 'noOwner'].includes(scenario)) {
      assert.equal(action, null, scenario)
      continue
    }
    assert.equal(action.type, button)
    assert.match(JSON.stringify(action), /North wind/)
    assert.match(JSON.stringify(action), /Original room · Falcon replies by default/)
    if (scenario === 'busy') {
      assert.equal(action.disabled, true)
      action.onClick()
      assert.deepEqual(calls, [])
      continue
    }
    action.onClick()
    action.onClick()
    if (scenario === 'aborted') cleanup.forEach((fn) => fn?.())
    if (scenario === 'profile') snapshot.activeOrcaProfileId = 'other'
    if (scenario === 'superseded') moved = true
    await new Promise((resolve) => setImmediate(resolve))
    assert.deepEqual(
      calls,
      [
        ['local', 'bots.list'],
        ['local', 'bots.groups.list']
      ],
      scenario
    )
    const success = ['manual', 'reverse', 'shortcut'].includes(scenario)
    assert.deepEqual(
      routes,
      success || scenario === 'rejected' ? [[group.id, group.id, group.name, true, false]] : [],
      scenario
    )
    assert.equal(closed.length, success ? 1 : 0, scenario)
    assert.equal(notices.length, success || scenario === 'aborted' ? 0 : 1, scenario)
  }
  console.log(
    'Passed',
    scenarios.length,
    'mocked picker scenarios including shortcut, exact routing, late vetoes and double click.'
  )
}
