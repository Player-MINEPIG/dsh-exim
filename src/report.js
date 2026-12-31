import { validView, drawView } from './report-view.js'
import { memberAllows } from './member-access.js'
import { managedTool } from './mcp.js'

const scalar = (v) =>
  v === null ||
  (Number.isFinite(v) && Math.abs(v) < 1e12) ||
  (typeof v === 'string' && v.length <= 160 && !/[\p{Cc}\p{Cf}]/u.test(v))
const list = (x, min, max) =>
  Array.isArray(x) && x.length >= min && x.length <= max
const tuple = (r, n) => list(r, n, n) && r.every(scalar)
export function validReport(r) {
  return (
    !!r &&
    [r.title, r.scope, r.date].every(
      (x) => typeof x === 'string' && x && scalar(x),
    ) &&
    /^\d{4}-\d{2}-\d{2}$/.test(r.date) &&
    list(r.columns, 2, 16) &&
    r.columns.every(scalar) &&
    list(r.rows, 1, 500) &&
    r.rows.every((row) => tuple(row, r.columns.length)) &&
    list(r.kpis, 1, 4) &&
    r.kpis.every((x) => tuple(x, 2)) &&
    list(r.notes, 0, 10) &&
    r.notes.every((x) => typeof x === 'string' && scalar(x)) &&
    list(r.highlights, 0, r.rows.length) &&
    r.highlights.every(
      (x) => Number.isInteger(x) && x >= 0 && x < r.rows.length,
    ) &&
    (r.view !== undefined
      ? validView(r)
      : (!r.series || tuple(r.series, 2)) &&
        list(r.chart, 1, 12) &&
        r.chart.every(
          (x) =>
            tuple(x, r.series ? 3 : 2) &&
            x.slice(1).every((v) => Number.isSafeInteger(v) && v >= 0),
        ))
  )
}

// Use only a successful tool result following this delivery. Never read an
// assistant message, a pasted payload, a file path or a different session.
export function latestReport(events, since, count = 1) {
  if (!Number.isSafeInteger(since)) return
  const calls = new Map()
  let recent
  const batch = []
  if (!Number.isInteger(count) || count < 1 || count > 6) return
  for (const e of events) {
    if (!(e.time >= since)) continue
    if (e.type === 'user/message') {
      recent = undefined
      calls.clear()
      batch.length = 0
    }
    if (
      e.type === 'tool/call' &&
      e.data.callId &&
      e.data.name?.startsWith('mcp__')
    ) {
      calls.set(e.data.callId, e.data.name)
      recent = undefined
    }
    if (e.type !== 'tool/result') continue
    const m = e.data.message
    const tool = calls.get(m?.toolCallId)
    if (
      !tool ||
      m.isError ||
      m.content?.length !== 1 ||
      m.content[0].type !== 'text'
    )
      continue
    calls.delete(m.toolCallId)
    try {
      const result = JSON.parse(m.content[0].text)
      if (
        result.tool &&
        tool.endsWith('__' + result.tool) &&
        validReport(result.report)
      ) {
        recent = { tool, report: result.report }
        batch.push(recent)
      }
    } catch {
      /* Other MCP tools and truncated outputs carry no report. */
    }
  }
  if (!recent || batch.length < count) return
  return count === 1 ? recent : batch.slice(-count)
}

export async function currentReport(ctx, chat, check, count = 1) {
  const logs = ctx.sessionPersistence
  const task = chat.task
  const id = chat.active.id
  await logs.flush()
  const handle = await logs.open(id, 'read')
  let data
  try {
    data = latestReport((await handle.read(0)).events, task.reportStart, count)
  } finally {
    await handle.close()
  }
  if (!data)
    throw Error('请先在本次请求中单独调用提供报表的 MCP 工具，再发送报表')
  const entries = count === 1 ? [data] : data
  const verify = () => {
    check()
    if (
      chat.task !== task ||
      !memberAllows(ctx.im, chat, 'exim_send_report') ||
      entries.some(
        (data) =>
          !memberAllows(ctx.im, chat, data.tool) ||
          !managedTool(ctx, data.tool, ctx.tools.get(data.tool)),
      )
    )
      throw Error('Report access unavailable')
  }
  verify()
  return {
    report: entries.at(-1).report,
    reports: entries.map((e) => e.report),
    verify,
  }
}

const cell = (value) => String(value ?? '—')
const escape = (v) =>
  cell(v)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
const em = (v) =>
  [...cell(v)].reduce((a, c) => a + (c.charCodeAt(0) < 128 ? 0.61 : 1), 0)
const colors = ['#08685F', '#BB5725', '#415A89', '#81756B']
export function csv(report) {
  const quote = (v) => {
    let s = cell(v)
    if (typeof v === 'string' && /^[\s\uFEFF]*[+=@-]/u.test(s)) s = "'" + s
    return '"' + s.replaceAll('"', '""') + '"'
  }
  const r = report
  return Buffer.from(
    '\uFEFF' +
      [
        [r.title, r.scope, r.date],
        r.columns,
        ...r.rows,
        ...r.notes.map((x) => [x]),
      ]
        .map((row) => row.map(quote).join(','))
        .join('\r\n') +
      '\r\n',
  )
}

