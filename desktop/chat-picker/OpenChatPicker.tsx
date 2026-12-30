import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Check, MessagesSquare } from 'lucide-react'
import { structuredChatDisplayName } from '#shared/agent-session/view/structured-chat-row-name'
import { formatAgentTypeLabel } from '#shared/agent-status/presentation/agent-type-label'
import type { Tab } from '#shared/workspace-layout/tab-groups/tab-types'
import { Button } from '@/components/ui/button'
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList
} from '@/components/ui/command'
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { ShortcutKeyCombo } from '@/components/ui/ShortcutKeyCombo'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { useShortcutKeyComboDetails } from '@/lib/keyboard/useShortcutLabel'
import { getOverlayFocusOwners } from '@/lib/overlay-interaction/overlay-focus-ownership'
import {
  useChatTabOwner,
  useStructuredChatTabPresentation
} from '@/runtime/native-chat/naming/structured-conversation-name'
import { resolveStructuredAgentSessionOwner } from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { useAppStore } from '@/store/index'
import { useLiveTabLabel } from '@/store/keyed-subscriptions/use-keyed-store-hooks'
import { useAppStoreEntry, useAppStoreKey } from '@/store/use-app-store-keys'
import { chatTabLabel } from '../model/tab-bar-item-label'
import { useTabBarQuickCommandsShortcut } from '../quick-commands/tab-bar-quick-commands-shortcut'
import { matchesChat, openChatChoices } from './open-chat-choices'

type Props = {
  worktreeId: string
  groupId: string
  tabs: readonly Tab[]
  activeId: string | null
  activate: (tabId: string) => void
}

/** Same host naming and staged provider as TabBarItemRow. These subscriptions
 * live only in the open popover and never read messages or drafts. */
function ChatOption({
  tab,
  owner,
  current,
  number,
  choose
}: {
  tab: Tab
  owner: string
  current: boolean
  number: number
  choose: (tab: Tab) => void
}) {
  const t = useTranslate()
  const label = useLiveTabLabel(tab.id, tab.label)
  const { preWork, chatNaming, conversationName } = useStructuredChatTabPresentation(
    tab,
    label,
    false,
    undefined,
    owner
  )
  const title = structuredChatDisplayName(
    tab.customLabel,
    conversationName,
    chatTabLabel(preWork?.label ?? label, t),
    chatNaming.userNamed ? 'user' : undefined
  )
  const provider = formatAgentTypeLabel(preWork?.agent ?? tab.agentSessionAgent)
  return (
    <CommandItem
      value={tab.id}
      keywords={[title, provider]}
      aria-label={number + '. ' + title + ', ' + provider}
      aria-current={current ? 'true' : undefined}
      onSelect={() => choose(tab)}
      className="gap-2"
    >
      <span
        aria-hidden
        className="w-4 shrink-0 text-center text-2xs tabular-nums text-muted-foreground"
      >
        {current ? <Check className="size-3.5 text-foreground" /> : number}
      </span>
      <span className="min-w-0 flex-1 truncate" title={title}>
        {title}
      </span>
      <span className="max-w-[42%] truncate text-xs text-muted-foreground">{provider}</span>
    </CommandItem>
  )
}

export function OpenChatPicker(props: Props): React.JSX.Element | null {
  const { tabs, worktreeId } = props
  const owner = useChatTabOwner({ worktreeId })
  const profile = useAppStoreKey('activeOrcaProfileId')
  const switching = useAppStoreKey('orcaProfileSwitching')
  const current = useAppStoreKey('activeWorktreeId')
  const groups = useAppStoreEntry('groupsByWorktree', worktreeId)
  const choices = useMemo(
    () => openChatChoices(tabs, groups, worktreeId, owner),
    [tabs, groups, worktreeId, owner]
  )
  if (switching || !owner || current !== worktreeId || !choices.length) return null
  return (
    <ChatPicker
      key={JSON.stringify([profile, owner])}
      {...props}
      tabs={choices}
      owner={owner}
      profile={profile}
    />
  )
}

