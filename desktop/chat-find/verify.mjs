// In-memory overlay + React check. Use the staged source with --staged, or supply
// the pristine .327 source and the Build Point product directory for a dry run.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { compileFunction } from 'node:vm'
import { prepareChatFind } from './overlay.mjs'

const chat = 'src/renderer/src/components/native-chat/'
const find = chat + 'viewport/find/'
const structured = chat + 'NativeChatStructuredSession.tsx'
const terminal = chat + 'NativeChatResolvedView.tsx'

async function source(directory, product, staged) {
  const changes = new Map()
  const read = (file) => changes.get(file) ?? readFileSync(join(directory, file), 'utf8')
  const write = (file, content) => changes.set(file, content)
  const edit = (file, anchors) => {
    let text = read(file)
    for (const [old, replacement] of anchors) {
      assert.equal(text.split(old).length, 2, 'Review ' + file + ' near ' + old.slice(0, 70))
      text = text.replace(old, () => replacement)
    }
    write(file, text)
  }
  if (!staged) {
    for (const [name, fn] of [
      ['code-draft', 'prepareCodeDraft'],
      ['prompt', 'prepareDraftNavigation'],
      ['chat-picker', 'prepareChatPicker'],
      ['quote-selection', 'prepareQuoteSelection']
    ]) {
      const overlay = await import(pathToFileURL(join(product, 'desktop', name, 'overlay.mjs')))
      overlay[fn]({ edit, write, read })
    }
    prepareChatFind({ edit, write, read })
  }
  return read
}

// Exercise the two actual placement decisions without mounting a runtime or any live chat.
function placement(read, file) {
  const text = read(file)
  const piece = (from, to) => {
    const start = text.indexOf(from)
    const end = text.indexOf(to, start)
    assert(start >= 0 && end > start, 'Review ' + file + ' near ' + from)
    return text.slice(start, end)
  }
  const first = file === structured
  const setup = piece('  const inlineFind =', first ? '  const usageProviderProps' : '  return (')
  const row = piece(
    '{inlineFind ? (',
    first ? '<NativeChatWorkerAutoCloseBanner' : '<NativeChatDockTranscript>'
  )
  const overlay = first
    ? piece('overlay={inlineFind', '\n').slice('overlay='.length)
    : piece('{inlineFind ? null', '\n')
  return `export function Pane({surface, hostFind, chatBot, props, runtimeEnvironmentId, imageRuntimeContext}) {
    const turnBot = chatBot
    const activeProps = props, ownerWorktreeId = 'test', isVisible = true
    ${setup}
    return <div data-native-chat-root="" ref={surface.find.rootRef} onKeyDownCapture={surface.find.onKeyDownCapture}>
      ${row}
      <div data-native-chat-dock-transcript="">${overlay}<div data-native-chat-scroll="">Reply</div></div>
      <div data-native-chat-dock=""><textarea defaultValue="unchanged" /></div>
    </div>
  }`
}

