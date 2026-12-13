import test from 'node:test'
import assert from 'node:assert/strict'
import { Router } from '../src/router.js'
import {
  accounts,
  changeAccount,
  moveRule,
  provideSources,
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
test('RC1 registers profile rules in order and only withdraws its own rules on unload or failure', () => {
  const live = new Map([['connector', { id: 'connector' }]])
  const im = {
    config: {},
    sources: {
      provide(source) {
        if (live.has(source.id)) throw Error('duplicate')
        live.set(source.id, source)
        return () => live.delete(source.id)
      },
    },
  }
  provideSources(im)()
  const fallback = { id: 'fallback', bot: '*' }
  im.config.sources = [rule, fallback]
  const unload = provideSources(im)
  assert.deepEqual([...live.keys()], ['connector', 'group', 'fallback'])
  unload()
  assert.deepEqual([...live.keys()], ['connector'])
  im.config.sources = [rule, { id: 'connector', bot: '*' }]
  assert.throws(() => provideSources(im), /duplicate/)
  assert.deepEqual([...live.keys()], ['connector'])
})
test('rule edits preserve expressions and order, reject stale writes and implicit broadening', () => {
  const raw = [
    { ...rule, bot: { __jsExpr: 'process.env.BOT' } },
    { id: 'fallback', bot: '*' },
  ]
  const edit = (patch) =>
    updateRules(raw, [rule, raw[1]], {
      previous: rule,
      rule: { ...rule, ...patch },
    })
  assert.deepEqual(edit({ writable: true }), [
    { ...raw[0], writable: true },
    raw[1],
  ])
  assert.throws(() => edit({ chats: [] }))
  assert.throws(() => edit({ users: [{ __jsExpr: 'bad' }] }))
  assert.equal(edit({ chats: null })[0].chats, undefined)
  assert.throws(() =>
    updateRules(raw, [{ ...rule, writable: true }, raw[1]], {
      previous: rule,
      rule: null,
    }),
  )
})
test('account responses omit secrets and credential failures do not echo them', async () => {
  const entry = {
    options: {
      id: 'im-qq',
      name: '@deepseek-ai/cordis-plugin-im-adapter-qq',
      config: { appId: '123', secret: 'private-value' },
    },
  }
  const editor = {
    entries: () => [entry],
    editRow: () => {
      throw Error('private-value')
    },
  }
  const ctx = {
    get: (k) => (k === 'configEditor' ? editor : null),
    im: { config: { sources: [] } },
  }
  assert.doesNotMatch(JSON.stringify(accounts(ctx)), /private-value/)
  await assert.rejects(
    changeAccount(ctx, {
      action: 'credentials',
      entry: 'im-qq',
      previousId: '123',
      appId: '123',
      secret: 'new',
    }),
    /凭据保存失败/,
  )
  await assert.rejects(
    changeAccount(ctx, {
      action: 'credentials',
      entry: 'im-qq',
      previousId: '123',
      appId: '456',
      secret: '',
    }),
    /对应密钥/,
  )
})

test('default admission can be retried after credentials persist and never duplicates a dedicated rule', async () => {
  const adapter = {
    options: {
      id: 'qq',
      name: '@deepseek-ai/cordis-plugin-im-adapter-qq',
      config: {},
    },
  }
  const shared = { ...rule, bot: '*', id: 'default-qq-123' }
  const im = {
    options: {
      id: 'im',
      name: '@deepseek-ai/dsh-im',
      config: { sources: [shared] },
    },
  }
  let fail = true
  const editor = {
    entries: () => [adapter, im],
    editRow(entry, edit) {
      if (entry === im && fail) throw Error('unavailable')
      entry.options.config = edit(entry.options.config)
      ctx.im.config = im.options.config
    },
  }
  const ctx = {
    get: (k) => (k === 'configEditor' ? editor : null),
    im: {
      config: im.options.config,
      sources: {
        get: (id) => im.options.config.sources.find((s) => s.id === id),
      },
    },
  }
  const save = {
    action: 'credentials',
    entry: 'qq',
    previousId: '',
    appId: '123',
    secret: 'test',
  }
  await assert.rejects(changeAccount(ctx, save), /凭据已保存/)
  assert.equal(adapter.options.config.appId, '123')
  fail = false
  const retry = { action: 'applyDefaultRule', entry: 'qq', previousId: '123' }
  await changeAccount(ctx, retry)
  await changeAccount(ctx, retry)
  await changeAccount(ctx, { ...save, previousId: '123' })
  assert.deepEqual(ctx.im.config.sources, [
    {
      id: 'default-qq-123-2',
      bot: 'qq:123',
      writable: false,
      store: 'addressed',
    },
    shared,
  ])
  await changeAccount(
    ctx,
    { ...save, previousId: '123', appId: '456' },
    { enabled: false },
  )
  assert.equal(ctx.im.config.sources.length, 2)
  await changeAccount(ctx, { ...save, previousId: '456' })
  assert.equal(ctx.im.config.sources.length, 2)
})

test('moving a rule crosses its target in either direction and preserves other rows and expressions', () => {
  const other = { ...rule, id: 'other', bot: 'lark:app' }
  const shared = { ...rule, id: 'shared', bot: '*' }
  const current = [rule, other, shared]
  const raw = [
    { ...rule, bot: { __jsExpr: 'process.env.BOT' } },
    other,
    { ...shared, extra: true },
  ]
  const move = (source, target, previous = current) =>
    moveRule(raw, current, { source, target, previous })
  assert.deepEqual(move('group', 'shared'), [other, raw[2], raw[0]])
  assert.deepEqual(move('shared', 'group'), [raw[2], raw[0], other])
  assert.throws(() => move('group', 'shared', [other, rule, shared]), /已变化/)
  assert.throws(
    () => move('group', 'shared', [rule, other, { ...shared, writable: true }]),
    /已变化/,
  )
  assert.throws(() => move('missing', 'shared'))
  assert.throws(() => move('group', 'group'))
})
