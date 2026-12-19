import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { registerFiles } from '../src/files.js'
import { registerMedia } from '../src/media.js'
import { defaults } from '../src/settings.js'

const packages = process.env.EXIM_IM_PACKAGES
test(
  'official IM accepts chat attachment elements and QQ uploads their bytes',
  { skip: !packages },
  async (t) => {
    const { normalize, ResourceRef, createResourceFetcher } = await import(
      join(packages, 'cordis-plugin-im-core/lib/index.js')
    )
    const { uploadResource } = await import(
      join(packages, 'cordis-plugin-im-adapter-qq/lib/index.js')
    )
    const { chat, files, send, calls } = await setup(t)
    const uploaded = []
    const bot = {
      api: {
        async uploadFile(_, body) {
          uploaded.push(body)
          return { file_info: 'receipt' }
        },
      },
    }
    for (const [name, bytes] of [
      ['cat.png', Buffer.from(png, 'base64')],
      ['note.md', Buffer.from('hello')],
    ]) {
      await files.write(chat.key, name, bytes)
      await send({ name })
      const root = normalize(calls.at(-1)[1])
      const block = root.children[0]
      const element = block.type === 'p' ? block.children[0] : block
      const ref = new ResourceRef(
        element.type === 'img' ? 'image' : element.type,
        element.attrs.src,
      )
      await uploadResource(bot, ref, 'group:a', {
        fetch: createResourceFetcher({}),
        signal: AbortSignal.timeout(1000),
      })
    }
    assert.deepEqual(
      uploaded.map((body) => [body.file_type, body.file_data]),
      [
        [1, png],
        [4, Buffer.from('hello').toString('base64')],
      ],
    )
  },
)

const png =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII='

async function setup(t, options = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'exim-media-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const imageSettingsPath = join(dir, 'settings.json')
  await writeFile(
    imageSettingsPath,
    JSON.stringify({
      baseUrl: 'https://images.invalid/v1/',
      apiKey: 'fixture-secret',
    }),
  )
  const chat = {
    key: 'qq|group:a',
    active: {
      id: 'session',
      writable: true,
      tools: ['exim_generate_image', 'exim_send_file'],
    },
    task: { id: 'turn', trigger: 'message' },
  }
  const calls = []
  const tools = {}
  const ctx = {
    tools: {
      register(tool) {
        tools[tool.name] = tool
      },
    },
    im: {
      config: { send: { maxMediaBytes: 1024 } },
      history: { get: (key) => key === 'message' },
      async send(...args) {
        calls.push(args)
        return { status: 'confirmed' }
      },
    },
  }
  const subject = (id) => (id === 'session' ? chat : undefined)
  const files = registerFiles(ctx, dir, subject)
  const hour = new Date().getUTCHours()
  const clock = (n) => String((hour + n) % 24).padStart(2, '0') + ':00'
  registerMedia(
    ctx,
    files,
    subject,
    () => true,
    () => ({
      ...defaults,
      zone: 'UTC',
      start: clock(3),
      end: clock(4),
    }),
    { imageSettingsPath, ...options },
  )
  const exec = { agent: { session: { id: 'session' } }, callId: 'call' }
  return {
    calls,
    chat,
    files,
    ctx,
    agent: exec.agent,
    tools,
    generate: (args) => tools.exim_generate_image.execute(args, exec),
    send: (args) => tools.exim_send_file.execute(args, exec),
  }
}

test('image selection follows the live session, including per-call overrides', async (t) => {
  const { generate, agent, chat, tools, send } = await setup(t)
  const requests = []
  t.mock.method(globalThis, 'fetch', async (_, request) => {
    requests.push(JSON.parse(request.body).model)
    return Response.json({ data: [{ b64_json: png }] })
  })
  chat.active.composition = { model: 'group/gpt-ds-eco' }
  let current
  agent.model = { current: () => current }
  const prompt = 'a tabby cat'
  await generate({ prompt })
  current = { model: 'agy-cli/gemini-4-neon' }
  await generate({ prompt })
  await generate({ prompt, model: 'gpt-image' })
  await generate({ prompt, model: 'auto' })
  current = { model: 'codex/gpt-5' }
  await generate({ prompt, model: 'nano-banana' })
  await generate({ prompt })
  assert.deepEqual(requests, [
    'gpt-image-2.6',
    'gemini-3.1-flash-image',
    'gpt-image-2.6',
    'gemini-3.1-flash-image',
    'gemini-3.1-flash-image',
    'gpt-image-2.6',
  ])
  const schema = tools.exim_generate_image.parameters
  assert.deepEqual(schema.required, ['prompt'])
  assert.ok(schema.properties.model.enum.includes('nano-banana'))
  await assert.rejects(send({ name: 'a.png', model: 'auto' }), /Invalid/)
  for (const model of ['other', 'constructor', null, {}])
    await assert.rejects(generate({ prompt, model }), /Unsupported/)
  assert.equal(requests.length, 6)
})

