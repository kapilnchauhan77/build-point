import { useLayoutEffect, useRef, useState } from 'react'
import { CopyPlus } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { subscribeAppStoreKeys } from '@/store/use-app-store-keys'
import { useNativeChatShownChat } from '../pane/ownership/use-native-chat-shown-chat'
import { DraftTargetItems } from './EditorQuoteTargets'
import type { EditorQuote } from './editor-quote'

export type ReadPromptSelection = (button: HTMLElement) => EditorQuote['choices'] | null

export function PromptDraftMenu({ read }: { read: ReadPromptSelection }): React.JSX.Element {
  const shown = useNativeChatShownChat()
  return <DraftMenu key={shown} read={read} />
}

function DraftMenu({ read }: { read: ReadPromptSelection }): React.JSX.Element {
  const t = useTranslate()
  const button = useRef<HTMLButtonElement>(null)
  const chosen = useRef(false)
  const [choices, show] = useState<EditorQuote['choices'] | null>()
  // A pane can remain mounted while its chat, profile or workspace is replaced.
  // A portal must never keep showing destinations from a previous pane.
  useLayoutEffect(() => {
    const anchor = button.current
    if (choices === undefined || !anchor) {
      return
    }
    const dismiss = () => {
      chosen.current = true
      show(undefined)
    }
    const check = () => {
      if (
        !anchor.isConnected ||
        !anchor.getClientRects().length ||
        anchor.closest('[hidden], [inert], [aria-hidden="true"]')
      ) {
        dismiss()
      }
    }
    const stop = subscribeAppStoreKeys(
      [
        'activeOrcaProfileId',
        'orcaProfileSwitching',
        'activePendingCreationId',
        'activeWorktreeId',
        'activeWorkspaceExecutionHostId',
        'activeGroupIdByWorktree',
        'activeView',
        'activeModal'
      ],
      dismiss
    )
    const size = new ResizeObserver(check)
    size.observe(anchor)
    const visibility = new MutationObserver(check)
    for (let el = anchor.parentElement; el; el = el.parentElement) {
      visibility.observe(el, {
        attributes: true,
        attributeFilter: ['hidden', 'aria-hidden', 'inert']
      })
    }
    check()
    return () => {
      visibility.disconnect()
      size.disconnect()
      stop()
    }
  }, [choices])
  const title = t('build-point.prompt.copyTo', 'Copy selection to another draft')
  const failed = () =>
    toast.info(t('build-point.prompt.changed', 'Nothing copied. Check both drafts and try again.'))
  return (
    <DropdownMenu
      modal={false}
      open={choices !== undefined}
      onOpenChange={(open) => {
        if (open) {
          chosen.current = false
          show(button.current ? read(button.current) : null)
        } else {
          show(undefined)
        }
      }}
    >
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button
              ref={button}
              type="button"
              variant="chat-ghost"
              size="icon-sm"
              className="pointer-coarse:size-11"
              aria-label={title}
            >
              <CopyPlus aria-hidden className="size-4" />
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent side="top">{title}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent
        side="top"
        align="start"
        aria-label={title}
        className="max-w-xs"
        onCloseAutoFocus={(event) => {
          if (chosen.current) {
            event.preventDefault()
          }
        }}
      >
        <DropdownMenuLabel>
          {t('build-point.prompt.append', 'Add to the end of a draft')}
        </DropdownMenuLabel>
        {!choices?.length ? (
          <DropdownMenuItem disabled className="whitespace-normal">
            {choices
              ? t('build-point.prompt.noIdle', 'No other idle chats available in this workspace.')
              : t(
                  'build-point.prompt.plain',
                  'Select plain text without commands, mentions or attachments.'
                )}
          </DropdownMenuItem>
        ) : (
          <DraftTargetItems
            choices={choices}
            label={title}
            canAdd={() => {
              if (chosen.current) {
                return false
              }
              chosen.current = true
              return true
            }}
            failed={failed}
          />
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
