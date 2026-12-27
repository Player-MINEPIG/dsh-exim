import { createHash, randomUUID } from 'node:crypto'
import { magpieImage } from './magpie-image.js'
import { allowed } from './settings.js'

const maxImage = 10 * 1024 * 1024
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
    'Generate one image when a member requests art. Omit private details. Leave model on auto unless a specific model is needed. Do not retry or switch models on failure. Returns a saved chat filename. Use exim_send_file to share it.',
    'prompt',
    async (args, chat, check, operationId, exec) => {
      const encoded = await magpieImage(
        options.imageSettingsPath,
        args,
        check,
        operationId,
        exec.signal,
      )
      check()
      const { bytes, format } = decodeImage(encoded)
      const name = 'image-' + randomUUID() + '.' + format
      await files.write(chat.key, name, bytes, check)
      return name
    },
    {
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
