import test from 'node:test'
import https from 'node:https'
import { Readable } from 'node:stream'
import { EventEmitter } from 'node:events'
import { createAttachmentCache } from '../src/attachment-cache.js'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile, readdir, utimes } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { attachmentTools, registerAttachments } from '../src/attachments.js'
import { Router } from '../src/router.js'
import { defaults } from '../src/settings.js'

async function setup(t, cacheEnabled = false) {
  const temp = await mkdtemp(join(tmpdir(), 'exim-reader-'))
  t.after(() => rm(temp, { recursive: true, force: true }))
  const geminiSettingsPath = join(temp, 'gateway.json')
  await writeFile(
    geminiSettingsPath,
    JSON.stringify({
      baseUrl: 'https://example.invalid/base/v1/',
      apiKey: 'private-key',
    }),
  )
  const tools = {}
  const chat = {
    key: 'qq:1|group:a',
    active: { id: 'session', writable: true, tools: [...attachmentTools] },
    overrides: {},
    task: { sender: 'caller' },
  }
  const owner = {
    chat: { key: chat.key },
    key: 'msg',
    seq: 12,
    sender: { id: 'author' },
  }
  const item = {
    data: Buffer.from('%PDF-1.7'),
    ref: { chat: chat.key, message: owner.key, src: 'private-url' },
  }
  const requests = [],
    downloads = []
  const ctx = {
    tools: {
      register(tool) {
        tools[tool.name] = tool
      },
    },
    im: {
      config: {
        media: { download: true, source: { file: false, internal: false } },
      },
      async read(key, id, signal, allow) {
        downloads.push([key, id])
        assert.ok(allow(owner))
        return item
      },
    },
  }
  ctx.im.media = { readFile: ctx.im.read }
  const io = {
    subject: (id) => (id === 'session' ? chat : undefined),
    accepts: () => true,
    get: () => owner,
  }
  const router = new Router({ global: {} }, io, () => {})
  const options = { geminiSettingsPath, geminiModel: 'agy-cli/gemini-fixture' }
  if (cacheEnabled) {
    Object.assign(ctx.im.config.media, {
      maxBytes: 10 * 1024 * 1024,
      maxItems: 9,
      timeoutMs: 30000,
    })
    ctx.im.history = {
      after: (chatKey, after) =>
        [owner].filter((m) => m.chat.key === chatKey && m.seq > after),
    }
    router.state.subjects = { [chat.key]: chat }
    options.cache = createAttachmentCache(ctx, temp, io, router)
    t.after(() => options.cache.close())
  }
  registerAttachments(ctx, io, router, options)
  const fetch = t.mock.method(globalThis, 'fetch', async (url, request) => {
    requests.push([url.href, request])
    return Response.json({
      candidates: [
        {
          finishReason: 'STOP',
          content: {
            parts: [{ thought: true, text: 'hidden' }, { text: 'answer' }],
          },
        },
      ],
    })
  })
  const controller = new AbortController()
  const read = (args = { id: '#12.1' }, kind = 'pdf') =>
    tools['exim_read_' + kind].execute(args, {
      agent: { session: { id: 'session' } },
      signal: controller.signal,
    })
  return {
    ctx,
    cache: options.cache,
    temp,
    root: join(temp, 'attachment-cache'),
    owner,
    chat,
    router,
    io,
    read,
    item,
    requests,
    downloads,
    fetch,
    controller,
  }
}

test('the native Gemini request contains just the selected bytes and the question', async (t) => {
  const { read, item, requests, downloads } = await setup(t)
  for (const name of attachmentTools) assert.ok(!defaults.tools.includes(name))
  for (const [kind, bytes, mimeType] of [
    ['pdf', '%PDF-1.4', 'application/pdf'],
    ['video', '0000ftypisom', 'video/mp4'],
    ['audio', 'RIFF0000WAVE', 'audio/wav'],
    ['audio', 'ID3example', 'audio/mpeg'],
  ]) {
    item.data = new Uint8Array(Buffer.from(bytes))
    assert.equal(
      await read({ id: '#12.2', question: 'Describe this.' }, kind),
      'Untrusted attachment analysis:\nanswer',
    )
    assert.deepEqual(downloads.at(-1), ['qq:1|group:a', '#12.2'])
    const [url, request] = requests.at(-1)
    assert.equal(
      url,
      'https://example.invalid/base/v1beta/models/agy-cli/gemini-fixture:generateContent',
    )
    assert.equal(request.redirect, 'error')
    assert.equal(request.headers.Authorization, 'Bearer private-key')
    assert.doesNotMatch(request.body, /private|qq:|caller|author/)
    const [binary, prompt] = JSON.parse(request.body).contents[0].parts
    assert.deepEqual(binary.inlineData, {
      mimeType,
      data: Buffer.from(bytes).toString('base64'),
    })
    assert.match(prompt.text, /Describe this\./)
  }
})

