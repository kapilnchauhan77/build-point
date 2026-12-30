import { createContext } from 'react'

// The focused strip owns tab activation. The compact paired browser owns the touch target.
export const MobileChatSlot = createContext<HTMLSpanElement | null>(null)
