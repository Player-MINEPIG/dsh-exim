import test from 'node:test'
import assert from 'node:assert/strict'
import { Router } from '../src/router.js'
import {
  accounts,
  changeAccount,
  moveRule,
  admission,
  initAccounts,
  managedSource,
  updateRules,
} from '../src/accounts.js'

test('chat overrides bot, then global, including false and empty overrides', () => {
  const state = {
    global: { join: true, admins: ['owner'], model: 'base' },
    bots: { 'qq:123': { join: false, admins: [], model: 'bot' } },
  }
  const router = new Router(state)
  const s = { key: 'qq:123|group:one', overrides: { model: 'chat' } }
  assert.equal(router.config(s).model, 'chat')
  assert.equal(router.config(s).join, false)
  assert.deepEqual(router.config(s).admins, [])
  delete s.overrides.model
  assert.equal(router.config(s).model, 'bot')
  assert.equal(router.config({ key: 'lark:123|one' }).model, 'base')
  delete state.bots['qq:123']
  assert.equal(router.config(s).model, 'base')
})
const rule = {
  id: 'group',
  bot: 'qq:123',
  chats: ['A'],
  users: null,
  writable: false,
  store: 'all',
}
function connector() {
  const bot = {
    id: 'id-1',
    platform: 'qq',
    appId: '123',
    satoriId: rule.bot,
    label: 'Test bot',
    enabled: true,
    updatedAt: 10,
    options: { token: 'secret' },
    access: {
      chats: [],
      users: [],
      writable: true,
      dispatch: { prompt: 'secret', model: 'm' },
    },
  }
  const chat = {
    bot: bot.satoriId,
    source: 'im-connector:id-1',
    ref: { id: 'A' },
  }
  const ctx = {
    imConnector: {
      list: () => [bot],
      get: (id) => (bot.id === id ? bot : undefined),
      state: () => ({ kind: 'running', error: 'secret' }),
      update: async (id, patch) => {
        assert.equal(id, bot.id)
        Object.assign(bot, patch)
        bot.updatedAt++
      },
    },
    im: {
      config: {},
      sources: {
        get: (id) =>
          id === chat.source ? { bot: bot.satoriId, ...bot.access } : undefined,
      },
    },
  }
  const state = {
    managed: { [bot.satoriId]: bot.id },
    rules: [{ ...rule, writable: true }],
  }
  const action = { entry: bot.id, bot: bot.satoriId, updatedAt: 10 }
  return { ctx, state, bot, chat, action }
}

test('Connector is authoritative for shared fields, preserving dispatch and refusing stale writes', async () => {
  const { ctx, state, bot, action } = connector()
  bot.access.writable = false
  const data = accounts(ctx, state)
  assert.doesNotMatch(JSON.stringify(data), /secret/)
  const edit = {
    ...action,
    action: 'access',
    previous: data.adapters[0].access,
    values: {
      chats: ['A', 'A'],
      users: ['member'],
      writable: true,
      dispatch: { model: 'other' },
    },
  }
  await assert.rejects(
    changeAccount(ctx, state, { ...edit, values: { chats: [], users: null } }),
  )
  await changeAccount(ctx, state, edit)
  assert.deepEqual(bot.access, {
    chats: ['A'],
    users: ['member'],
    writable: false,
    dispatch: { prompt: 'secret', model: 'm' },
  })
  await assert.rejects(changeAccount(ctx, state, edit), /已变化/)
  for (const action of ['credentials', 'toggle'])
    await assert.rejects(
      changeAccount(ctx, state, { ...edit, updatedAt: 11, action }),
      /官方机器人页面/,
    )
})

test('admission requires an exact enabled Connector, official scope, and first matching local rule', () => {
  const { ctx, state, bot, chat } = connector()
  const check = (sender) => admission(ctx, state, chat, sender)
  assert.equal(check('member').writable, true)
  state.rules.unshift({
    ...rule,
    id: 'read',
    users: ['visitor'],
    store: 'addressed',
  })
  assert.equal(check('visitor').writable, false)
  assert.equal(check('member').writable, true)
  assert.equal(check().canBind, true)
  assert.equal(check().writable, false)
  bot.access.users = ['visitor']
  assert.equal(check().canBind, false)
  assert.equal(check('member'), undefined)
  bot.access.users = ['member']
  bot.access.writable = false
  assert.equal(check('member').writable, false)
  bot.access.writable = true
  assert.equal(check('member').writable, true)
  bot.access.chats = ['B']
  assert.equal(check('member'), undefined)
  bot.access.chats = []
  bot.enabled = false
  assert.equal(check('member'), undefined)
  bot.enabled = true
  bot.id = 'recreated'
  assert.equal(check('member'), undefined)
  assert.equal(managedSource(state, { ...chat, source: 'external' }), false)
})

test('opt-in creates one local default and never writes back to the official bot', async () => {
  const { ctx, state, bot, chat, action } = connector()
  Object.assign(state, { managed: {}, rules: [] })
  const toggle = (enabled) =>
    changeAccount(ctx, state, {
      ...action,
      action: 'manage',
      enabled,
      previous: !enabled,
    })
  await toggle(true)
  assert.equal(admission(ctx, state, chat, 'member').writable, false)
  assert.equal(state.rules[0].store, 'addressed')
  await assert.rejects(toggle(true), /已变化/)
  await toggle(false)
  assert.equal(managedSource(state, chat), false)
  await toggle(true)
  assert.equal(state.rules.length, 1)
  assert.equal(bot.updatedAt, 10)
})

test('legacy profile rules are imported once, without dispatcher content or implicit ownership', () => {
  const { ctx, chat } = connector()
  const state = {}
  ctx.im.sources.check = () => {}
  ctx.im.config.sources = [{ ...rule, dispatch: { prompt: 'secret' } }]
  initAccounts(ctx.im, state)
  assert.deepEqual(state.rules, [rule])
  assert.equal(managedSource(state, chat), false)
  state.rules = []
  initAccounts(ctx.im, state)
  assert.deepEqual(state.rules, [])
})

test('rule edits preserve order and reject stale writes and implicit broadening', () => {
  const current = [rule, { id: 'fallback', bot: '*' }]
  const edit = (patch) =>
    updateRules(current, { previous: rule, rule: { ...rule, ...patch } })
  assert.deepEqual(edit({ writable: true }), [
    { ...rule, writable: true },
    current[1],
  ])
  assert.throws(() => edit({ chats: [] }))
  assert.throws(() => edit({ users: [{ __jsExpr: 'bad' }] }))
  assert.equal(edit({ chats: null })[0].chats, undefined)
  assert.throws(() =>
    updateRules([{ ...rule, writable: true }], { previous: rule, rule: null }),
  )
})

test('moving a rule crosses its target in either direction and preserves other rows', () => {
  const other = { ...rule, id: 'other', bot: 'lark:app' }
  const shared = { ...rule, id: 'shared', bot: '*' }
  const current = [rule, other, shared]
  const move = (source, target, previous = current) =>
    moveRule(current, { source, target, previous })
  assert.deepEqual(move('group', 'shared'), [other, current[2], current[0]])
  assert.deepEqual(move('shared', 'group'), [current[2], current[0], other])
  assert.throws(() => move('group', 'shared', [other, rule, shared]), /已变化/)
  assert.throws(
    () => move('group', 'shared', [rule, other, { ...shared, writable: true }]),
    /已变化/,
  )
  assert.throws(() => move('missing', 'shared'))
  assert.throws(() => move('group', 'group'))
})