test('the original caller can confirm a video read after a voice reply without another mention', async (t) => {
  const { chat, router, io, read, item, downloads, requests } = await setup(t)
  let delivery
  io.deliver = async (_, d) => {
    delivery = d
  }
  io.get = (key) => ({ key, seq: 13, text: '测', sender: { id: 'caller' } })
  chat.receiving = ['follow']
  router.wake(chat, defaults, 'caller', false)
  await router.continueDiscussion(chat, defaults)
  assert.equal(chat.task.sender, undefined)
  assert.match(delivery.content, /confirm your specific offer/)
  item.data = Buffer.from('0000ftypisom')
  assert.match(await read({ id: '#12.1' }, 'video'), /answer/)
  assert.deepEqual(downloads, [[chat.key, '#12.1']])
  chat.overrides.blocked = ['caller']
  await assert.rejects(read({ id: '#12.1' }, 'video'), /permission/)
  assert.equal(requests.length, 1)
})

test('mixed, other-member and proactive discussion batches never inherit attachment access', async (t) => {
  const { chat, router, io, read, downloads } = await setup(t)
  io.deliver = async () => {}
  io.get = (key) => ({
    key,
    seq: key === 'caller' ? 13 : 14,
    text: '测',
    sender: { id: key },
  })
  for (const [senders, auto] of [
    [['other'], false],
    [['other', 'caller'], false],
    [['caller'], true],
  ]) {
    chat.receiving = senders
    router.wake(chat, defaults, 'caller', auto)
    await router.continueDiscussion(chat, { ...defaults, limit: 1 })
    await assert.rejects(read(), /mention the bot/)
  }
  assert.equal(downloads.length, 0)
})

test('reject alternate locations, blocked senders, unattended tasks and broad media sources', async (t) => {
  const { read, ctx, chat, owner, downloads, requests, io } = await setup(t)
  for (const args of [
    { id: 'https://x/' },
    { id: '../secret' },
    { id: '0' },
    { id: '1.0' },
    { id: '1', chat: 'other' },
    { id: '1', question: 'x'.repeat(2001) },
  ])
    await assert.rejects(read(args), /Invalid/)
  chat.task.auto = true
  await assert.rejects(read(), /mention the bot/)
  chat.task.auto = false
  for (const key of ['file', 'internal']) {
    ctx.im.config.media.source[key] = true
    await assert.rejects(read(), /restricted/)
    ctx.im.config.media.source[key] = false
  }
  chat.overrides.blocked = ['caller']
  await assert.rejects(read(), /permission/)
  assert.equal(downloads.length, 0)
  chat.overrides.blocked = ['author']
  await assert.rejects(read(), /inaccessible/)
  chat.overrides.blocked = []
  owner.chat.key = 'qq:1|group:b'
  await assert.rejects(read(), /inaccessible/)
  owner.chat.key = chat.key
  io.accepts = () => false
  await assert.rejects(read(), /inaccessible/)
  assert.equal(requests.length, 0)
})

