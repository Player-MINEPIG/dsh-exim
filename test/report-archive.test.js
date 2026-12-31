import assert from 'node:assert/strict'
import test from 'node:test'
import {
  mkdtemp,
  mkdir,
  readFile,
  writeFile,
  rm,
  realpath,
  symlink,
  readdir,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { reportReceipt } from '../src/report-archive.js'
import { registerMedia } from '../src/media.js'
import { observeMcp } from '../src/mcp.js'

const report = {
  title: '统计/表',
  date: '2026-12-28',
  scope: '范围',
  columns: ['部门', '在册'],
  rows: [['测试', 12]],
  chart: [['示例', 12]],
  kpis: [['人数', 12]],
  highlights: [],
  notes: [],
}
async function fixture(t) {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'archive-')))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const workspace = join(dir, 'workspace')
  const root = join(workspace, 'reports')
  await mkdir(root, { recursive: true })
  const config = join(dir, 'report-archive.json')
  const enable = () =>
    writeFile(
      config,
      JSON.stringify({
        workspace,
        subjects: ['group', 'dm', 'lark:test|group'],
      }),
    )
  const chat = { key: 'group', direct: false, cwd: workspace }
  const send = (args = {}, status = 'confirmed', check = () => {}) =>
    reportReceipt(
      { status },
      dir,
      { ...chat, ...args },
      report,
      'xlsx',
      Buffer.from('bytes'),
      check,
      Date.parse('2026-12-31T16:01:02Z'),
    )
  return { dir, workspace, root, config, enable, chat, send }
}

test('opt-in, binding, confirmation, revocation and no path leakage', async (t) => {
  const { root, enable, send } = await fixture(t)
  assert.equal(await send(), 'Report sent to this chat')
  await enable()
  assert.equal(await send({ key: 'other' }), 'Report sent to this chat')
  assert.match(await send({}, 'uncertain'), /unconfirmed/)
  assert.match(await send({ cwd: 'elsewhere' }), /archive failed/)
  assert.deepEqual(await readdir(root), [])
  assert.match(
    await send({}, 'confirmed', () => {
      throw Error('revoked')
    }),
    /archive failed/,
  )
  assert.deepEqual(await readdir(join(root, '2027-01', '01')), [])
})
test('Beijing date, opaque names and distinct DM and group files even at the same time', async (t) => {
  const { root, enable, send } = await fixture(t)
  await enable()
  const results = await Promise.all([
    send(),
    send(),
    send({ key: 'dm', direct: true }),
  ])
  for (const r of results) assert.match(r, /and archived/)
  const target = join(root, '2027-01', '01')
  const names = await readdir(target)
  assert.equal(names.length, 3)
  assert.equal(names.filter((n) => n.includes('群聊')).length, 2)
  assert.equal(names.filter((n) => n.includes('私聊')).length, 1)
  for (const n of names) {
    assert.match(n, /^000102_统计表_(群聊|私聊)_2026-12-28_[a-f0-9-]+\.xlsx$/)
    assert.equal(await readFile(join(target, n), 'utf8'), 'bytes')
  }
})
test('reject links and never repeat delivery after an archive error', async (t) => {
  const { root, enable, send, dir } = await fixture(t)
  await enable()
  const other = join(dir, 'elsewhere')
  await mkdir(other)
  await symlink(other, join(root, '2027-01'), 'junction')
  assert.match(await send(), /archive failed.*Do not resend/)
  assert.deepEqual(await readdir(other), [])
})
test('real media tool archives the exact confirmed attachment without accepting a path', async (t) => {
  const { dir, workspace, root, enable } = await fixture(t)
  await enable()
  const key = 'lark:test|group',
    id = 'session',
    source = 'mcp__test__summary',
    name = 'exim_send_report'
  const active = {
    id,
    composition: { cwd: workspace },
    writable: true,
    tools: [source, name],
  }
  const task = {
    id: 'm',
    trigger: 'm',
    memberTrigger: 'm',
    sender: 'someone',
    reportStart: 1,
  }
  const chat = {
    key,
    active,
    task,
    direct: false,
    overrides: { toolMembers: { [name]: ['someone'], [source]: ['someone'] } },
  }
  const channel = {
    key,
    ref: { type: 'group', id: 'g' },
    source: 'im',
    bot: 'lark:example',
  }
  const message = {
    key: 'm',
    via: 'platform',
    addressed: true,
    sender: { id: 'someone', self: false },
    chat: channel,
  }
  const events = [
    { type: 'tool/call', time: 2, data: { name: source, callId: 'a' } },
    {
      type: 'tool/result',
      time: 3,
      data: {
        message: {
          toolCallId: 'a',
          content: [
            { type: 'text', text: JSON.stringify({ tool: 'summary', report }) },
          ],
        },
      },
    },
  ]
  const sent = []
  let tool
  const ctx = {
    on: () => {},
    get: () => ({ instances: new Map([['test', record]]) }),
    tools: {
      register: (d) => {
        if (d.name === name) tool = d
      },
      get: () => ({ name: source }),
    },
    im: {
      config: { send: { maxMediaBytes: 1024 * 1024 } },
      send: async (k, c) => {
        assert.equal(k, key)
        sent.push(Buffer.from(c.children[0].attrs.src.split(',')[1], 'base64'))
        return { status: 'confirmed' }
      },
      chat: () => channel,
      history: { get: () => message },
      sessions: {
        of: () => ({
          owner: 'dsh-exim',
          sessionId: id,
          meta: { subject: key },
          chat: key,
        }),
        trigger: () => message,
        deliveredTo: () => id,
      },
    },
    sessionPersistence: {
      flush: async () => {},
      open: async () => ({
        read: async () => ({ events }),
        close: async () => {},
      }),
    },
  }
  const record = {
    instance: {
      ready: Promise.resolve({
        current: () => ({ state: 'connected' }),
        registers: () => true,
      }),
    },
  }
  observeMcp(ctx)
  registerMedia(
    ctx,
    {},
    () => chat,
    () => true,
    () => ({}),
    { storageDir: dir },
  )
  const exec = { agent: { session: { id } }, callId: 'c' }
  await assert.rejects(tool.execute({ format: 'xlsx', path: 'x' }, exec))
  for (const format of ['xlsx', 'csv']) {
    assert.match(await tool.execute({ format }, exec), /and archived/)
    const files = await readdir(root, { recursive: true })
    const file = files.find((f) => f.endsWith('.' + format))
    assert.deepEqual(await readFile(join(root, file)), sent.at(-1))
  }
  assert.equal(sent.length, 3)
  assert.equal(sent[0].toString('hex', 0, 4), '89504e47')
  assert.equal(sent[1].toString('hex', 0, 2), '504b')
  const saved = await readdir(root, { recursive: true })
  assert.deepEqual(
    await readFile(
      join(
        root,
        saved.find((x) => x.endsWith('.png')),
      ),
    ),
    sent[0],
  )
  chat.task = { ...task }
  ctx.im.send = async () => ({ status: 'unknown' })
  await assert.rejects(tool.execute({ format: 'xlsx' }, exec), /File not sent/)
  ctx.im.send = async () => {
    chat.active.writable = false
    return { status: 'confirmed' }
  }
  await assert.rejects(
    tool.execute({ format: 'xlsx' }, exec),
    /permission denied/,
  )
})
