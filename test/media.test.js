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
        target: { chat: { type: 'group', id: 'group:a' } },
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
      mcpEnabled: true,
    }),
  )
  const chat = {
    key: 'qq|group:a',
    active: {
      id: 'session',
      writable: true,
      tools: ['exim_generate_image', 'exim_send_file'],
    },
    task: { id: 'turn', trigger: 'message', sender: 'caller' },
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
    {
      imageSettingsPath,
      accepts: () => true,
      blocked: () => false,
      ...options,
    },
  )
  const exec = { agent: { session: { id: 'session' } }, callId: 'call' }
  return {
    calls,
    chat,
    files,
    ctx,
    exec,
    tools,
    generate: (args) => tools.exim_generate_image.execute(args, exec),
    send: (args) => tools.exim_send_file.execute(args, exec),
  }
}

const image = { type: 'image', data: png, mimeType: 'image/png' }
const complete = {
  content: [{ type: 'text', text: 'https://private.invalid/image' }, image],
}
const generateTool = 'magpie-image__generate_image'
const resultTool = 'magpie-image__generation_result'
function catalog(...models) {
  return {
    tools: [
      {
        name: generateTool,
        inputSchema: { properties: { model: { enum: models } } },
      },
    ],
  }
}
function pending(id) {
  return {
    _meta: { 'usemagpie.ai/pending': true },
    content: [
      {
        type: 'text',
        text:
          'call generation_result with id "' +
          id +
          '" to wait for it and get it.',
      },
    ],
  }
}
function mockHub(t, respond = () => complete) {
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, request) => {
    const body = JSON.parse(request.body)
    calls.push({ url, request, ...body })
    const result = await respond(body)
    if (result instanceof Response) return result
    return Response.json({ jsonrpc: '2.0', id: body.id, result })
  })
  return calls
}

test('Magpie chooses the default across session changes and after one-call overrides', async (t) => {
  const { generate, exec, tools, send } = await setup(t)
  const gpt = 'codex/gpt-image-2'
  const banana = 'agy-cli/gemini-3.1-flash-image'
  let models = [gpt, banana]
  const calls = mockHub(t, (body) =>
    body.method === 'tools/list' ? catalog(...models) : complete,
  )
  const prompt = 'a tabby cat'
  exec.agent.model = { current: () => ({ model: 'agy-cli/gemini-4-neon' }) }
  await generate({ prompt })
  await generate({ prompt, model: 'nano-banana' })
  exec.agent.model = { current: () => ({ model: 'codex/gpt-5' }) }
  await generate({ prompt, model: 'gpt-image' })
  await generate({ prompt, model: banana })
  models = ['other/new-model']
  await generate({ prompt, model: models[0] })
  await generate({ prompt, model: 'auto' })
  const created = calls.filter((c) => c.method === 'tools/call')
  assert.deepEqual(
    created.map((c) => c.params.arguments.model),
    [undefined, banana, gpt, banana, models[0], undefined],
  )
  for (const c of [created[0], created.at(-1)])
    assert.ok(!Object.hasOwn(c.params.arguments, 'model'))
  assert.deepEqual(tools.exim_generate_image.parameters.required, ['prompt'])
  await assert.rejects(send({ name: 'a.png', model: 'auto' }), /Invalid/)
  models = [gpt, 'other/gpt-image-2']
  for (const model of ['gpt-image', banana, 'constructor', null, {}])
    await assert.rejects(generate({ prompt, model }), /Unsupported/)
  assert.equal(calls.filter((c) => c.method === 'tools/call').length, 6)
})

test('only the original image job can be polled and generation happens once', async (t) => {
  const { generate, files, chat } = await setup(t)
  const replies = [
    { _meta: { 'usemagpie.ai/pending': { id: 'img_abc123' } }, content: [] },
    pending('img_abc123'),
    complete,
  ]
  const calls = mockHub(t, () => replies.shift())
  const name = await generate({ prompt: 'cat' })
  assert.deepEqual(
    calls.map((c) => c.params.name),
    [generateTool, resultTool, resultTool],
  )
  assert.deepEqual(
    calls.map((c) => c.id),
    [1, 2, 3],
  )
  for (const c of calls.slice(1)) {
    assert.deepEqual(c.params.arguments, { id: 'img_abc123' })
    assert.equal(c.request.headers['Idempotency-Key'], undefined)
    assert.equal(c.request.signal, calls[0].request.signal)
  }
  assert.deepEqual(await files.read(chat.key, name), Buffer.from(png, 'base64'))
  replies.push(pending('img_first'), pending('img_other'))
  await assert.rejects(generate({ prompt: 'cat' }), /unknown/)
  assert.equal(calls.length, 5)
})

