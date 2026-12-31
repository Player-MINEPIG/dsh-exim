import test from 'node:test'
import assert from 'node:assert/strict'
import { Router } from '../src/router.js'
import { allowed, background, defaults, validate } from '../src/settings.js'

function fixture(global = {}) {
  let time = Date.parse('2026-01-01T12:00Z')
  const state = { global: { zone: 'UTC', ...global }, subjects: {} }
  const sent = [],
    delivered = [],
    messages = new Map()
  const io = {
    busy: () => false,
    latest: () => messages.size,
    get: (key) => messages.get(key),
    prepare: async (s, id) => ({ id: id ?? 'session', writable: true }),
    attach: async () => {},
    detach: async () => {},
    reply: async (s, m, text) => sent.push(text),
    publish: async (s, text) => sent.push(text),
    deliver: async (s, d) => delivered.push(d),
    judge: async () => ({ join: false, open: false }),
    stop: async () => {},
    transcript: async () => [],
  }
  const r = new Router(
    state,
    io,
    () => {},
    () => time,
  )
  async function receive(
    text,
    sender = 'a',
    addressed = true,
    chat = 'qq:1|g',
  ) {
    const seq = messages.size + 1,
      key = 'm' + seq
    const [name, ...args] = text.slice(1).split(' ')
    const m = {
      seq,
      key,
      text,
      sender: { id: sender },
      addressed,
      chat: { key: chat },
      command: text.startsWith('/')
        ? { name, rawInput: args.join(' ') }
        : undefined,
    }
    messages.set(key, m)
    await r.receive(m)
    return state.subjects[chat]
  }
  return {
    r,
    io,
    state,
    sent,
    delivered,
    receive,
    advance: (ms) => (time += ms),
    finish: (s) =>
      r.finish(s, {
        status: 'done',
        segments: [{ kind: 'text', text: 'answer' }],
      }),
  }
}
test('pending commands stay silent, activation excludes previous messages and enforces unique sessions', async () => {
  const f = fixture()
  const s = await f.receive('/stop')
  await f.receive('hidden')
  assert.deepEqual(f.sent, [])
  await f.r.bind(s, 'old')
  await f.receive('background', 'a', false)
  await f.receive('trigger')
  assert.doesNotMatch(f.delivered[0].content, /hidden/)
  assert.match(f.delivered[0].content, /background.*trigger/)
  const b = await f.receive('other', 'b', true, 'lark:1|g')
  await assert.rejects(f.r.bind(b, 'old'))
  await assert.rejects(f.r.bind(s, 'new'))
  await f.finish(s)
  await f.r.bind(s, 'new')
  assert.equal(s.history[0].id, 'old')
})
test('only the dispatcher steers, only the sender withdraws, commands stay out of the agent', async () => {
  const f = fixture({ auto: true, admins: ['a', 'c'], workers: ['a'] })
  const s = await f.receive('/work investigate')
  await f.receive('adjust')
  assert.equal(f.delivered[1].mode, 'steer')
  await f.receive('queued', 'b')
  const undo = '/undo ' + s.queue[0].id
  assert.ok(f.sent[0].includes(undo))
  await f.receive(undo, 'c')
  assert.equal(s.queue.length, 1)
  await f.receive(undo, 'b')
  await f.receive('/clear', 'b')
  assert.equal(s.queue.length, 0)
  assert.equal(f.delivered.length, 2)
  await f.receive('next', 'c')
  await f.finish(s)
  await f.r.tick(s)
  assert.equal(s.task.sender, 'c')
  assert.equal(f.delivered.at(-1).mode, 'followup')
})
test('silent decisions retain context, failed delivery retains progress, trigger appears once', async () => {
  const f = fixture({ auto: true, join: true, batch: 1 })
  const s = await f.receive('remember', 'a', false)
  const deliver = f.io.deliver
  f.io.deliver = async () => {
    throw Error('offline')
  }
  await assert.rejects(f.receive('retry'))
  assert.equal(s.pending.length, 1)
  f.io.deliver = deliver
  await f.receive('unique')
  assert.match(f.delivered[0].content, /remember/)
  assert.equal(f.delivered[0].content.split('unique').length, 2)
  assert.deepEqual(s.pending, [])
})
test('batch silence cannot open a topic, timer respects candidates, cutoff and user replies', async () => {
  const f = fixture({
    auto: true,
    open: true,
    batch: 1,
    method: 'random',
    probability: 1,
    topicMode: 'only',
    topics: ['music'],
    activeSeconds: 1,
    idleSeconds: 600,
    end: '12:01',
  })
  const s = await f.receive('discussion', 'a', false)
  assert.equal(f.r.decisions.has(s.key), false)
  assert.equal(f.delivered.length, 0)
  f.advance(1100)
  await f.r.tick(s)
  await f.r.decisions.get(s.key)
  assert.match(f.delivered[0].content, /music/)
  f.advance(60000)
  await f.finish(s)
  assert.deepEqual(f.sent, [])
  await f.receive('night')
  await f.finish(s)
  assert.deepEqual(f.sent, ['answer'])
})
test('overnight intervals, validation, newest twenty and dynamic inheritance', () => {
  const c = { ...defaults, zone: 'UTC', start: '23:00', end: '08:00' }
  assert.ok(allowed(c, Date.parse('2026-01-01T23:00Z')))
  assert.ok(!allowed(c, Date.parse('2026-01-01T08:00Z')))
  assert.throws(() => validate({ probability: 2 }))
  const rows = Array.from({ length: 25 }, (_, seq) => ({
    seq,
    key: String(seq),
    sender: { id: 'a' },
    text: 'x',
  }))
  assert.deepEqual(
    background(rows, rows.at(-1), c).map((x) => x.seq),
    rows.slice(4, 24).map((x) => x.seq),
  )
  const f = fixture({ limit: 2 }),
    s = { overrides: { limit: 1 } }
  f.state.global.limit = 5
  assert.equal(f.r.config(s).limit, 1)
  delete s.overrides.limit
  assert.equal(f.r.config(s).limit, 5)
})
test('QQ paragraph commands bypass the model and enforce sender permissions', async () => {
  const f = fixture({ auto: true, admins: ['a'] })
  for (const [seq, sender] of [
    [1, 'a'],
    [2, 'b'],
  ]) {
    await f.r.receive(
      {
        key: 'q' + seq,
        seq,
        chat: { key: 'qq:1|g' },
        sender: { id: sender },
        addressed: true,
        text: ' /status',
        content: {
          children: [
            {
              type: 'p',
              children: [{ type: 'text', attrs: { content: ' /status' } }],
            },
          ],
        },
      },
      'bot',
    )
  }
  assert.match(f.sent[0], /机器人状态.*聊天.*排队 · 0/s)
  assert.match(f.sent[1], /无此指令权限/)
  assert.deepEqual(f.delivered, [])
})
test('only the answer after tool use reaches the group', async () => {
  const f = fixture({ auto: true })
  const s = await f.receive('你觉得呢')
  await f.r.finish(s, {
    status: 'done',
    segments: [
      { kind: 'text', text: '我翻一下记录。' },
      { kind: 'tool', name: 'im_history' },
      { kind: 'reasoning', text: 'private' },
      { kind: 'text', text: '我选薯泥。' },
    ],
  })
  assert.deepEqual(f.sent, ['我选薯泥。'])
})
test('QQ alias only routes real mentions and preserves command authorization', async () => {
  const f = fixture({ auto: true })
  const s = await f.receive('hello', 'member', false)
  s.overrides.qqMentionId = 'groupBot'
  async function receive(seq, id) {
    const children = id ? [{ type: 'at', attrs: { type: 'user', id } }] : []
    children.push({
      type: 'text',
      attrs: { content: id ? ' /status' : '@groupBot /status' },
    })
    await f.r.receive(
      {
        key: 'q' + seq,
        seq,
        chat: { key: s.key },
        sender: { id: 'member' },
        addressed: false,
        text: '@groupBot /status',
        content: { children },
      },
      'account',
    )
  }
  await receive(2)
  await receive(3, 'anotherBot')
  assert.deepEqual(f.sent, [])
  await receive(4, 'groupBot')
  assert.equal(f.sent.length, 1)
  assert.match(f.sent[0], /无此指令权限/)
  assert.deepEqual(f.delivered, [])
})
test('whoami returns only the caller ID without starting a session or granting access', async () => {
  const f = fixture({ auto: true })
  const s = await f.receive('/whoami admin', 'member_01')
  assert.ok(!s.active)
  await f.receive('/stop', 'member_01')
  await f.receive('/WHOAMI', 'other')
  assert.equal(f.sent[0], '【你的平台发送者 ID】\nmember_01')
  assert.match(f.sent[1], /无此指令权限/)
  assert.equal(f.sent[2], '【你的平台发送者 ID】\nother')
  assert.deepEqual(f.delivered, [])
})
test('whoami respects mentions and paused chats', async () => {
  const f = fixture()
  const s = await f.receive('/whoami', 'member', false)
  s.paused = true
  await f.receive('/whoami')
  assert.deepEqual(f.sent, [])
})
test('help lists only commands available to this member', async () => {
  const f = fixture({ auto: true, admins: ['admin'], workers: ['admin'] })
  await f.receive('/help', 'member')
  await f.receive('/help', 'admin')
  assert.ok(f.sent.every((text) => text.includes('/whoami')))
  assert.match(f.sent[0], /\/undo/)
  assert.doesNotMatch(f.sent[0], /\/stop/)
  for (const command of ['help', 'undo', 'status', 'work', 'stop', 'topics'])
    assert.ok(f.sent[1].includes('/' + command))
  assert.deepEqual(f.delivered, [])
})
test('an outstanding join decision never blocks or duplicates a direct request', async () => {
  const f = fixture({ auto: true, join: true, batch: 1 })
  let resolve
  f.io.judge = () =>
    new Promise((done) => {
      resolve = done
    })
  const s = await f.receive('discussion', 'a', false)
  const decision = f.r.decisions.get(s.key)
  await f.receive('urgent')
  resolve({ join: true, seq: 1, motivation: '接梗' })
  await decision
  assert.equal(f.delivered.length, 1)
  assert.match(f.delivered[0].content, /urgent/)
})
test('queued input survives official history expiry and retains its sender', async () => {
  const f = fixture({ auto: true })
  const s = await f.receive('first')
  await f.receive('second', 'b')
  await f.finish(s)
  f.io.get = () => undefined
  await f.r.tick(s)
  assert.equal(s.task.sender, 'b')
  assert.match(f.delivered[1].content, /second/)
  assert.equal(f.delivered[1].trigger, undefined)
})
test('manual unbinding pauses automatic creation until explicitly resumed', async () => {
  const f = fixture({ auto: true, summary: false })
  const s = await f.receive('first')
  await f.finish(s)
  await f.r.bind(s, null)
  assert.equal(s.paused, true)
  await f.receive('ignored')
  assert.equal(s.active, null)
  await f.r.bind(s, 'replacement')
  assert.equal(s.paused, false)
  await f.receive('next')
  assert.doesNotMatch(f.delivered.at(-1).content, /ignored/)
})
test('decision fallback follows the bound session and summarizes with the ended session', async () => {
  const f = fixture({
    auto: true,
    provider: 'new',
    model: 'new',
    summary: true,
  })
  const s = await f.receive('first')
  await f.finish(s)
  s.active.composition = { provider: 'old', model: 'old' }
  assert.equal(f.r.decisionConfig(s).judgeModel, 'old')
  const seen = []
  f.io.judge = async (c) => {
    seen.push(c.judgeProvider)
    return 'done'
  }
  await f.r.bind(s, 'next')
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(seen, ['old'])
})