export function svg(r, font) {
  const n = r.columns.length
  const left = 52
  const widths = r.columns.map((col, i) =>
    Math.ceil(
      Math.max(
        i === 0 ? 160 : 80,
        ...[col, ...r.rows.map((row) => row[i])].map((x) => em(x) * 20 + 28),
      ),
    ),
  )
  const w = Math.max(1370, widths.reduce((a, b) => a + b) + left * 2)
  const offset = r.view?.kind === 'table' ? 200 : 0
  const h = 524 - offset + 38 * r.rows.length + 34 * r.notes.length
  if (w > 3800 || h > 7500 || w * h > 14000000)
    throw Error('报表过大，请缩小范围或使用 Excel')
  const extra = (w - left * 2 - widths.reduce((a, b) => a + b)) / n
  const width = w - 2 * left
  const out = [
    '<svg xmlns="http://www.w3.org/2000/svg" width="' +
      w +
      '" height="' +
      h +
      '"><rect width="100%" height="100%" fill="#fff"/>',
  ]
  const rect = (x, y, b, a, fill, rx = 0) =>
    out.push(
      '<rect x="' +
        x +
        '" y="' +
        y +
        '" width="' +
        b +
        '" height="' +
        a +
        '" rx="' +
        rx +
        '" fill="' +
        fill +
        '"/>',
    )
  const text = (
    x,
    y,
    v,
    size = 19,
    fill = '#142E40',
    anchor = 'start',
    bold = false,
    max = w,
  ) => {
    const f = Math.min(size, max / Math.max(em(v), 1))
    if (f < 12) throw Error('内容太长，请缩小范围或使用 Excel')
    out.push(
      '<text font-family="' +
        font +
        '" font-size="' +
        f +
        '" font-weight="' +
        (bold ? 700 : 400) +
        '" x="' +
        x +
        '" y="' +
        y +
        '" text-anchor="' +
        anchor +
        '" fill="' +
        fill +
        '">' +
        escape(v) +
        '</text>',
    )
  }
  rect(0, 0, w, 91, '#103347')
  text(left, 58, r.title, 36, 'white', 'start', true, width * 0.47)
  text(
    w - left,
    57,
    r.scope + '   /   ' + r.date,
    23,
    '#D5F5F0',
    'end',
    false,
    width * 0.51,
  )
  const block = width / r.kpis.length
  r.kpis.forEach(([k, v], i) => {
    const x = left + block * i
    rect(
      x,
      111,
      block - 12,
      100,
      i === r.kpis.length - 1 ? '#DDF3ED' : '#F0F5F7',
      8,
    )
    text(x + 20, 144, k, 19, '#45606B', 'start', false, block - 46)
    text(
      x + 20,
      191,
      v,
      36,
      i === r.kpis.length - 1 ? '#095F58' : '#103347',
      'start',
      true,
      block - 46,
    )
  })
  const peak = r.view ? 0 : Math.max(1, ...r.chart.flatMap((a) => a.slice(1)))
  if (r.view) drawView(r, { left, width, rect, text, out, colors })
  else if (r.series) {
    const step = width / r.chart.length
    const bw = Math.min(step * 0.37, 54)
    r.series.forEach((s, i) => {
      rect(left + 170 * i, 230, 20, 20, colors[i], 3)
      text(left + 30 + i * 170, 248, s, 18, colors[i], 'start', true, 130)
    })
    rect(left, 393, width, 1, '#ADBDC4')
    r.chart.forEach(([label, ...values], i) => {
      const center = left + (i + 0.5) * step
      values.forEach((v, j) => {
        const height = (v / peak) * 106
        const x = center + (j - 0.5) * (bw + 4)
        rect(x - bw / 2, 393 - height, bw, height, colors[j], 2)
        text(x, 383 - height, v, 16, colors[j], 'middle', true, bw)
      })
      text(center, 420, label, 18, '#405865', 'middle', false, step - 6)
    })
  } else {
    const sum = r.chart.reduce((a, b) => a + b[1], 0)
    let x = left
    const span = width / r.chart.length
    r.chart.forEach(([label, v], i) => {
      const bar = sum ? (v / sum) * width : 0
      const c = colors[i % 4],
        p = left + i * span
      if (bar) rect(x, 253, bar, 42, c)
      x += bar
      rect(p, 326, 16, 16, c, 3)
      text(p + 25, 342, label, 20, c, 'start', true, span - 30)
      text(
        p,
        386,
        v + '   ' + (sum ? ((v * 100) / sum).toFixed(2) + '%' : '—'),
        24,
        '#183B4E',
        'start',
        true,
        span - 14,
      )
    })
  }
  ;[r.columns, ...r.rows].forEach((row, i) => {
    const y = 442 - offset + i * 38
    const total = r.highlights.includes(i - 1)
    rect(
      left,
      y,
      width,
      38,
      !i ? '#17475D' : total ? '#D9EFE9' : i % 2 ? '#F1F5F7' : 'white',
    )
    let x = left
    row.forEach((v, j) => {
      const b = widths[j] + extra
      text(
        j ? x + b - 12 : x + 12,
        y + 26,
        v,
        !i ? 17 : 19,
        !i ? 'white' : total ? '#075B54' : '#193C4C',
        j ? 'end' : 'start',
        !i || total,
        b - 21,
      )
      x += b
    })
  })
  r.notes.forEach((s, i) =>
    text(
      left,
      518 - offset + r.rows.length * 38 + i * 34,
      s,
      18,
      '#455F6A',
      'start',
      false,
      width,
    ),
  )
  return out.join('') + '</svg>'
}

export async function png(report) {
  const { Resvg } = await import('@resvg/resvg-js')
  const font =
    process.platform === 'win32'
      ? 'Microsoft YaHei'
      : process.platform === 'darwin'
        ? 'PingFang SC'
        : 'Noto Sans CJK SC'
  return Buffer.from(
    new Resvg(svg(report, font), { font: { defaultFontFamily: font } })
      .render()
      .asPng(),
  )
}
