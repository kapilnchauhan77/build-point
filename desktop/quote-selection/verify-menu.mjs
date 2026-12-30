import assert from 'node:assert/strict'
import { compileFunction } from 'node:vm'
import { withRendererWindow } from '../verify-window.mjs'

export async function checkDraftMenu({ read, require, quotes }) {
  await withRendererWindow(require, async (win) => {
    const react = require('react')
    const { render, fireEvent, act, waitFor } = require('@testing-library/react/pure')
    const { transformSync } = require('esbuild')
    const menu = require('radix-ui/dropdown-menu')
    let shown = 'ticket'
    const subscriptions = new Map()
    const sent = []
    const empty = () => null
    const wrap = ({ children }) => children
    const imports = {
      react,
      'react/jsx-runtime': require('react/jsx-runtime'),
      'lucide-react': { CopyPlus: empty },
      sonner: { toast: { info: assert.fail } },
      '@/components/ui/button': { Button: 'button' },
      '@/components/ui/dropdown-menu': menu,
      '@/components/ui/tooltip': { Tooltip: wrap, TooltipTrigger: wrap, TooltipContent: empty },
      '@/i18n/use-translate': {
        useTranslate: () => (_, text, opts) => text.replace('{{number}}', String(opts?.number))
      },
      '@/store/use-app-store-keys': {
        subscribeAppStoreKeys: (keys, fn) => {
          subscriptions.set(fn, keys)
          return () => subscriptions.delete(fn)
        }
      },
      '../pane/ownership/use-native-chat-shown-chat': { useNativeChatShownChat: () => shown },
      './add-to-chat-point-menu': {}
    }
    function load(name) {
      const mod = { exports: {} }
      const { code } = transformSync(read(quotes + name + '.tsx'), {
        loader: 'tsx',
        format: 'cjs',
        target: 'node22',
        jsx: 'automatic'
      })
      compileFunction(code, ['module', 'exports', 'require'])(mod, mod.exports, (id) => {
        assert(Object.hasOwn(imports, id), id)
        return imports[id]
      })
      return mod.exports
    }
    imports['./EditorQuoteTargets'] = load('EditorQuoteTargets')
    const { PromptDraftMenu } = load('PromptDraftMenu')
    const mount = () =>
      react.createElement(PromptDraftMenu, {
        read: () =>
          [1, 3].map((number) => ({
            title: 'Status update',
            provider: 'Codex',
            id: 'target-' + number,
            chatNumber: number,
            add: async () => {
              sent.push(number)
              return true
            }
          }))
      })
    const view = render(mount())
    try {
      const open = async () => {
        const button = view.getByRole('button')
        button.getClientRects = () => [{ width: 26, height: 26 }]
        fireEvent.keyDown(button, { key: 'Enter' })
        const items = await view.findAllByRole('menuitem')
        assert.equal(items.length, 2)
        return items
      }
      const closed = async () => {
        await waitFor(() => assert.equal(view.queryAllByText('Status update').length, 0))
        assert.equal(subscriptions.size, 0)
      }
      await open()
      shown = 'other'
      view.rerender(mount())
      await closed()
      for (const key of [
        'activeWorktreeId',
        'activeOrcaProfileId',
        'orcaProfileSwitching',
        'activeWorkspaceExecutionHostId',
        'activeModal',
        'activeGroupIdByWorktree'
      ]) {
        await open()
        act(() => {
          for (const [fn, keys] of subscriptions) if (keys.includes(key)) fn()
        })
        await closed()
      }
      for (const attribute of ['hidden', 'inert', 'aria-hidden']) {
        await open()
        await act(async () => {
          view.container.setAttribute(attribute, 'true')
          await new Promise((resolve) => win.setTimeout(resolve, 0))
        })
        await closed()
        view.container.removeAttribute(attribute)
      }
      const [a, b] = await open()
      assert.match(a.getAttribute('aria-label'), /Chat 1/)
      assert.match(b.getAttribute('aria-label'), /Chat 3/)
      assert.match(b.textContent, /Chat 3/)
      assert.deepEqual(sent, [])
      fireEvent.click(b)
      await closed()
      assert.deepEqual(sent, [3])
      assert(!win.document.querySelector('[role="menu"]'))
    } finally {
      view.unmount()
    }
  })
}
