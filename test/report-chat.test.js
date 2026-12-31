import test from 'node:test'
import assert from 'node:assert/strict'
import { preview, progress, reportMessage } from '../src/report-chat.js'
test('safe Lark formatting keeps emphasis and tables but never adds active media or mentions', () => {
  const m = reportMessage(
    '## 重点关注\n- **机箱** 下降\n|月份|比例|\n|---|---:|\n|1月|0%|\n|2月|—|\n![x](file:///tmp/a) <at id="all"/>',
  )
  assert.deepEqual(
    m.children.map((c) => c.type),
    ['p', 'p', 'table', 'p'],
  )
  assert.equal(m.children[1].children[1].type, 'b')
  assert.equal(m.children[2].children.length, 3)
  assert.equal(m.children[3].children[0].type, 'text')
})
test('month matrix preserves zero and missing values, source rows and scope', () => {
  const r = {
    columns: ['一级部门', '2026-01-31', '2026-02-28', '2026-03-31'],
    rows: [
      ['A事业部', null, '0.00%', '2.40%'],
      ['B事业部', '1.00%', '2.00%', null],
      ['办公室', null, null, '88%'],
    ],
    view: { dimensions: 1, caption: '外包占比' },
    notes: [],
  }
  const v = preview(r, '每月各事业部外包占比')
  assert.deepEqual(v.columns, ['月份', 'A', 'B'])
  assert.deepEqual(v.rows[2], ['2026-03', '2.40%', null])
  assert.equal(v.kpis[2][1], '+2.40 个百分点')
  assert.match(v.notes[0], /2 \/ 3/)
  assert.equal(r.rows.length, 3)
})
test('reaction is bound to the original platform event, quoting on missing scope only', async () => {
  const key = 'lark:test|om_123',
    chat = { bot: 'lark:test', key: 'lark:test|group', ref: { id: 'group' } }
  const s = {
    key: chat.key,
    active: { tools: ['exim_send_report'], writable: true, id: 'session' },
    task: { trigger: key, memberTrigger: key, sender: 'a' },
  }
  const m = {
    key,
    via: 'platform',
    chat,
    sender: { self: false, id: 'a' },
    addressed: true,
  }
  const calls = []
  const bot = {
    id: chat.bot,
    createReaction: async (ref, emoji) => calls.push([ref, emoji]),
  }
  const im = {
    history: { get: () => m },
    bot: () => bot,
    send: async (k, t, o) => calls.push(o.quote),
  }
  await progress(im, s, () => true, 'start')
  bot.createReaction = async () => {
    throw Error('no scope')
  }
  await progress(im, s, () => true, 'start')
  await progress(im, s, () => false, 'start')
  m.sender.id = 'b'
  await progress(im, s, () => true, 'start')
  assert.deepEqual(calls, [[{ id: 'om_123', chat: chat.ref }, 'THUMBSUP'], key])
})
test(
  'official Lark card renderer gets GFM and strong elements without escapes',
  { skip: !process.env.EXIM_IM_PACKAGES },
  async () => {
    const root = process.env.EXIM_IM_PACKAGES
    const { transform, normalize } = await import(
      root + '/cordis-plugin-im-core/lib/index.js'
    )
    const { LarkBot } = await import(
      root + '/cordis-plugin-im-adapter-lark/lib/index.js'
    )
    const mode = LarkBot.prototype.createCardMode.call({ config: {} })
    const doc = reportMessage(
      '**结论**\n|月份|比例|\n|---|---:|\n|12月|21.54%|',
    )
    const output = transform(normalize(doc), {
      bot: {},
      target: { chat: { type: 'group', id: 'oc_1' } },
      mode,
    })
    const block = output.msgs[0].elements[0]
    assert.equal(block.tables, 1)
    assert.ok(block.content.includes('**结论**'))
    assert.ok(block.content.includes('| 12月 | 21.54% |'))
    assert.deepEqual(output.report.dropped, [])
  },
)
