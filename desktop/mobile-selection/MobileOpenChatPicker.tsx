import { useContext, useMemo, type ComponentProps } from 'react'
import { createPortal } from 'react-dom'
import { MobileChatSlot } from '@/app-shell/chrome/mobile-chat-slot'
import { useAppStore } from '@/store/index'
import { useShallow } from '@/store/shallow'
import { useAppStoreFields } from '@/store/use-app-store-keys'
import { OpenChatPicker } from './OpenChatPicker'
import {
  mobileChatScope,
  mobileScopeKeys,
  mobileTabCurrent,
  type MobileState
} from './mobile-chat-state'

type Props = Omit<ComponentProps<typeof OpenChatPicker>, 'mobile'>

export function MobileOpenChatPicker(props: Props) {
  const slot = useContext(MobileChatSlot)
  return slot ? <ToolbarPicker {...props} slot={slot} /> : null
}

function ToolbarPicker({ slot, ...props }: Props & { slot: HTMLSpanElement }) {
  const { worktreeId } = props
  const scope = useAppStoreFields(
    mobileScopeKeys,
    useShallow((state: MobileState) => mobileChatScope(state, worktreeId))
  )
  const mobile = useMemo(
    () =>
      scope && {
        owner: scope.owner,
        label: scope.label,
        current: () =>
          slot.isConnected &&
          mobileChatScope(useAppStore.getState(), worktreeId)?.key === scope.key,
        sameTab: mobileTabCurrent
      },
    [scope, slot, worktreeId]
  )
  return scope && mobile
    ? createPortal(<OpenChatPicker key={scope.key} {...props} mobile={mobile} />, slot)
    : null
}