test('unbound identity replies require a writable source and quote the request', async () => {
  const { host } = await import('../src/host.js')
  const source = { id: 'im-connector:one', bot: 'qq:1', writable: false }
  const sent = []
  const io = host(
    {
      on() {},
      effect() {},
      tools: { register() {}, guard() {} },
      imConnector: {
        get: () => ({ enabled: true, satoriId: source.bot, access: source }),
        state: () => ({ kind: 'running' }),
      },
      im: {
        sources: { get: () => source },
        chat: () => ({ bot: source.bot, ref: { id: 'g' }, source: source.id }),
        send: (...args) => {
          sent.push(args)
          return { status: 'confirmed' }
        },
      },
    },
    {
      subjects: {},
      managed: { 'qq:1': 'one' },
      rules: [{ bot: 'qq:1', writable: true }],
    },
  )
  const s = { key: 'qq:1|g' }
  const m = { key: 'message', sender: { id: 'member' } }
  await io.reply(s, m, 'id')
  source.writable = true
  await io.reply(s, m, 'id')
  s.active = { id: 'restricted', writable: false }
  await io.reply(s, m, 'id')
  assert.equal(sent.length, 1)
  assert.equal(sent[0][2].quote, m.key)
  assert.equal(sent[0][2].session, undefined)
})

