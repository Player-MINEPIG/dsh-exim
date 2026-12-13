import { isDeepStrictEqual } from 'node:util'

// Only the two official adapter types are addressable through this API.
const adapters = new Map([
  ['@deepseek-ai/cordis-plugin-im-adapter-lark', ['lark', 'appSecret']],
  ['@deepseek-ai/cordis-plugin-im-adapter-qq', ['qq', 'secret']],
])
function entries(ctx) {
  return ctx.get('configEditor')?.entries() ?? []
}
// RC1 still resolves profile expressions on the IM row, but no longer
// registers those rules. Keep the profile as the single editable copy.
export function configuredSources(im) {
  return im.config.sources ?? []
}
export function provideSources(im) {
  const withdraw = []
  const dispose = () => {
    for (const remove of withdraw.splice(0)) remove()
  }
  try {
    for (const source of configuredSources(im))
      withdraw.push(im.sources.provide(source))
    return dispose
  } catch (error) {
    dispose()
    throw error
  }
}
function appId(entry) {
  const raw = entry.options.config?.appId
  try {
    const value = raw?.__jsExpr ? entry.evaluate(raw.__jsExpr) : raw
    return typeof value === 'string' ? value : ''
  } catch {
    return ''
  }
}
function publicRule({ id, bot, chats, users, writable, store }) {
  return {
    id,
    bot,
    chats: chats?.length ? chats : null,
    users: users?.length ? users : null,
    writable: writable ?? false,
    store: store ?? 'all',
  }
}
export const defaultRule = {
  enabled: true,
  chats: null,
  users: null,
  writable: false,
  store: 'addressed',
}
export function ruleTemplate(value) {
  const { enabled, chats, users, writable, store } = value ?? {}
  if (
    typeof enabled !== 'boolean' ||
    typeof writable !== 'boolean' ||
    !['all', 'addressed'].includes(store)
  )
    throw Error('请检查默认接入规则')
  return {
    enabled,
    chats: list(chats) ?? null,
    users: list(users) ?? null,
    writable,
    store,
  }
}
export function accounts(ctx) {
  const rows = entries(ctx)
  const connected = ctx.get('satori')?.bots ?? []
  return {
    adapters: rows
      .filter((e) => adapters.has(e.options.name))
      .map((e) => {
        const [platform] = adapters.get(e.options.name)
        const id = appId(e)
        const bot = id ? platform + ':' + id : null
        return {
          entry: e.options.id,
          platform,
          appId: id,
          bot,
          name: connected.find((b) => b.id === bot)?.user?.name?.trim() || '',
          enabled: !e.disabled,
        }
      }),
    rules: configuredSources(ctx.im).map(publicRule),
    canToggle: !!ctx.get('pluginManager'),
    canEditRules: rows.some(
      (e) => e.options.id === 'im' && e.options.name === '@deepseek-ai/dsh-im',
    ),
  }
}
function list(value) {
  if (value === null) return undefined
  if (
    !Array.isArray(value) ||
    !value.length ||
    value.some((x) => typeof x !== 'string' || !x.trim())
  )
    throw Error('请填写允许的 ID，或明确选择不限制')
  return [...new Set(value.map((x) => x.trim()))]
}
export function updateRules(raw, current, { previous, rule }) {
  if (!Array.isArray(raw) || raw.length !== current.length)
    throw Error('请在官方配置中编辑动态规则')
  const index = previous ? current.findIndex((r) => r.id === previous.id) : -1
  if (
    previous &&
    (index < 0 || !isDeepStrictEqual(publicRule(current[index]), previous))
  )
    throw Error('规则已变化，请刷新后重试')
  const next = [...raw]
  if (!rule) {
    if (index < 0) throw Error('规则不存在')
    next.splice(index, 1)
    return next
  }
  const { id, bot, writable, store } = rule
  if (
    typeof id !== 'string' ||
    !id.trim() ||
    typeof bot !== 'string' ||
    !bot.trim() ||
    typeof writable !== 'boolean' ||
    !['all', 'addressed'].includes(store)
  )
    throw Error('接入规则无效')
  if (
    previous
      ? id !== previous.id || bot !== previous.bot
      : current.some((r) => r.id === id) || !/^(qq|lark):[^|\s]+$/.test(bot)
  )
    throw Error('请检查机器人和规则名称')
  const row = index < 0 ? { id, bot } : { ...raw[index] }
  for (const k of ['chats', 'users']) {
    if (previous && JSON.stringify(previous[k]) === JSON.stringify(rule[k]))
      continue
    const ids = list(rule[k])
    if (ids) row[k] = ids
    else delete row[k]
  }
  if (previous?.writable !== writable) row.writable = writable
  if (previous?.store !== store) row.store = store
  if (index < 0) next.unshift(row)
  else next[index] = row
  return next
}
export function moveRule(raw, current, { previous, source, target }) {
  if (!Array.isArray(raw) || raw.length !== current.length)
    throw Error('请在官方配置中编辑动态规则')
  if (!isDeepStrictEqual(current.map(publicRule), previous))
    throw Error('接入规则已变化，请刷新后重新排序')
  const ids = current.map((row) => row.id)
  const from = ids.indexOf(source)
  const to = ids.indexOf(target)
  if (new Set(ids).size !== ids.length || from < 0 || to < 0 || from === to)
    throw Error('请检查规则名称和目标位置')
  // Move the original row across its target, preserving expressions and hidden fields.
  const next = [...raw]
  next.splice(from, 1)
  next.splice(to, 0, raw[from])
  return next
}
async function editRule(ctx, body) {
  const editor = ctx.get('configEditor')
  const entry = entries(ctx).find(
    (e) => e.options.id === 'im' && e.options.name === '@deepseek-ai/dsh-im',
  )
  if (!entry) throw Error('未找到官方 IM 配置')
  const before = structuredClone(entry.options.config?.sources ?? [])
  let validation
  try {
    await editor.editRow(entry, (raw) => {
      try {
        if (!isDeepStrictEqual(before, raw.sources ?? []))
          throw Error('接入规则已变化，请刷新后重试')
        if (!body.previous && body.rule && ctx.im.sources.get(body.rule.id))
          throw Error('接入规则名称已被占用，请更换名称')
        const update = body.action === 'moveRule' ? moveRule : updateRules
        return {
          ...raw,
          sources: update(raw.sources ?? [], configuredSources(ctx.im), body),
        }
      } catch (e) {
        validation = e
        throw e
      }
    })
  } catch {
    throw validation ?? Error('接入规则保存失败，请检查官方 IM 配置')
  }
  return { reload: true }
}
async function createRule(ctx, bot, template) {
  const rules = configuredSources(ctx.im)
  if (rules.some((r) => r.bot === bot)) return
  const base = 'default-' + bot.replace(':', '-')
  let id = base
  for (let n = 2; ctx.im.sources.get(id); n++) id = base + '-' + n
  return editRule(ctx, {
    previous: null,
    rule: { ...template, id, bot },
  })
}
export async function changeAccount(ctx, body, template = defaultRule) {
  const editor = ctx.get('configEditor')
  if (!editor) throw Error('DSH 配置编辑服务不可用')
  if (body.action === 'rule' || body.action === 'moveRule')
    return editRule(ctx, body)
  const entry = entries(ctx).find(
    (e) => e.options.id === body.entry && adapters.has(e.options.name),
  )
  if (!entry || appId(entry) !== body.previousId)
    throw Error('账号已变化，请刷新')
  if (body.action === 'toggle') {
    const manager = ctx.get('pluginManager')
    const row = (await manager?.listPlugins())?.find(
      (r) =>
        r.patchId === entry.options.id && r.moduleName === entry.options.name,
    )
    if (!row?.entryId || typeof body.enabled !== 'boolean')
      throw Error('此适配器无法在当前实例切换')
    const result = await manager.setPluginEnabled(row.entryId, body.enabled)
    if (result.application === 'restart-required')
      throw Error('已保存，重启 DSH 后生效')
    if (result.application !== 'applied')
      throw Error('未能应用启停设置，请检查官方插件状态')
    return
  }
  const [platform, key] = adapters.get(entry.options.name)
  if (body.action === 'applyDefaultRule') {
    if (!body.previousId || !template.enabled)
      throw Error('默认接入规则未启用或账号未配置')
    return createRule(ctx, platform + ':' + body.previousId, template)
  }
  if (
    typeof body.appId !== 'string' ||
    !body.appId ||
    /[|\s]/.test(body.appId) ||
    typeof body.secret !== 'string'
  )
    throw Error('请检查应用 ID 和密钥')
  if (body.appId !== body.previousId && !body.secret.trim())
    throw Error('更换账号时请填写对应密钥')
  try {
    await editor.editRow(entry, (raw) => {
      if (appId(entry) !== body.previousId) throw Error('账号已变化')
      return {
        ...raw,
        ...(body.appId !== body.previousId ? { appId: body.appId } : {}),
        ...(body.secret ? { [key]: body.secret } : {}),
      }
    })
  } catch {
    throw Error('凭据保存失败，请检查应用 ID、密钥和适配器状态')
  }
  if (template.enabled && body.appId !== body.previousId) {
    try {
      return await createRule(ctx, platform + ':' + body.appId, template)
    } catch (error) {
      throw Error(
        '凭据已保存，默认规则创建失败。请在该机器人的接入规则中重试。' +
          error.message,
      )
    }
  }
}