export async function verifyChatFind(
  directory,
  product = resolve(import.meta.dirname, '../..'),
  staged = true
) {
  assert.equal(process.env.ORCA_BACKGROUND_LAUNCH, '1')
  const read = await source(directory, product, staged)
  const require = createRequire(join(directory, 'package.json'))
  const ts = require('typescript-api')
  const { withRendererWindow } = await import(
    pathToFileURL(join(product, 'desktop/verify-window.mjs'))
  )
  await withRendererWindow(require, async (win) => {
    const react = require('react')
    const { createElement: h } = react
    const { fireEvent, render } = require('@testing-library/react/pure')
    const imports = { react, 'react/jsx-runtime': require('react/jsx-runtime') }
    const compile = (file, code = read(file)) => {
      const result = ts.transpileModule(code, {
        fileName: file,
        reportDiagnostics: true,
        compilerOptions: {
          module: ts.ModuleKind.CommonJS,
          target: ts.ScriptTarget.ES2022,
          jsx: ts.JsxEmit.ReactJSX
        }
      })
      assert.deepEqual(result.diagnostics, [])
      return result.outputText
    }
    const load = (file, code, bindings = {}) => {
      const exports = {}
      compileFunction(compile(file, code), ['exports', 'require', ...Object.keys(bindings)])(
        exports,
        (id) => {
          assert(Object.hasOwn(imports, id), id)
          return imports[id]
        },
        ...Object.values(bindings)
      )
      return exports
    }
    for (const file of [structured, terminal]) compile(file)
    const host = { foldSearchVariants: 'turkish-i' }
    const NativeChatHostFindContext = react.createContext(null)
    const steps = []
    const icon = () => null
    Object.assign(imports, {
      './native-chat-find-row.css': {},
      './native-chat-find.css': {},
      '../../pane/dock/native-chat-dock-fit': load(chat + 'pane/dock/native-chat-dock-fit.ts'),
      '@/lib/agent-session/navigation/native-chat-open-subagent': {
        NATIVE_CHAT_SUBAGENT_SHEET_ATTRIBUTE: 'data-sheet'
      },
      '../../../../../../shared/keybindings/matching': {
        keybindingMatchesAction: (name, event) =>
          name === 'chat.find' && (event.ctrlKey || event.metaKey) && event.key === 'f'
      },
      '@/lib/keyboard/shortcut-platform': { getShortcutPlatform: () => 'linux' },
      '@/lib/text-input/focus/editable-target': {
        isEditableTarget: (el) => el.tagName === 'INPUT'
      },
      '@/app-shell/platform/web-client-location': { isWebClientLocation: () => false },
      '../../../../store/index': { useAppStore: { getState: () => ({}) } },
      '../../pane/ownership/native-chat-view-memory': {
        NativeChatViewTabContext: react.createContext(null),
        useNativeChatViewState: (_, value) => react.useState(value)
      },
      '@/lib/text-input/focus/use-native-chat-prompt-card-focus': {
        focusNativeChatPromptCard: () => false
      },
      '@/lib/keyboard/app-keyboard-router': {
        addAppKeyListener: (...args) => win.document.addEventListener(...args),
        removeAppKeyListener: (...args) => win.document.removeEventListener(...args)
      },
      'lucide-react': { ChevronDown: icon, ChevronUp: icon, X: icon },
      '@/components/ui/button': { Button: 'button' },
      '@/lib/text-input/ime/ime-text-field': { ImeInput: 'input' },
      '@/i18n/use-translate': { useTranslate: () => (_, label) => label },
      './native-chat-find-query': { nativeChatFindQuery: (query) => query },
      './native-chat-host-find': { NativeChatHostFindContext },
      './use-native-chat-host-find': {
        useNativeChatHostFind: (args) => ({
          matchCount: 3,
          activeIndex: 0,
          step: (delta) => steps.push([args.host, delta])
        })
      },
      '../../appearance/native-chat-dock-fade': load(chat + 'appearance/native-chat-dock-fade.ts')
    })
    const { NativeChatFindRow } = load(find + 'NativeChatFindRow.tsx')
    const { useNativeChatFind } = load(find + 'use-native-chat-find.ts')
    const { NativeChatFindBar } = load(find + 'NativeChatFindBar.tsx')
    const surface = chat + 'NativeChatSurface.tsx'
    const sourceBar = read(surface)
    const { NativeChatSurfaceFindBar } = load(
      surface,
      sourceBar.slice(sourceBar.indexOf('export function NativeChatSurfaceFindBar(')),
      { NativeChatFindBar }
    )
    const style = document.createElement('style')
    style.textContent =
      '.absolute, .pane-title-bar { position: absolute }\n' +
      read(find + 'native-chat-find-row.css')
    document.head.appendChild(style)
    const geometry = load(find + 'native-chat-find-visibility.ts')
    for (const file of [structured, terminal]) {
      const { Pane } = load(file, placement(read, file), {
        NativeChatSurfaceFindBar,
        NativeChatFindRow,
        NativeChatHostFindContext,
        nativeChatPaneHeader: () =>
          h('div', { className: 'pane-title-bar' }, h('button', {}, 'Settings'))
      })
      const local = {
        props: { target: { kind: 'local' }, isVisible: true },
        hostFind: host,
        runtimeEnvironmentId: null,
        imageRuntimeContext: { target: { kind: 'local' }, expectedExecutionHostId: 'local' }
      }
      function App() {
        const find = useNativeChatFind(
          true,
          react.useRef(null),
          react.useRef(null),
          react.useRef(null)
        )
        return h(Pane, { ...local, surface: { find, appearance: {}, findKey: 'test' } })
      }
      const view = render(h(App))
      try {
        const scroller = view.container.querySelector('[data-native-chat-scroll]')
        const dock = view.container.querySelector('[data-native-chat-dock]')
        const prompt = dock.querySelector('textarea')
        const target = view.queryByText('Settings') ?? prompt
        let refits = 0
        dock.addEventListener('native-chat-dock-invalidate', () => refits++)
        assert.equal(view.queryByRole('search'), null)
        target.focus()
        fireEvent.keyDown(target, { key: 'f', ctrlKey: true })
        const bar = view.getByRole('search')
        const field = view.getByLabelText('Find in chat')
        assert.equal(document.activeElement, field)
        assert.equal(bar.closest('[data-native-chat-dock-transcript]'), null)
        assert.equal(win.getComputedStyle(bar).position, 'static')
        assert.equal(win.getComputedStyle(bar.parentElement).display, 'flex')
        if (file === structured)
          assert.equal(win.getComputedStyle(target.parentElement).position, 'static')
        fireEvent.change(field, { target: { value: 'Depot Pier' } })
        assert.equal(view.getByText('1/3').getAttribute('aria-live'), 'polite')
        fireEvent.keyDown(field, { key: 'f', ctrlKey: true })
        assert.equal(view.getByRole('search'), bar)
        assert.equal(field.value, 'Depot Pier')
        fireEvent.keyDown(view.getByLabelText('Next match'), { key: 'Enter' })
        fireEvent.keyDown(field, { key: 'Enter' })
        fireEvent.keyDown(field, { key: 'Enter', shiftKey: true })
        fireEvent.click(view.getByLabelText('Next match'))
        fireEvent.click(view.getByLabelText('Previous match'))
        assert.deepEqual(
          steps.splice(0),
          [1, -1, 1, -1].map((n) => [file === structured ? host : null, n])
        )
        assert.equal(refits, 1)
        checkGeometry(geometry, scroller)
        fireEvent.keyDown(field, { key: 'Escape' })
        assert.equal(view.queryByRole('search'), null)
        assert.equal(refits, 2)
        assert.equal(document.activeElement, target)
        assert.equal(view.container.querySelector('[data-native-chat-scroll]'), scroller)
        assert.equal(dock.querySelector('textarea'), prompt)
        assert.equal(prompt.value, 'unchanged')
        if (file === structured)
          assert.equal(win.getComputedStyle(target.parentElement).position, 'absolute')
        fireEvent.keyDown(target, { key: 'f', metaKey: true })
        assert.equal(view.getByLabelText('Find in chat').value, 'Depot Pier')
        fireEvent.click(view.getByLabelText('Close'))
        assert.equal(document.activeElement, target)
      } finally {
        view.unmount()
      }
      for (const other of file === structured
        ? [{ chatBot: {} }, { props: { target: { kind: 'environment' } } }, { web: true }]
        : [
            { runtimeEnvironmentId: 'other' },
            { imageRuntimeContext: null },
            { web: true },
            {
              imageRuntimeContext: {
                target: { kind: 'environment' },
                expectedExecutionHostId: 'local'
              }
            },
            {
              imageRuntimeContext: {
                target: { kind: 'local' },
                expectedExecutionHostId: 'ssh:other'
              }
            }
          ]) {
        const find = {
          open: other.web ? undefined : () => {},
          isOpen: true,
          query: '',
          takeOpenFocus: () => false
        }
        const screen = render(h(Pane, { ...local, ...other, surface: { find, appearance: {} } }))
        try {
          assert(screen.getByRole('search').closest('[data-native-chat-dock-transcript]'))
          assert.equal(win.getComputedStyle(screen.getByRole('search')).position, 'absolute')
          assert(!screen.container.querySelector('.native-chat-find-row'))
        } finally {
          screen.unmount()
        }
      }
    }
    console.log(
      'Local structured and terminal Find passed scope, shortcuts, focus, stepping and synthetic geometry checks'
    )
  })
}

