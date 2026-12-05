import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import {
  link,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { registerFiles } from '../src/files.js'

async function setup(t) {
  const root = await mkdtemp(join(tmpdir(), 'exim-files-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const tools = new Map()
  const chats = ['qq:1|group:A', 'qq:2|group:A'].map((key, i) => ({
    key,
    active: {
      id: String(i),
      tools: ['exim_file_list', 'exim_file_read', 'exim_file_write'],
    },
  }))
  const files = registerFiles(
    { tools: { register: (tool) => tools.set(tool.name, tool) } },
    root,
    (id) => chats.find((chat) => chat.active.id === id),
  )
  const call = (id, action, args = {}) =>
    tools
      .get('exim_file_' + action)
      .execute(args, { agent: { session: { id } } })
  const dir = join(
    root,
    'files',
    createHash('sha256').update(chats[0].key).digest('hex'),
  )
  return { root, dir, files, chats, call }
}

test('notes follow the chat across bindings, isolate bot accounts and honor revocation', async (t) => {
  const { call, chats } = await setup(t)
  const name = '橘猫名字.md'
  await call('0', 'write', { name, text: '烤红薯' })
  assert.deepEqual(JSON.parse(await call('1', 'list')), [])
  await assert.rejects(call('1', 'read', { name }), /unavailable/)
  await call('1', 'write', { name, text: '南瓜' })
  assert.equal(await call('0', 'read', { name }), '烤红薯')
  assert.deepEqual(JSON.parse(await call('0', 'list')), [{ name, bytes: 9 }])
  chats[0].active.id = 'next'
  await assert.rejects(call('0', 'read', { name }), /permission/)
  assert.equal(await call('next', 'read', { name }), '烤红薯')
  chats[0].active.tools = ['exim_file_read']
  await assert.rejects(
    call('next', 'write', { name, text: '替换' }),
    /permission/,
  )
  await assert.rejects(call('next', 'list'), /permission/)
})

test('a revoked write leaves the previous note intact and cleans up temporary files', async (t) => {
  const { dir, call, chats } = await setup(t)
  const name = 'story.txt'
  await call('0', 'write', { name, text: 'original' })
  const pending = call('0', 'write', { name, text: 'replacement' })
  chats[0].active.tools = ['exim_file_read']
  await assert.rejects(pending, /permission/)
  assert.equal(await call('0', 'read', { name }), 'original')
  assert.deepEqual(await readdir(dir), [name])
})

test('media and notes reject path traversal, unsafe names and oversized writes', async (t) => {
  const { files, chats, call } = await setup(t)
  const key = chats[0].key
  for (const name of [
    '../state.json',
    '/etc/passwd',
    'C:\\file',
    '.env',
    'foo/bar',
    'bad\0name',
    'a\nb',
    '猫'.repeat(61),
  ]) {
    await assert.rejects(files.read(key, name), /filename/)
    await assert.rejects(files.write(key, name, Buffer.from('bad')), /filename/)
  }
  await assert.rejects(call('0', 'write', { name: 'run.js', text: '' }), /Use/)
  await assert.rejects(
    call('0', 'write', { name: 'a.md', text: '猫'.repeat(22000) }),
    /64 KiB/,
  )
  await assert.rejects(
    files.write(key, 'a.png', Buffer.alloc(16 * 1024 * 1024 + 1)),
    /16 MiB/,
  )
  const data = Buffer.from([0, 127, 255])
  await files.write(key, 'a.png', data)
  assert.deepEqual(await files.read(key, 'a.png'), data)
  await assert.rejects(call('0', 'read', { name: 'a.png' }))
})

test('linked files and replaced chat directories cannot expose host data or host paths', async (t) => {
  const { root, dir, call } = await setup(t)
  await call('0', 'list')
  const outside = join(root, 'state.json')
  await writeFile(outside, 'private')
  await symlink(outside, join(dir, 'soft.txt'))
  await link(outside, join(dir, 'hard.txt'))
  assert.deepEqual(JSON.parse(await call('0', 'list')), [])
  for (const name of ['soft.txt', 'hard.txt']) {
    await assert.rejects(
      call('0', 'read', { name }),
      (error) => !error.message.includes(root),
    )
    await assert.rejects(call('0', 'write', { name, text: 'replace' }))
  }
  await rename(dir, dir + '-old')
  await symlink(root, dir)
  await assert.rejects(call('0', 'read', { name: 'state.json' }))
  await assert.rejects(
    call('0', 'write', { name: 'state.json', text: 'replace' }),
  )
  assert.equal(await readFile(outside, 'utf8'), 'private')
})

test('concurrent writes replace atomically and cannot exceed the file count', async (t) => {
  const { dir, call } = await setup(t)
  const name = 'story.txt'
  await Promise.all(
    ['first', 'second'].map((text) => call('0', 'write', { name, text })),
  )
  assert.equal(await call('0', 'read', { name }), 'second')
  assert.deepEqual(await readdir(dir), [name])
  for (let i = 0; i < 254; i++) await writeFile(join(dir, String(i)), '')
  const results = await Promise.allSettled(
    ['a.txt', 'b.txt'].map((name) => call('0', 'write', { name, text: 'new' })),
  )
  assert.equal(
    results.filter((result) => result.status === 'fulfilled').length,
    1,
  )
  assert.match(
    results.find((result) => result.status === 'rejected').reason.message,
    /quota/,
  )
  await call('0', 'write', { name, text: 'updated' })
  assert.equal(await call('0', 'read', { name }), 'updated')
})
