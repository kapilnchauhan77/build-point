import { readFileSync } from 'node:fs'

const root = 'src/renderer/src/'
const bar = root + 'components/tab-bar/strip/'
const chrome = root + 'app-shell/chrome/'

// Apply after compact-web, compact-desktop and chat-picker. A React portal keeps
// the existing focused pane's validated tab action and adds no second shortcut.
export function prepareMobileSelection({ edit, write }) {
  for (const name of ['mobile-chat-slot.ts', 'MobileOpenChatPicker.tsx', 'mobile-chat-state.ts']) {
    write(
      (name === 'mobile-chat-slot.ts' ? chrome : bar) + name,
      readFileSync(new URL(name, import.meta.url), 'utf8')
    )
  }
  edit(root + 'app-shell/AppWorkspaceShell.tsx', [
    [
      'import { useCompactWebPanel }',
      "import { MobileChatSlot } from './chrome/mobile-chat-slot'\nimport { useCompactWebPanel }"
    ],
    [
      '  const webPanel = useCompactWebPanel()',
      '  const [chatSlot, setChatSlot] = useState<HTMLSpanElement | null>(null)\n  const webPanel = useCompactWebPanel()'
    ],
    [
      '<CompactWebToolbar panel={webPanel} layout={layout} />',
      '<CompactWebToolbar panel={webPanel} layout={layout} chatSlot={setChatSlot} />'
    ],
    [
      '                            <Terminal />',
      `                            <MobileChatSlot.Provider
                              value={
                                webPanel === 'closed' &&
                                !floatingWorkspace.open &&
                                !capturingPluginShot
                                  ? chatSlot
                                  : null
                              }
                            >
                              <Terminal />
                            </MobileChatSlot.Provider>`
    ]
  ])
  edit(chrome + 'CompactWebToolbar.tsx', [
    [
      '  panel,\n  layout\n}: {\n  panel: CompactWebPanel',
      '  panel,\n  layout,\n  chatSlot\n}: {\n  chatSlot?: (slot: HTMLSpanElement | null) => void\n  panel: CompactWebPanel'
    ],
    [
      'className="flex shrink-0 items-center justify-between gap-1',
      'className="@container/mobile-nav flex shrink-0 items-center justify-between gap-1'
    ],
    [
      '      {canInspect && (',
      "      {panel === 'closed' && layout.showSidebar && layout.activeView === 'terminal' ? (\n        <span ref={chatSlot} className=\"flex shrink-0 items-center empty:hidden\" />\n      ) : null}\n      {canInspect && ("
    ]
  ])
}
