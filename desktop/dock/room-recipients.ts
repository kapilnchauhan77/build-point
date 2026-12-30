import type { RoomPage } from '#shared/bots/groups/bot-group-sharing'

export type RoomPick = { id: string; name?: string }
export type Recipient = { label: string; missing: boolean }

function choices(roster: RoomPage['agents']) {
  // Refuse ambiguous IDs. Equal names get the same short labels in the picker
  // and the audience, even if a later refresh returns a different row order.
  const byId = new Map<string, string>()
  for (const { id, name } of roster) {
    byId.set(id, byId.has(id) ? '' : name.trim().replace(/\s+/gu, ' ').normalize())
  }
  const agents: RoomPage['agents'] = []
  const byName = new Map<string, RoomPage['agents']>()
  for (const [id, name] of byId) {
    if (!id.trim() || !name) {
      continue
    }
    const agent = { id, name }
    agents.push(agent)
    const matches = byName.get(name) ?? []
    matches.push(agent)
    byName.set(name, matches)
  }
  for (const [name, matches] of byName) {
    if (matches.length < 2) {
      continue
    }
    let number = 1
    for (const agent of matches.sort((a, b) => (a.id === b.id ? 0 : a.id < b.id ? -1 : 1))) {
      while (byName.has(`${number} · ${name}`)) {
        number++
      }
      agent.name = `${number++} · ${name}`
    }
  }
  return agents
}

// Use the live roster even when a selection pauses the transcript. Preserve
// every requested ID and its order. A missing agent must never turn into a note.
export function roomRecipients(page: RoomPage, picks: RoomPick[]) {
  const agents = choices(page.agents)
  const targets = picks.map(({ id }) => id)
  const recipients: Recipient[] = picks.map(({ id, name }) => {
    const current = agents.find((agent) => agent.id === id)
    const missing =
      !!page.thread ||
      !current ||
      (name !== undefined && current.name !== name) ||
      targets.indexOf(id) !== targets.lastIndexOf(id)
    return { label: name ?? current?.name ?? '', missing }
  })
  return { agents, targets, recipients, unavailable: recipients.some((item) => item.missing) }
}
