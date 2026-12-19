import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { open } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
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

// Only the host supplies the gateway and credentials. Never pass gateway
// diagnostics, local paths or remote download URLs to the chat.
async function endpoint(path) {
  try {
    if (!isAbsolute(path)) throw Error()
    const file = await open(
      path,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    )
    try {
      const stat = await file.stat()
      if (!stat.isFile() || stat.size > 65536) throw Error()
      const { baseUrl, apiKey } = JSON.parse(await file.readFile('utf8'))
      const url = new URL(baseUrl)
      if (
        !['https:', 'http:'].includes(url.protocol) ||
        url.username ||
        url.password ||
        url.search ||
        url.hash ||
        typeof apiKey !== 'string' ||
        !apiKey.trim()
      )
        throw Error()
      url.pathname = url.pathname.replace(/\/+$/, '') + '/images/generations'
      return { url, apiKey }
    } finally {
      await file.close()
    }
  } catch {
    throw Error('Image generation is not configured')
  }
}

async function decodeImage(response) {
  const chunks = []
  let size = 0
  for await (const chunk of response.body) {
    size += chunk.length
    if (size > 15 * 1024 * 1024) throw Error()
    chunks.push(chunk)
  }
  const { data } = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  const encoded = data?.[0]?.b64_json
  if (!Array.isArray(data) || data.length !== 1 || typeof encoded !== 'string')
    throw Error()
  const bytes = Buffer.from(encoded, 'base64')
  const format = imageFormat(bytes)
  if (
    !format ||
    bytes.length > maxImage ||
    bytes.toString('base64') !== encoded
  )
    throw Error()
  return { bytes, format }
}

async function generate(gateway, model, prompt, signal, operationId) {
  let response
  try {
    response = await fetch(gateway.url, {
      method: 'POST',
      redirect: 'error',
      headers: {
        Authorization: 'Bearer ' + gateway.apiKey,
        'Content-Type': 'application/json',
        'Idempotency-Key': operationId,
      },
      body: JSON.stringify({
        model,
        prompt,
        n: 1,
        size: '1024x1024',
        quality: 'medium',
        response_format: 'b64_json',
      }),
      signal: AbortSignal.any([
        AbortSignal.timeout(210000),
        ...(signal ? [signal] : []),
      ]),
    })
    if (response.ok) return await decodeImage(response)
    await response.body?.cancel()
  } catch {
    throw Error('Image generation outcome unknown. Do not retry automatically.')
  }
  throw Error(
    'Image gateway returned HTTP ' +
      response.status +
      '. Do not retry automatically.',
  )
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
  const gpt = options.imageModel || 'gpt-image-2.6'
  const banana = options.nanoBananaModel || 'gemini-3.1-flash-image'
  const models = new Map([
    [gpt, gpt],
    [banana, banana],
    ['gpt-image', gpt],
    ['nano-banana', banana],
  ])
  function defaultImageModel(sessionModel) {
    return /(?:^|[/:])gemini(?:$|[-_.:])/i.test(sessionModel) ? banana : gpt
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
    async ({ prompt, model = 'auto' }, chat, check, operationId, exec) => {
      if (model === 'auto') {
        const route = exec.agent.model?.current() ?? chat.active.composition
        model = defaultImageModel(route?.model)
      }
      if (!models.has(model)) throw Error('Unsupported image model')
      const gateway = await endpoint(options.imageSettingsPath)
      check()
      const { bytes, format } = await generate(
        gateway,
        models.get(model),
        prompt,
        exec.signal,
        operationId,
      )
      check()
      const name = 'image-' + randomUUID() + '.' + format
      await files.write(chat.key, name, bytes, check)
      return name
    },
    {
      model: {
        type: 'string',
        enum: ['auto', ...models.keys()],
        description: `Auto follows the current session. Gemini uses Nano Banana (${banana}), other models use GPT Image (${gpt}). Override for this call only.`,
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
  return { defaultImageModel }
}