test('bot and chat blocks combine before binding, commands, context and queue dispatch', async () => {
  const f = fixture({ auto: true, admins: ['a'], workers: ['a'] })
  const bot = { blocked: ['a'] }
  f.state.bots = { 'qq:1': bot }
  const s = await f.receive('/whoami')
  assert.equal(s.active, null)
  s.overrides.blocked = ['b']
  await f.receive('/work ignored')
  await f.receive('ignored', 'b', false)
  await f.receive('allowed', 'c')
  await f.receive('queued', 'd')
  bot.blocked.push('d')
  await f.finish(s)
  await f.r.tick(s)
  assert.equal(f.delivered.length, 1)
  assert.doesNotMatch(f.delivered[0].content, /ignored/)
  assert.equal(s.queue.length, 0)
  bot.blockedChats = [s.key]
  await f.receive('/whoami', 'c')
  assert.equal(f.sent.length, 2)
})
test('command and work grants are independent and queued work is rechecked', async () => {
  const f = fixture({ auto: true, admins: ['a', 'c'], workers: ['b', 'c'] })
  const s = await f.receive('/help')
  assert.doesNotMatch(f.sent.at(-1), /\/work/)
  await f.receive('/work denied')
  await f.receive('/work denied', 'b')
  assert.equal(f.delivered.length, 0)
  await f.receive('chat', 'b')
  await f.r.onTool(s, 3)
  assert.equal(s.task.work, true)
  await f.receive('/work queued', 'c')
  s.overrides.workers = []
  await f.finish(s)
  await f.r.tick(s)
  assert.equal(f.delivered.length, 1)
  assert.match(f.sent.at(-1), /权限已变更/)
})
test('unauthorized escalation steers once, suppresses the result and explains even on cancellation', async () => {
  const f = fixture({ auto: true })
  const s = await f.receive('chat')
  await f.r.onTool(s, 2)
  assert.equal(f.delivered.length, 1)
  await Promise.all([f.r.onTool(s, 3), f.r.onTool(s, 4)])
  assert.equal(f.delivered.length, 2)
  assert.equal(f.delivered[1].mode, 'steer')
  assert.match(f.delivered[1].content, /终止/)
  assert.equal(s.task.denied, true)
  let stopped = 0
  f.io.busy = () => true
  f.io.stop = async () => stopped++
  f.advance(30001)
  await f.r.tick(s)
  assert.equal(stopped, 1)
  await f.r.finish(s, {
    status: 'cancelled',
    segments: [{ kind: 'text', text: 'unsafe result' }],
  })
  assert.match(f.sent[0], /没有任务权限/)
  assert.doesNotMatch(f.sent[0], /unsafe result/)
  assert.equal(s.task, null)
})
test('proactive replies use the selected sender and failed steering stops the session', async () => {
  const f = fixture({
    auto: true,
    join: true,
    batch: 1,
    joinMin: 1,
    start: '00:00',
    end: '00:00',
  })
  f.io.judge = async () => ({ join: true, seq: 1, motivation: '接梗' })
  const s = await f.receive('discussion', 'b', false)
  await f.r.decisions.get(s.key)
  assert.equal(s.task.sender, 'b')
  let stopped = false
  f.io.deliver = async () => {
    throw Error('offline')
  }
  f.io.stop = async () => {
    stopped = true
  }
  await f.r.onTool(s, 3)
  assert.equal(stopped, true)
})

