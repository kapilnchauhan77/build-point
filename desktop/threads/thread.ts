import type { RoomLinkRequest, RoomLinksResult } from '../bots/groups/bot-group-sharing'

/** A local desktop selection. No field in this type is accepted from a room guest. */
export type ProjectThreadTarget = {
  kind: 'chat' | 'terminal'
  id: string
  workspace: string
  title: string
  agent?: string
  pane?: string
  provider?: string
}

export type ProjectThreadLinksResult = RoomLinksResult & {
  revision: number
  canContribute: boolean
  unavailable?: string
}

declare global {
  // oxlint-disable-next-line typescript/consistent-type-definitions -- Extend the Electron preload's existing Window declaration.
  interface Window {
    buildPointRooms: {
      links: (
        target: ProjectThreadTarget,
        action: RoomLinkRequest['action']
      ) => Promise<ProjectThreadLinksResult>
    }
  }
}