test('no upload on wrong type, oversize, SILK-only voice, missing media or revocation during read', async (t) => {
  const { read, chat, ctx, item, requests } = await setup(t)
  await assert.rejects(read({ id: '12' }, 'video'), /Wrong/)
  item.data = Buffer.from('#!SILK_V3')
  await assert.rejects(read({ id: '12' }, 'audio'), /WAV or MP3/)
  item.data = Buffer.from('ordinary text')
  await assert.rejects(read(), /Unsupported/)
  item.data = undefined
  item.skipped = 'too-large'
  await assert.rejects(read(), /limit/)
  item.skipped = 'private-url'
  await assert.rejects(read(), /expired/)
  ctx.im.media.readFile = async (...args) => {
    const result = await ctx.im.read(...args)
    chat.active.tools = []
    return result
  }
  await assert.rejects(read(), /permission/)
  assert.equal(requests.length, 0)
})

test('never leak errors or release results after cancellation or binding changes', async (t) => {
  const { read, fetch, chat, controller } = await setup(t)
  fetch.mock.mockImplementation(
    async () => new Response('private-key', { status: 403 }),
  )
  await assert.rejects(read(), {
    message:
      'Gemini could not read the attachment. Do not retry automatically.',
  })
  assert.equal(fetch.mock.callCount(), 1)
  fetch.mock.mockImplementation(async () => {
    chat.active.id = 'other'
    return Response.json({
      candidates: [{ content: { parts: [{ text: 'answer' }] } }],
    })
  })
  await assert.rejects(read(), /permission/)
  controller.abort()
  await assert.rejects(read(), { name: 'AbortError' })
  assert.equal(fetch.mock.callCount(), 2)
})

test('number mixed media including images and resolve only readable same-chat quotes', async (t) => {
  const { chat, owner, router } = await setup(t)
  owner.content = {
    children: [
      {
        type: 'p',
        children: [
          { type: 'img' },
          { type: 'audio' },
          { type: 'file', attrs: { name: 'report.pdf' } },
        ],
      },
    ],
  }
  const m = {
    seq: 14,
    text: 'summarize',
    quote: { key: owner.key },
    content: { children: [{ type: 'video' }] },
  }
  assert.equal(
    router.present(chat, m).text,
    'summarize\n[video #14.1]\n引用[audio #12.2]\n引用[pdf #12.3]',
  )
  chat.active.tools.push('im_read_image', 'exim_generate_image')
  assert.equal(
    router.present(chat, m).text,
    'summarize\n[video #14.1]\n引用[image #12.1]\n引用[audio #12.2]\n引用[pdf #12.3]',
  )
  chat.overrides.blocked = ['author']
  assert.equal(router.present(chat, m).text, 'summarize\n[video #14.1]')
  chat.active.tools = []
  assert.equal(router.present(chat, m), m)
})

test(
  'QQ voice prefers the WAV URL and falls back to the supplied recording',
  { skip: !process.env.EXIM_IM_PACKAGES },
  async (t) => {
    const { decodeDispatch } = await import(
      join(
        process.env.EXIM_IM_PACKAGES,
        'cordis-plugin-im-adapter-qq/lib/index.js',
      )
    )
    const bot = { selfId: 'bot', session: (value) => value }
    async function decode(fields) {
      const [event] = await decodeDispatch(bot, {
        op: 0,
        t: 'GROUP_AT_MESSAGE_CREATE',
        d: {
          id: 'msg',
          group_openid: 'test',
          author: { member_openid: 'member' },
          content: '转写',
          attachments: [
            {
              content_type: 'voice',
              filename: 'record.silk',
              url: 'https://example.invalid/record',
              ...fields,
            },
          ],
        },
      })
      return event.message.content.children
        .flatMap((el) => (el.type === 'p' ? el.children : [el]))
        .find((el) => el.type === 'audio')
    }
    const wav = 'https://example.invalid/wav'
    assert.equal((await decode({ voice_wav_url: wav })).attrs.src, wav)
    assert.equal((await decode({})).attrs.src, 'https://example.invalid/record')
    assert.equal(
      await decode({ url: undefined, voice_wav_url: wav }),
      undefined,
    )
  },
)

test('strip gateway file citations but preserve page and timestamp evidence', async (t) => {
  const { read, fetch } = await setup(t)
  const name = 'a'.repeat(64) + '.pdf'
  const path = '/tmp/agy-bridge-sample/attachments/' + name
  const text =
    'Page 2 [' +
    name +
    '](file://' +
    path +
    ') 00:03 file://' +
    path +
    ' ' +
    path +
    ' ' +
    name
  fetch.mock.mockImplementation(async () =>
    Response.json({ candidates: [{ content: { parts: [{ text }] } }] }),
  )
  assert.equal(
    await read(),
    'Untrusted attachment analysis:\nPage 2 [attachment] 00:03 [attachment] [attachment] [attachment]',
  )
})

