import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import fs from 'node:fs'
import net from 'node:net'
import { join, resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'

const root = resolve(
  process.env.EXIM_PACKAGE ?? join(import.meta.dirname, '..'),
)
const home = fs.mkdtempSync(join(resolve(process.argv[2]), 'exim-'))
const profile = join(home, 'profiles', 'check')
const socket = net.createServer().listen(0, '127.0.0.1')
await once(socket, 'listening')
const port = socket.address().port
socket.close()
const env = {
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  DSH_HOME: home,
  EXIM_PORT: String(port),
  TEST_QQ_ID: '123',
  TEST_BOT: '*',
  TEST_QQ_SECRET: 'fixture',
  EXIM_HOST_PACKAGES: process.env.EXIM_HOST_PACKAGES,
}
execFileSync('dsh', ['check', '--from-default-profile', 'web', '--help'], {
  cwd: home,
  env,
})
fs.mkdirSync(join(profile, 'node_modules'))
fs.symlinkSync(
  resolve(process.env.EXIM_IM_PACKAGES),
  join(profile, 'node_modules/@deepseek-ai'),
)
fs.symlinkSync(root, join(profile, 'node_modules/dsh-exim'))
fs.copyFileSync(
  join(import.meta.dirname, 'fixture.mjs'),
  join(profile, 'fixture.mjs'),
)
const manifest = join(profile, 'package.json')
const pkg = JSON.parse(fs.readFileSync(manifest))
pkg.dsh.profile.bundles.push('@deepseek-ai/dsh-im-bundle', 'dsh-exim')
pkg.dependencies['dsh-exim'] = 'file:' + root
fs.writeFileSync(manifest, JSON.stringify(pkg))
const patchFile = join(profile, 'cordis.patch.yml')
const fixturePatch = `
- insert:
    - {id: fixture, name: ./fixture.mjs}
`
const upgradedPatch = `
- id: im-feishu
  disabled: true
- id: im-qq
  disabled: false
  config:
    appId: !!js process.env.TEST_QQ_ID
    secret: !!js process.env.TEST_QQ_SECRET
    transport: none
    baseUrl: http://127.0.0.1:${port}/
    tokenUrl: http://127.0.0.1:${port}/token
- id: im
  config:
    sources:
      - {id: test, bot: !!js process.env.TEST_BOT, writable: true, store: all}
${fixturePatch}`
async function until(fn) {
  for (let i = 0; i < 120; i++) {
    const result = await fn()
    if (result) return result
    await wait(150)
  }
  throw Error('Timed out waiting for ' + fn)
}
let child, api
async function start() {
  let output = ''
  child = spawn('dsh', ['check', '--port', '0', '--no-open'], {
    cwd: home,
    env,
  })
  for (const stream of [child.stdout, child.stderr])
    stream.on('data', (chunk) => (output += chunk))
  const url = await until(() => {
    if (child.exitCode !== null)
      throw Error(output.replace(/token=\S+/g, 'token=…'))
    return output.match(/http:\/\/127\.0\.0\.1:\d+\/\?token=[\w-]+/)?.[0]
  })
  const { origin } = new URL(url)
  const login = await fetch(url, { redirect: 'manual' })
  const cookie = login.headers
    .getSetCookie()
    .map((x) => x.split(';')[0])
    .join('; ')
  const catalogUrl = origin + '/api/dsh-exim/state?models=fixture'
  const catalog = await fetch(catalogUrl, { headers: { cookie, origin } })
  assert.deepEqual(await catalog.json(), [{ id: 'test', name: 'test' }])
  assert.ok(
    [401, 403].includes(
      (await fetch(catalogUrl, { headers: { origin } })).status,
    ),
  )
  api = async (body) => {
    const r = await fetch(origin + '/api/dsh-exim/state', {
      method: body ? 'POST' : 'GET',
      headers: { cookie, origin, 'X-Exim': '1' },
      body: JSON.stringify(body),
    })
    const data = await r.json()
    assert.equal(r.status, 200, data.error)
    return data
  }
  assert.ok(
    [401, 403].includes(
      (await fetch(origin + '/api/dsh-exim/state', { headers: { origin } }))
        .status,
    ),
  )
}
async function stop() {
  if (!child || child.exitCode !== null || child.signalCode) return
  const exit = once(child, 'exit')
  child.kill()
  await exit
}
async function fixture(path) {
  const response = await fetch('http://127.0.0.1:' + port + '/' + path)
  if (!response.ok) throw Error(await response.text())
  return response.json()
}
const inject = (text, sender = 'member') =>
  fixture('inject?' + new URLSearchParams({ text, sender }))
const key = 'qq:123|group:test'
const subject = async () => (await api()).subjects[0]
try {
  fs.writeFileSync(patchFile, fixturePatch)
  await start()
  const clean = await api()
  assert.deepEqual(clean.rules, [])
  assert.deepEqual(clean.adapters.map((a) => a.entry).sort(), [
    'im-feishu',
    'im-qq',
  ])
  assert.ok(clean.adapters.every((a) => !a.enabled))
  await api({
    action: 'credentials',
    entry: 'im-qq',
    previousId: '',
    appId: '123',
    secret: 'fixture',
  })
  assert.deepEqual((await fixture('sources')).sort(), [
    'default-qq-123',
    'external',
  ])
  await stop()
  fs.writeFileSync(patchFile, upgradedPatch)
  await start()
  const initial = await api()
  assert.deepEqual(
    initial.rules.map((r) => r.id),
    ['test'],
  )
  assert.equal((await fixture('external')).reason, 'external')
  await assert.rejects(
    api({
      action: 'rule',
      previous: null,
      rule: { ...initial.rules[0], id: 'external', bot: 'qq:123' },
    }),
    /已被占用/,
  )
  assert.ok(
    initial.adapters.some((a) => a.bot === 'qq:123'),
    JSON.stringify(initial.adapters),
  )
  assert.ok(!JSON.stringify(initial.adapters).includes('fixture'))
  await fixture('identify')
  assert.equal(
    (await api()).adapters.find((a) => a.bot === 'qq:123').name,
    '测试机器人',
  )
  const template = {
    ...initial.ruleTemplate,
    chats: ['chat-one'],
    writable: true,
  }
  await api({ action: 'ruleTemplate', values: template })
  await api({
    action: 'credentials',
    entry: 'im-feishu',
    previousId: '',
    appId: 'cli_test',
    secret: 'private-test-secret',
  })
  assert.ok(!JSON.stringify(await api()).includes('private-test-secret'))
  const created = (await api()).rules[0]
  assert.equal(created.bot, 'lark:cli_test')
  assert.deepEqual(created.chats, template.chats)
  assert.equal(created.store, 'addressed')
  assert.equal(created.writable, true)
  await api({
    action: 'ruleTemplate',
    values: { ...template, enabled: false, chats: null },
  })
  assert.deepEqual((await api()).rules[0], created)
  await api({ action: 'rule', previous: created, rule: null })
  await api({
    action: 'credentials',
    entry: 'im-qq',
    previousId: '123',
    appId: '123',
    secret: '',
  })
  const patch = fs.readFileSync(join(profile, 'cordis.patch.yml'), 'utf8')
  assert.match(patch, /!!js process.env.TEST_QQ_ID/)
  assert.match(patch, /!!js process.env.TEST_QQ_SECRET/)
  await api({
    action: 'botSettings',
    key: 'qq:123',
    values: { admins: ['admin'], workers: ['admin'] },
  })
  await api({
    action: 'toggle',
    entry: 'im-qq',
    previousId: '123',
    enabled: false,
  })
  await api({
    action: 'toggle',
    entry: 'im-qq',
    previousId: '123',
    enabled: true,
  })
  await api({
    action: 'rule',
    previous: null,
    rule: {
      id: 'specific',
      bot: 'qq:123',
      chats: ['group:test'],
      users: null,
      writable: true,
      store: 'all',
    },
  })
  const rules = (await api()).rules
  assert.equal(rules[0].id, 'specific')
  assert.equal(rules[1].bot, '*')
  const move = (previous) =>
    api({
      action: 'moveRule',
      previous,
      source: rules[0].id,
      target: rules[1].id,
    })
  await move(rules)
  assert.deepEqual(
    (await fixture('sources')).filter((id) => id !== 'external'),
    ['test', 'specific'],
  )
  const reordered = (await api()).rules
  assert.deepEqual(reordered, [rules[1], rules[0]])
  await assert.rejects(move(rules), /已变化/)
  await move(reordered)
  assert.deepEqual((await api()).rules, rules)
  assert.match(
    fs.readFileSync(join(profile, 'cordis.patch.yml'), 'utf8'),
    /!!js process.env.TEST_BOT/,
  )
  await api({
    action: 'rule',
    previous: rules[1],
    rule: { ...rules[1], store: 'addressed' },
  })
  assert.equal((await api()).rules[1].store, 'addressed')
  await api({ action: 'rule', previous: (await api()).rules[1], rule: null })
  assert.equal((await api()).rules.length, 1)
  await inject('/status')
  await until(subject)
  assert.equal((await subject()).active, null)
  assert.deepEqual(await fixture('sent'), [])
  const form = await api()
  assert.ok(form.options.providers.some((p) => p.id === 'fixture'))
  assert.ok(form.options.presets.some((p) => p.id === 'exim-chat'))
  assert.ok(form.safeTools.includes('im_history'))
  await assert.rejects(
    api({
      action: 'settings',
      values: { provider: 'fixture', model: 'missing' },
    }),
    /不在/,
  )
  const workspace = form.workspaces[0].id
  await api({
    action: 'settings',
    values: {
      workspace,
      provider: 'fixture',
      model: 'test',
    },
  })
  await api({ action: 'bind', key })
  const ordinary = (text) =>
    fixture(
      'inject?' +
        new URLSearchParams({ text, sender: 'member', ordinary: '1' }),
    )
  await ordinary('选了薄荷绿的围巾')
  await until(async () => (await subject()).pendingCount === 1)
  await api({
    action: 'settings',
    key,
    values: { qqMentionId: 'groupBot', receiveSeconds: 10 },
  })
  await ordinary('<@groupBot> 围巾搭吗')
  await until(async () => (await fixture('sent')).includes('薄荷绿很搭'))
  const initialDeadline = (await subject()).receivingUntil
  assert.ok(initialDeadline)
  await ordinary('背景暗号青竹')
  await until(async () => (await fixture('sent')).includes('暗号是青竹'))
  assert.ok((await subject()).receivingUntil >= initialDeadline + 50000)
  assert.equal((await fixture('references'))['暗号是青竹'], 'REFIDX_chosen')
  await until(async () => !(await subject()).task)
  await api({
    action: 'settings',
    key,
    values: {
      receiveEnabled: false,
      join: true,
      batch: 1,
      start: '00:00',
      end: '00:00',
    },
  })
  await ordinary('薯泥和奶盖哪个好听？')
  await until(async () => (await fixture('sent')).includes('我选薯泥'))
  await api({ action: 'settings', key, values: {} })
  await inject('/help')
  await inject('/stop')
  await inject('/work slow request', 'admin')
  await inject('queued')
  const q = await until(async () => (await subject()).queue[0])
  await inject('/undo ' + q.id, 'admin')
  await inject('/undo ' + q.id)
  await until(async () => !(await subject()).task)
  const sent = await fixture('sent')
  assert.match(
    sent.join('\n'),
    /群聊指令.*无此指令权限.*请求已入队.*撤回失败.*已撤回.*Fixture response/s,
  )
  const tools = form.safeTools.filter((name) => name !== 'im_members')
  await api({ action: 'settings', key, values: { tools } })
  await api({ action: 'bind', key })
  const row = await until(async () =>
    (await subject()).history.find((x) => x.summary === 'Fixture response'),
  )
  await api({ action: 'edit', key, id: row.entry, text: 'edited' })
  await api({
    action: 'retention',
    values: { retentionMs: 2592000000, maxRecords: 9999 },
  })
  const verify = async () => {
    const result = await until(() => fixture('permissions'))
    assert.deepEqual(result.names.sort(), [...tools].sort())
    assert.deepEqual(result.allowed, [
      true,
      true,
      false,
      true,
      false,
      false,
      false,
      true,
      true,
      false,
      false,
      false,
      false,
    ])
  }
  await verify()
  await stop()
  const file = join(home, 'dsh-exim', 'state.json')
  const legacy = JSON.parse(fs.readFileSync(file, 'utf8'))
  for (const settings of [
    legacy.global,
    legacy.bots['qq:123'],
    legacy.subjects[key].overrides,
  ])
    settings.cwd = '/obsolete'
  fs.writeFileSync(file, JSON.stringify(legacy))
  await start()
  const restored = await api()
  for (const settings of [
    restored.defaults,
    restored.global,
    restored.bots['qq:123'],
    restored.subjects[0].overrides,
  ])
    assert.ok(!Object.hasOwn(settings, 'cwd'))
  assert.equal(
    restored.subjects[0].active.composition.cwd,
    fs.realpathSync(form.workspaces[0].path),
  )
  assert.deepEqual((await api()).bots['qq:123'].admins, ['admin'])
  assert.equal((await api()).rules[0].id, 'specific')
  assert.equal(restored.ruleTemplate.enabled, false)
  assert.equal((await subject()).history[0].summary, 'edited')
  assert.equal((await api()).retention.maxRecords, 9999)
  await verify()
  await inject('/status', 'admin')
  await until(async () =>
    (await fixture('sent')).some((x) => x.includes('机器人状态')),
  )
  await api({ action: 'settings', key, values: { auto: true, summary: false } })
  await api({ action: 'bind', key, id: null })
  assert.equal((await subject()).paused, true)
  const lastSeen = () =>
    JSON.parse(fs.readFileSync(file, 'utf8')).subjects[key].seen
  const seen = lastSeen()
  await inject('pause check')
  await until(async () => lastSeen() > seen)
  assert.equal((await subject()).active, null)
  await api({ action: 'resume', key })
  await inject('resume check')
  await until(async () => (await subject()).active)
  await until(async () => !(await subject()).task)
  await api({ action: 'bind', key, id: null })
  await api({ action: 'bind', key })
  const blank = (await subject()).active
  await api({ action: 'bind', key, id: null })
  await stop()
  await start()
  const reopened = await fixture('web-resume?id=' + blank.id)
  assert.equal(reopened.preset, blank.composition.agentPreset)
  assert.deepEqual(reopened.names.sort(), [...blank.tools].sort())
  const rule = (await api()).rules[0]
  await api({
    action: 'rule',
    previous: rule,
    rule: { ...rule, writable: false },
  })
  await assert.rejects(api({ action: 'bind', key }), /允许发送/)
  console.log('DSH smoke passed:', home)
} finally {
  await stop()
}
