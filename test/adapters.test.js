import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { Router } from '../src/router.js'

// Point this at the profile's node_modules/@deepseek-ai. No network or bot credentials.
const packages = process.env.EXIM_IM_PACKAGES
test(
  'official Feishu decoder routes ordinary context, mentions and restricted commands',
  { skip: !packages },
  async () => {
    const { decodeEvent } = await import(
      join(packages, 'cordis-plugin-im-adapter-lark/lib/index.js')
    )
    const { toText } = await import(
      join(packages, 'cordis-plugin-im-core/lib/index.js')
    )
    const bot = { selfId: 'ou_bot', session: (value) => value }
    const messages = new Map(),
      sent = [],
      delivered = []
    const router = new Router(
      { global: { auto: true }, subjects: {} },
      {
        busy: () => false,
        prepare: async () => ({ id: 'hosted', writable: true }),
        attach: async () => {},
        get: (key) => messages.get(key),
        reply: async (s, m, text) => sent.push(text),
        deliver: async (s, d) => delivered.push(d),
      },
      () => {},
    )
    async function receive(text, mention) {
      const seq = messages.size + 1
      const [event] = await decodeEvent(bot, {
        header: { event_type: 'im.message.receive_v1', event_id: String(seq) },
        event: {
          sender: { sender_id: { open_id: 'ou_member' }, sender_type: 'user' },
          message: {
            message_id: 'om_' + seq,
            chat_id: 'oc_test',
            chat_type: 'group',
            message_type: 'text',
            content: JSON.stringify({
              text: (mention ? '@_user_1 ' : '') + text,
            }),
            mentions: mention
              ? [{ key: '@_user_1', id: { open_id: bot.selfId }, name: 'Bot' }]
              : [],
          },
        },
      })
      const m = event.message
      const row = {
        ...m,
        seq,
        key: 'lark:test|' + m.id,
        chat: { key: 'lark:test|' + m.chat.id },
        addressed: m.mentions.self,
        text: toText(m.content),
      }
      messages.set(row.key, row)
      await router.receive(row, bot.selfId)
    }
    await receive('background detail', false)
    await receive('/stop', true)
    await receive('/help', true)
    await receive('/whoami', true)
    assert.equal(sent[2], '【你的平台发送者 ID】\nou_member')
    await receive('question', true)
    assert.match(sent[0], /无此指令权限/)
    assert.match(sent[1], /群聊指令/)
    assert.equal(delivered.length, 1)
    assert.match(delivered[0].content, /background detail.*question/s)
    assert.doesNotMatch(delivered[0].content, /\/stop/)
  },
)
