import test from 'node:test'
import assert from 'node:assert/strict'
import { validReport, latestReport, svg, png, csv } from '../src/report.js'

const report = {
  title: '年度入离职分析',
  date: '2026-12-28',
  scope: '示例公司',
  kpis: [
    ['入职', 12],
    ['离职', 5],
  ],
  columns: ['月份', '入职', '离职'],
  rows: [
    ['1月', 8, 2],
    ['2月', 4, 3],
    ['合计', 12, 5],
  ],
  highlights: [2],
  chart: [
    ['1月', 8, 2],
    ['2月', 4, 3],
  ],
  series: ['入职', '离职'],
  notes: ['按工作公司统计'],
}
const call = {
  type: 'tool/call',
  time: 13,
  data: { callId: 'id', name: 'mcp__test__summary' },
}
const result = {
  type: 'tool/result',
  time: 14,
  data: {
    message: {
      toolCallId: 'id',
      content: [
        { type: 'text', text: JSON.stringify({ report, tool: 'summary' }) },
      ],
    },
  },
}
test('reports require a real call after delivery and a matching, successful result', () => {
  const get = (...ev) => latestReport(ev, 12)
  assert.deepEqual(get(call, result).report, report)
  assert.equal(get(result), undefined)
  assert.equal(get({ ...call, time: 11 }, result), undefined)
  assert.equal(get(call, { ...result, type: 'assistant/message' }), undefined)
  assert.equal(get(call, result, { time: 15, type: 'user/message' }), undefined)
  assert.equal(
    get(call, {
      ...result,
      data: { message: { ...result.data.message, isError: true } },
    }),
    undefined,
  )
  assert.equal(
    get({ ...call, data: { ...call.data, name: 'mcp__demo__other' } }, result),
    undefined,
  )
  assert.equal(validReport({ ...report, chart: [['a', -1, 2]] }), false)
  assert.equal(validReport({ ...report, rows: [['foo', 2]] }), false)
})
test('render only escaped values as an image or spreadsheet-safe CSV', async () => {
  const hostile = {
    ...report,
    rows: [
      ['=cmd', 1, 2],
      ['<image>', null, 5],
      ['7', 7, 7],
    ],
  }
  assert.match(csv(hostile).toString(), /"'=cmd"/)
  assert.doesNotMatch(svg(hostile, 'Arial'), /<image>/)
  assert.match(svg(hostile, 'Arial'), /—/)
  for (const r of [
    report,
    {
      ...report,
      series: undefined,
      chart: [
        ['劳务派遣', 0],
        ['其他', 0],
      ],
    },
  ]) {
    const data = await png(r)
    assert.equal(data.subarray(1, 4).toString(), 'PNG')
    assert.ok(data.readUInt32BE(16) >= 1300)
  }
})
