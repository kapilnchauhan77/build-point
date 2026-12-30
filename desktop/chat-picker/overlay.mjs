import { readFileSync } from 'node:fs'

export function prepareChatPicker({ edit, write }) {
  const renderer = 'src/renderer/src/components/'
  const strip = renderer + 'tab-bar/strip/'
  for (const name of ['OpenChatPicker.tsx', 'open-chat-choices.ts', 'use-open-chat-heading.ts']) {
    write(strip + name, readFileSync(new URL(name, import.meta.url), 'utf8'))
  }
  edit(strip + 'tab-bar-surface.tsx', [
    [
      'import { TerminalJump }',
      `import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { MobileOpenChatPicker } from './MobileOpenChatPicker'
import { OpenChatPicker } from './OpenChatPicker'
import { TerminalJump }`
    ],
    [
      '      </DropdownMenu>\n      {workspaceActions',
      `      </DropdownMenu>
      {workspaceActions &&
      !window.buildPointRooms &&
      props.onActivateAgentSession &&
      worktreeId !== FLOATING_TERMINAL_WORKTREE_ID &&
      isWebClientLocation() ? (
        <MobileOpenChatPicker
          key={JSON.stringify([worktreeId, resolvedGroupId])}
          worktreeId={worktreeId}
          groupId={resolvedGroupId}
          tabs={runtime.unifiedTabs}
          activeId={
            activeClientHostedBrowserRowId === null ? itemProjection.activeUnifiedTabId : null
          }
          activate={itemActions.activateAgentSession}
        />
      ) : null}
      {workspaceActions &&
      window.buildPointRooms &&
      props.onActivateAgentSession &&
      worktreeId !== FLOATING_TERMINAL_WORKTREE_ID ? (
        <OpenChatPicker
          key={JSON.stringify([worktreeId, resolvedGroupId])}
          worktreeId={worktreeId}
          groupId={resolvedGroupId}
          tabs={runtime.unifiedTabs}
          activeId={
            activeClientHostedBrowserRowId === null ? itemProjection.activeUnifiedTabId : null
          }
          activate={itemActions.activateAgentSession}
        />
      ) : null}
      {workspaceActions`
    ]
  ])

  // Give the picker a configurable binding. Reuse the tab bar's existing
  // keyboard routing, including the terminal-first policy and recorder guard.
  edit('src/shared/keybindings/types.ts', [
    ["  | 'tab.openQuickCommandsMenu'", "  | 'tab.findOpenChat'\n  | 'tab.openQuickCommandsMenu'"]
  ])
  edit('src/shared/keybindings/definitions-core-2.ts', [
    [
      "    id: 'tab.openQuickCommandsMenu',",
      `    id: 'tab.findOpenChat',
    title: 'Find open chat',
    ...tabCycle,
    conflictGroup: 'global',
    searchKeywords: ['chat', 'agent', 'provider', 'switch', 'workspace'],
    defaultBindings: platformBindings(['Mod+Alt+Shift+K'])
  },
  {
    id: 'tab.openQuickCommandsMenu',`
    ]
  ])
  edit(renderer + 'settings/shortcuts/keybinding-title-copy.ts', [
    [
      "  'tab.openQuickCommandsMenu': () =>",
      `  'tab.findOpenChat': () => translate('build-point.chat.find', 'Find open chat'),
  'tab.openQuickCommandsMenu': () =>`
    ]
  ])
  edit(renderer + 'tab-bar/quick-commands/tab-bar-quick-commands-shortcut.ts', [
    [
      '  isFocused: boolean',
      "  action?: 'tab.openQuickCommandsMenu' | 'tab.findOpenChat'\n  isFocused: boolean"
    ],
    [
      '  isFocused,\n  menuOpen,',
      "  action = 'tab.openQuickCommandsMenu',\n  isFocused,\n  menuOpen,"
    ],
    ["keybindingMatchesAction('tab.openQuickCommandsMenu',", 'keybindingMatchesAction(action,'],
    [
      '    const onKeyDown = (e: KeyboardEvent): void => {',
      `    const onKeyDown = (e: KeyboardEvent): void => {
      if (action === 'tab.findOpenChat' && (e.defaultPrevented || e.isComposing)) return`
    ],
    [
      '  }, [activeView, canOpen, isFocused, keybindings,',
      '  }, [action, activeView, canOpen, isFocused, keybindings,'
    ],
    [
      '    const onToggleQuickCommandsMenu =',
      `    if (action !== 'tab.openQuickCommandsMenu') return
    const onToggleQuickCommandsMenu =`
    ],
    [
      '  }, [activeView, canOpen, isFocused, menuOpen,',
      '  }, [action, activeView, canOpen, isFocused, menuOpen,'
    ]
  ])
}
