import test from 'node:test'
import assert from 'node:assert/strict'
import {
  boundChat,
  guardPublications,
  readMediaFile,
  setChat,
  workspacePath,
} from '../src/im-compat.js'

test('workspace directory is always taken from the selected workspace', () => {
  assert.equal(workspacePath({}, { path: '/old' }), '/old')
  const space = { defaultEnvironmentId: 'e1', path: '/stale' }
  const environments = { mainDirectory: (id) => '/main/' + id }
  assert.equal(workspacePath({ environments }, space), '/main/e1')
  assert.throws(() => workspacePath({}, space))
})

test('both IM versions detach cleanly and never accept multiple chats', () => {
  assert.throws(() => boundChat({ bindings: [{ chat: 'a' }, { chat: 'b' }] }))
  for (const modern of [false, true]) {
    let record
    const sessions = modern
      ? {
          setChat: (_, chat) => {
            record = { chat }
          },
        }
      : {
          bind: (_, bindings) => {
            record = { bindings }
          },
        }
    setChat(sessions, 's', 'chat', true)
    assert.equal(boundChat(record), 'chat')
    if (!modern) assert.equal(record.bindings[0].writable, true)
    setChat(sessions, 's')
    assert.equal(boundChat(record), undefined)
  }
})

test('IM 0.4 publication denials return a failed result even on a policy exception', async () => {
  for (const modern of [false, true]) {
    let guard
    const ctx = {
      im: { sessions: modern ? { setChat() {} } : {} },
      on(name, fn) {
        assert.equal(name, modern ? 'im/publish' : 'im/before-send')
        guard = fn
      },
    }
    guardPublications(ctx, (out) => {
      if (out.bad) throw Error('state error')
      if (out.deny) return 'denied'
    })
    let sends = 0
    const next = () => {
      sends++
      return { status: 'confirmed' }
    }
    for (const out of [{ bad: true }, { deny: true }]) {
      const response = await guard(out, next)
      if (modern) {
        assert.equal(response.status, 'failed')
        assert.equal(response.dropped, true)
      } else assert.ok(out.drop)
    }
    assert.equal(sends, 0)
    assert.equal((await guard({}, next)).status, 'confirmed')
    assert.equal(sends, 1)
  }
})

test('IM 0.4 checks the exact same-chat media owner before fetching and verifies the result', async () => {
  let downloads = 0
  let owner
  const ref = { chat: 'group', message: 'msg' }
  const im = {
    sessions: { setChat() {} },
    history: { after: () => [owner] },
    media: {
      readFile: () => {
        downloads++
        return { ref }
      },
    },
  }
  const read = (allow = () => true) =>
    readMediaFile(im, 'group', '#2.1', undefined, allow)
  await assert.rejects(read())
  owner = { chat: { key: 'parent' }, key: 'msg', seq: 2 }
  await assert.rejects(read())
  owner.chat.key = 'group'
  await assert.rejects(read(() => false))
  owner.seq++
  await assert.rejects(read())
  assert.equal(downloads, 0)
  owner.seq--
  assert.equal((await read()).ref, ref)
  ref.message = 'other'
  await assert.rejects(read())
  assert.equal(downloads, 2)
})