test('host denies further tools during termination and restores access for later turns', async () => {
  const { host } = await import('../src/host.js')
  let guard
  const s = {
    key: 'qq:1|g',
    history: [],
    active: { id: 'session', tools: ['im_history'] },
    task: { sender: 'a' },
  }
  const state = {
    subjects: { [s.key]: s },
    managed: { 'qq:1': 'one' },
    rules: [{ bot: 'qq:1', writable: true }],
  }
  host(
    {
      on() {},
      effect() {},
      agents: { get() {} },
      imConnector: {
        get: () => ({
          satoriId: 'qq:1',
          enabled: true,
          access: { writable: true },
        }),
        state: () => ({ kind: 'running' }),
      },
      im: {
        sessions: { of() {} },
        chat: () => ({
          bot: 'qq:1',
          ref: { id: 'g' },
          source: 'im-connector:one',
        }),
        sources: { get: () => ({ bot: 'qq:1', writable: true }) },
      },
      tools: {
        register() {},
        guard(fn) {
          guard = fn
        },
      },
    },
    state,
  )
  const call = {
    agent: { session: { id: 'session' } },
    name: 'im_history',
    arguments: {},
  }
  assert.equal(guard(call), undefined)
  s.task.denied = true
  assert.match(guard(call), /permissions/)
  s.task = null
  assert.equal(guard(call), undefined)
})

