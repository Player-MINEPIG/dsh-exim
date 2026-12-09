import test from 'node:test'
import assert from 'node:assert/strict'
import { loadStewardRoute, routeStewardOwner } from '../src/steward-routing.js'
const binding = { sourceId: 'owner-source', userId: 'owner', chatId: 'private' }
function fixture(change = () => {}) {
  const replies = [], event = {
    message: { key: 'bot|message', sender: { id: 'owner', self: false }, chat: { source: 'owner-source', ref: { id: 'private', type: 'direct' } } },
    source: { writable: true }, reply: async (text, options) => replies.push({ text, ...options }),
  }
  change(event)
  const ctx = { get: (name) => name === 'loader' ? { entries: () => [{ options: { name: '@dsh-task/task-system/plugin', config: { stewardImBindings: [binding] } } }] } : undefined }
  return { ctx, event, replies }
}
test('owner is handled through the public route before exim receives it', async () => {
  const f = fixture(); let calls = 0
  const outcome = await routeStewardOwner(f.ctx, f.event, async (ctx, event) => { assert.equal(ctx, f.ctx); assert.equal(event, f.event); calls++; return { kind: 'handled', by: 'central-steward' } })
  assert.equal(calls, 1); assert.equal(outcome.by, 'central-steward'); assert.equal(f.replies.length, 0)
})
test('missing module, missing entry and unavailable handler preserve the exact declared owner reservation', async () => {
  const routes = [await loadStewardRoute(async () => { throw Error('missing package') }), await loadStewardRoute(async () => ({})), async () => { throw Error('unavailable') }, async () => undefined]
  for (const route of routes) { const f = fixture(); const result = await routeStewardOwner(f.ctx, f.event, route); assert.equal(result.by, 'central-steward-unavailable'); assert.equal(f.replies.length, 1); assert.match(f.replies[0].text, /不会转入普通会话/) }
})
test('unbound private users, sources, chats, groups and readonly sources retain normal exim routing', async () => {
  for (const change of [e => { e.message.sender.id = 'other' }, e => { e.message.chat.source = 'other' }, e => { e.message.chat.ref.id = 'other' }, e => { e.message.chat.ref.type = 'group' }, e => { e.source.writable = false }, e => { e.message.sender.self = true }]) {
    const f = fixture(change); assert.equal(await routeStewardOwner(f.ctx, f.event, undefined), undefined); assert.equal(f.replies.length, 0)
  }
})
test('an explicit empty declaration removes a previous runtime reservation', async () => {
  const f = fixture(); f.ctx.get = (name) => name === 'loader' ? { entries: () => [{ options: { name: '@dsh-task/task-system/plugin', config: { stewardImBindings: [] } } }] } : { config: { stewardImBindings: [binding] } }
  assert.equal(await routeStewardOwner(f.ctx, f.event, undefined), undefined)
})

