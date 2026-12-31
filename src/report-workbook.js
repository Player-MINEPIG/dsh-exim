// Standalone DSH encoder. Build OOXML in memory, with no file system,
// external relationships, links, macros or caller-provided formulas.
import { zipSync, strToU8 } from 'fflate'
import { numeric } from './report-view.js'
const root = 'http://schemas.openxmlformats.org/'
const ns = root + 'spreadsheetml/2006/main'
const rel = root + 'officeDocument/2006/relationships'
const mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.'
const xml = (s) =>
  strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' + s)
const esc = (v) =>
  String(v ?? '—')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
const col = (i) => String.fromCharCode(66 + i)
const text = (ref, v, s = 0) =>
  '<c r="' +
  ref +
  '" s="' +
  s +
  '" t="inlineStr"><is><t xml:space="preserve">' +
  esc(v).replace(/_x(?=[\da-f]{4}_)/gi, '_x005F_x') +
  '</t></is></c>'
const relations = (items) =>
  xml(
    '<Relationships xmlns="' +
      root +
      'package/2006/relationships">' +
      items
        .map(
          ([type, target], i) =>
            '<Relationship Id="rId' +
            (i + 1) +
            '" Type="' +
            rel +
            '/' +
            type +
            '" Target="' +
            target +
            '"/>',
        )
        .join('') +
      '</Relationships>',
  )
function styles() {
  const fonts = [
    ['233B50', 10],
    ['233B50', 14, true],
    ['FFFFFF', 10, true],
    ['08685F', 10, true],
    ['426679', 10, false, true],
  ]
  const fills = ['233B50', 'DDF3ED', 'F0F5F7']
  const formats = [
    [0, 0, 0, 'left'],
    [1, 0, 0, 'left', 1],
    [4, 0, 0, 'left'],
    [2, 2, 0, 'center'],
    [0, 0, 3],
    [0, 0, 10],
    [3, 3, 0, 'left'],
    [3, 3, 3],
    [3, 3, 10],
    [0, 0, 0, 'right'],
    [0, 4, 0, 'left'],
    [0, 4, 3],
    [0, 4, 10],
    [0, 4, 0, 'right'],
  ]
  return xml(
    '<styleSheet xmlns="' +
      ns +
      '"><fonts count="' +
      fonts.length +
      '">' +
      fonts
        .map(
          ([rgb, size, b, i]) =>
            '<font>' +
            (b ? '<b/>' : '') +
            (i ? '<i/>' : '') +
            '<sz val="' +
            size +
            '"/><color rgb="FF' +
            rgb +
            '"/><name val="Helvetica Neue"/></font>',
        )
        .join('') +
      '</fonts><fills count="5"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>' +
      fills
        .map(
          (c) =>
            '<fill><patternFill patternType="solid"><fgColor rgb="FF' +
            c +
            '"/><bgColor indexed="64"/></patternFill></fill>',
        )
        .join('') +
      '</fills><borders count="2"><border/><border><bottom style="thin"><color rgb="FF336B87"/></bottom></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="' +
      formats.length +
      '">' +
      formats
        .map(
          ([font, fill, num, align = 'right', border = 0]) =>
            '<xf numFmtId="' +
            num +
            '" fontId="' +
            font +
            '" fillId="' +
            fill +
            '" borderId="' +
            border +
            '" xfId="0" applyAlignment="1" applyFont="1" applyFill="1" applyBorder="1" applyNumberFormat="1"><alignment vertical="center" horizontal="' +
            align +
            '"/></xf>',
        )
        .join('') +
      '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>',
  )
}
const width = (v) =>
  [...String(v)].reduce((n, c) => n + (c.charCodeAt(0) > 127 ? 2.15 : 1.1), 0)