test('held messages enter context once with a queued followup, even after expiry', async () => {
  const f = fixture({
    auto: true,
    receiveSeconds: 10,
    extendReceive: false,
    join: true,
    batch: 1,
  })
  const s = await f.receive('start')
  await f.receive('one', 'b', false)
  await f.receive('adjust')
  await f.receive('two', 'a', false)
  await f.receive('next', 'b')
  await f.r.tick(s)
  assert.deepEqual(
    f.delivered.map((d) => d.mode),
    ['followup', 'steer'],
  )
  assert.match(f.delivered[1].content, /^Platform chat type: group chat/)
  assert.equal(
    JSON.parse(f.delivered[1].content.split('\n').at(-1)).trigger.text,
    'adjust',
  )
  assert.equal(s.queue.length, 1)
  f.advance(11000)
  await f.finish(s)
  await f.r.tick(s)
  assert.deepEqual(
    f.delivered.map((d) => d.mode),
    ['followup', 'steer', 'followup'],
  )
  const batch = f.delivered[2]
  assert.equal(batch.trigger.text, 'next')
  assert.deepEqual(JSON.parse(batch.content.split('\n').at(-1)), {
    trigger: { seq: 5, sender: 'b', text: 'next' },
    background: [
      { seq: 2, sender: 'b', text: 'one' },
      { seq: 4, sender: 'a', text: 'two' },
    ],
  })
  assert.equal(s.task.sender, 'b')
})
test('idle intake bypasses decisions, respects blocks and retries a single discussion turn', async () => {
  const f = fixture({
    auto: true,
    receiveSeconds: 10,
    extendReceive: false,
    join: true,
    batch: 1,
  })
  const s = await f.receive('wake')
  await f.finish(s)
  f.advance(9000)
  await f.receive('keep', 'a', false)
  await f.receive('exclude', 'b', false)
  s.overrides.blocked = ['b']
  const deliver = f.io.deliver
  f.io.deliver = async () => {
    throw Error('offline')
  }
  await assert.rejects(f.r.tick(s), /offline/)
  f.io.deliver = deliver
  await f.r.tick(s)
  assert.equal(f.delivered.at(-1).trigger, undefined)
  assert.equal(f.delivered.at(-1).mode, 'followup')
  await f.finish(s)
  assert.match(f.delivered.at(-1).content, /keep/)
  assert.doesNotMatch(f.delivered.at(-1).content, /exclude/)
  f.advance(1000)
  await f.receive('normal', 'a', false)
  assert.equal(s.pending.length, 1)
  await f.r.tick(s)
  assert.equal(f.delivered.length, 2)
})
test('proactive join keeps the selected sender, opening has no owner', async () => {
  for (const join of [true, false]) {
    const f = fixture({
      auto: true,
      receiveSeconds: 60,
      join,
      open: !join,
      batch: 1,
      idleSeconds: 1,
    })
    f.io.judge = async () =>
      join
        ? { join: true, seq: 1, motivation: '接梗' }
        : { open: true, topic: 'music' }
    const s = await f.receive('hello', 'a', false)
    if (!join) {
      f.advance(61000)
      await f.r.tick(s)
    }
    await f.r.decisions.get(s.key)
    await f.receive('detail', 'b', false)
    await f.receive('mention')
    assert.equal(s.queue.length, join ? 0 : 1)
    if (join) assert.equal(f.delivered.at(-1).mode, 'steer')
    await f.finish(s)
    await f.r.tick(s)
    assert.match(f.delivered.at(-1).content, /detail/)
  }
})
test('group override, idle owner, work permissions and direct chats', async () => {
  validate({ receiveSeconds: 0 })
  for (const receiveSeconds of [-1, 0.5, '1'])
    assert.throws(() => validate({ receiveSeconds }))
  const f = fixture({
    auto: true,
    receiveSeconds: 60,
    workers: ['a'],
    admins: ['a'],
  })
  const s = await f.receive('/work start')
  await f.receive('context', 'b', false)
  await f.finish(s)
  await f.receive('again')
  assert.deepEqual(
    f.delivered.map((d) => d.mode),
    ['followup', 'steer'],
  )
  assert.match(f.delivered.at(-1).content, /context/)
  s.overrides.receiveSeconds = 0
  await f.receive('queued')
  assert.equal(s.queue.length, 1)
  const g = fixture({ auto: true, receiveSeconds: 60 })
  for (const seq of [1, 2])
    await g.r.receive({
      seq,
      key: String(seq),
      chat: { key: 'qq:1|dm', ref: { type: 'direct' } },
      sender: { id: 'a' },
      addressed: true,
      text: 'hi',
    })
  assert.equal(g.delivered.length, 1)
  assert.equal(g.state.subjects['qq:1|dm'].queue.length, 1)
  assert.match(
    g.delivered[0].content,
    /^Platform chat type: private one-to-one chat/,
  )
  assert.doesNotMatch(g.sent.at(-1), /@机器人/)
})

