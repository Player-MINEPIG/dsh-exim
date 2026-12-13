import { isDeepStrictEqual } from 'node:util'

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
export function updateRules(current, { previous, rule }) {
  const index = previous ? current.findIndex((r) => r.id === previous.id) : -1
  if (
    previous &&
    (index < 0 || !isDeepStrictEqual(publicRule(current[index]), previous))
  )
    throw Error('规则已变化，请刷新后重试')
  const next = [...current]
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
  const row = index < 0 ? { id, bot } : { ...current[index] }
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
export function moveRule(current, { previous, source, target }) {
  if (!isDeepStrictEqual(current.map(publicRule), previous))
    throw Error('接入规则已变化，请刷新后重新排序')
  const ids = current.map((row) => row.id)
  const from = ids.indexOf(source)
  const to = ids.indexOf(target)
  if (new Set(ids).size !== ids.length || from < 0 || to < 0 || from === to)
    throw Error('请检查规则名称和目标位置')
  const next = [...current]
  next.splice(from, 1)
  next.splice(to, 0, current[from])
  return next
}

// Connector owns identity, credentials, transport and baseline admission.
// Local rules only narrow messages that the official host already admitted.
const supported = (bot) => ['lark', 'qq'].includes(bot?.platform)
const includes = (ids, id) => !ids?.length || ids.includes(id)
const sourceId = (bot) => 'im-connector:' + bot.id

export function initAccounts(im, state) {
  state.managed ??= {}
  if (state.rules !== undefined) return
  const legacy = im.config.sources ?? []
  for (const row of legacy) im.sources.check(row)
  state.rules = legacy.map(publicRule)
}

function baseline(bot) {
  const { chats, users, writable } = bot.access
  return {
    chats: chats.length ? chats : null,
    users: users.length ? users : null,
    writable,
  }
}

export function accounts(ctx, state) {
  return {
    adapters: ctx.imConnector
      .list()
      .filter(supported)
      .map((bot) => ({
        entry: bot.id,
        bot: bot.satoriId,
        name: bot.label,
        platform: bot.platform,
        appId: bot.appId,
        enabled: bot.enabled,
        status: ctx.imConnector.state(bot.id).kind,
        source: sourceId(bot),
        managed: state.managed[bot.satoriId] === bot.id,
        dispatcher: !!bot.access.dispatch,
        access: baseline(bot),
        updatedAt: bot.updatedAt,
      })),
    rules: state.rules.map(publicRule),
  }
}

function addDefault(state, bot) {
  const template = state.ruleTemplate ?? defaultRule
  if (!template.enabled || state.rules.some((r) => r.bot === bot)) return
  const base = 'default-' + bot.replace(':', '-')
  let id = base
  for (let n = 2; state.rules.some((r) => r.id === id); n++) id = base + '-' + n
  state.rules = updateRules(state.rules, { rule: { ...template, id, bot } })
}

export async function changeAccount(ctx, state, body) {
  if (body.action === 'moveRule') {
    state.rules = moveRule(state.rules, body)
    return
  }
  if (body.action === 'rule') {
    state.rules = updateRules(state.rules, body)
    return
  }
  const bot = ctx.imConnector.get(body.entry)
  if (
    !supported(bot) ||
    bot.satoriId !== body.bot ||
    bot.updatedAt !== body.updatedAt
  )
    throw Error('官方机器人配置已变化，请刷新后重试')
  if (body.action === 'access') {
    if (!isDeepStrictEqual(baseline(bot), body.previous))
      throw Error('官方接入范围已变化，请刷新后重试')
    const chats = list(body.values.chats) ?? []
    const users = list(body.values.users) ?? []
    // Access is replaced wholesale by RC1. Preserve the dispatcher and send grant.
    await ctx.imConnector.update(bot.id, {
      access: { ...bot.access, chats, users },
    })
    return
  }
  if (body.action === 'manage' && typeof body.enabled === 'boolean') {
    if (body.previous !== (state.managed[bot.satoriId] === bot.id))
      throw Error('托管状态已变化，请刷新后重试')
    if (body.enabled) {
      if (!state.rules.some((r) => r.bot === '*'))
        addDefault(state, bot.satoriId)
      state.managed[bot.satoriId] = bot.id
    } else delete state.managed[bot.satoriId]
    return
  }
  if (body.action === 'applyDefaultRule') return addDefault(state, bot.satoriId)
  throw Error('请在官方机器人页面管理账号')
}

export function managedSource(state, chat) {
  const entry = state.managed[chat.bot]
  return !!entry && chat.source === 'im-connector:' + entry
}

export function admission(ctx, state, chat, sender) {
  if (!chat || !managedSource(state, chat)) return
  const bot = ctx.imConnector.get(state.managed[chat.bot])
  if (!bot?.enabled || bot.satoriId !== chat.bot) return
  const source = ctx.im.sources.get(chat.source)
  if (
    source?.bot !== chat.bot ||
    !includes(source.chats, chat.ref.id) ||
    ctx.imConnector.state(bot.id).kind !== 'running'
  )
    return
  const rules = state.rules.filter(
    (r) =>
      (r.bot === '*' || r.bot === chat.bot) && includes(r.chats, chat.ref.id),
  )
  const match = (id) => rules.find((r) => includes(r.users, id))
  const writable = source.writable && bot.access.writable
  if (sender !== undefined) {
    if (!includes(source.users, sender)) return
    const rule = match(sender)
    if (rule) return { store: rule.store, writable: writable && rule.writable }
    return
  }
  // A manual binding needs one eligible sender. A senderless turn must
  // respect every reachable rule, including earlier read-only exceptions.
  const senders = source.users?.length
    ? source.users
    : new Set([undefined, ...rules.flatMap((r) => r.users ?? [])])
  const reachable = [...senders].map(match).filter(Boolean)
  if (!reachable.length) return
  return {
    canBind: writable && reachable.some((r) => r.writable),
    writable: writable && reachable.every((r) => r.writable),
  }
}
