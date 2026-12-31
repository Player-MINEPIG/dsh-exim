import { preview, reportChat } from './report-chat.js'
import { reportReceipt } from './report-archive.js'
import { xlsx } from './report-workbook.js'
import { currentReport, png as reportPng, csv } from './report.js'
import { readMediaFile } from './im-compat.js'
import { createHash, randomUUID } from 'node:crypto'
import { attachments, restrictedDownloads } from './attachments.js'
import { magpieImage } from './magpie-image.js'
import { allowed } from './settings.js'

const shown = new WeakMap()
const maxImage = 10 * 1024 * 1024
export const maxReferences = 4
const mediaId = /^#?([1-9]\d{0,14})(?:\.([1-9]\d{0,3}))?$/
const generatedName =
  /^image-[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\.(?:png|jpeg|webp|gif)$/
const png = Buffer.from('89504e470d0a1a0a', 'hex')

function imageFormat(data) {
  if (data.subarray(0, 8).equals(png)) return 'png'
  if (data[0] === 255 && data[1] === 216 && data[2] === 255) return 'jpeg'
  const head = data.toString('latin1', 0, 12)
  if (/^GIF8[79]a/.test(head)) return 'gif'
  if (head.startsWith('RIFF') && head.endsWith('WEBP')) return 'webp'
}

function decodeImage(encoded) {
  if (
    typeof encoded !== 'string' ||
    encoded.length > 4 * Math.ceil(maxImage / 3)
  )
    throw Error('Invalid image response. Do not retry automatically.')
  const bytes = Buffer.from(encoded, 'base64')
  const format = imageFormat(bytes)
  if (
    !format ||
    bytes.length > maxImage ||
    bytes.toString('base64') !== encoded
  )
    throw Error('Invalid image response. Do not retry automatically.')
  return { bytes, format }
}

function attachment(name, bytes) {
  const format = imageFormat(bytes)
  const mime = format ? 'image/' + format : 'application/octet-stream'
  const src = 'data:' + mime + ';base64,' + bytes.toString('base64')
  const media = format
    ? { type: 'img', attrs: { src, alt: name }, children: [] }
    : { type: 'file', attrs: { src, name, size: bytes.length }, children: [] }
  return { type: 'message', attrs: {}, children: [media] }
}

export function registerMedia(
  ctx,
  files,
  subject,
  writable,
  config,
  options = {},
) {
  // Keep IDs chat-local. Never let an Agent supply a URL, path or data URI.
  async function resolveReferences(ids, chat, check, signal) {
    if (ids === undefined) return { check }
    if (
      !Array.isArray(ids) ||
      !ids.length ||
      ids.length > maxReferences ||
      ids.some(
        (id) =>
          typeof id !== 'string' ||
          (!mediaId.test(id) && !generatedName.test(id)),
      )
    )
      throw Error(
        'Invalid references. Expected 1–4 chat image IDs or generated filenames',
      )
    const owners = []
    const im = ctx.im
    const needsIM = ids.some((id) => mediaId.test(id))
    function verify() {
      check()
      const task = chat.task
      const sender = task.sender ?? task.attachmentSender
      if (!sender || task.auto || options.blocked(chat, sender))
        throw Error('Reference images require a member request')
      if (!needsIM) return
      if (
        !chat.active.tools.includes('im_read_image') ||
        !restrictedDownloads(im.config.media)
      )
        throw Error(
          'Chat references require image access and restricted IM media sources',
        )
      for (const owner of owners) {
        const message = im.history.get(owner.key)
        if (
          !message ||
          message.sender.id !== owner.sender.id ||
          message.chat.key !== chat.key ||
          message.seq !== owner.seq ||
          message.sender.self ||
          !options.accepts(message) ||
          options.blocked(chat, message.sender.id)
        )
          throw Error('Chat image permission denied')
      }
    }
    const references = []
    let total = 0
    for (const id of ids) {
      verify()
      const match = mediaId.exec(id)
      let bytes
      if (match) {
        let owner
        const index = Number(match[2] ?? 1)
        const item = await readMediaFile(
          im,
          chat.key,
          id,
          signal,
          (message) => {
            if (
              message.chat.key !== chat.key ||
              message.seq !== Number(match[1]) ||
              !attachments(message, [], true).some(
                (item) => item.index === index,
              )
            )
              return false
            owner = message
            owners.push(owner)
            verify()
            return true
          },
        ).catch(() => {
          signal?.throwIfAborted()
          throw Error('Chat image unavailable. Ask for the image again.')
        })
        verify()
        if (
          !owner ||
          item.skipped ||
          !item.data?.byteLength ||
          item.ref?.kind !== 'image' ||
          item.ref.chat !== chat.key ||
          item.ref.message !== owner.key ||
          item.ref.index !== index
        )
          throw Error('Chat image unavailable. Ask for the image again.')
        bytes = Buffer.from(
          item.data.buffer,
          item.data.byteOffset,
          item.data.byteLength,
        )
      } else {
        bytes = await files.read(chat.key, id)
      }
      total += bytes.length
      const format = imageFormat(bytes)
      if (!format || bytes.length > maxImage || total > 2 * maxImage)
        throw Error('Expected images up to 10 MiB each and 20 MiB total')
      references.push(
        'data:image/' + format + ';base64,' + bytes.toString('base64'),
      )
    }
    return { check: verify, references }
  }

  function register(name, description, field, run, optional = {}) {
    ctx.tools.register({
      name,
      description,
      timeoutMs: name === 'exim_generate_image' ? 225000 : 60000,
      parameters: {
        type: 'object',
        properties: {
          [field]: { type: 'string', minLength: 1, maxLength: 4000 },
          ...optional,
        },
        required: [field],
        additionalProperties: false,
      },
      output: {
        schema: { type: 'string' },
        render: (_, text) => [{ type: 'text', text }],
      },
      async execute(args, exec) {
        const id = exec.agent?.session.id
        const chat = subject(id)
        const task = chat?.task
        function check() {
          exec.signal?.throwIfAborted()
          if (
            !id ||
            !task ||
            task.denied ||
            subject(id) !== chat ||
            chat.task !== task ||
            chat.unavailable ||
            chat.active?.id !== id ||
            !chat.active.writable ||
            !chat.active.tools.includes(name) ||
            !writable(chat.key, task.sender) ||
            (task.auto && !allowed(config(chat), Date.now()))
          )
            throw Error('Chat media permission denied')
        }
        check()
        const value = args[field]
        if (
          typeof value !== 'string' ||
          !value.trim() ||
          value.length > 4000 ||
          Object.keys(args).some(
            (key) => key !== field && !Object.hasOwn(optional, key),
          ) ||
          !exec.callId
        )
          throw Error('Invalid media request')
        const operationId = createHash('sha256')
          .update(JSON.stringify([id, task.id, name, exec.callId]))
          .digest('hex')
        return run(args, chat, check, operationId, exec)
      },
    })
  }

  register(
    'exim_generate_image',
    'Generate one image when a member requests art. For edits or fusion pass the requested originals in reference_images in order, even if already viewed. Ask if unclear or unavailable. Omit private details. Leave model on auto unless a specific model is needed. Do not retry or switch models on failure. Returns a saved chat filename. Use exim_send_file to share it.',
    'prompt',
    async (
      { prompt, model, reference_images },
      chat,
      check,
      operationId,
      exec,
    ) => {
      const resolved = await resolveReferences(
        reference_images,
        chat,
        check,
        exec.signal,
      )
      const encoded = await magpieImage(
        options.imageSettingsPath,
        { prompt, model, references: resolved.references },
        resolved.check,
        operationId,
        exec.signal,
      )
      resolved.check()
      const { bytes, format } = decodeImage(encoded)
      const name = 'image-' + randomUUID() + '.' + format
      await files.write(chat.key, name, bytes, resolved.check)
      return name
    },
    {
      reference_images: {
        type: 'array',
        minItems: 1,
        maxItems: maxReferences,
        items: { type: 'string', maxLength: 48 },
        description:
          'Only on member request. Ordered chat image IDs like #12.1 (from the message or im_read, requires im_read_image) and/or exact image-… filenames returned by exim_generate_image in this chat. Use exim_file_list if needed. No paths or URLs. Omit for text-only generation.',
      },
      model: {
        type: 'string',
        minLength: 1,
        maxLength: 200,
        description:
          'Omit or use auto for the Magpie image default. Only when requested, select a Magpie provider/model ID or an unambiguous alias (nano-banana or gpt-image) for this image.',
      },
    },
  )

  register(
    'exim_send_report',
    'Send a verified report to this chat. For a requested chart or report, first call ONE eligible MCP tool that returns a report, then call this tool separately. For custom statistics prefer compose_report. Choose xlsx by default for tables and Excel, png for charts, csv only on explicit request. For a multi-sheet XLSX, request each report serially then set sheets to the number of latest reports in this turn (1-6). No paths or data. Give a short summary after confirmation. Never retry an uncertain send.',
    'format',
    async ({ format, sheets = 1 }, chat, check, operationId, { signal }) => {
      if (
        !['png', 'xlsx', 'csv'].includes(format) ||
        !Number.isInteger(sheets) ||
        sheets < 1 ||
        sheets > 6 ||
        (sheets > 1 && format !== 'xlsx')
      )
        throw Error('Choose png, xlsx or csv. Only Excel supports 2–6 sheets.')
      const { report, reports, verify } = await currentReport(
        ctx,
        chat,
        check,
        sheets,
      )
      const bytes =
        format === 'png'
          ? await reportPng(report)
          : format === 'xlsx'
            ? xlsx(reports)
            : csv(report)
      if (bytes.length > ctx.im.config.send.maxMediaBytes)
        throw Error('Report too large')
      const content = attachment(
        (reports.length > 1
          ? '统计汇总'
          : report.title.replace(/[^a-z0-9一-龥]/gi, '').slice(0, 28) ||
            'report') +
          '-' +
          report.date +
          '.' +
          format,
        bytes,
      )
      verify()
      const session = {
        key: chat.key,
        direct: chat.direct,
        cwd: chat.active.composition?.cwd,
      }
      const task = chat.task
      const identity = createHash('sha256')
        .update(JSON.stringify(report))
        .digest('hex')
      let warning = ''
      if (
        reportChat(chat) &&
        format !== 'png' &&
        shown.get(task) !== identity
      ) {
        const display = preview(
          report,
          ctx.im.history.get(task.trigger)?.text,
          reports.length,
        )
        const image = await reportPng(display).catch(() => null)
        const inline = image && image.length <= ctx.im.config.send.maxMediaBytes
        const summary = [
          display.title,
          display.scope + ' · ' + display.date,
          ...display.kpis.map(([k, v]) => k + '  ' + (v ?? '—')),
        ].join('\n')
        verify()
        const first = await ctx.im
          .send(
            chat.key,
            inline ? attachment('报表预览.png', image) : summary,
            {
              session: chat.active.id,
              operationId: 'exim:preview:' + operationId,
              quote: task.trigger,
              signal,
            },
          )
          .catch(() => null)
        if (first?.status !== 'confirmed')
          throw Error(
            'Preview delivery unconfirmed. File not sent. Do not retry automatically.',
          )
        if (inline) {
          const receipt = await reportReceipt(
            first,
            options.storageDir,
            session,
            display,
            'png',
            image,
            verify,
          )
          if (receipt.includes('archive failed'))
            warning = ' Preview archive failed. Tell the user. Do not resend.'
        }
        shown.set(task, identity)
        verify()
      }
      const result = await ctx.im
        .send(chat.key, content, {
          session: chat.active.id,
          operationId: 'exim:media:' + operationId,
          quote: chat.task.trigger,
          signal,
        })
        .catch(() => {
          throw Error('Delivery unconfirmed. Do not retry automatically.')
        })
      if (format === 'png' && result.status === 'confirmed')
        shown.set(task, identity)
      return (
        (await reportReceipt(
          result,
          options.storageDir,
          session,
          reports.length > 1 ? { title: '统计汇总' } : report,
          format,
          bytes,
          verify,
        )) + warning
      )
    },
    {
      format: { type: 'string', enum: ['xlsx', 'png', 'csv'] },
      sheets: { type: 'integer', minimum: 1, maximum: 6 },
    },
  )

  register(
    'exim_send_file',
    'Send one saved chat filename to this chat. Images appear inline. When confirming a document, mention its saved filename because QQ may show it as unnamed. Use only when sharing is intended. Never repeat an uncertain delivery automatically.',
    'name',
    async ({ name }, chat, check, operationId, { signal }) => {
      const bytes = await files.read(chat.key, name)
      if (bytes.length > ctx.im.config.send.maxMediaBytes)
        throw Error('Chat upload limit exceeded')
      const content = attachment(name, bytes)
      check()
      const key = chat.task.trigger
      const result = await ctx.im
        .send(chat.key, content, {
          session: chat.active.id,
          operationId: 'exim:media:' + operationId,
          ...(key && ctx.im.history.get(key) && { quote: key }),
          signal,
        })
        .catch(() => {
          throw Error('Delivery unconfirmed. Do not retry automatically.')
        })
      return result.status === 'confirmed'
        ? 'Sent to this chat'
        : 'Delivery ' + result.status + '. Do not retry automatically.'
    },
  )
}