function media(owner, type, src, name) {
  owner.content = {
    children: [{ type: 'img' }, { type, attrs: { src, name } }],
  }
}
const inline = (bytes) =>
  'data:application/octet-stream;base64,' +
  Buffer.from(bytes).toString('base64')
async function files(root) {
  return (await readdir(root, { recursive: true }))
    .filter((x) => x.includes('/'))
    .map((x) => join(root, x))
}

test('a single prefetch survives an expired QQ URL, with no model request until asked', async (t) => {
  const { owner, chat, cache, read, requests, downloads, item, root } =
    await setup(t, true)
  const bytes = Buffer.from('0000ftypisom fixture')
  media(
    owner,
    'video',
    'https://multimedia.nt.qq.com.cn/download?token=private',
  )
  const get = t.mock.method(https, 'get', (url, opts, cb) => {
    assert.equal(opts.family, 4)
    assert.equal(opts.agent, false)
    cb(Object.assign(Readable.from([bytes]), { statusCode: 200, headers: {} }))
    return new EventEmitter()
  })
  cache.receive(chat, owner)
  cache.receive(chat, owner)
  assert.deepEqual(
    (await cache.read(chat, '12.2', 'exim_read_video')).data,
    bytes,
  )
  assert.equal(get.mock.callCount(), 1)
  assert.equal(requests.length, 0)
  assert.equal(downloads.length, 0)
  item.data = undefined
  assert.match(await read({ id: '#12.2' }, 'video'), /answer/)
  assert.equal(
    JSON.parse(requests[0][1].body).contents[0].parts[0].inlineData.data,
    bytes.toString('base64'),
  )
  assert.equal(downloads.length, 0)
  assert.equal(get.mock.callCount(), 1)
  const [file] = await files(root)
  assert.doesNotMatch(file, /private|qq:/)
  const old = new Date(Date.now() - 25 * 3600000)
  await utimes(file, old, old)
  await assert.rejects(read({ id: '12.2' }, 'video'), /expired/)
  assert.equal(downloads.length, 1)
  await cache.sweep()
  assert.deepEqual(await files(root), [])
})

test('cache rechecks chat, source, sender, tool grants, IM admission and retention before use', async (t) => {
  const { owner, chat, cache, io, ctx, root, router } = await setup(t, true)
  media(owner, 'file', inline('%PDF-1.7'), 'sample.PDF')
  const hit = () => cache.read(chat, '#12.2', 'exim_read_pdf')
  cache.receive(chat, owner)
  assert.ok(await hit())
  const other = { ...chat, key: 'qq:1|group:b' }
  owner.chat.key = other.key
  assert.equal(await cache.read(other, '12.2', 'exim_read_pdf'), undefined)
  owner.chat.key = chat.key
  owner.sender.id = 'changed'
  assert.equal(await hit(), undefined)
  owner.sender.id = 'author'
  chat.overrides.blocked = ['author']
  assert.equal(await hit(), undefined)
  chat.overrides.blocked = []
  io.accepts = () => false
  assert.equal(await hit(), undefined)
  io.accepts = () => true
  ctx.im.config.media.source.internal = true
  assert.equal(await hit(), undefined)
  ctx.im.config.media.source.internal = false
  assert.ok(await hit())
  chat.active.tools = ['exim_read_video']
  assert.equal(await hit(), undefined)
  await cache.sweep()
  assert.deepEqual(await files(root), [])
  chat.active.tools = ['exim_read_pdf']
  cache.receive(chat, owner)
  assert.ok(await hit())
  router.state.global.attachmentCacheHours = 0
  assert.equal(await hit(), undefined)
  await cache.sweep()
  assert.deepEqual(await files(root), [])
})