test('actual Feishu messages keep owner routing across both listener orders and an exim reload', {
  skip: !process.env.EXIM_IM_PACKAGES || !process.env.EXIM_STEWARD_MODULE,
}, async () => {
  const { join, dirname } = await import('node:path')
  const packages = process.env.EXIM_IM_PACKAGES
  const { Context } = await import(join(packages, 'cordis/lib/index.js'))
  const { decodeEvent } = await import(join(packages, 'cordis-plugin-im-adapter-lark/lib/index.js'))
  const { toText } = await import(join(packages, 'cordis-plugin-im-core/lib/index.js'))
  const { routeConfiguredStewardIm } = await import(process.env.EXIM_STEWARD_MODULE)
  const { mountStewardIm } = await import(join(dirname(process.env.EXIM_STEWARD_MODULE), 'steward-im.js'))
  const bot = { id: 'lark:fixture', selfId: 'ou_bot', session: value => value }
  const [received] = await decodeEvent(bot, { header: { event_type: 'im.message.receive_v1', event_id: 'fixture' }, event: { sender: { sender_id: { open_id: 'ou_owner' }, sender_type: 'user' }, message: { message_id: 'msg-owner', chat_id: 'oc_private', chat_type: 'p2p', message_type: 'text', content: JSON.stringify({ text: '/history' }), create_time: String(Date.now()) } } })
  const source = { id: 'owner-source', writable: true }
  // dsh-im draftOf preserves these decoder identities and adds the admitted source.
  const message = { ...received.message, key: bot.id + '|' + received.message.id, chat: { ref: received.message.chat, source: source.id }, sender: { ...received.message.sender, self: received.message.sender.id === bot.selfId }, text: toText(received.message.content) }
  const realBinding = { sourceId: source.id, userId: message.sender.id, chatId: message.chat.ref.id }
  assert.equal(message.chat.ref.type, 'direct')
  assert.equal(message.command, undefined)
  assert.equal(message.content.children[0].type, 'p')
  for (const eximFirst of [true, false]) {
    const ctx = new Context(), replies = []
    let ordinary = 0
    const service = { config: { centralMode: 'host', stewardImBindings: [realBinding] }, steward: { reconcile: async () => ({ messages: [{ role: 'assistant', text: 'CENTRAL_ONLY' }], router: [] }) } }
    const loader = await ctx.plugin({ name: 'loader-fixture', apply(scope) { scope.reflect.provide('loader', { entries: () => [{ options: { name: '@dsh-task/task-system/plugin', config: service.config } }] }) } }); await loader.await()
    const task = await ctx.plugin({ name: 'task-fixture', apply(scope) { scope.reflect.provide('taskSystem', service) } }); await task.await()
    const exim = () => ctx.on('im/message', async event => (await routeStewardOwner(ctx, event, routeConfiguredStewardIm)) ?? (ordinary++, { kind: 'handled', by: 'dsh-exim' }), { prepend: true })
    let dispose
    if (eximFirst) dispose = exim()
    mountStewardIm(ctx, service)
    if (!eximFirst) dispose = exim()
    const event = { message, source, reply: async (text, options) => replies.push({ text, ...options }) }
    try {
      let result = await ctx.waterfall('im/message', event, async () => { throw Error('unexpected fallback') })
      assert.equal(result.by, 'central-steward'); assert.equal(ordinary, 0); assert.equal(replies.length, 1); assert.match(replies[0].text, /CENTRAL_ONLY/)
      dispose(); dispose = exim()
      result = await ctx.waterfall('im/message', event, async () => { throw Error('unexpected fallback') })
      assert.equal(result.by, 'central-steward'); assert.equal(ordinary, 0)
      await task.dispose()
      result = await ctx.waterfall('im/message', event, async () => { throw Error('unexpected fallback') })
      assert.equal(result.by, 'central-steward'); assert.match(replies.at(-1).text, /中央管家暂时不可用/); assert.equal(ordinary, 0)
      const unbound = { ...event, message: { ...message, sender: { ...message.sender, id: 'ou_other' } } }
      result = await ctx.waterfall('im/message', unbound, async () => { throw Error('unexpected fallback') })
      assert.equal(result.by, 'dsh-exim'); assert.equal(ordinary, 1)
    } finally { await ctx.fiber.dispose() }
  }
})


test('a real inactive Loader declaration refuses ordinary routing without granting access', {
  skip: !process.env.EXIM_IM_PACKAGES,
}, async () => {
  const {join}=await import('node:path')
  const {Context}=await import(join(process.env.EXIM_IM_PACKAGES,'cordis/lib/index.js'))
  const ctx=new Context();let release
  const pending=new Promise(resolve=>release=resolve)
  const loader=ctx.plugin({name:'loading-loader-fixture',apply(scope){scope.reflect.provide('loader',{entries:()=>[{options:{name:'@dsh-task/task-system/plugin',config:{stewardImBindings:[binding]}}}]});return pending}})
  await new Promise(resolve=>setTimeout(resolve,0))
  try {
    assert.equal(ctx.get('loader'),undefined);assert.ok(ctx.get('loader',false))
    const f=fixture();const result=await routeStewardOwner(ctx,f.event,undefined)
    assert.equal(result.by,'central-steward-unavailable');assert.equal(f.replies.length,1)
    f.event.message.sender.id='other';assert.equal(await routeStewardOwner(ctx,f.event,undefined),undefined)
  } finally {release();await loader.await();await ctx.fiber.dispose()}
})