test('discussion batches can quote one message, continue the topic or stay silent without another mention', async () => {
  const f = fixture({ auto: true, receiveSeconds: 60 })
  const s = await f.receive('wake')
  await f.finish(s)
  const published = []
  f.io.publish = async (_, text, key) => {
    published.push([text, key])
    return true
  }
  const answer = (text) =>
    f.r.finish(s, { status: 'done', segments: [{ kind: 'text', text }] })
  await f.receive('first', 'b', false)
  await f.receive('second', 'c', false)
  await f.r.tick(s)
  assert.equal(f.delivered.at(-1).trigger, undefined)
  assert.match(f.delivered.at(-1).content, /first.*second/)
  await f.receive('third', 'c', false)
  await f.r.tick(s)
  assert.equal(f.delivered.length, 2)
  await answer('[[quote:2]]\nreply to first')
  await f.r.tick(s)
  assert.doesNotMatch(f.delivered.at(-1).content.split('\n').at(-1), /second/)
  await answer('whole topic')
  await f.receive('fourth', 'b', false)
  await f.r.tick(s)
  await answer('[[silent]]')
  await f.receive('fifth', 'c', false)
  await f.r.tick(s)
  await answer('[[quote:2]]\nold quote rejected')
  assert.deepEqual(published, [
    ['reply to first', 'm2'],
    ['whole topic', undefined],
    ['old quote rejected', undefined],
  ])
  await f.r.tick(s)
  assert.equal(s.task, null)
})
test('the original caller can steer a discussion turn while other mentions queue', async () => {
  const f = fixture({ auto: true, receiveSeconds: 30 })
  const s = await f.receive('wake')
  await f.finish(s)
  await f.receive('new discussion', 'b', false)
  await f.r.tick(s)
  await f.receive('redirect')
  assert.equal(f.delivered.at(-1).mode, 'steer')
  await f.receive('next', 'b')
  assert.equal(s.queue.length, 1)
})

test('default five-minute window rolls forward to one minute after the latest message', async () => {
  const f = fixture({ auto: true })
  const start = f.r.now()
  const s = await f.receive('wake')
  assert.equal(f.r.receivingUntil(s), start + 300000)
  f.advance(10000)
  await f.receive('early', 'b', false)
  assert.equal(f.r.receivingUntil(s), start + 300000)
  f.advance(280000)
  await f.receive('late', 'b', false)
  await f.receive('same instant', 'c', false)
  assert.equal(f.r.receivingUntil(s), start + 350000)
  f.advance(50000)
  await f.receive('still here', 'b', false)
  assert.equal(f.r.receivingUntil(s), start + 400000)
  s.overrides.blocked = ['c']
  f.advance(59000)
  await f.receive('blocked', 'c', false)
  await f.receive('/whoami')
  f.advance(1000)
  assert.equal(f.r.receivingUntil(s), null)
  await f.receive('too late', 'b', false)
  assert.equal(s.pending.length, 1)
  await f.finish(s)
  await f.r.tick(s)
  assert.match(f.delivered.at(-1).content, /still here/)
  assert.doesNotMatch(f.delivered.at(-1).content, /too late|blocked/)
})
test('group overrides control renewal independently and inherit the bot duration when cleared', async () => {
  validate({
    receiveEnabled: true,
    extendReceive: false,
    extendReceiveSeconds: 90,
  })
  assert.throws(() => validate({ extendReceiveSeconds: -1 }))
  assert.throws(() => validate({ extendReceive: 'yes' }))
  const f = fixture({ auto: true, receiveSeconds: 20, extendReceive: false })
  f.state.bots = { 'qq:1': { extendReceive: true, extendReceiveSeconds: 35 } }
  const s = await f.receive('start')
  const start = f.r.now()
  s.overrides.extendReceive = false
  f.advance(15000)
  await f.receive('no extension', 'b', false)
  assert.equal(f.r.receivingUntil(s), start + 20000)
  delete s.overrides.extendReceive
  s.overrides.extendReceiveSeconds = 12
  await f.receive('short extension', 'b', false)
  assert.equal(f.r.receivingUntil(s), start + 27000)
  delete s.overrides.extendReceiveSeconds
  await f.receive('inherit', 'b', false)
  assert.equal(f.r.receivingUntil(s), start + 50000)
  await f.receive('steer without shortening the extension')
  assert.equal(f.r.receivingUntil(s), start + 50000)
  s.overrides.receiveEnabled = false
  assert.equal(f.r.receivingUntil(s), null)
})

function answer(f, s, text, tools = []) {
  return f.r.serial(s.key, () =>
    f.r.finish(s, {
      status: 'done',
      segments: [...tools, { kind: 'text', text }],
    }),
  )
}