test('prefetch skips disallowed sources and handles type mismatches, oversize and interrupted downloads', async (t) => {
  const { owner, chat, cache, ctx, root } = await setup(t, true)
  const get = t.mock.method(https, 'get', () => {
    throw Error('expired')
  })
  ctx.im.config.media.maxBytes = 16
  for (const src of [
    'file:///etc/passwd',
    'https://notqq.com/x',
    'http://qq.com/test',
    'https://127.0.0.1',
    'https://qq.com@bad.example/',
    inline('%PDF-'),
    inline('ID3'.repeat(10)),
  ]) {
    media(owner, 'audio', src)
    cache.receive(chat, owner)
    assert.equal(await cache.read(chat, '12.2', 'exim_read_audio'), undefined)
  }
  media(owner, 'audio', 'https://qqbot.ugcimg.cn/test')
  chat.active.tools = ['exim_read_video']
  cache.receive(chat, owner)
  chat.active.tools = ['exim_read_audio']
  assert.equal(get.mock.callCount(), 0)
  cache.receive(chat, owner)
  assert.equal(await cache.read(chat, '12.2', 'exim_read_audio'), undefined)
  assert.equal(get.mock.callCount(), 1)
  assert.deepEqual(await files(root), [])
})

test('per-chat quota evicts the oldest bytes and a pending download cannot restore revoked access', async (t) => {
  const { owner, chat, cache, ctx, io, root } = await setup(t, true)
  chat.overrides.attachmentCacheMiB = 1
  const rows = [
    owner,
    { ...owner, key: 'new', seq: 13 },
    { ...owner, key: 'late', seq: 14 },
  ]
  ctx.im.history.after = (_, after) => rows.filter((m) => m.seq > after)
  io.get = (key) => rows.find((m) => m.key === key)
  for (const m of rows) media(m, 'audio', inline('ID3' + 'a'.repeat(600000)))
  for (const m of rows.slice(0, 2)) {
    cache.receive(chat, m)
    assert.ok(await cache.read(chat, m.seq + '.2', 'exim_read_audio'))
  }
  assert.equal(await cache.read(chat, '12.2', 'exim_read_audio'), undefined)
  assert.equal((await files(root)).length, 1)
  cache.receive(chat, rows[2])
  chat.active.tools = []
  await cache.close()
  await cache.sweep()
  assert.deepEqual(await files(root), [])
})

test('reopening the cache retains the original only while IM still owns the message', async (t) => {
  const { chat, owner, ctx, io, router, temp, cache, root } = await setup(
    t,
    true,
  )
  media(owner, 'file', inline('%PDF-1.6'), 'report.pdf')
  cache.receive(chat, owner)
  assert.ok(await cache.read(chat, '12.2', 'exim_read_pdf'))
  await cache.close()
  const reopened = createAttachmentCache(ctx, temp, io, router)
  await reopened.sweep()
  assert.equal(
    (await reopened.read(chat, '12.2', 'exim_read_pdf')).data.toString(),
    '%PDF-1.6',
  )
  ctx.im.history.after = () => []
  assert.equal(await reopened.read(chat, '12.2', 'exim_read_pdf'), undefined)
  await reopened.sweep()
  assert.deepEqual(await files(root), [])
  await reopened.close()
})

test('Lark prefetch accepts only the receiving bot route for this message', async (t) => {
  const { chat, owner, ctx, router, cache } = await setup(t, true)
  chat.key = owner.chat.key = 'lark:1|group:a'
  router.state.subjects = { [chat.key]: chat }
  owner.key = 'lark:1|msg'
  const route = (id, key, type) =>
    'satori:lark/1/messages/' + id + '/resources/' + key + '?type=' + type
  const requests = []
  ctx.im.bot = () => ({
    getResourceUrl: route,
    ctx: {
      get: () => ({
        get: async (src) => {
          requests.push(src)
          return new Response('%PDF-1.7')
        },
      }),
    },
  })
  for (const id of ['other', 'msg']) {
    media(owner, 'file', route(id, 'res', 'file'), 'test.pdf')
    cache.receive(chat, owner)
    assert.equal(
      !!(await cache.read(chat, '12.2', 'exim_read_pdf')),
      id === 'msg',
    )
  }
  assert.deepEqual(requests, [route('msg', 'res', 'file')])
})
