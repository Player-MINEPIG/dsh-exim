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
              meta: {
                detail_1: { qqdocurl: 'https://b23.tv/abc?share=private' },
              },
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
  assert.equal(
    enriched.text,
    '分享\nhttps://b23.tv/abc\nhttps://www.bilibili.com/video/BV1GNxz6YE1B',
  )
  assert.equal(withVideoLinks(binding, enriched), enriched)
  assert.equal(message.text, '分享')
})

function qqCard(ark_type, fields, text = '分享') {
  return {
    text,
    content: {
      children: [
        { type: 'p', children: [] },
        {
          type: 'raw',
          attrs: { type: 'ark', platform: 'qq', data: { ark_type, fields } },
        },
      ],
    },
  }
}

test('QQ tuwen carries a usable video argument even if QQ flattened the URL into prose', () => {
  const link = 'https://bili2233.cn/aBC1234'
  const card = qqCard(
    'tuwen',
    { jump_url: link + '?share=x', title: '示例' },
    '标题 ' + link,
  )
  const result = withVideoLinks(binding, card)
  assert.equal(result.text, card.text + '\n【B 站视频卡片】video=' + link)
  assert.equal(withVideoLinks(binding, result), result)
  for (const url of [
    'https://bili2233.cn/x?p=2',
    'https://bili2233.cn.example/a',
    'http://bili2233.cn/x/y',
  ]) {
    const bad = qqCard('tuwen', { jump_url: url })
    assert.equal(withVideoLinks(binding, bad), bad)
  }
})

test('only authorized Bilibili miniapps offer title lookup and a supported preview', () => {
  const search = 'mcp__exim_bili__search'
  const enabled = { active: { tools: [search] } }
  const fields = {
    title: '多行\n标题',
    source: '哔哩哔哩',
    preview: 'https://pic.ugcimg.cn/abcd/1234',
  }
  const card = qqCard('miniapp', fields)
  assert.equal(withVideoLinks(binding, card), card)
  const result = withVideoLinks(enabled, card)
  assert.ok(result.text.includes(search))
  assert.deepEqual(JSON.parse(result.text.slice(result.text.indexOf('{'))), {
    title: '多行 标题',
    preview: fields.preview,
  })
  assert.equal(withVideoLinks(enabled, result), result)
  const other = qqCard('miniapp', { ...fields, source: '其他' })
  assert.equal(withVideoLinks(enabled, other), other)
  const unsafe = qqCard('miniapp', {
    ...fields,
    preview: 'https://pic.ugcimg.cn.evil.example/x',
  })
  assert.ok(!withVideoLinks(enabled, unsafe).text.includes('preview'))
  const direct = qqCard('miniapp', {
    ...fields,
    jump_url: 'https://b23.tv/abc',
  })
  assert.ok(!withVideoLinks(enabled, direct).text.includes(search))
})