test('configured model IDs are selectable and failure never bills a fallback', async (t) => {
  const { generate, chat, tools } = await setup(t, {
    imageModel: 'custom/gpt-image',
    nanoBananaModel: 'custom/gemini-image',
  })
  chat.active.composition = { model: 'Gemini-4' }
  const requests = []
  t.mock.method(globalThis, 'fetch', async (_, request) => {
    requests.push(JSON.parse(request.body).model)
    return new Response(null, { status: 403 })
  })
  const choices = tools.exim_generate_image.parameters.properties.model.enum
  for (const model of ['auto', 'custom/gpt-image', 'custom/gemini-image']) {
    assert.ok(choices.includes(model))
    await assert.rejects(generate({ prompt: 'cat', model }), /403/)
  }
  assert.deepEqual(requests, [
    'custom/gemini-image',
    'custom/gpt-image',
    'custom/gemini-image',
  ])
})

test('generation saves bytes in this chat and an explicit send delivers inline through IM', async (t) => {
  const { generate, send, files, calls, chat } = await setup(t)
  const gateway = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ data: [{ b64_json: png }] }),
  )
  const name = await generate({ prompt: 'a tabby cat' })
  const [url, request] = gateway.mock.calls[0].arguments
  assert.equal(url.href, 'https://images.invalid/v1/images/generations')
  assert.equal(request.redirect, 'error')
  assert.equal(request.headers.Authorization, 'Bearer fixture-secret')
  assert.equal(JSON.parse(request.body).prompt, 'a tabby cat')
  assert.deepEqual(await files.read(chat.key, name), Buffer.from(png, 'base64'))
  assert.equal(calls.length, 0)
  assert.equal(await send({ name }), 'Sent to this chat')
  await send({ name })
  const [key, content, options] = calls[0]
  assert.equal(key, chat.key)
  assert.equal(content.children[0].type, 'img')
  assert.equal(content.children[0].attrs.src, 'data:image/png;base64,' + png)
  assert.equal(options.session, chat.active.id)
  assert.equal(options.quote, chat.task.trigger)
  assert.equal(options.operationId, calls[1][2].operationId)
})

test('file delivery rejects paths, foreign files, alternate recipients, expired grants and oversized uploads', async (t) => {
  const { files, send, calls, chat, ctx } = await setup(t)
  await files.write('qq|group:b', 'other.txt', Buffer.from('private'))
  await files.write(chat.key, 'note.txt', Buffer.from('hello'))
  const note = { name: 'note.txt' }
  await assert.rejects(send({ name: 'other.txt' }))
  await assert.rejects(send({ name: '../settings.json' }))
  await assert.rejects(send({ ...note, chat: 'qq|group:b' }))
  await send(note)
  assert.equal(calls[0][1].children[0].type, 'file')
  ctx.im.config.send.maxMediaBytes = 1
  await assert.rejects(send(note), /limit/)
  ctx.im.config.send.maxMediaBytes = 1024
  chat.task.auto = true
  await assert.rejects(send(note), /permission/)
  chat.task.auto = false
  const read = files.read
  files.read = async (...args) => {
    chat.active.tools = []
    return read(...args)
  }
  await assert.rejects(send(note), /permission/)
  assert.equal(calls.length, 1)
})

test('image service refuses endpoint overrides and URL results, hides secrets, and rechecks binding before saving', async (t) => {
  const { generate, chat, files } = await setup(t)
  const save = t.mock.method(files, 'write')
  const gateway = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ data: [{ url: 'http://localhost/private' }] }),
  )
  await assert.rejects(
    generate({ prompt: 'cat', baseUrl: 'https://other.invalid' }),
  )
  assert.equal(gateway.mock.callCount(), 0)
  await assert.rejects(generate({ prompt: 'cat' }), /unknown/)
  assert.equal(gateway.mock.callCount(), 1)
  gateway.mock.mockImplementation(
    async () => new Response('fixture-secret', { status: 401 }),
  )
  await assert.rejects(generate({ prompt: 'cat' }), {
    message: 'Image gateway returned HTTP 401. Do not retry automatically.',
  })
  gateway.mock.mockImplementation(async () => {
    chat.active.id = 'new session'
    return Response.json({ data: [{ b64_json: png }] })
  })
  await assert.rejects(generate({ prompt: 'cat' }), /permission/)
  assert.equal(save.mock.callCount(), 0)
})