// Synthetic measured boxes, not a browser layout measurement. Test the pinned
// match algorithm at the first visible line and the center of the usable area.
function checkGeometry({ nativeChatFindGeometry, nativeChatFindScrollDelta }, scroll) {
  scroll.style.setProperty('--native-chat-dock-fade', '32px')
  for (const [width, height, top] of [
    [340, 240, 56],
    [390, 360, 56],
    [545, 700, 32],
    [1100, 760, 32]
  ]) {
    const bar = { left: 0, right: width, top: 0, bottom: top }
    const viewport = { left: 0, right: width, top, bottom: height - 96 }
    scroll.getBoundingClientRect = () => viewport
    const search = nativeChatFindGeometry(scroll)
    const mark = { left: width - 120, right: width - 20, top, bottom: top + 20 }
    assert(
      search.inView(
        { getBoundingClientRect: () => mark, startContainer: { parentElement: scroll } },
        bar
      )
    )
    const visible = search.view()
    assert.equal(
      nativeChatFindScrollDelta(mark, visible, bar),
      nativeChatFindScrollDelta(mark, visible, null)
    )
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [directory, product, mode] = process.argv.slice(2)
  assert(directory && product, 'Pass .327 source or stage, product root, and optionally --staged')
  await verifyChatFind(resolve(directory), resolve(product), mode === '--staged')
}
