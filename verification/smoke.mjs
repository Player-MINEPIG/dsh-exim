import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import fs from 'node:fs'
import net from 'node:net'
import { join, resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { defaults } from '../src/settings.js'

const root = resolve(import.meta.dirname, '..')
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
fs.writeFileSync(
  join(profile, 'cordis.patch.yml'),
  `
- id: im-feishu
  disabled: true
- id: im-qq
  disabled: false
  config:
    appId: '123'
    secret: fixture
    transport: none
    baseUrl: http://127.0.0.1:${port}/
    tokenUrl: http://127.0.0.1:${port}/token
- id: im
  config:
    sources:
      - {id: test, bot: '*', writable: true, store: all}
- insert:
    - {id: fixture, name: ./fixture.mjs}
`,
)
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
  await start()
  await inject('/status')
  await until(subject)
  assert.equal((await subject()).active, null)
  assert.deepEqual(await fixture('sent'), [])
  const workspace = (await api()).workspaces[0].id
  await api({
    action: 'settings',
    values: {
      workspace,
      provider: 'fixture',
      model: 'test',
      admins: ['admin'],
    },
  })
  await api({ action: 'bind', key })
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
    assert.deepEqual(result.names.sort(), [...defaults.tools].sort())
    assert.deepEqual(result.allowed, [
      true,
      true,
      false,
      true,
      false,
      false,
      false,
    ])
  }
  await verify()
  await stop()
  await start()
  assert.equal((await subject()).history[0].summary, 'edited')
  assert.equal((await api()).retention.maxRecords, 9999)
  await verify()
  await inject('/status', 'admin')
  await until(async () =>
    (await fixture('sent')).some((x) => x.includes('机器人状态')),
  )
  console.log('DSH smoke passed:', home)
} finally {
  await stop()
}
