import { useLayoutEffect, type ReactNode } from 'react'
import { toast } from 'sonner'
import {
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger
} from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import { subscribeAppStoreKeys } from '@/store/use-app-store-keys'
import { readPointMenu, setPointMenu, type OpenPointMenu } from './add-to-chat-point-menu'
import type { EditorQuote } from './editor-quote'

export function EditorQuoteTargets({
  menu,
  source,
  children
}: {
  menu: OpenPointMenu
  source: EditorQuote
  children: ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const label = t('build-point.quote.title', 'Quote in open draft')
  useLayoutEffect(() => {
    const dismissStale = () => {
      if (readPointMenu() === menu && !source.current()) {
        setPointMenu(null)
      }
    }
    dismissStale()
    return subscribeAppStoreKeys(
      [
        'activeOrcaProfileId',
        'orcaProfileSwitching',
        'activeView',
        'activeModal',
        'activeWorktreeId',
        'activeWorkspaceExecutionHostId',
        'activeGroupIdByWorktree',
        'groupsByWorktree',
        'unifiedTabsByWorktree',
        'openFiles'
      ],
      dismissStale
    )
  }, [menu, source])

  const failed = () =>
    toast.info(
      t(
        'build-point.quote.unavailable',
        'No quote added. Check that the local chat is idle and try again.'
      )
    )
  return (
    <>
      <DropdownMenuLabel className="max-w-xs">
        {label}
        <bdi
          dir="ltr"
          title={source.preview}
          className="block max-h-20 overflow-y-auto break-all font-mono text-xs font-normal text-muted-foreground"
        >
          {source.preview}
        </bdi>
      </DropdownMenuLabel>
      {!source.safe || !source.choices.length ? (
        <DropdownMenuItem disabled className="max-w-xs whitespace-normal">
          {source.safe
            ? t('build-point.quote.noChats', 'No local chats open in this workspace')
            : t(
                'build-point.quote.unsupported',
                'Select a smaller block without hidden text, mentions or commands.'
              )}
        </DropdownMenuItem>
      ) : (
        source.choices.map((choice, index) => (
          <DropdownMenuItem
            key={choice.id}
            textValue={choice.title}
            aria-label={`${label} · ${index + 1} · ${choice.title} · ${choice.provider} · ${source.preview}`}
            title={choice.title}
            className="max-w-xs gap-2"
            onSelect={() => {
              if (menu.cancelled || readPointMenu() !== menu) {
                return
              }
              void choice.add().then((added) => {
                if (!added) {
                  failed()
                }
              }, failed)
            }}
          >
            <span aria-hidden className="text-xs tabular-nums text-muted-foreground">
              {index + 1}
            </span>
            <bdi className="min-w-0 flex-1 truncate">{choice.title}</bdi>
            <bdi className="max-w-[42%] truncate text-xs text-muted-foreground">
              {choice.provider}
            </bdi>
          </DropdownMenuItem>
        ))
      )}
      <DropdownMenuSeparator />
      <DropdownMenuSub>
        <DropdownMenuSubTrigger>
          {t('build-point.quote.other', 'Terminal or new agent')}
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent className="min-w-[220px]">{children}</DropdownMenuSubContent>
      </DropdownMenuSub>
    </>
  )
}
