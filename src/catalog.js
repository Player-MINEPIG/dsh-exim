import { checkToolMembers } from './member-access.js'
import { defaults, botOf, routes, validate } from './settings.js'
import { biliTools } from './bili.js'
import { attachmentTools } from './attachments.js'
import { managedNames } from './mcp.js'

export const safeTools = [
  'im_history',
  'im_read',
  'im_members',
  'im_read_image',
  ...attachmentTools,
  'exim_web_search',
  'exim_web_read',
  ...biliTools,
  'exim_file_list',
  'exim_file_read',
  'exim_file_write',
  'exim_generate_image',
  'exim_send_file',
  'exim_send_report',
  'exim_history',
  'exim_group_context',
  'session_event_read',
  'session_event_search',
]

export function availableTools(ctx) {
  return [
    ...safeTools.filter(
      (name) =>
        name !== 'exim_group_context' &&
        (!biliTools.includes(name) || ctx.tools?.get(name)),
    ),
    ...managedNames(ctx),
  ]
}

export async function models(llm, provider) {
  if (!llm.listProviders().some((p) => p.id === provider))
    throw Error('提供商已不可用，请刷新')
  try {
    return (await llm.listModels(provider)).map(({ id, name }) => ({
      id,
      name,
    }))
  } catch {
    throw Error('无法读取该提供商的模型，请检查宿主配置后刷新')
  }
}

// Check only changed selections, so an offline provider cannot block unrelated edits.
export async function checkSettings(ctx, state, scope, key, values) {
  validate(values)
  if (
    scope === 'global' &&
    ['admins', 'workers', 'blocked', 'blockedChats'].some((k) => k in values)
  )
    throw Error('请在机器人或聊天中授权成员')
  if (scope !== 'bot' && 'blockedChats' in values)
    throw Error('请在机器人设置中屏蔽聊天')
  const current =
    scope === 'global'
      ? state.global
      : scope === 'bot'
        ? (state.bots?.[key] ?? {})
        : state.subjects[key].overrides
  checkToolMembers(state, scope, key, values, current)
  if (
    values.workspace &&
    values.workspace !== current.workspace &&
    !ctx.workspaceRegistry.get(values.workspace)
  )
    throw Error('工作区不可用，请刷新后重新选择')
  if (
    values.agentPreset !== undefined &&
    values.agentPreset !== current.agentPreset &&
    !(await ctx.agentPresets.list()).some(
      (p) => !p.broken && p.id === values.agentPreset,
    )
  )
    throw Error('Agent 预设不可用')
  const available = availableTools(ctx)
  if (
    values.tools?.some(
      (t) => !available.includes(t) && !current.tools?.includes(t),
    )
  )
    throw Error('工具不在群聊允许范围内')
  const catalogs = new Map()
  async function check(parent, child, label) {
    const before = routes({ ...parent, ...current, ...child })
    const after = routes({ ...parent, ...values, ...child })
    for (const kind of ['session', 'judge']) {
      const title = kind === 'session' ? '会话' : '判断'
      const { provider, model } = after[kind]
      if (provider === before[kind].provider && model === before[kind].model)
        continue
      if (!provider && !model) continue
      if (!provider || !model)
        throw Error(label + '的' + title + '提供商与模型需要一起选择')
      if (!catalogs.has(provider))
        catalogs.set(provider, await models(ctx.llm, provider))
      if (!catalogs.get(provider).some((m) => m.id === model))
        throw Error(
          label +
            '的' +
            title +
            '模型 ' +
            model +
            ' 不在 ' +
            provider +
            ' 的模型列表中，请重新选择',
        )
    }
  }
  const global = { ...defaults, ...state.global }
  if (scope === 'subject') {
    await check({ ...global, ...state.bots?.[botOf(key)] }, {}, key)
    return
  }
  if (scope === 'global') {
    await check(defaults, {}, '全局设置')
    for (const [bot, overrides] of Object.entries(state.bots ?? {}))
      await check(defaults, overrides, bot)
  } else await check(global, {}, key)
  for (const s of Object.values(state.subjects)) {
    const bot = botOf(s.key)
    if (scope === 'global')
      await check(defaults, { ...state.bots?.[bot], ...s.overrides }, s.key)
    else if (bot === key) await check(global, s.overrides, s.key)
  }
}
