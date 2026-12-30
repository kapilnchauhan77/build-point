import type { RoomVisit, RoomVisitResult } from '../bots/groups/bot-group-sharing'

export type DockRoom = { handle: string; profile: string }
export type DockResult =
  | { status: 200; result: RoomVisitResult }
  | { status: 403 | 409 | 503 }
  | { status: 429; retryMs: number }

declare global {
  // oxlint-disable-next-line typescript/consistent-type-definitions -- Extend the desktop preload's Window declaration.
  interface Window {
    buildPointDock?: {
      subscribe: (listener: (room: DockRoom) => void) => () => void
      pending: () => Promise<DockRoom[]>
      visit: (handle: string, id: number, input: RoomVisit) => Promise<DockResult>
      cancel: (handle: string, id: number) => void
      leave: (handle: string) => void
    }
  }
}
