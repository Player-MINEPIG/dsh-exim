import test from 'node:test'
import assert from 'node:assert/strict'
import { Router } from '../src/router.js'
import { accounts, changeAccount, updateRules } from '../src/accounts.js'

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
