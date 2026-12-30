import type { GlobalSettings } from '#shared/settings/global-settings-types'
import type { AgentModelOptionChoices } from '#shared/agent-launch/choices/agent-launch-choices'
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

function selection(
  agent: TuiAgent,
  value: unknown,
  launch: boolean
): AgentModelOptionChoices | undefined {
  const entry = fields(value)
  const model = entry.model
  // A launch may keep the CLI's model. Never detach options from a rejected model.
  if (model !== undefined && (typeof model !== 'string' || !model || model.length > 96)) {
    return
  }
  const catalog = getAgentSessionOptionLaunchCatalog(agent)
  if (!catalog || (!launch && !model)) {
    return
  }
  const known = model ? findCatalogModel(catalog, model) : undefined
  if (
    model &&
    !known &&
    !(
      (agent === 'codex' || agent === 'claude' || agent === 'gemini') &&
      liveModels[agent].test(model)
    )
  ) {
    return
  }
  const values = fields(launch ? entry.options : model && fields(entry.valuesByModel)[model])
  const level = values.effort
  const option = known
    ? findCatalogOption(known, 'effort')
    : catalog.unknownModelOptions?.find(({ id }) => id === 'effort')
  const options: Record<string, string> = {}
  if (
    typeof level === 'string' &&
    option?.kind.type === 'select' &&
    (model || option.apply.launchArgs) &&
    option.kind.choices.some((c) => c.value === level)
  ) {
    options.effort = level
  }
  // Only carry explicit standard speed. Never opt a new account into premium service.
  if (launch && agent === 'claude' && values.fastMode === 'false') {
    options.fastMode = 'false'
  }
  if (launch && agent === 'codex' && values.serviceTier === 'default') {
    options.serviceTier = 'default'
  }
  if (Object.keys(options).length) {
    return model ? { model, options } : { options }
  }
  return model ? { model } : undefined
}

function chatPick(agent: TuiAgent, value: unknown) {
  const entry = fields(value)
  const active = selection(agent, entry, false)?.model
  if (entry.model !== undefined && !active) {
    return
  }
  // The last model is independent of the preferences a user saved on other
  // models. Validate every effort against its own catalog before retaining it.
  const saved = fields(entry.valuesByModel)
  const valuesByModel: Record<string, { effort: string }> = {}
  const models = new Set(Object.keys(saved).slice(0, 128))
  if (active) {
    models.add(active)
  }
  for (const model of models) {
    const candidate = { model, valuesByModel: { [model]: saved[model] } }
    const effort = selection(agent, candidate, false)?.options?.effort
    if (!effort || (agent === 'claude' && (effort === 'max' || effort === 'ultracode'))) {
      continue
    }
    valuesByModel[model] = { effort }
  }
  const pick = active ? { model: active } : undefined
  return Object.keys(valuesByModel).length ? { ...pick, valuesByModel } : pick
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
    for (const agent of settings.disabledTuiAgents) {
      providers.add(agent)
    }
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
    const choice = selection(agent, value, true)
    if (!choice) {
      continue
    }
    providers.add(agent)
    settings.agentLaunchChoices ??= {}
    settings.agentLaunchChoices[agent] = choice
  }
  for (const [agent, value] of Object.entries(fields(raw.nativeChatSessionOptions))) {
    if (!isTuiAgent(agent)) {
      continue
    }
    const entry = fields(value)
    const base = chatPick(agent, entry)
    const interactive = agent === 'codex' ? chatPick(agent, entry.interactive) : undefined
    // A saved managed-account pick never becomes the system account's default.
    const system =
      agent === 'claude' ? chatPick(agent, fields(entry.interactiveByAccount).system) : undefined
    if (base || interactive || system) {
      providers.add(agent)
      settings.nativeChatSessionOptions ??= {}
      settings.nativeChatSessionOptions[agent] = {
        ...base,
        ...(interactive ? { interactive } : {}),
        ...(system ? { interactiveByAccount: { system } } : {})
      }
    }
  }
  // Account labels are separate reminders. They carry no provider preferences.
  return { providers: [...providers], accounts: accountLabels(raw) }
}