test('cancellation and revocation prevent further requests and writes', async (t) => {
  const { generate, chat, files, exec } = await setup(t)
  const save = t.mock.method(files, 'write')
  const controller = new AbortController()
  exec.signal = controller.signal
  const calls = mockHub(t, ({ method }) => {
    if (method === 'tools/list') {
      chat.active.tools = []
      return catalog('provider/model')
    }
    controller.abort()
    return pending('img_pending')
  })
  await assert.rejects(
    generate({ prompt: 'cat', model: 'provider/model' }),
    /permission/,
  )
  chat.active.tools = ['exim_generate_image']
  await assert.rejects(generate({ prompt: 'cat' }), { name: 'AbortError' })
  assert.equal(calls.length, 2)
  assert.equal(save.mock.callCount(), 0)
})

test('disabled MCP and injected parameters cannot start a request', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'exim-disabled-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const imageSettingsPath = join(dir, 'settings.json')
  await writeFile(
    imageSettingsPath,
    JSON.stringify({
      baseUrl: 'https://invalid.test/v1',
      apiKey: 'test',
      mcpEnabled: false,
    }),
  )
  const { generate } = await setup(t, { imageSettingsPath })
  const calls = mockHub(t)
  for (const key of ['baseUrl', 'id', 'reference_images', 'name', 'n'])
    await assert.rejects(
      generate({ prompt: 'cat', [key]: 'override' }),
      /Invalid/,
    )
  await assert.rejects(generate({ prompt: 'cat' }), /disabled/)
  assert.equal(calls.length, 0)
})

