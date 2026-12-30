import { readFileSync } from 'node:fs'

const components = 'src/renderer/src/components/'
const create = components + 'tab-bar/create-menu/'
const agent = components + 'agent/'

// After mobile-selection. Opt in only at New tab, whose launcher never receives a caller's prompt.
export function preparePairedChat({ edit, write }) {
  const name = 'use-paired-chat-row.tsx'
  write(create + name, readFileSync(new URL(name, import.meta.url), 'utf8'))
  edit(create + 'TabBarNewTabMenuContent.tsx', [
    [
      'import { ProjectedAgentMenuItems }',
      "import { usePairedChatRow } from './use-paired-chat-row'\nimport { ProjectedAgentMenuItems }"
    ],
    [
      '  const staticCreateMenuActions:',
      `  const pairedChatRow = usePairedChatRow(
    newTabMenuSurface === 'tab-bar' &&
      !terminalOnly &&
      !bot &&
      !botGroup &&
      !sharedBot &&
      showStaticCreateMenuItems &&
      showAgentLaunchItems,
    worktreeId,
    resolvedGroupId,
    agentMenu,
    launchAgentRow
  )
  const staticCreateMenuActions:`
    ],
    [
      '              pickerInventory={agentPickerInventory}',
      '              pairedChatRow={pairedChatRow}\n              pickerInventory={agentPickerInventory}'
    ]
  ])
  edit(agent + 'launch-menu/AgentMenuItems.tsx', [
    ['  pickerInventory,', '  pairedChatRow,\n  pickerInventory,'],
    [
      '  pickerInventory?: AgentPickerInventorySource',
      "  pairedChatRow?: React.ComponentProps<typeof SubscribedAgentLaunchPickerMenu>['pairedChatRow']\n  pickerInventory?: AgentPickerInventorySource"
    ],
    [
      '          inventory={pickerInventory}',
      '          pairedChatRow={prompt === undefined ? pairedChatRow : undefined}\n          inventory={pickerInventory}'
    ]
  ])
  edit(agent + 'AgentLaunchPickerMenu.tsx', [
    [
      'import { AgentPickerMenuRow,',
      "import type { PairedChatRow } from '../tab-bar/create-menu/use-paired-chat-row'\nimport { AgentPickerMenuRow,"
    ],
    ['  model,\n  draftScope,', '  model,\n  pairedChatRow,\n  draftScope,'],
    [
      '  model?: NewTabAgentMenuModel',
      '  model?: NewTabAgentMenuModel\n  pairedChatRow?: PairedChatRow'
    ],
    [
      '                return (\n                  <AgentPickerMenuRow\n                    key={entry.agent}',
      '                const row = (\n                  <AgentPickerMenuRow\n                    key={entry.agent}'
    ],
    [
      '                )\n              })}\n              {setups.map',
      `                )
                return pairedChatRow && !mode && !query && !disabled && !setupDisabled && !source
                  ? pairedChatRow(entry, row)
                  : row
              })}
              {setups.map`
    ]
  ])
}
