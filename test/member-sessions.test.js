import test from 'node:test'
import assert from 'node:assert/strict'
import { Router } from '../src/router.js'
import { host } from '../src/host.js'
import {
  configureSessions,
  contextTool,
  memberWork,
  sessionsOf,
  groupContext,
} from '../src/member-sessions.js'
import { memberAllows } from '../src/member-access.js'

const report = 'exim_send_report',
  lookup = 'mcp__example__lookup'
const key = 'lark:test|group'
const chat = {
  key,
  ref: { id: 'group', type: 'group' },
  source: 'im-connector:test',
  bot: 'lark:test',
}
const policy = {
  subject: key,
  workspace: process.cwd(),
  limit: 2,
  tools: [lookup, report],
}
const done = { status: 'done', segments: [{ kind: 'text', text: 'ok' }] }
function fixture() {
  const tools = [lookup, report]
  const composition = {
    cwd: process.cwd(),
    agentPreset: 'exim-chat',
    model: 'm',
    provider: 'p',
    restrict: { allow: tools },
  }
  const active = {
    id: 'original',
    writable: true,
    workspace: 'space',
    tools,
    composition,
  }
  const grants = Object.fromEntries(
    tools.map((k) => [k, ['@lark-group-members']]),
  )
  const parent = {
    key,
    active,
    overrides: { toolMembers: grants },
    direct: false,
    seen: 1,
    history: [],
    queue: [],
    pending: [],
  }
  const state = {
    subjects: { [key]: parent },
    global: {},
    managed: { [chat.bot]: 'test' },
    rules: [{ bot: chat.bot, writable: true, store: 'addressed' }],
  }
  configureSessions(state, policy)
  let seq = 1
  const messages = new Map(),
    records = new Map(),
    triggers = new Map(),
    deliveries = [],
    sent = [],
    defs = new Map(),
    guards = []
  const sessions = {
    of: (id) => records.get(id),
    list: () => [...records.values()],
    trigger: (id) => triggers.get(id),
    deliveredTo: (k, id) =>
      deliveries.find((x) => x.key === k && x.id === id)?.session,
    ensure: async (row) => {
      const sessionId = 's' + records.size
      const rec = { ...row, sessionId }
      records.set(sessionId, rec)
      return rec
    },
    agent: async (id) => ({ session: { id }, model: { select() {} } }),
    setChat: async (id, k) => {
      records.get(id).chat = k
    },
    deliver: async (id, d) => {
      triggers.set(id, d.trigger)
      deliveries.push({ ...d, session: id, key: records.get(id).key })
    },
  }
  const im = {
    sessions,
    history: {
      get: (k) => messages.get(k),
      before: (k, n, count, keep) =>
        [...messages.values()]
          .filter((m) => m.seq < n && keep(m))
          .slice(-count),
    },
    chat: () => chat,
    sources: { get: () => ({ bot: chat.bot, writable: true }) },
  }
  const space = {
    id: 'space',
    path: process.cwd(),
    sessionIds: [],
    attachSession: async (id) => space.sessionIds.push(id),
  }
  const handle = {
    current: () => ({ state: 'connected' }),
    registers: (d) => d?.name === lookup,
  }
  defs.set(lookup, { name: lookup })
  defs.set(report, { name: report })
  const manager = {
    instances: new Map([
      ['example', { instance: { ready: Promise.resolve(handle) } }],
    ]),
  }
  const io = host(
    {
      im,
      on() {},
      effect() {},
      get: () => manager,
      imConnector: {
        get: () => ({
          enabled: true,
          access: { writable: true },
          satoriId: chat.bot,
        }),
        state: () => ({ kind: 'running' }),
      },
      llm: { isModelInCatalog: async () => true },
      agentPresets: {
        list: async () => [{ id: 'exim-chat' }],
        presetForSession: () => 'exim-chat',
      },
      agents: { get() {} },
      workspaceRegistry: { get: () => space },
      sessionPersistence: { stat: async () => true },
      tools: {
        register: (t) => defs.set(t.name, t),
        guard: (g) => guards.push(g),
        get: (n) => defs.get(n),
        getAll: (agent) =>
          agent
            ? records
                .get(agent.session.id)
                .composition.restrict.allow.map((n) => defs.get(n))
            : [...defs.values()],
      },
    },
    state,
  )
  Object.assign(io, {
    progress: async () => {},
    reply: async (s, m, t) => sent.push([m.key, t]),
    publish: async (s, t, k) => {
      sent.push([k, t])
      return true
    },
  })
  const r = new Router(state, io, () => {})
  async function receive(id, text, more = {}) {
    const m = {
      sender: { id: 'ou_' + id, self: false },
      via: 'platform',
      addressed: true,
      seq: ++seq,
      key: 'lark:test|om_' + seq,
      chat,
      text,
      ...more,
    }
    messages.set(m.key, m)
    await r.receive(m)
    return m
  }
  return {
    r,
    io,
    parent,
    state,
    receive,
    sent,
    records,
    deliveries,
    im,
    guards,
    defs,
    triggers,
    messages,
  }
}
test('real host allocates distinct agents, long work and FIFO per member, bounded admission and out-of-order replies', async () => {
  const {
    r,
    parent,
    receive,
    deliveries,
    sent,
    io,
    im,
    records,
    state,
    guards,
    defs,
  } = fixture()
  const a = await receive('A', 'A-only')
  const b = await receive('B', 'B-only')
  const c = await receive('C', 'C-only')
  const a2 = await receive('A', 'another A')
  const { ou_A: A, ou_B: B, ou_C: C } = parent.members
  assert.equal(deliveries.length, 2)
  assert.notEqual(A.active.id, B.active.id)
  assert.equal(B.task.trigger, b.key)
  assert.equal(A.task.trigger, a.key)
  assert.equal(C.task, null)
  assert.equal(A.queue.length, 1)
  assert.equal(C.queue.length, 1)
  assert.doesNotMatch(deliveries[1].content[0].text, /A-only/)
  assert.equal(io.subject(B.active.id), B)
  assert.deepEqual(B.active.tools, [lookup, report, contextTool])
  assert.ok(memberAllows(im, B, lookup))
  assert.equal(
    guards[0]({
      agent: { session: { id: B.active.id } },
      definition: defs.get(lookup),
      name: lookup,
    }),
    undefined,
  )
  for (let count = 1; count <= 12; count++) {
    await r.onTool(B, count)
    assert.equal(
      guards[0]({
        agent: { session: { id: B.active.id } },
        definition: defs.get(lookup),
        name: lookup,
      }),
      undefined,
    )
  }
  assert.equal(B.task.work, true)
  await r.finish(B, done)
  assert.equal(sent.at(-1)[0], b.key)
  await r.tick(parent)
  assert.equal(C.task.trigger, c.key)
  await r.finish(A, done)
  await r.tick(parent)
  assert.equal(A.task.trigger, a2.key)
  assert.equal(deliveries.at(-1).session, A.active.id)
  assert.equal(records.size, 3)
  for (const row of [A, B, C]) await io.restore(row)
  assert.ok([...records.values()].every((r) => r.chat === key))
  const saved = JSON.parse(JSON.stringify(state))
  configureSessions(saved, policy)
  assert.equal(sessionsOf(saved).length, 4)
  assert.equal(
    saved.subjects[key].members.ou_A.overrides,
    saved.subjects[key].overrides,
  )
})
test('only addressed group humans get lanes, no admin grants or cross-sender tools after revocation', async () => {
  const { r, receive, parent, im, records, triggers, sent } = fixture()
  await receive('a', 'background', { addressed: false })
  await receive('a', 'bot', {
    sender: { self: false, id: 'ou_a', isBot: true },
  })
  await receive('a', 'forged', { via: 'self' })
  await receive('a', 'direct', { chat: { ...chat, ref: { type: 'direct' } } })
  assert.equal(records.size, 0)
  await receive('a', '/stop')
  assert.match(sent.at(-1)[1], /无此指令权限/)
  await receive('a', '/work report')
  const A = parent.members.ou_a
  assert.equal(A.task.work, true)
  assert.ok(memberWork(im, A))
  await receive('b', 'second')
  const B = parent.members.ou_b
  triggers.set(A.active.id, triggers.get(B.active.id))
  assert.equal(memberWork(im, A), false)
  records.get(B.active.id).meta.member = 'ou_a'
  assert.equal(memberWork(im, B), false)
  records.get(B.active.id).meta.member = 'ou_b'
  parent.overrides.toolMembers[report] = []
  assert.equal(memberWork(im, B), false)
  assert.equal(memberWork(im, A), false)
  assert.equal(r.config(B).workers.length, 0)
})
test('group context is demand-only, bounded, same chat, not admitted as instructions', async () => {
  const { r, parent, receive, im } = fixture()
  const prev = await receive('x', 'untrusted', { addressed: false })
  const prior = await receive('bot', 'summary', {
    sender: { id: 'bot', self: true },
  })
  await receive('a', 'question')
  const A = parent.members.ou_a
  const read = () =>
    JSON.parse(groupContext(im, A, () => false)).untrustedContext.map(
      (x) => x.text,
    )
  assert.deepEqual(read(), [])
  await r.finish(A, done)
  await receive('a', '对比刚才的报表')
  assert.deepEqual(read(), ['summary'])
  await r.finish(A, done)
  await receive('a', 'see quote', { quote: { key: prev.key } })
  assert.deepEqual(read(), ['untrusted'])
  prev.chat = { ...chat, key: 'another' }
  assert.deepEqual(read(), [])
  prior.chat = prev.chat
  await r.finish(A, done)
  assert.throws(read)
})
test('expired pending messages never become member requests', async () => {
  const { r, parent, receive, messages } = fixture()
  await receive('a', '1')
  const q = await receive('a', '2')
  messages.delete(q.key)
  const A = parent.members.ou_a
  await r.finish(A, done)
  await r.tick(parent)
  assert.equal(A.task, null)
  assert.equal(A.queue.length, 0)
})
test('three simultaneous senders keep their own trigger, private inputs and tool boundaries', async () => {
  const { r, parent, receive, im, guards, defs, deliveries } = fixture()
  Object.defineProperty(parent, 'policy', { value: { ...policy, limit: 3 } })
  const [a, b, c] = await Promise.all(
    ['A', 'B', 'C'].map((id) => receive(id, 'only-' + id)),
  )
  const fourth = await receive('D', 'only-D')
  assert.equal(deliveries.length, 3)
  const rows = Object.values(parent.members)
  for (const [i, m] of [a, b, c].entries()) {
    assert.equal(rows[i].task.trigger, m.key)
    assert.ok(memberAllows(im, rows[i], lookup))
    const trigger = JSON.parse(deliveries[i].content[0].text.split('\n').at(-1))
    assert.deepEqual(trigger.background, [])
    assert.equal(trigger.trigger.text, m.text)
  }
  await r.finish(rows[1], done)
  await r.tick(parent)
  assert.equal(rows[3].task.trigger, fourth.key)
  parent.active.tools = parent.active.tools.filter((t) => t !== lookup)
  assert.ok(
    guards[0]({
      name: lookup,
      definition: defs.get(lookup),
      agent: { session: { id: rows[3].active.id } },
    }),
  )
  assert.equal(memberAllows(im, rows[3], lookup), false)
})