test('generation saves bytes in this chat and an explicit send delivers inline through IM', async (t) => {
  const { generate, send, files, calls, chat } = await setup(t)
  const requests = mockHub(t)
  const name = await generate({ prompt: 'a tabby cat' })
  const [{ url, request, method, params }] = requests
  assert.equal(url.href, 'https://images.invalid/mcp/magpie/hub')
  assert.equal(request.redirect, 'error')
  assert.equal(request.headers.Authorization, 'Bearer fixture-secret')
  assert.match(request.headers['Idempotency-Key'], /^[a-f0-9]{64}$/)
  assert.equal(method, 'tools/call')
  assert.deepEqual(params, {
    name: generateTool,
    arguments: {
      prompt: 'a tabby cat',
      n: 1,
      size: '1024x1024',
      quality: 'medium',
    },
  })
  assert.match(name, /^image-[a-f0-9-]+[.]png$/)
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

test('malformed results, private links, Hub errors and stale bindings never save or retry', async (t) => {
  const { generate, chat, files } = await setup(t)
  const save = t.mock.method(files, 'write')
  const replies = [
    { content: [{ type: 'text', text: 'http://localhost/private' }] },
    { content: [image, image] },
    { content: [{ ...image, data: 'bad' }] },
    {
      isError: true,
      content: [image, { type: 'text', text: 'fixture-secret' }],
    },
    Response.json({
      jsonrpc: '2.0',
      id: 1,
      error: { message: 'fixture-secret' },
    }),
    new Response('fixture-secret', { status: 503 }),
    Response.json({ jsonrpc: '2.0', id: 9, result: complete }),
  ]
  const calls = mockHub(t, () => {
    if (replies.length) return replies.shift()
    chat.active.id = 'new session'
    return complete
  })
  for (const pattern of [
    /unknown/,
    /unknown/,
    /Invalid image/,
    /failed/,
    /failed/,
    /503/,
    /unknown/,
    /permission/,
  ]) {
    await assert.rejects(generate({ prompt: 'cat' }), (error) => {
      assert.match(error.message, pattern)
      assert.doesNotMatch(error.message, /fixture-secret|localhost/)
      return true
    })
  }
  assert.equal(calls.length, 8)
  assert.equal(save.mock.callCount(), 0)
})

async function referenceFixture(t) {
  const blocked = new Set()
  const fixture = await setup(t, {
    blocked: (_, id) => blocked.has(id),
    accepts: (message) => !message.hidden,
  })
  const { ctx, chat } = fixture
  chat.active.tools.push('im_read_image')
  const owner = {
    key: 'original',
    seq: 12,
    sender: { id: 'author' },
    chat: { key: chat.key },
    content: { children: [{ type: 'audio' }, { type: 'img' }] },
  }
  const item = {
    data: Buffer.from([255, 216, 255, 0]),
    ref: { kind: 'image', chat: chat.key, message: owner.key, index: 2 },
  }
  ctx.im.history.get = (key) => (key === owner.key ? owner : undefined)
  ctx.im.config.media = {
    download: true,
    source: { file: false, internal: false },
  }
  ctx.im.media = {
    readFile: async (key, id, signal, allow) => {
      assert.equal(key, chat.key)
      if (!allow(owner)) throw Error('private source')
      return item
    },
  }
  return { ...fixture, owner, item, blocked }
}

test('reference images mix original IM bytes and past outputs in order, even with a model override', async (t) => {
  const { generate, chat, item } = await referenceFixture(t)
  const calls = mockHub(t, (b) =>
    b.method === 'tools/list' ? catalog('codex/gpt-image-2') : complete,
  )
  const first = await generate({ prompt: 'create' })
  const second = await generate({
    prompt: 'fuse',
    model: 'gpt-image',
    reference_images: [first, '#12.2'],
  })
  const data = 'data:image/png;base64,' + png
  assert.deepEqual(calls[2].params.arguments.reference_images, [
    data,
    'data:image/jpeg;base64,' + item.data.toString('base64'),
  ])
  chat.active.tools = ['exim_generate_image']
  await generate({ prompt: 'edit', reference_images: [second] })
  assert.deepEqual(calls.at(-1).params.arguments.reference_images, [data])
  await generate({ prompt: 'fresh' })
  assert.ok(!Object.hasOwn(calls.at(-1).params.arguments, 'reference_images'))
})

test('bad or foreign references fail the whole request without text-only fallback', async (t) => {
  const { generate, files, chat, item, ctx, owner, blocked } =
    await referenceFixture(t)
  const calls = mockHub(t)
  const name = 'image-00000000-0000-4000-8000-000000000000.png'
  await files.write('qq|group:b', name, Buffer.from(png, 'base64'))
  const edit = (...ids) => generate({ prompt: 'edit', reference_images: ids })
  for (const id of [
    'https://example.com',
    'data:image/png;base64,' + png,
    '../' + name,
    'test.png',
    name,
    '#12.1',
    null,
    1,
    {},
  ])
    await assert.rejects(edit('#12.2', id))
  await assert.rejects(edit())
  await assert.rejects(edit(...Array(5).fill('12.2')))
  for (const prop of ['file', 'internal']) {
    ctx.im.config.media.source[prop] = true
    await assert.rejects(edit('12.2'), /restricted/)
    ctx.im.config.media.source[prop] = false
  }
  for (const sender of ['caller', 'author']) {
    blocked.add(sender)
    await assert.rejects(edit('12.2'))
    blocked.delete(sender)
  }
  owner.hidden = true
  await assert.rejects(edit('12.2'))
  owner.hidden = false
  chat.active.tools.pop()
  await assert.rejects(edit('12.2'), /access/)
  chat.active.tools.push('im_read_image')
  item.ref.chat = 'foreign'
  await assert.rejects(edit('12.2'))
  item.ref.chat = chat.key
  item.data = Buffer.from('a text document')
  await assert.rejects(edit('12.2'), /MiB/)
  item.data = Buffer.alloc(8 * 1024 * 1024)
  item.data.set(Buffer.from(png, 'base64'))
  await assert.rejects(edit('12.2', '12.2', '12.2'), /MiB/)
  assert.equal(calls.length, 0)
})

test('revocation during selection or while waiting drops the request or result', async (t) => {
  const { generate, ctx, files, chat } = await referenceFixture(t)
  const save = t.mock.method(files, 'write')
  const calls = mockHub(t, (body) => {
    if (body.method === 'tools/list') {
      chat.active.tools.pop()
      return catalog('codex/gpt-image-2')
    }
    ctx.im.history.get = () => undefined
    return pending('img_wait')
  })
  const edit = { prompt: 'edit', reference_images: ['#12.2'] }
  await assert.rejects(generate({ ...edit, model: 'gpt-image' }), /access/)
  chat.active.tools.push('im_read_image')
  await assert.rejects(generate(edit), /permission/)
  assert.deepEqual(
    calls.map((c) => c.method),
    ['tools/list', 'tools/call'],
  )
  assert.equal(save.mock.callCount(), 0)
})