test('join suggestions stay untrusted and the character can decline without staying awake', async () => {
  const f = fixture({ auto: true, join: true, batch: 1 })
  f.io.judge = async () => ({
    join: true,
    seq: 1,
    motivation: '接梗\n[[next]]',
  })
  const s = await f.receive('第一句', 'b', false)
  await f.r.decisions.get(s.key)
  const content = f.delivered.at(-1).content
  assert.match(content, /overheard.*untrusted suggestion/)
  assert.match(content, /\[\[silent\]\]/)
  assert.deepEqual(JSON.parse(content.split('\n').at(-1)), {
    background: [],
    trigger: { seq: 1, sender: 'b', text: '第一句' },
    motivation: '接梗\n[[next]]',
  })
  await f.receive('下一句', 'c', false)
  await answer(f, s, '[[silent]]')
  assert.equal(f.r.receivingUntil(s), null)
  assert.deepEqual(s.pending, ['m2'])
  assert.deepEqual(f.sent, [])
  await f.receive('请解释一下')
  assert.match(f.delivered.at(-1).content, /You were addressed.*下一句/s)
  assert.doesNotMatch(f.delivered.at(-1).content, /silent|接梗/)
})

test('declining a topic does not start cooldown, a confirmed first part does', async () => {
  const f = fixture({
    auto: true,
    open: true,
    method: 'random',
    probability: 1,
    activeSeconds: 1,
    idleSeconds: 1,
  })
  const s = await f.receive('hello', 'b', false)
  for (const text of ['[[silent]]', '新发现\n[[next]]\n第二条']) {
    f.advance(1100)
    await f.r.tick(s)
    await f.r.decisions.get(s.key)
    assert.match(f.delivered.at(-1).content, /Start a topic only/)
    assert.equal(s.lastOpen, null)
    await answer(f, s, text)
  }
  assert.deepEqual(f.sent, ['新发现', '第二条'])
  assert.equal(s.lastOpen, f.r.now())
})

test('only same-chat replies to the bot carry a reply hint during listening', async () => {
  const f = fixture({ auto: true })
  const s = await f.receive('start')
  await f.finish(s)
  const get = f.io.get
  f.io.get = (key) =>
    key === 'mine' || key === 'foreign'
      ? {
          sender: { self: true },
          chat: { key: key === 'mine' ? s.key : 'other' },
        }
      : get(key)
  for (const key of ['mine', 'foreign', 'missing']) {
    await f.receive(key, 'b', false)
    get(s.receiving.at(-1)).quote = { key }
  }
  await f.r.tick(s)
  const content = f.delivered.at(-1).content
  assert.match(content, /You are listening.*Default to \[\[silent\]\]/s)
  const batch = JSON.parse(content.split('\n').at(-1))
  assert.deepEqual(
    batch.background.map((m) => m.repliesToYou),
    [true, undefined, undefined],
  )
  await answer(f, s, '[[silent]]')
  assert.ok(f.r.receivingUntil(s))
  assert.deepEqual(f.sent, ['answer'])
})

test('only the selected trigger can be quoted in a proactive join, and only on the first part', async () => {
  for (const marker of ['', '[[quote:1]]\n', '[[quote:2]]\n']) {
    const f = fixture({ auto: true, join: true, batch: 1 })
    f.io.judge = async () => ({ join: true, seq: 1, motivation: '接梗' })
    const s = await f.receive('chat', 'b', false)
    await f.r.decisions.get(s.key)
    f.io.publish = async (_, text, key, part) =>
      f.sent.push({ text, key, part })
    await answer(f, s, marker + '嗨\n[[next]]\n等下')
    assert.deepEqual(f.sent, [
      { text: '嗨', key: marker.includes(':1') ? 'm1' : undefined, part: 0 },
      { text: '等下', key: undefined, part: 1 },
    ])
  }
})

test('a new mention cuts off the pending burst before its own turn, even with serialized routing', async () => {
  const f = fixture({ auto: true })
  const s = await f.receive('start')
  const first = Promise.withResolvers()
  f.io.publish = async (_, text) => {
    f.sent.push(text)
    first.resolve()
    return true
  }
  const pending = answer(f, s, '第一条\n[[next]]\n第二条\n[[next]]\n第三条')
  await first.promise
  await Promise.all([pending, f.receive('插话', 'b')])
  assert.deepEqual(f.sent, ['第一条'])
  assert.equal(f.delivered.at(-1).trigger.text, '插话')
  assert.equal(s.task.sender, 'b')
  assert.equal(f.r.sending.size, 0)
})

test('an unconfirmed send, a revoked grant or the speaking cutoff stops later parts', async () => {
  for (const change of ['unconfirmed', 'blocked', 'closed']) {
    const f = fixture({ auto: true, join: true, batch: 1, end: '12:01' })
    f.io.judge = async () => ({ join: true, seq: 1, motivation: '接梗' })
    const s = await f.receive('chat', 'b', false)
    await f.r.decisions.get(s.key)
    f.io.publish = async (_, text) => {
      f.sent.push(text)
      if (change === 'blocked') s.overrides.blocked = ['b']
      if (change === 'closed') f.advance(61000)
      return change !== 'unconfirmed'
    }
    await answer(f, s, '第一条\n[[next]]\n第二条')
    assert.deepEqual(f.sent, ['第一条'])
    assert.equal(Boolean(s.error), change === 'unconfirmed')
  }
})

