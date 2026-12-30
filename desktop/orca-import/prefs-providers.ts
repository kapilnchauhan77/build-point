import type { GlobalSettings } from '#shared/settings/global-settings-types'
import type { TuiAgent } from '#shared/agent-launch/catalog/tui-agent'
import { isTuiAgent } from '#shared/agent-launch/catalog/tui-agent-config'
import { normalizeDisabledTuiAgents } from '#shared/agent-launch/catalog/tui-agent-selection'
import {
  findCatalogModel,
  findCatalogOption,
  getAgentSessionOptionLaunchCatalog
} from '#shared/agent-session/options/agent-session-option-catalog'
import { fields, safeName } from './prefs-safe'

// Live discovery can have a newer model than the bundled catalog. Never admit arbitrary CLI text.
const liveModels = {
  codex:
    /^(?:gpt-\d{1,2}(?:[.]\d{1,2})?(?:-(?:codex|mini|max|nano|spark|sol|terra|luna)){0,2}|o[1-9](?:-mini)?)$/,
  claude: /^(?:claude-)?(?:opus|sonnet|haiku|fable)(?:-\d{1,2}){0,2}(?:-\d{8})?(?:\[1m\])?$/,
  gemini: /^gemini-\d(?:[.]\d)?-(?:flash|pro)(?:-lite)?(?:-preview)?$/
}

function selection(agent: TuiAgent, value: unknown, launch: boolean) {
  const entry = fields(value)
  const model = entry.model
  if (typeof model !== 'string' || !model || model.length > 96) {
    return
  }
  const catalog = getAgentSessionOptionLaunchCatalog(agent)
  const known = catalog && findCatalogModel(catalog, model)
  if (
    !known &&
    !(
      (agent === 'codex' || agent === 'claude' || agent === 'gemini') &&
      liveModels[agent].test(model)
    )
  ) {
    return
  }
  const values = fields(launch ? entry.options : fields(entry.valuesByModel)[model])
  const level = values.effort
  const option = known && findCatalogOption(known, 'effort')
  const supported =
    typeof level === 'string' &&
    (known
      ? option?.kind.type === 'select' && option.kind.choices.some((c) => c.value === level)
      : /^(?:low|medium|high|xhigh|max)$/.test(level))
  return { model, effort: supported ? level : undefined }
}

function chatPick(agent: TuiAgent, value: unknown) {
  const choice = selection(agent, value, false)
  if (!choice) {
    return
  }
  const { model, effort } = choice
  return effort ? { model, valuesByModel: { [model]: { effort } } } : { model }
}

function accountLabels(raw: Record<string, unknown>) {
  const accounts: { provider: string; label: string }[] = []
  const names = fields(raw.managedAccountDisplayNames)
  for (const provider of ['claude', 'codex'] as const) {
    const saved = raw[`${provider}ManagedAccounts`]
    if (!Array.isArray(saved)) {
      continue
    }
    const labels = fields(names[provider])
    const seen = new Set<string>()
    for (const item of saved.slice(0, 64)) {
      const { id, displayName } = fields(item)
      if (typeof id !== 'string' || !id || id.length > 128 || seen.has(id)) {
        continue
      }
      seen.add(id)
      const label = labels[id] ?? displayName
      const visible =
        safeName(label) && /^[\p{L}\p{N}]/u.test(label.trim()) && label.trim() !== id
          ? label.trim()
          : `Account ${seen.size}`
      accounts.push({ provider, label: visible })
    }
  }
  return accounts
}

export function mapProviders(raw: Record<string, unknown>, settings: Partial<GlobalSettings>) {
  const providers = new Set<string>()
  if (isTuiAgent(settings.defaultTuiAgent)) {
    providers.add(settings.defaultTuiAgent)
  }
  if (Array.isArray(raw.disabledTuiAgents)) {
    settings.disabledTuiAgents = normalizeDisabledTuiAgents(raw.disabledTuiAgents)
  }
  for (const [agent, on] of Object.entries(fields(raw.nativeChatProviders))) {
    if (!isTuiAgent(agent) || typeof on !== 'boolean') {
      continue
    }
    settings.nativeChatProviders ??= {}
    settings.nativeChatProviders[agent] = on
    providers.add(agent)
  }
  for (const [agent, value] of Object.entries(fields(raw.agentLaunchChoices))) {
    if (!isTuiAgent(agent)) {
      continue
    }
    providers.add(agent)
    const choice = selection(agent, value, true)
    if (!choice) {
      continue
    }
    const { model, effort } = choice
    settings.agentLaunchChoices ??= {}
    settings.agentLaunchChoices[agent] = effort ? { model, options: { effort } } : { model }
  }
  for (const [agent, value] of Object.entries(fields(raw.nativeChatSessionOptions))) {
    if (!isTuiAgent(agent)) {
      continue
    }
    providers.add(agent)
    const entry = fields(value)
    const base = chatPick(agent, entry)
    const interactive = agent === 'codex' ? chatPick(agent, entry.interactive) : undefined
    // A saved managed-account pick never becomes the system account's default.
    const system =
      agent === 'claude' ? chatPick(agent, fields(entry.interactiveByAccount).system) : undefined
    if (base || interactive || system) {
      settings.nativeChatSessionOptions ??= {}
      settings.nativeChatSessionOptions[agent] = {
        ...base,
        ...(interactive ? { interactive } : {}),
        ...(system ? { interactiveByAccount: { system } } : {})
      }
    }
  }
  const accounts = accountLabels(raw)
  for (const row of accounts) {
    providers.add(row.provider)
  }
  return { providers: [...providers], accounts }
}
