import test from 'node:test'
import assert from 'node:assert/strict'
import { biliTools, withVideoLinks } from '../src/bili.js'
import { availableTools, checkSettings } from '../src/catalog.js'
import { defaults } from '../src/settings.js'

const binding = { active: { tools: [biliTools[0]] } }

test('only installed read tools can be granted and neither is a default', async () => {
  const ctx = { tools: { get: (name) => name === biliTools[0] } }
  const save = (name) =>
    checkSettings(ctx, { global: {}, subjects: {} }, 'global', null, {
      tools: [name],
    })
  for (const name of biliTools) {
    assert.ok(!defaults.tools.includes(name))
    assert.ok(!availableTools({}).includes(name))
  }
  await save(biliTools[0])
  await assert.rejects(save(biliTools[1]))
  await assert.rejects(save('mcp__exim_bili__bili_comment'))
})

test('authorized QQ and Lark shares expose only supported video links', () => {
  const message = {
    text: '分享',
    content: {
      children: [
        {
          type: 'raw',
          attrs: {
            type: 'ark',
            data: JSON.stringify({
              meta: { detail_1: { qqdocurl: 'https://b23.tv/abc?share=private' } },
            }),
          },
        },
        ...[
          'https://b23.tv/abc',
          'https://www.bilibili.com/video/BV1GNxz6YE1B/?p=1#frag',
          'https://www.bilibili.com/video/BV1GNxz6YE1C/?p=2',
          'https://b23.tv.evil.com/x',
          'https://b23.tv/@other',
        ].map((href) => ({ type: 'a', attrs: { href } })),
      ],
    },
  }
  assert.equal(withVideoLinks({ active: { tools: [] } }, message), message)
  const enriched = withVideoLinks(binding, message)
  assert.equal(enriched.text, '分享\nhttps://b23.tv/abc\nhttps://www.bilibili.com/video/BV1GNxz6YE1B')
  assert.equal(withVideoLinks(binding, enriched), enriched)
  assert.equal(message.text, '分享')
})
