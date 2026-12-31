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

import { xlsx } from '../src/report-workbook.js'
import { unzipSync, strFromU8 } from 'fflate'
const custom = {
  title: '分布',
  scope: '示例公司',
  date: '2026-01-01',
  columns: ['期间', '在册', '派遣', '派遣占比', '增减'],
  rows: [
    ['一月', 20, 4, '20.00%', null],
    ['二月', 10, 3, '30.00%', -10],
  ],
  kpis: [['日末在册', 10]],
  highlights: [],
  notes: ['示例范围'],
  view: { kind: 'bar', dimensions: 1, focus: 4, caption: '增减' },
}
test('typed Excel rows, safe text and separate sheets', () => {
  const data = unzipSync(
    xlsx([
      custom,
      {
        ...report,
        rows: [
          ['=1+2', 1, 0],
          ['<test>', null, 0],
        ],
      },
    ]),
  )
  const first = strFromU8(data['xl/worksheets/sheet1.xml'])
  assert.match(first, /IFERROR\(D6\/C6,"n\.a\."\)/)
  assert.match(first, /<v>0.2<\/v>/)
  assert.match(first, /autoFilter ref="B5:F7"/)
  assert.match(first, /state="frozen"/)
  const second = strFromU8(data['xl/worksheets/sheet2.xml'])
  assert.match(second, /=1\+2/)
  assert.match(second, /&lt;test&gt;/)
  assert.doesNotMatch(second, /<f>/)
  assert.throws(() => xlsx([]))
})
test('multi-sheet sends are confined to one delivery; consume a result once', () => {
  const second = structuredClone(call),
    reply = structuredClone(result)
  second.data.callId = reply.data.message.toolCallId = 'second'
  reply.data.message.content[0].text = JSON.stringify({
    report: custom,
    tool: 'summary',
  })
  assert.deepEqual(
    latestReport([call, result, second, reply], 12, 2).map((x) => x.report),
    [report, custom],
  )
  assert.equal(latestReport([call, result, result], 12, 2), undefined)
  assert.equal(
    latestReport(
      [call, result, { type: 'user/message', time: 13 }, second, reply],
      12,
      2,
    ),
    undefined,
  )
  assert.equal(latestReport([call, result, second, reply], 12, 7), undefined)
})
test('source-derived views, including negative changes and missing values', async () => {
  for (const kind of ['line', 'table', 'bar', 'composition']) {
    const r = {
      ...custom,
      view: { ...custom.view, kind, focus: kind === 'composition' ? 1 : 4 },
    }
    assert.ok(validReport(r))
    assert.ok((await png(r)).length > 500)
  }
  assert.equal(
    validReport({ ...custom, view: { ...custom.view, focus: 50 } }),
    false,
  )
  assert.equal(
    validReport({ ...custom, view: { ...custom.view, kind: 'composition' } }),
    false,
  )
  assert.equal(validReport({ ...custom, rows: [['A', 'bad', 2, 3, 4]] }), false)
})

test('pivot bars compare all categories on one scale and distinguish zero from missing', () => {
  const pivot = {
    ...custom,
    columns: ['period', 'Company A', 'Company B'],
    rows: [
      ['M1', 10, 20],
      ['M2', null, 0],
    ],
    view: { kind: 'bar', dimensions: 1, focus: 1, caption: 'hires' },
  }
  const plot = svg(pivot).split('>hires</text>')[1]
  assert.match(plot, />Company A</)
  assert.match(plot, />Company B</)
  assert.match(plot, /height="59" rx="2" fill="#08685F"/)
  assert.match(plot, /height="118" rx="2" fill="#BB5725"/)
  assert.match(plot, />—</)
  assert.match(plot, />0</)
})