function worksheet(r, name) {
  const count = r.columns.length,
    labels = r.view?.dimensions ?? 1
  const last = col(count - 1)
  const widths = r.columns.map((title, j) =>
    Math.min(
      120,
      Math.ceil(
        Math.max(
          j ? 15 : 35,
          width(title) + 6,
          ...r.rows.map((row) => width(row[j]) + 4),
        ),
      ),
    ),
  )
  const rows = []
  const add = (n, s, h = 14) =>
    rows.push(
      '<row r="' + n + '" ht="' + h + '" customHeight="1">' + s + '</row>',
    )
  add(
    2,
    text('B2', r.title + '    ' + r.scope + '    ' + r.date, 1) +
      r.columns
        .slice(1)
        .map((_, j) => '<c r="' + col(j + 1) + '2" s="1"/>')
        .join(''),
    23,
  )
  add(3, text('B3', name, 2))
  add(5, r.columns.map((v, j) => text(col(j) + '5', v, 3)).join(''), 20)
  const rates = new Map([
    ['派遣占比', ['派遣', '在册']],
    ['外包占比', ['外包', '在册']],
    ['请假率', ['请假', '在册']],
    ['短期离职占比', ['短期离职', '离职人次']],
    ['入职留存率', ['入职留存', '入职人次']],
    ['留存技工占比', ['留存技工', '入职留存']],
  ])
  r.rows.forEach((row, i) => {
    const n = 6 + i
    const marked = r.highlights.includes(i),
      alt = i % 2
    add(
      n,
      row
        .map((v, j) => {
          const ref = col(j) + n
          if (j < labels) return text(ref, v, marked ? 6 : alt ? 10 : 0)
          let value = numeric(v)
          if (!Number.isFinite(value)) return text(ref, v, alt ? 13 : 9)
          const percent = typeof v === 'string'
          let formula = ''
          const pair = rates.get(r.columns[j])
          if (percent && pair) {
            const [a, b] = pair.map((k) => r.columns.indexOf(k))
            if (
              a >= labels &&
              b >= labels &&
              Number.isFinite(row[a]) &&
              row[b] > 0 &&
              Math.abs(value - row[a] / row[b]) < 0.000050001
            ) {
              value = row[a] / row[b]
              formula =
                '<f>IFERROR(' + col(a) + n + '/' + col(b) + n + ',"n.a.")</f>'
            }
          }
          const style = (marked ? 7 : alt ? 11 : 4) + Number(percent)
          return (
            '<c r="' +
            ref +
            '" s="' +
            style +
            '">' +
            formula +
            '<v>' +
            value +
            '</v></c>'
          )
        })
        .join(''),
    )
  })
  r.notes.forEach((note, i) =>
    add(
      7 + r.rows.length + i,
      text('B' + (7 + r.rows.length + i), note, 2),
      17,
    ),
  )
  const freeze = labels + 1
  const bounds = 'B5:' + last + (5 + r.rows.length)
  return xml(
    '<worksheet xmlns="' +
      ns +
      '"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><sheetViews><sheetView showGridLines="0" workbookViewId="0"><pane xSplit="' +
      freeze +
      '" ySplit="5" topLeftCell="' +
      col(labels) +
      '6" activePane="bottomRight" state="frozen"/></sheetView></sheetViews><cols><col min="1" max="1" width="2.7" customWidth="1"/>' +
      widths
        .map(
          (w, j) =>
            '<col min="' +
            (j + 2) +
            '" max="' +
            (j + 2) +
            '" width="' +
            w +
            '" customWidth="1"/>',
        )
        .join('') +
      '</cols><sheetData>' +
      rows.join('') +
      '</sheetData>' +
      (r.highlights.length ? '' : '<autoFilter ref="' + bounds + '"/>') +
      '<pageMargins left="0.25" right="0.25" top="0.25" bottom="0.25" header="0.1" footer="0.1"/><pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0"/></worksheet>',
  )
}
export function xlsx(reports) {
  if (!reports.length || reports.length > 6) throw Error('Expected 1–6 reports')
  const files = {
    '_rels/.rels': relations([['officeDocument', 'xl/workbook.xml']]),
    'xl/styles.xml': styles(),
  }
  const overrides = [
    ['workbook', 'sheet.main'],
    ['styles', 'styles'],
  ]
  const links = [],
    names = [],
    tabs = []
  reports.forEach((r, i) => {
    const id = i + 1
    const name =
      id +
      ' ' +
      [...r.title]
        .filter((c) => !"[]:/?*\\'".includes(c))
        .join('')
        .slice(0, 25)
        .trim()
        .replace(/[\uD800-\uDBFF]$/, '')
    const part = 'worksheets/sheet' + id
    files['xl/' + part + '.xml'] = worksheet(r, name)
    links.push(['worksheet', part + '.xml'])
    overrides.push([part, 'worksheet'])
    tabs.push(
      '<sheet name="' +
        esc(name) +
        '" sheetId="' +
        id +
        '" r:id="rId' +
        id +
        '"/>',
    )
    names.push(
      '<definedName name="_xlnm.Print_Titles" localSheetId="' +
        i +
        '">&apos;' +
        esc(name) +
        '&apos;!$1:$5</definedName>',
    )
  })
  files['xl/_rels/workbook.xml.rels'] = relations([
    ...links,
    ['styles', 'styles.xml'],
  ])
  files['xl/workbook.xml'] = xml(
    '<workbook xmlns="' +
      ns +
      '" xmlns:r="' +
      rel +
      '"><sheets>' +
      tabs.join('') +
      '</sheets><definedNames>' +
      names.join('') +
      '</definedNames><calcPr calcMode="autoNoTable" iterate="1" iterateCount="100" iterateDelta="0.001" fullCalcOnLoad="1"/></workbook>',
  )
  files['[Content_Types].xml'] = xml(
    '<Types xmlns="' +
      root +
      'package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
      overrides
        .map(
          ([path, type]) =>
            '<Override PartName="/xl/' +
            path +
            '.xml" ContentType="' +
            mime +
            type +
            '+xml"/>',
        )
        .join('') +
      '</Types>',
  )
  return Buffer.from(zipSync(files, { level: 5 }))
}
