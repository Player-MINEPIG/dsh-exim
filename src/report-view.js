// The source chooses only column indexes and an enumerated layout. All plotted
// points are reconstructed from the same rows as the spreadsheet.
const pct = (v) =>
  typeof v === 'string' && /^-?\d{1,13}(?:\.\d{1,6})?%$/.test(v)
export const numeric = (v) => (pct(v) ? Number(v.slice(0, -1)) / 100 : v)
export function validView(r) {
  const v = r.view
  const n = r.columns.length
  return (
    !!v &&
    ['bar', 'line', 'composition', 'table'].includes(v.kind) &&
    Number.isInteger(v.dimensions) &&
    v.dimensions >= 1 &&
    v.dimensions < n &&
    Number.isInteger(v.focus) &&
    v.focus >= v.dimensions &&
    v.focus < n &&
    typeof v.caption === 'string' &&
    v.caption.length <= 50 &&
    !/[\p{Cc}\p{Cf}]/u.test(v.caption) &&
    r.rows.every((row) =>
      row
        .slice(v.dimensions)
        .every((x) => x === null || typeof x === 'number' || pct(x)),
    ) &&
    (v.kind !== 'composition' ||
      (r.rows.length <= 6 &&
        r.rows.every(
          (row) => Number.isFinite(row[v.focus]) && row[v.focus] >= 0,
        )))
  )
}
export function drawView(r, { left, width, rect, text, out, colors }) {
  const { kind, dimensions, focus, caption } = r.view
  if (kind === 'table') return
  const data = r.rows
  const label = (row) => row.slice(0, dimensions).join(' / ')
  const percent =
    data.some((row) => pct(row[focus])) ||
    (caption !== r.columns[focus] &&
      data.some((row) => row.slice(dimensions).some(pct)))
  const value = (row) => numeric(row[focus])
  const values = data.map(value).filter((x) => x !== null)
  const low = Math.min(0, ...values),
    high = Math.max(0, ...values)
  const range = high - low || 1
  const right = left + width
  const ink = '#17475D'
  // A pivot uses the measure as its caption and category names as headers.
  const pivot =
    caption !== r.columns[focus] && r.columns.length > dimensions + 1
  if (pivot && (kind === 'bar' || kind === 'line')) {
    const count = r.columns.length - dimensions
    if (count > (kind === 'bar' ? colors.length : 3))
      throw Error('对比系列过多，请分图或使用 Excel')
    if (kind === 'bar') {
      const rows = data.slice(0, 6)
      const points = rows
        .flatMap((row) => row.slice(dimensions).map(numeric))
        .filter(Number.isFinite)
      const min = Math.min(0, ...points),
        max = Math.max(0, ...points)
      const scale = 118 / (max - min || 1)
      const baseline = 383 + min * scale
      const span = (width - 145) / rows.length
      const step = (span * 0.8) / count
      const slot = (width - 310) / count
      text(
        left,
        245,
        caption + (data.length > 6 ? '（前6组）' : ''),
        19,
        ink,
        'start',
        true,
        295,
      )
      for (const tick of new Set([min, 0, max])) {
        const y = baseline - tick * scale
        rect(left + 132, y, width - 132, 1, '#CDDADE')
        if (!tick || Math.abs(tick * scale) > 17)
          text(
            left + 122,
            y + 6,
            rows.some((row) => row.slice(dimensions).some(pct))
              ? (tick * 100).toFixed(2) + '%'
              : tick,
            16,
            ink,
            'end',
            false,
            120,
          )
      }
      rows.forEach((row, i) => {
        const center = left + 145 + (i + 0.5) * span
        text(center, 419, label(row), 16, ink, 'middle', false, span - 8)
        row.slice(dimensions).forEach((cell, j) => {
          const v = numeric(cell)
          if (!i) {
            const x = left + 310 + slot * j
            rect(x, 229, 16, 16, colors[j], 2)
            text(
              x + 23,
              245,
              r.columns[dimensions + j],
              18,
              colors[j],
              'start',
              true,
              slot - 30,
            )
          }
          const x = center + (j - count / 2 + 0.5) * step
          const bar = Math.min(step * 0.84, 58)
          if (v)
            rect(
              x - bar / 2,
              baseline - Math.max(v, 0) * scale,
              bar,
              Math.abs(v) * scale,
              colors[j],
              2,
            )
          else
            text(
              x,
              baseline - 4,
              v === null ? '—' : '0',
              14,
              colors[j],
              'middle',
            )
        })
      })
      return
    }
  }
  if (
    !values.length &&
    !(
      pivot &&
      kind === 'line' &&
      data.some((row) => row.slice(dimensions).some((v) => v !== null))
    )
  ) {
    text(left, 312, caption + '缺少有效数据', 22)
    return
  }
  if (kind === 'composition') {
    const sum = values.reduce((a, b) => a + b, 0)
    const span = width / data.length
    let x = left
    text(left, 246, caption + '构成', 19, ink, 'start', true)
    data.forEach((row, i) => {
      const w = sum ? (value(row) * width) / sum : 0
      const color = [...colors, '#765190', '#427C92'][i]
      if (w) rect(x, 265, w, 36, color)
      x += w
      const at = left + span * i
      rect(at, 324, 15, 15, color)
      text(at + 23, 338, label(row), 18, ink, 'start', false, span - 30)
      text(
        at,
        383,
        value(row) +
          '   ' +
          (sum ? ((value(row) * 100) / sum).toFixed(2) + '%' : '—'),
        23,
        ink,
        'start',
        true,
        span - 8,
      )
    })
    return
  }
  if (kind === 'bar') {
    const rows = data.slice(0, 6)
    const scale = (width * 0.58) / range
    const zero = left + width * 0.3 - low * scale
    text(
      left,
      243,
      caption + (data.length > 6 ? '（按表序展示前6组）' : ''),
      19,
      ink,
      'start',
      true,
    )
    rect(zero, 254, 1, 166, '#ADBDC4')
    rows.forEach((row, i) => {
      const y = 253 + ((i + 0.5) * 166) / rows.length
      const v = value(row)
      text(left, y + 6, label(row), 17, ink, 'start', false, width * 0.29)
      if (v)
        rect(
          zero + Math.min(0, v) * scale,
          y - 7,
          Math.abs(v) * scale,
          14,
          v < 0 ? colors[1] : colors[0],
          2,
        )
      text(right, y + 6, row[focus], 18, ink, 'end', true, width * 0.115)
    })
    return
  }
  const series = [focus]
  for (let i = dimensions; i < r.columns.length && series.length < 3; i++)
    if (
      i !== focus &&
      data.some((row) => row[i] !== null) &&
      data.some((row) => pct(row[i])) === percent
    )
      series.push(i)
  const points = data
    .flatMap((row) => series.map((i) => numeric(row[i])))
    .filter((x) => x !== null)
  const min = Math.min(0, ...points),
    max = Math.max(0, ...points)
  const y = (v) => 389 - ((v - min) * 116) / (max - min || 1)
  const x = (i) =>
    left + 155 + ((width - 240) * i) / Math.max(1, data.length - 1)
  const tick = (v) => (percent ? (v * 100).toFixed(2) + '%' : v)
  for (const v of new Set([max, 0, min])) {
    rect(left + 140, y(v), width - 198, 1, '#CDDADE')
    if (!v || Math.abs(y(v) - y(0)) >= 16)
      text(left + 122, y(v) + 6, tick(v), 16, ink, 'end')
  }
  const stride = Math.ceil(data.length / 6)
  series.forEach((col, j) => {
    const color = colors[j]
    const offset = left + (j * width) / 3
    rect(offset, 230, 17, 17, color, 2)
    text(
      offset + 25,
      246,
      r.columns[col],
      18,
      color,
      'start',
      true,
      width / 3 - 38,
    )
    let prior
    data.forEach((row, i) => {
      const v = numeric(row[col])
      if (
        !j &&
        (i % stride === 0 || i === data.length - 1) &&
        (i === data.length - 1 || data.length - 1 - i >= stride)
      )
        text(x(i), 420, label(row), 16, ink, 'middle', false, 148)
      if (v === null) {
        prior = null
        return
      }
      if (prior)
        out.push(
          '<line x1="' +
            prior[0] +
            '" y1="' +
            prior[1] +
            '" x2="' +
            x(i) +
            '" y2="' +
            y(v) +
            '" stroke="' +
            color +
            '" stroke-width="3"/>',
        )
      rect(x(i) - 4, y(v) - 4, 8, 8, color, 4)
      prior = [x(i), y(v)]
    })
  })
}