function ChatPicker({
  worktreeId,
  groupId,
  tabs,
  activeId,
  activate,
  owner,
  profile
}: Props & { owner: string; profile: string | null }) {
  const t = useTranslate()
  const label = t('build-point.chat.find', 'Find open chat')
  const [open, setOpen] = useState(false)
  const anchor = useRef<HTMLSpanElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const picked = useRef(false)
  const previous = useRef<HTMLElement | null>(null)
  const shortcuts = useShortcutKeyComboDetails('tab.findOpenChat')
  // A drawer leaves the workbench laid out but inert. Check the live tree
  // and owner at every handoff, including between a store update and commit.
  const available = useCallback(() => {
    const state = useAppStore.getState()
    const focus = state.activeGroupIdByWorktree[worktreeId]
    const origin = anchor.current
    if (
      !origin?.isConnected ||
      origin.closest('[inert], [hidden], [aria-hidden="true"]') ||
      state.orcaProfileSwitching ||
      state.activeOrcaProfileId !== profile ||
      state.activeWorktreeId !== worktreeId ||
      state.activeView !== 'terminal' ||
      (focus && focus !== groupId) ||
      resolveStructuredAgentSessionOwner(state, worktreeId) !== owner
    ) {
      return false
    }
    if (button.current?.getClientRects().length) {
      return true
    }
    // Narrow splits hide the icon. A zero-width anchor at its normal edge
    // still locates the picker, but a hidden or collapsed strip cannot open it.
    const strip = origin.closest<HTMLElement>('[data-tab-group-strip-id]')
    return (
      !!strip &&
      strip.dataset.tabGroupStripId === groupId &&
      strip.dataset.worktreeId === worktreeId &&
      (origin.getClientRects()[0]?.height ?? 0) > 0 &&
      (origin.parentElement?.getClientRects()[0]?.width ?? 0) > 0
    )
  }, [groupId, owner, profile, worktreeId])
  const canOpen = useCallback(
    () => available() && getOverlayFocusOwners().length === 0,
    [available]
  )
  const fromKeyboard = useCallback((next: boolean) => {
    if (next && document.activeElement instanceof HTMLElement)
      previous.current = document.activeElement
    setOpen(next)
  }, [])
  useTabBarQuickCommandsShortcut({
    action: 'tab.findOpenChat',
    isFocused: true,
    menuOpen: open,
    onOpenChange: fromKeyboard,
    canOpen
  })
  useEffect(() => {
    const row = anchor.current?.parentElement
    if (!open || !row) return
    const check = () => {
      if (!available()) {
        previous.current = null
        setOpen(false)
      }
    }
    const resize = new ResizeObserver(check)
    resize.observe(row)
    const shell = row.closest('[data-shell-card-slot]')
    const visibility = new MutationObserver(check)
    if (shell) {
      visibility.observe(shell, { attributes: true, attributeFilter: ['inert'] })
    }
    check()
    return () => {
      resize.disconnect()
      visibility.disconnect()
    }
  }, [available, open])

  function choose(tab: Tab): void {
    const state = useAppStore.getState()
    setOpen(false)
    if (!available()) {
      previous.current = null
      return
    }
    const fresh = openChatChoices(
      state.unifiedTabsByWorktree[worktreeId] ?? [],
      state.groupsByWorktree[worktreeId],
      worktreeId,
      owner
    )
    if (
      !fresh.some(
        (item) =>
          item.id === tab.id && item.entityId === tab.entityId && item.groupId === tab.groupId
      )
    )
      return
    picked.current = true
    activate(tab.id)
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (!next || (button.current?.getClientRects().length && available())) {
          setOpen(next)
        }
      }}
    >
      <PopoverAnchor asChild>
        <span ref={anchor} data-build-point-chat-anchor="" className="my-auto flex h-pill shrink-0">
          <Tooltip>
            <TooltipTrigger asChild>
              <PopoverTrigger asChild>
                <Button
                  ref={button}
                  type="button"
                  variant="ghost-inset"
                  size="icon-xs"
                  data-build-point-chat-picker=""
                  aria-label={label}
                  className="titlebar-no-drag h-pill w-pill shrink-0 text-muted-foreground @max-[258px]/workspace-tabs:hidden"
                >
                  <MessagesSquare aria-hidden className="size-3.5" />
                </Button>
              </PopoverTrigger>
            </TooltipTrigger>
            <TooltipContent side="bottom" sideOffset={6}>
              <span className="inline-flex items-center gap-1.5">
                {label}
                {shortcuts.map(({ keys, doubleTap }, index) => (
                  <ShortcutKeyCombo key={index} keys={keys} doubleTap={doubleTap} size="compact" />
                ))}
              </span>
            </TooltipContent>
          </Tooltip>
        </span>
      </PopoverAnchor>
      <PopoverContent
        align="end"
        tone="menu"
        aria-label={label}
        collisionPadding={8}
        className="w-[min(22rem,calc(100vw-1rem))] p-0"
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          picked.current = false
          input.current?.focus()
        }}
        onInteractOutside={() => {
          previous.current = null
        }}
        onCloseAutoFocus={(event) => {
          const before = previous.current
          previous.current = null
          if (picked.current || !available()) event.preventDefault()
          else if (before?.isConnected && !before.closest('[inert], [hidden]')) {
            event.preventDefault()
            before.focus({ preventScroll: true })
          }
        }}
      >
        <Command label={label} density="menu" loop filter={matchesChat}>
          <CommandInput
            ref={input}
            variant="menu"
            placeholder={t('build-point.chat.search', 'Search by title or provider…')}
          />
          <CommandList label={label} className="max-h-[min(18rem,45vh)] [overflow-anchor:none]">
            <CommandEmpty>{t('build-point.chat.empty', 'No matching chats')}</CommandEmpty>
            {tabs.map((tab, index) => (
              <ChatOption
                key={tab.id}
                tab={tab}
                owner={owner}
                current={tab.id === activeId}
                number={index + 1}
                choose={choose}
              />
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
