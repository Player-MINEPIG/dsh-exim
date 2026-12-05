import test from 'node:test'
import assert from 'node:assert/strict'
import { checkSettings, models } from '../src/catalog.js'
import { routes } from '../src/settings.js'
const llm = {
  listProviders: () => [{ id: 'a' }, { id: 'b' }, { id: 'offline' }],
  listModels: async (p) => {
    if (p === 'offline') throw Error('private host details')
    return [{ id: p + '1', name: 'Model ' + p, private: true }]
  },
}
const ctx = {
  llm,
  workspaceRegistry: { get: (id) => id === 'ws' },
  agentPresets: { list: async () => [{ id: 'broken', broken: 'error' }] },
}
const state = {
  global: { provider: 'a', model: 'a1' },
  bots: { 'qq:1': { judgeProvider: 'b', judgeModel: 'b1' } },
  subjects: { 'qq:1|group': { key: 'qq:1|group', overrides: {} } },
}
test('host catalog exposes names and IDs only and isolates provider failures', async () => {
  assert.deepEqual(await models(llm, 'a'), [{ id: 'a1', name: 'Model a' }])
  await assert.rejects(models(llm, 'offline'), /无法读取/)
  await assert.rejects(models(llm, 'unknown'), /不可用/)
})
test('decision fallback uses the effective session pair, including inherited bot settings', async () => {
  assert.deepEqual(routes(state.global).judge, { provider: 'a', model: 'a1' })
  await checkSettings(ctx, state, 'subject', 'qq:1|group', {
    judgeProvider: 'b',
    judgeModel: 'b1',
  })
  await assert.rejects(
    checkSettings(ctx, state, 'subject', 'qq:1|group', { judgeModel: '' }),
    /判断模型/,
  )
  await checkSettings(ctx, state, 'subject', 'qq:1|group', {
    judgeProvider: '',
    judgeModel: '',
  })
})
test('changing a parent checks affected overrides without blocking unrelated edits', async () => {
  const child = { ...state, bots: { 'qq:1': { model: 'a1' } } }
  await assert.rejects(
    checkSettings(ctx, child, 'global', null, { provider: 'b', model: 'b1' }),
    /qq:1/,
  )
  const old = { global: { provider: 'offline', model: 'old' }, subjects: {} }
  await checkSettings(ctx, old, 'global', null, { ...old.global, join: true })
})
test('reject invented workspace, broken preset, free directory and unsupported tool', async () => {
  for (const values of [
    { workspace: 'missing' },
    { agentPreset: 'broken' },
    { cwd: '/tmp' },
    { tools: ['unknown'] },
  ]) {
    await assert.rejects(
      checkSettings(ctx, { global: {}, subjects: {} }, 'global', null, values),
    )
  }
})