test('plain paragraphs, code, work, tools and excess parts stay in one message', async () => {
  const f = fixture({ auto: true, admins: ['a'], workers: ['a'] })
  const code = '```txt\n[[next]]\n```'
  for (const [request, text, tools] of [
    ['explain', 'a\n\nb'],
    ['code', code],
    ['/work do this', 'a\n[[next]]\nb'],
    ['use tools', 'c\n[[next]]\nd', [{ kind: 'tool' }]],
    ['too many', '1\n[[next]]\n2\n[[next]]\n3\n[[next]]\n4'],
  ]) {
    const s = await f.receive(request)
    await answer(f, s, text, tools)
  }
  assert.deepEqual(f.sent, ['a\n\nb', code, 'a\nb', 'c\nd', '1\n2\n3\n4'])
})

test('recent participation is a short-lived hint scoped to confirmed sends on this binding', async () => {
  const f = fixture({
    auto: true,
    join: true,
    batch: 1,
    receiveEnabled: false,
    joinPrompt: 'custom',
  })
  const prompts = []
  f.io.judge = async (c) => {
    prompts.push(c.joinPrompt)
    return { join: false }
  }
  const s = await f.receive('first')
  await f.finish(s)
  for (const elapsed of [5000, 55000]) {
    f.advance(elapsed)
    await f.receive('next', 'b', false)
    await f.r.decisions.get(s.key)
  }
  assert.match(prompts[0], /^custom\nThe bot spoke 5 seconds ago/)
  assert.equal(prompts[1], 'custom')
  assert.equal(f.r.config(s).joinPrompt, 'custom')
  await f.receive('new')
  await f.finish(s)
  await f.r.bind(s, 'new-session')
  assert.equal(f.r.recentSpeech(s, f.r.now()), undefined)
})

test('three beats tolerate blocked mentions and only quote the directed request once', async () => {
  const f = fixture({ auto: true })
  const s = await f.receive('first')
  s.overrides.blocked = ['b']
  const first = Promise.withResolvers()
  f.io.publish = async (_, text, key, index) => {
    f.sent.push([text, key, index])
    first.resolve()
    return true
  }
  const send = answer(f, s, '一\r\n[[next]]\r\n二\n[[next]]\n三')
  await first.promise
  await Promise.all([send, f.receive('blocked', 'b')])
  assert.deepEqual(f.sent, [
    ['一', 'm1', 0],
    ['二', undefined, 1],
    ['三', undefined, 2],
  ])
})

test('the judge must provide a nonempty reason before a proactive join', async () => {
  for (const motivation of [undefined, ' ', 42, { text: 'hi' }]) {
    const f = fixture({ auto: true, join: true, batch: 1 })
    f.io.judge = async () => ({ join: true, seq: 1, motivation })
    const s = await f.receive('chat', 'b', false)
    await f.r.decisions.get(s.key)
    assert.equal(f.delivered.length, 0)
    assert.deepEqual(s.pending, ['m1'])
  }
})
test('Lark report requests queue individually, acknowledge at dispatch and expire progress timers', async () => {
  const f = fixture({ workers: ['a'] })
  const key = 'lark:1|g'
  const s = await f.receive('bind', 'a', false, key)
  await f.r.bind(s, 'session')
  s.active.tools = ['exim_send_report']
  const seen = []
  f.io.progress = async (s, phase) =>
    seen.push([s.task.sender, s.task.trigger, phase])
  await f.receive('A', 'a', true, key)
  s.task.work = true
  await f.receive('B', 'b', true, key)
  await f.receive('C', 'a', true, key)
  assert.deepEqual(
    s.queue.map((q) => q.sender),
    ['b', 'a'],
  )
  assert.match(f.sent[0], /排队第 1 位.*[\s\S]*undo/)
  assert.match(f.sent[1], /排队第 2 位/)
  f.io.busy = () => true
  f.advance(45000)
  await f.r.tick(s)
  await f.r.tick(s)
  f.advance(75000)
  await f.r.tick(s)
  f.io.busy = () => false
  await f.finish(s)
  await f.r.tick(s)
  assert.deepEqual(seen, [
    ['a', 'm2', 'start'],
    ['a', 'm2', 'waiting'],
    ['a', 'm2', 'long'],
    ['b', 'm3', 'start'],
  ])
  assert.equal(s.task.trigger, 'm3')
  await f.finish(s)
  await f.r.tick(s)
  assert.equal(s.task.trigger, 'm4')
})
