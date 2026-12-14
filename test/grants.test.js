import test from 'node:test'
import assert from 'node:assert/strict'
import { changesFor, checkImages, grants } from '../src/grants.js'
import { defaults, validate } from '../src/settings.js'

function subject(key, overrides = {}) {
  const tools = ['im_history']
  return {
    key,
    overrides,
    active: {
      id: key,
      writable: true,
      tools,
      composition: { agentPreset: 'exim-chat', restrict: { allow: tools } },
    },
  }
}
const subjects = (...rows) => Object.fromEntries(rows.map((s) => [s.key, s]))

test('tool inheritance reaches only writable active chats without lower overrides', () => {
  const a = subject('qq:a|1'),
    b = subject('qq:a|2', { tools: [] })
  const c = subject('qq:b|1'),
    d = subject('qq:b|2')
  d.active.writable = false
  const state = {
    global: {},
    bots: { 'qq:a': { tools: ['im_read'] } },
    subjects: subjects(a, b, c, d, { key: 'qq:b|3', active: null }),
  }
  assert.deepEqual(changesFor(state, 'global', null, { tools: [] }), [
    { s: c, tools: [] },
  ])
  assert.deepEqual(changesFor(state, 'bot', 'qq:a', {}), [
    { s: a, tools: defaults.tools },
  ])
  assert.deepEqual(changesFor(state, 'subject', b.key, {}), [
    { s: b, tools: ['im_read'] },
  ])
  assert.deepEqual(
    changesFor(state, 'subject', b.key, { tools: [], auto: true }),
    [],
  )
  assert.deepEqual(
    changesFor(state, 'subject', b.key, b.overrides, b.active.id),
    [{ s: b, tools: [] }],
  )
  assert.throws(() => changesFor(state, 'subject', b.key, b.overrides, 'old'))
  assert.throws(() => validate({ tools: ['im_history', 'im_history'] }))
})

test('storyboards require a live model with image support; revocation needs no model', async () => {
  const ctx = {
    llm: { resolveModelInfo: () => ({ inputModalities: ['text'] }) },
  }
  await assert.rejects(
    checkImages(ctx, ['mcp__exim_bili__frames'], {}),
    /图片输入/,
  )
  await checkImages({}, [], undefined)
})

test('roll back every live and durable grant when another chat or the local save fails', async () => {
  const chats = [subject('qq:a|1'), subject('qq:a|2')]
  const records = new Map(
    chats.map(({ key, active }) => [
      key,
      {
        owner: 'dsh-exim',
        meta: { subject: key },
        sessionId: key,
        bindings: [{ chat: key }],
        composition: active.composition,
      },
    ]),
  )
  const agents = new Map(
    chats.map(({ key, active }) => {
      const agent = { visible: active.tools, model: { current: () => ({}) } }
      agent.ctx = {
        tools: {
          setHosts: (registry) =>
            registry.include({ get: (name) => ({ name }) }),
          restrict: ({ allow }) => {
            agent.visible = allow
            return () => {}
          },
        },
      }
      return [key, agent]
    }),
  )
  const ctx = {
    on() {},
    effect() {},
    im: {
      sessions: {
        get: (id) => records.get(id),
        agent: (id) => agents.get(id),
        ensure: (record) => records.set(record.sessionId, record),
      },
    },
    tools: {
      get: () => ({}),
      getAll: (agent) => agent.visible.map((name) => ({ name })),
    },
    agentPresets: {
      acquireScope: async () => ({ [Symbol.asyncDispose]() {} }),
    },
  }
  const access = grants(ctx)
  const changes = chats.map((s) => ({ s, tools: ['im_read'] }))
  for (const failEarly of [true, false]) {
    records.get(chats[1].key).owner = failEarly ? 'other' : 'dsh-exim'
    await assert.rejects(
      access.update(changes, () => {
        throw Error('save failed')
      }),
      failEarly ? /绑定/ : /save failed/,
    )
    for (const { key, active } of chats) {
      assert.deepEqual(active.tools, ['im_history'])
      assert.deepEqual(
        records.get(key).composition.restrict.allow,
        active.tools,
      )
      assert.deepEqual(agents.get(key).visible, active.tools)
    }
  }
})
