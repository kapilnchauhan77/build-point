import assert from 'node:assert/strict'
import { stagedLoader } from '../dock/verify-source.mjs'

export async function verifyInvitationButton(stage) {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const actions = []
  let lookup
  const bridge = {
    target: async url => { actions.push(['target', url]); return 'Mac' },
    send: async url => { actions.push(['send', url]); return 'sent' }
  }
  const states = []
  let index, cleanup, active
  const jsx = (type, props) => ({ type, props })
  const components = {
    'react/jsx-runtime': { jsx, jsxs:jsx },
    '@/components/ui/button': { Button: 'Button' },
    react: {
      useState: value => {
        const i = index++
        if (!(i in states)) states[i] = value
        return [states[i], next => { states[i] = next }]
      },
      useRef: initial => (states[index++] ??= {current:initial}),
      useEffect: (fn, [url]) => {
        if (url !== active) { cleanup?.(); active = url; cleanup = fn() }
      }
    }
  }
  const load = stagedLoader(stage, components)
  const Button = load('./SendInvitation', 'renderer/src/components/bots/groups/SendInvitation.tsx').SendInvitation
  const render = (url='one',disabled=false) => { index = 0; return Button({url,disabled}) }
  const flush = () => new Promise(r => setImmediate(r))
  try {
    Object.defineProperty(globalThis,'window',{value:{},configurable:true})
    assert.equal(render('unsupported'),null)
    globalThis.window.buildPointInvite = bridge
    assert.equal(render(),null)
    await flush()
    assert.deepEqual(actions,[['target','one']])
    assert.match(JSON.stringify(render()), /Mac/)
    assert.equal(render('one', true).props.disabled,true)
    const send = render().props.onClick
    send(); send()
    await flush()
    assert.deepEqual(actions,[['target','one'],['send','one']])
    assert.match(JSON.stringify(render()), /Join/)
    assert.equal(render().props.role,'status')
    bridge.target = url => url === 'two' ? new Promise(r => { lookup = r }) : Promise.resolve('Linux')
    assert.equal(render('two'),null)
    assert.equal(render('three'),null)
    await flush()
    lookup('Mac')
    await flush()
    assert.match(JSON.stringify(render('three')), /Linux/)
    bridge.send = async () => { throw Error('private link') }
    render('three').props.onClick()
    await flush()
    const status = JSON.stringify(render('three'))
    assert.match(status,/unconfirmed/)
    assert.doesNotMatch(status,/private link/)
    bridge.send = async () => 'cancelled'
    render('four')
    await flush()
    render('four').props.onClick()
    await flush()
    assert.equal(render('four').type,'Button')
  } finally {
    cleanup?.()
    if (original) Object.defineProperty(globalThis,'window',original)
    else delete globalThis.window
  }
}
