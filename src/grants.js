import { availableTools, safeTools } from './catalog.js'
import { botOf, defaults, sameTools } from './settings.js'

// Only an edit to the controlling layer or an explicit sync can change a
// pre-upgrade binding. Saving an unrelated field must never expand access.
export function changesFor(state, scope, key, values, syncId) {
  const target = scope === 'subject' && state.subjects[key]
  if (syncId && target?.active?.id !== syncId)
    throw Error('当前会话已改变，请刷新后再同步')
  const current =
    scope === 'global'
      ? state.global
      : scope === 'bot'
        ? (state.bots?.[key] ?? {})
        : target.overrides
  if (
    !syncId &&
    (current.tools === values.tools ||
      (current.tools && values.tools && sameTools(current.tools, values.tools)))
  )
    return []
  const changes = []
  for (const s of Object.values(state.subjects)) {
    if (!s.active || !s.active.writable) continue
    const bot = botOf(s.key)
    const parent = state.bots?.[bot]
    if (scope === 'subject' ? s !== target : s.overrides.tools !== undefined)
      continue
    if (scope === 'bot' && bot !== key) continue
    if (scope === 'global' && parent?.tools !== undefined) continue
    const tools =
      values.tools ??
      (scope === 'subject' ? parent?.tools : undefined) ??
      (scope !== 'global' ? state.global.tools : undefined) ??
      defaults.tools
    if (!sameTools(s.active.tools, tools)) changes.push({ s, tools })
  }
  return changes
}

export async function checkImages(ctx, tools, route) {
  if (!tools.includes('mcp__exim_bili__frames')) return
  const info = await ctx.llm.resolveModelInfo(route.provider, route.model)
  if (!info.inputModalities?.includes('image'))
    throw Error('B 站看画面需要支持图片输入的会话模型')
}

export function grants(ctx) {
  const sessions = ctx.im.sessions
  const live = new Map()
  ctx.on('agent/disposed', async ({ agent }) => {
    const entry = live.get(agent)
    live.delete(agent)
    await entry?.remove?.()
  })
  ctx.effect(() => async () => {
    // Keep the last restrictive mask until the Agent exits. Drop scoped
    // additions so a reload cannot retain definitions from an old provider.
    const pending = [...live.values()].map((entry) => entry.remove?.())
    live.clear()
    await Promise.all(pending)
  })

  // IM applies an immutable inherited mask on open. Restrictions intersect.
  // Supply only newly granted, missing definitions from the same preset at
  // Agent scope. Do not register copies globally or change another Agent.
  async function apply(agent, composition) {
    const allow = composition.restrict.allow
    if (allow.some((name) => !safeTools.includes(name)))
      throw Error('工具不在群聊允许范围内')
    const lease = await ctx.agentPresets.acquireScope(composition.agentPreset)
    let retained = false
    try {
      const old = live.get(agent)
      const entry = { release: agent.ctx.tools.restrict({ allow }) }
      live.set(agent, entry)
      const previous = old?.remove?.()
      old?.release()
      await previous
      const missing = allow.filter((name) => !ctx.tools.get(name, agent))
      if (missing.length) {
        const extra = new Map()
        const refresh = () => {
          extra.clear()
          for (const name of missing) {
            const tool = ctx.tools.get(name, lease.key)
            if (tool) extra.set(name, tool)
          }
        }
        refresh()
        const remove = agent.ctx.tools.include({
          get: (name) => extra.get(name),
          getAll: () => [...extra.values()],
        })
        const off = agent.ctx.on('tools/change', refresh)
        entry.remove = () => {
          off()
          remove()
          return lease[Symbol.asyncDispose]()
        }
        retained = true
      }
      const names = ctx.tools.getAll(agent).map((tool) => tool.name)
      if (!sameTools(names, allow))
        throw Error('会话实际工具与授权不一致，请检查预设和工具服务')
    } finally {
      if (!retained) await lease[Symbol.asyncDispose]()
    }
  }

  function recordFor(s) {
    const record = sessions.get(s.active.id)
    if (
      !record ||
      record.owner !== 'dsh-exim' ||
      record.meta?.subject !== s.key ||
      record.bindings.length !== 1 ||
      record.bindings[0].chat !== s.key
    )
      throw Error('会话绑定已变化，请刷新后重试')
    return record
  }

  async function update(changes, commit) {
    const staged = []
    try {
      for (const { s, tools } of changes) {
        const row = s.active
        const prior = recordFor(s)
        const available = availableTools(ctx)
        if (tools.some((name) => !available.includes(name)))
          throw Error('所选工具不可用，请检查工具服务')
        const agent = await sessions.agent(row.id)
        await checkImages(
          ctx,
          tools.filter((t) => !row.tools.includes(t)),
          agent.model.current() ?? row.composition,
        )
        const composition = { ...prior.composition, restrict: { allow: tools } }
        staged.push({ s, prior, agent, composition, row })
        await apply(agent, composition)
        await sessions.ensure({ ...prior, composition })
      }
      for (const { s, row, composition } of staged)
        s.active = { ...row, composition, tools: composition.restrict.allow }
      commit()
    } catch (error) {
      for (const { s, row, prior, agent } of staged.reverse()) {
        s.active = row
        try {
          await sessions.ensure(prior)
          await apply(agent, prior.composition)
        } catch {
          s.unavailable = true
          s.error = '工具权限回滚失败，请检查服务后恢复会话'
        }
      }
      throw error
    }
  }
  return { apply, update }
}
