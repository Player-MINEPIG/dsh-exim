import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { availableTools, checkSettings } from '../src/catalog.js'
import { managedNames, managedTool, observeMcp } from '../src/mcp.js'
import { defaults } from '../src/settings.js'
import { host } from '../src/host.js'

const name = 'mcp__roster_demo__search_employee'
const provider = { name }
const loader = { name: 'mcp__roster_demo__load_tools' }
const impostor = { name }
const settings = (ctx, tools) =>
  checkSettings(ctx, { global: {}, subjects: {} }, 'global', null, { tools })

function fixture() {
  let current = provider
  const cell = {
    current: () => ({ state: 'connected' }),
    registers: (tool) => tool === provider || tool === loader,
  }
  const instances = new Map([
    ['roster_demo', { instance: { ready: Promise.resolve(cell) } }],
  ])
  const listeners = new Map()
  const ctx = {
    get: (service) => service === 'mcpManager' && { instances },
    on: (event, callback) => listeners.set(event, callback),
    tools: {
      get: (id) => (id === name ? current : undefined),
      getAll: () => [
        current,
        loader,
        { name: 'bash' },
        { name: 'mcp__roster_demo__write' },
      ],
    },
  }
  return {
    ctx,
    cell,
    instances,
    listeners,
    replace: (tool) => {
      current = tool
    },
  }
}

test('only live manager definitions are selectable, never loaders, shadows or defaults', async () => {
  const { ctx, cell, instances, replace } = fixture()
  observeMcp(ctx)
  await Promise.resolve()
  assert.deepEqual(managedNames(ctx), [name])
  assert.ok(availableTools(ctx).includes(name))
  assert.ok(!defaults.tools.includes(name))
  await settings(ctx, [name])
  for (const other of [loader.name, 'mcp__roster_demo__write', 'bash'])
    await assert.rejects(settings(ctx, [other]), /允许范围/)
  replace(impostor)
  await assert.rejects(settings(ctx, [name]), /允许范围/)
  replace(provider)
  cell.current = () => ({ state: 'reconnecting' })
  assert.deepEqual(managedNames(ctx), [])
  cell.current = () => ({ state: 'connected' })
  instances.get('roster_demo').retired = true
  assert.deepEqual(managedNames(ctx), [])
  instances.clear()
  assert.deepEqual(managedNames(ctx), [])
  await settings(ctx, [])
})

test('cold restore checks provenance before binding and on each tool resolution', async () => {
  const { ctx, instances, listeners, replace } = fixture()
  const saved = instances.get('roster_demo')
  instances.clear()
  const agent = { session: { id: 'test' }, ctx: {} }
  let registry
  agent.ctx.tools = {
    restrict: () => () => {},
    setHosts(view) {
      registry = view
      return view.include(ctx.tools)
    },
  }
  const all = ctx.tools.getAll
  ctx.tools.getAll = (scope) => (scope ? registry.getAll(scope) : all())
  ctx.tools.register = () => {}
  ctx.tools.guard = (guard) => listeners.set('guard', guard)
  ctx.effect = () => {}
  ctx.agentPresets = {
    composedPreset: () => 'exim-chat',
    acquireScope: async () => ({ [Symbol.asyncDispose]() {} }),
  }
  const chat = {
    key: 'lark:test|oc_g',
    bot: 'lark:test',
    source: 'im-connector:one',
    ref: { id: 'oc_g' },
  }
  const task = {
    sender: 'creator',
    trigger: 'request',
    id: 'request',
    memberTrigger: 'request',
  }
  const record = {
    owner: 'dsh-exim',
    key: 'route',
    sessionId: 'test',
    meta: { subject: chat.key },
    bindings: [{ chat: chat.key, writable: true }],
    composition: { agentPreset: 'exim-chat', restrict: { allow: [name] } },
  }
  const original = {
    chat,
    key: 'request',
    addressed: true,
    via: 'platform',
    sender: { id: task.sender, self: false },
  }
  ctx.im = {
    sessions: {
      of: () => record,
      deliveredTo: () => 'test',
      trigger: () => original,
    },
    history: { get: () => original },
    chat: () => chat,
    sources: { get: () => ({ bot: chat.bot, writable: true }) },
  }
  ctx.imConnector = {
    get: () => ({
      enabled: true,
      satoriId: chat.bot,
      access: { writable: true },
    }),
    state: () => ({ kind: 'running' }),
  }
  const row = {
    task,
    key: chat.key,
    active: { id: 'test', tools: [name], writable: true },
    overrides: { toolMembers: { [name]: [task.sender] } },
  }
  host(ctx, {
    managed: { [chat.bot]: 'one' },
    rules: [{ bot: chat.bot, writable: true }],
    subjects: { [chat.key]: row },
  })
  const restoring = listeners.get('agent/created')({ agent })
  assert.equal(registry, undefined)
  instances.set('roster_demo', saved)
  listeners.get('mcp-manager/status')('roster_demo')
  await restoring
  const guard = listeners.get('guard')
  const call = { agent, name, definition: provider }
  assert.deepEqual(registry.getAll(agent), [provider])
  assert.equal(guard(call), undefined)
  assert.match(guard({ agent, name, definition: impostor }), /permissions/)
  replace(impostor)
  assert.deepEqual(registry.getAll(agent), [])
  replace(provider)
  row.overrides.toolMembers[name] = []
  assert.match(guard(call), /permissions/)
  row.overrides.toolMembers[name] = [task.sender]
  row.active.tools = []
  assert.match(guard(call), /permissions/)
  row.active.tools = [name]
  instances.clear()
  assert.deepEqual(registry.getAll(agent), [])
  assert.match(guard(call), /permissions/)
})

const pkgs = process.env.EXIM_HOST_PACKAGES
test(
  'official manager discovers an eager stdio tool and withdraws its identity on unload',
  { skip: !pkgs },
  async () => {
    const { Context } = await import(join(pkgs, 'cordis/lib/index.js'))
    const { default: Manager } = await import(
      join(pkgs, 'dsh-mcp-manager/lib/index.js')
    )
    const ctx = new Context()
    const tools = new Map()
    const fixture = `
    require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
      const m = JSON.parse(line)
      if (m.id === undefined) return
      const result = m.method === 'initialize'
        ? { protocolVersion: m.params.protocolVersion, serverInfo: { name: 'demo', version: '1' }, capabilities: { tools: {} } }
        : { tools: [{ name: 'search_employee', inputSchema: { type: 'object' } }] }
      console.log(JSON.stringify({ jsonrpc: '2.0', id: m.id, result }))
    })`
    ctx.reflect.provide('tools', {
      register(tool) {
        tools.set(tool.name, tool)
        return () => tools.delete(tool.name)
      },
      getAll: () => [...tools.values()],
    })
    try {
      observeMcp(ctx)
      const plugin = ctx.plugin(Manager, {
        servers: {
          roster_demo: {
            transport: 'stdio',
            command: process.execPath,
            args: ['-e', fixture],
          },
        },
      })
      await plugin.await()
      await ctx.get('mcpManager').whenSettled(AbortSignal.timeout(5000))
      assert.deepEqual(managedNames(ctx), [name])
      const definition = tools.get(name)
      assert.equal(managedTool(ctx, name, { ...definition }), false)
      await plugin.dispose()
      assert.equal(managedTool(ctx, name, definition), false)
    } finally {
      await ctx.fiber.dispose()
    }
  },
)
