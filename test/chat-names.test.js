import test from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import { chatNames } from '../src/chat-names.js'

test('chat titles use retained names and only use sender names in direct chats', () => {
  const ref = { id: 'chat', type: 'group', name: '  群名  ' }
  const messages = [
    { sender: { id: 'peer', name: '小林' } },
    { sender: { id: 'peer' } },
    { sender: { self: true, name: '机器人' } },
  ]
  const info = chatNames({
    chat: () => ({ bot: 'qq:1', ref }),
    history: {
      latest: () => ({ seq: messages.length }),
      before: (_, seq, limit, keep) => messages.filter(keep).slice(-limit),
    },
  })
  assert.equal(info('chat', true).name, '群名')
  delete ref.name
  assert.equal(info('chat', true).name, '')
  ref.type = 'direct'
  assert.equal(info('chat', true).name, '小林')
  messages.push({ sender: { id: 'peer', name: '新昵称' } })
  assert.equal(info('chat', true).name, '新昵称')
})

test('Feishu lookups respect admission, share pending requests and tolerate denied access', async () => {
  const calls = []
  const info = chatNames({
    chat: (key) => ({ bot: 'lark:1', ref: { id: key, type: 'group' } }),
    bot: () => ({
      api: {
        async getChat(id) {
          calls.push(id)
          if (id === 'denied') throw Error('permission denied')
          return { name: '项目群' }
        },
      },
    }),
  })
  info('excluded', false)
  info('allowed', true)
  info('allowed', true)
  info('denied', true)
  await setImmediate()
  assert.equal(info('allowed', true).name, '项目群')
  assert.equal(info('denied', true).name, '')
  assert.deepEqual(calls, ['allowed', 'denied'])
})

test('Feishu direct chats match the sender by open ID', async () => {
  const info = chatNames({
    chat: () => ({ bot: 'lark:1', ref: { id: 'dm', type: 'direct' } }),
    history: {
      latest: () => ({ seq: 1 }),
      before: () => [{ sender: { id: 'peer' } }],
    },
    bot: () => ({
      api: {
        getChatMembers: async () => ({
          items: [
            { member_id: 'bot', name: '机器人' },
            { member_id: 'peer', name: '小林' },
          ],
        }),
      },
    }),
  })
  info('dm', true)
  await setImmediate()
  assert.equal(info('dm', true).name, '小林')
})
