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
  EXIM_IMAGE_SAMPLES: process.env.EXIM_IMAGE_SAMPLES,
  TEST_BOT: '*',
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
const geminiSettingsPath = join(home, 'gemini.json')
fs.writeFileSync(
  geminiSettingsPath,
  JSON.stringify({
    baseUrl: 'http://127.0.0.1:' + port + '/v1/',
    apiKey: 'fixture-reader',
    mcpEnabled: true,
  }),
)
const bili = process.env.EXIM_BILI_DIR
if (bili) {
  fs.mkdirSync(join(home, 'dsh-exim'))
  fs.symlinkSync(resolve(bili), join(home, 'dsh-exim/bili'))
}
const probeTool = 'mcp__exim_probe__headcount'
const counter = join(home, 'probe-calls')
fs.writeFileSync(counter, '')
const fixturePatch = `
- insert:
    - id: exim-mcp-fixture
      name: '@deepseek-ai/dsh-mcp-manager/server'
      config:
        serverName: exim_probe
        transport: stdio
        command: ${JSON.stringify(process.execPath)}
        args: ${JSON.stringify([join(import.meta.dirname, 'mcp-fixture.mjs'), counter])}
        toolLoading: eager
- id: dsh-exim
  config:
    storageDir: !!js dshHomePath('dsh-exim')
    imageSettingsPath: ${JSON.stringify(process.env.EXIM_LIVE_IMAGE_SETTINGS ?? geminiSettingsPath)}
    geminiSettingsPath: ${JSON.stringify(geminiSettingsPath)}
    geminiModel: agy-cli/gemini-fixture
${bili ? fs.readFileSync(join(root, 'src/bili/cordis.patch.yml'), 'utf8') : ''}
- id: im-connector-qq
  disabled: true
- id: im
  config:
    sources:
      - {id: test, bot: !!js process.env.TEST_BOT, writable: false, store: all}
- insert:
    - {id: fixture, name: ./fixture.mjs, isolate: {http: im}}
`
async function until(fn, attempts = 120) {
  for (let i = 0; i < attempts; i++) {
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
  assert.deepEqual((await api()).adapters, [])
  await fixture('create')
  const initial = await api()
  const [account] = initial.adapters
  assert.equal(account.name, '测试机器人')
  assert.equal(account.bot, 'qq:123')
  assert.equal(account.managed, false)
  assert.equal(account.status, 'running')
  assert.ok(!JSON.stringify(initial).includes('fixture-secret'))
  assert.equal((await fixture('external')).reason, 'external')
  await inject('/whoami')
  await until(async () => (await fixture('pending')) === 0)
  assert.deepEqual((await api()).subjects, [])
  const change = (a) => ({
    action: 'access',
    entry: a.entry,
    bot: a.bot,
    updatedAt: a.updatedAt,
    previous: a.access,
    values: { chats: ['group:test'], users: null },
  })
  await fixture('official?rename')
  await assert.rejects(api(change(account)), /已变化/)
  await api(change((await api()).adapters[0]))
  assert.deepEqual((await fixture('official')).chats, ['group:test'])
  const current = (await api()).adapters[0]
  assert.equal(current.name, '改名测试')
  await api({
    action: 'manage',
    entry: current.entry,
    bot: current.bot,
    updatedAt: current.updatedAt,
    previous: false,
    enabled: true,
  })
  assert.deepEqual(
    (await api()).rules.map((r) => r.id),
    ['test'],
  )
  await api({
    action: 'ruleTemplate',
    values: { ...initial.ruleTemplate, enabled: false },
  })
  await api({
    action: 'botSettings',
    key: 'qq:123',
    values: { admins: ['admin'], workers: ['admin'] },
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
    [account.source],
  )
  await inject('/whoami')
  await until(subject)
  assert.equal((await subject()).canSend, false)
  assert.deepEqual(await fixture('sent'), [])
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
  await fixture('official?write=0')
  assert.equal((await subject()).canSend, false)
  await fixture('official?write=1')
  assert.equal((await subject()).canSend, true)
  await inject('/status')
  await until(subject)
  assert.equal((await subject()).active, null)
  assert.deepEqual(await fixture('sent'), [])
  await inject('/whoami')
  await until(async () =>
    (await fixture('sent')).some((t) => t.includes('你的平台发送者 ID')),
  )
  const form = await until(async () => {
    const data = await api()
    return data.safeTools.includes(probeTool) && data
  })
  assert.ok(form.options.providers.some((p) => p.id === 'fixture'))
  assert.ok(form.options.presets.some((p) => p.id === 'exim-chat'))
  assert.ok(form.safeTools.includes('im_history'))
  assert.deepEqual(
    form.safeTools.filter((name) => name.startsWith('mcp__') && name !== probeTool),
    bili
      ? [
          'mcp__exim_bili__frames',
          'mcp__exim_bili__subtitle',
          'mcp__exim_bili__search',
        ]
      : [],
  )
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
  // The live opt-in makes exactly two billable calls on the isolated QQ loopback.
  await api({
    action: 'settings',
    key,
    values: {
      receiveEnabled: false,
      tools: ['im_read_image', 'exim_generate_image'],
    },
  })
  assert.deepEqual((await subject()).current.imageReferences, {
    max: 4,
    message: true,
  })
  for (const picture of [1, 2]) {
    const before = (await fixture('sent')).length
    await fixture(
      'inject?' +
        new URLSearchParams({
          picture,
          text: 'reference probe ' + picture,
          sender: 'member',
        }),
    )
    const reply = await until(
      async () => {
        const sent = await fixture('sent')
        return sent.length > before && !(await subject()).task && sent.at(-1)
      },
      process.env.EXIM_LIVE_IMAGE_SETTINGS ? 1600 : 120,
    )
    assert.match(reply, /^reference saved image-/)
    console.log('QQ reference probe', picture, reply)
  }
  await api({ action: 'settings', key, values: {} })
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
  const beforeJoin = (await fixture('sent')).length
  await ordinary('先听听就好')
  await until(
    async () => (await subject()).pendingCount === 0 && !(await subject()).task,
  )
  await ordinary('薯泥和奶盖哪个好听？')
  await until(async () => (await fixture('sent')).includes('光念就饿了'))
  assert.deepEqual((await fixture('sent')).slice(beforeJoin), [
    '我选薯泥',
    '光念就饿了',
  ])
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
  const tools = form.safeTools.filter((name) => name !== 'im_members' && name !== probeTool)
  const original = (await subject()).active
  const checkGrants = async (id, expected) => {
    const live = await fixture('grants')
    assert.equal(live.id, id)
    assert.equal(live.model, 'test')
    assert.deepEqual(live.names.sort(), [...expected].sort())
    assert.deepEqual(live.stored, expected)
    assert.deepEqual((await subject()).active.tools, expected)
  }
  const probe = async (expected) => {
    const count = (await fixture('sent')).length
    await inject('grant probe')
    await until(
      async () =>
        (await fixture('sent')).length > count && !(await subject()).task,
    )
    assert.deepEqual(
      (await fixture('grants')).requestedTools.sort(),
      [...expected].sort(),
    )
  }
  await api({ action: 'settings', key, values: { tools } })
  await checkGrants(original.id, tools)
  await probe(tools)
  await api({
    action: 'settings',
    key,
    values: { tools, receiveEnabled: false },
  })
  const count = (await fixture('sent')).length
  const cacheDir = join(home, 'dsh-exim', 'attachment-cache')
  const cached = () =>
    fs
      .readdirSync(cacheDir, { recursive: true })
      .filter((x) => /\d+\.\d+\.[a-f0-9]{64}$/.test(x))
  await fixture('inject?ordinary=1&clip=1&sender=other&text=')
  await fixture('inject?ordinary=1&voice=1&sender=member&text=')
  await until(async () => (await subject()).pendingCount === 2)
  await until(() => cached().length === 2)
  assert.equal((await fixture('sent')).length, count)
  await api({
    action: 'settings',
    key,
    values: { tools, receiveEnabled: true },
  })
  await inject('QQ 语音转写测试')
  await until(
    async () =>
      (await fixture('sent')).length > count && !(await subject()).task,
  )
  assert.equal(
    (await fixture('sent')).at(-1),
    '已读到 WAV 语音，要测试之前的视频吗？',
  )
  await ordinary('测')
  await until(
    async () =>
      (await fixture('sent')).length > count + 1 && !(await subject()).task,
  )
  assert.equal((await fixture('sent')).at(-1), '已读到 MP4 视频')
  if (bili) {
    await api({
      action: 'settings',
      key,
      values: { tools, receiveEnabled: false },
    })
    for (const ark of [
      {
        ark_type: 'tuwen',
        fields: { jump_url: 'https://bili2233.cn/T123abc' },
      },
      {
        ark_type: 'miniapp',
        fields: { source: '哔哩哔哩', title: '无链接测试标题' },
      },
    ]) {
      await fixture(
        'inject?' +
          new URLSearchParams({
            ordinary: '1',
            text: '卡片',
            sender: 'member',
            ark: JSON.stringify(ark),
          }),
      )
    }
    await until(async () => (await subject()).pendingCount === 2)
    await inject('视频卡片测试')
    await until(async () => (await fixture('sent')).includes('已识别两种分享'))
    await until(async () => !(await subject()).task)
  }
  if (bili && process.env.EXIM_BILI_BV)
    assert.deepEqual(
      await fixture(
        'permissions?video=' + encodeURIComponent(process.env.EXIM_BILI_BV),
      ),
      ['text', 'image', 'image', 'image'],
    )
  await api({
    action: 'settings',
    key,
    values: { tools: ['exim_generate_image'] },
  })
  assert.deepEqual(cached(), [])
  assert.equal((await subject()).current.imageModel, 'Magpie MCP')
  assert.deepEqual((await subject()).current.imageReferences, {
    max: 4,
    message: false,
  })
  await api({ action: 'settings', key, values: { tools: [] } })
  assert.equal((await subject()).current.imageModel, undefined)
  await checkGrants(original.id, [])
  await probe([])
  await assert.rejects(
    api({ action: 'syncTools', key, id: 'stale' }),
    /会话已改变/,
  )
  await assert.rejects(
    api({ action: 'settings', key, values: { tools: ['shell'] } }),
  )
  await checkGrants(original.id, [])
  await api({ action: 'settings', key, values: {} })
  await checkGrants(original.id, original.tools)
  await api({ action: 'bind', key })
  await api({ action: 'settings', key, values: { tools } })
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
      false,
      false,
    ])
  }
  await verify()
  await stop()
  const file = join(home, 'dsh-exim', 'state.json')
  const legacy = JSON.parse(fs.readFileSync(file, 'utf8'))
  // A pre-upgrade owner may already have saved a different tool list.
  legacy.subjects[key].overrides.tools = original.tools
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
  const bound = restored.subjects[0].active
  await api({ action: 'syncTools', key, id: bound.id })
  await checkGrants(bound.id, original.tools)
  await api({ action: 'settings', key, values: { tools } })
  await checkGrants(bound.id, tools)
  await verify()
  await inject('/status', 'admin')
  await until(async () =>
    (await fixture('sent')).some((x) => x.includes('机器人状态')),
  )
  // A real DSH-managed server, two senders in the same bound chat.
  const allowProbe = async (members) => {
    const previousToolMembers = (await subject()).overrides.toolMembers ?? {}
    await api({
      action: 'settings', key, previousToolMembers,
      values: {
        tools: [probeTool],
        toolMembers: { [probeTool]: members },
        receiveEnabled: false,
      },
    })
  }
  const runProbe = async (sender, ok, total) => {
    const before = (await fixture('sent')).length
    await inject('mcp probe', sender)
    await until(async () =>
      (await fixture('sent')).length > before && !(await subject()).task,
    )
    assert.equal((await fixture('sent')).at(-1), ok ? 'probe accepted' : 'probe denied')
    assert.equal(fs.readFileSync(counter, 'utf8'), 'called\n'.repeat(total))
  }
  await allowProbe(['admin'])
  await runProbe('member', false, 0)
  await runProbe('admin', true, 1)
  await stop()
  await start()
  await runProbe('admin', true, 2)
  await allowProbe(['member'])
  await runProbe('admin', false, 2)
  await runProbe('member', true, 3)
  await api({ action: 'settings', key, values: { tools, toolMembers: {} },
    previousToolMembers: (await subject()).overrides.toolMembers,
  })
  const beforeRevocation = (await fixture('sent')).length
  await inject('slow request', 'admin')
  await until(async () => (await subject()).task)
  await fixture('official?write=0')
  await until(async () => !(await subject()).task)
  assert.equal((await fixture('sent')).length, beforeRevocation)
  await fixture('official?write=1')
  await api({
    action: 'settings',
    key,
    values: { tools: ['im_read'], summary: false },
  })
  await api({ action: 'bind', key, id: original.id })
  await checkGrants(original.id, ['im_read'])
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
  await api({ action: 'rule', previous: (await api()).rules[0], rule })
  assert.equal((await subject()).canSend, true)
  await fixture('remove')
  assert.deepEqual((await api()).adapters, [])
  assert.equal((await subject()).canSend, false)
  await fixture('create')
  const recreated = await api()
  assert.notEqual(recreated.adapters[0].entry, account.entry)
  assert.equal(recreated.adapters[0].managed, false)
  assert.deepEqual(recreated.rules, [rule])
  assert.equal((await subject()).canSend, false)
  await fixture('lark')
  const bots = await api()
  assert.equal(bots.adapters.length, 2)
  assert.ok(!JSON.stringify(bots).includes('fixture-secret'))
  const lark = bots.adapters.find((a) => a.bot === 'lark:cli_fixture')
  assert.equal(lark.status, 'stopped')
  await api({
    ...change(lark),
    values: { chats: ['oc_group'], users: ['ou_member'] },
  })
  const edited = (await api()).adapters.find((a) => a.entry === lark.entry)
  assert.equal(edited.enabled, false)
  assert.deepEqual(edited.access, {
    chats: ['oc_group'],
    users: ['ou_member'],
    writable: false,
  })
  console.log('DSH smoke passed:', home)
} finally {
  await stop()
}
