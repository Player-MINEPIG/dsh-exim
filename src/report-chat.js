// Only explicitly addressed Lark conversations with the report tool enabled.
export const reportChat = (s) =>
  s.key.startsWith('lark:') &&
  s.active?.writable &&
  s.active.tools?.includes('exim_send_report')

export async function progress(im, s, writable, phase) {
  const task = s.task
  const m = im.history.get(task.memberTrigger)
  const valid = () =>
    s.task === task &&
    !task.denied &&
    reportChat(s) &&
    writable(s.key, task.sender)
  if (
    !valid() ||
    m?.key !== task.trigger ||
    m.via !== 'platform' ||
    !m.addressed ||
    m.sender.self !== false ||
    m.sender.isBot ||
    m.sender.id !== task.sender ||
    m.chat.key !== s.key ||
    !m.key.startsWith(m.chat.bot + '|')
  )
    return
  if (phase === 'start') {
    let timer
    try {
      const bot = im.bot(s.key)
      const id = m.key.slice(m.chat.bot.length + 1)
      if (bot.id === m.chat.bot && id) {
        await Promise.race([
          bot.createReaction({ id, chat: m.chat.ref }, 'THUMBSUP'),
          new Promise((_, reject) => {
            timer = setTimeout(reject, 1500)
          }),
        ])
        return
      }
    } catch {
      // An installation may lack reaction scope. Use a quoted receipt instead.
    } finally {
      clearTimeout(timer)
    }
  }
  if (!valid()) return
  const state =
    Date.now() - (task.lastActivity ?? task.reportStart) > 30000
      ? '最近 30 秒未收到新进度。'
      : '最近 30 秒有新进度。'
  const steps = task.toolsDone
    ? '已完成 ' + task.toolsDone + ' 次工具调用。'
    : ''
  const text =
    phase === 'start'
      ? '已收到，正在处理。'
      : phase === 'waiting'
        ? '这条请求已处理 45 秒。' + steps + state
        : '这条请求已超过 2 分钟，仍未完成。' + steps + state
  const receipt = await im.send(s.key, text, {
    session: s.active.id,
    quote: m.key,
    operationId: 'exim:progress:' + phase + ':' + m.key,
    signal: AbortSignal.timeout(3500),
  })
  if (receipt?.status !== 'confirmed') s.error = '进度回执未确认'
}

// Construct only text and layout nodes. Never turn model links, resources or
// mentions into IM actions. The adapter handles platform-specific escaping.
const node = (type, children = [], attrs = {}) => ({ type, attrs, children })
const literal = (content) => node('text', [], { content })
function inline(line) {
  return line
    .split(/\*\*([^*\n]+)\*\*/)
    .flatMap((v, i) =>
      !v ? [] : [i % 2 ? node('b', [literal(v)]) : literal(v)],
    )
}
const cells = (line) =>
  line?.includes('|')
    ? line
        .replace(/^\||\|$/g, '')
        .split('|')
        .map((x) => x.trim())
    : []
export function reportMessage(text) {
  const lines = text.split(/\r?\n/).map((x) => x.trim())
  const blocks = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (!line) continue
    const header = cells(line),
      sep = cells(lines[i + 1])
    if (
      header.length > 1 &&
      header.length === sep.length &&
      sep.every((c) => /^:?-+:?$/.test(c))
    ) {
      const rows = [header]
      i++
      while (cells(lines[i + 1]).length === header.length)
        rows.push(cells(lines[++i]))
      blocks.push(
        node(
          'table',
          rows.map((row, k) =>
            node(
              'tr',
              row.map((c) => node(k ? 'td' : 'th', inline(c))),
            ),
          ),
        ),
      )
    } else {
      const heading = /^#{1,6}\s+/.test(line)
      const body = inline(
        line.replace(/^#{1,6}\s+/, '').replace(/^[-*]\s+/, '• '),
      )
      blocks.push(node('p', heading ? [node('b', body)] : body))
    }
  }
  return node('message', blocks)
}

export function preview(r, request = '', sheets = 1) {
  const dates = r.columns.slice(1)
  const note =
    sheets > 1 ? '预览第 ' + sheets + ' 张表，共 ' + sheets + ' 张。' : ''
  const units =
    request.includes('事业部') && r.columns[0] === '一级部门'
      ? r.rows.filter((row) => /事业部$/.test(row[0]))
      : []
  const selected = units.length ? units : r.rows
  const names = selected.map((row) => String(row[0]).replace(/事业部$/, ''))
  if (
    r.view?.dimensions === 1 &&
    dates.length >= 3 &&
    dates.every((d) => /^\d{4}-\d\d-\d\d$/.test(d)) &&
    new Set(dates.map((d) => d.slice(0, 7))).size === dates.length &&
    selected.length <= 7 &&
    new Set(names).size === names.length &&
    names.every(Boolean)
  ) {
    const rows = dates.map((d, i) => [
      d.slice(0, 7),
      ...selected.map((row) => row[i + 1]),
    ])
    const last = dates.length
    const pct = (x) => typeof x === 'string' && /^-?\d+(?:\.\d+)?%$/.test(x)
    const scores = selected
      .map((row, i) => ({
        name: names[i],
        val: row[last],
        prior: row[last - 1],
      }))
      .filter((x) => pct(x.val))
    const top = scores.sort((a, b) => parseFloat(b.val) - parseFloat(a.val))[0]
    const change = scores
      .filter((x) => pct(x.prior))
      .map((x) => ({ ...x, delta: parseFloat(x.val) - parseFloat(x.prior) }))
      .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))[0]
    const kpis = [
      ['预览范围', selected.length + (units.length ? ' 个事业部' : ' 个分组')],
    ]
    if (top) kpis.push(['末期最高 · ' + top.name, top.val])
    if (change)
      kpis.push([
        '较上期变化最大 · ' + change.name,
        (change.delta > 0 ? '+' : '') + change.delta.toFixed(2) + ' 个百分点',
      ])
    return {
      ...r,
      title: (units.length ? '各事业部 · ' : '') + (r.view.caption || r.title),
      columns: ['月份', ...names],
      rows,
      kpis,
      highlights: [rows.length - 1],
      view: { kind: 'table' },
      notes: [
        note +
          '预览 ' +
          selected.length +
          ' / ' +
          r.rows.length +
          ' 个' +
          r.columns[0] +
          '，完整数据见附件。破折号表示无数据。',
        ...r.notes.slice(0, 2),
      ],
    }
  }
  const trimmed = r.rows.length > 20 || r.columns.length > 8
  if (!trimmed) return note ? { ...r, notes: [note, ...r.notes] } : r
  const columns = r.columns.slice(0, 8),
    rows = r.rows.slice(0, 20).map((row) => row.slice(0, 8))
  return {
    ...r,
    columns,
    rows,
    view: { kind: 'table' },
    notes: [
      note +
        '预览前 ' +
        rows.length +
        ' 行、前 ' +
        columns.length +
        ' 列，完整表格共 ' +
        r.rows.length +
        ' 行、' +
        r.columns.length +
        ' 列。',
      ...r.notes.slice(0, 2),
    ],
  }
}
