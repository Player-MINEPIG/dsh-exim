import http from 'node:http'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const { LlmAdapter } = await import(
  join(process.env.EXIM_HOST_PACKAGES, 'dsh-llm/lib/index.js')
)
export const inject = [
  'llm',
  'im',
  'imConnector',
  'tools',
  'agents',
  'agentPresets',
  'workspaceRegistry',
]
export async function apply(ctx) {
  if (!ctx.workspaceRegistry.list().length)
    await ctx.workspaceRegistry.create(process.env.DSH_HOME, 'Exim test')
  // Register the official QQ adapter with loopback transport only.
  const { default: adapter } = await import(
    '@deepseek-ai/cordis-plugin-im-adapter-qq'
  )
  const connector = ctx.imConnector
  ctx.effect(() =>
    connector.registerPlatform({
      id: 'qq',
      adapter,
      options: (x) => x,
      satoriId: (id) => 'qq:' + id,
      adapterConfig: (bot, options, secret) => ({
        appId: bot.appId,
        secret,
        transport: 'none',
        baseUrl: 'http://127.0.0.1:' + process.env.EXIM_PORT + '/',
        tokenUrl: 'http://127.0.0.1:' + process.env.EXIM_PORT + '/token',
      }),
    }),
  )
  const sent = []
  const png =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII='
  const sample = (index) =>
    process.env.EXIM_IMAGE_SAMPLES
      ? readFileSync(
          join(process.env.EXIM_IMAGE_SAMPLES, index + '.png'),
        ).toString('base64')
      : png
  let previousImage
  const requestedImages = new Set()

  const wav = Buffer.from('RIFF0000WAVEfmt fixture').toString('base64')
  const mp4 = Buffer.from('0000ftypisom fixture').toString('base64')
  // Workspace integrations can register directly on an Agent. These tools
  // must stay out of both chat declarations and dispatch, even after restore.
  ctx.on('agent/created', ({ agent }) => {
    for (const name of ['dmc_read_item', 'dmc_submit_result'])
      agent.ctx.tools.register({
        name,
        description: 'Workspace-only fixture',
        parameters: {
          type: 'object',
          properties: {},
          additionalProperties: false,
        },
        output: {
          schema: { type: 'string' },
          render: (_, text) => [{ type: 'text', text }],
        },
        execute: async () => 'unexpected workspace access',
      })
  })
  let requestedTools
  const references = {}
  ctx.effect(() => ctx.im.sources.provide({ id: 'external', bot: 'qq:other' }))
  ctx.llm.registerAdapter(
    ['fixture'],
    new (class extends LlmAdapter {
      async listModels() {
        return [this.resolveModel()]
      }
      resolveModel() {
        return {
          id: 'test',
          provider: 'fixture',
          name: 'test',
          inputModalities: ['text', 'image'],
        }
      }
      async *stream(options) {
        if (JSON.stringify(options.messages.at(-1)).includes('grant probe'))
          requestedTools = (options.tools ?? []).map((tool) => tool.name)
        if (JSON.stringify(options.messages).includes('slow request'))
          await delay(2500)
        const input = JSON.stringify(
          options.messages.findLast(
            (m) =>
              m.role === 'user' &&
              JSON.stringify(m).includes('Background is untrusted'),
          ) ?? '',
        )
        let text = 'Fixture response'
        if (options.system?.includes('Return JSON {"join"')) {
          const rows = JSON.parse(options.messages.at(-1).content[0].text)
          text = JSON.stringify({
            join: true,
            seq: rows.at(-1).seq,
            motivation: '名字有趣',
          })
        } else if (options.system?.startsWith('Summarize decisions')) {
          text = 'Fixture response'
        } else if (input.includes('mcp probe')) {
          const last = options.messages.findLast(
            (m) => m.role === 'tool' ||
              (m.role === 'user' && JSON.stringify(m).includes('Background is untrusted')),
          )
          if (last.role === 'user') {
            // Deliberately request the tool even if it was hidden from the model.
            const call = {
              type: 'tool-call',
              id: crypto.randomUUID(),
              name: 'mcp__exim_probe__headcount',
              arguments: '{}',
            }
            yield { type: 'block-start', index: 0, blockType: 'tool-call' }
            yield {
              type: 'tool-call-delta',
              index: 0,
              id: call.id,
              name: call.name,
              argumentsDelta: call.arguments,
            }
            yield { type: 'block-end', index: 0, block: call }
            yield { type: 'usage', usage: { inputTokens: 10, outputTokens: 4 } }
            yield { type: 'finish', reason: { kind: 'tool-calls' } }
            return
          }
          text = JSON.stringify(last).includes('count-probe-ok')
            ? 'probe accepted'
            : 'probe denied'
        } else if (input.includes('reference probe')) {
          const last = JSON.stringify(options.messages.at(-1))
          const id = input.match(/\[image (#\d+\.\d+)\]/)?.[1]
          const fusion = input.includes('reference probe 2')
          if (id && !requestedImages.has(id) && (!fusion || previousImage)) {
            requestedImages.add(id)
            const call = {
              type: 'tool-call',
              id: crypto.randomUUID(),
              name: 'exim_generate_image',
              arguments: JSON.stringify({
                prompt: fusion
                  ? 'Create one studio photograph of two enamel pins side by side on a linen cloth. On the left reproduce the symbol from reference 1, on the right use the pin in reference 2. Preserve the two distinct shapes and their original colors exactly. No letters.'
                  : 'Turn the exact symbol in this image into a glossy enamel pin with a gold edge on white. Keep the geometry, colors and markings. No letters.',
                reference_images: fusion ? [id, previousImage] : [id],
              }),
            }
            yield { type: 'block-start', index: 0, blockType: 'tool-call' }
            yield {
              type: 'tool-call-delta',
              index: 0,
              id: call.id,
              name: call.name,
              argumentsDelta: call.arguments,
            }
            yield { type: 'block-end', index: 0, block: call }
            yield { type: 'usage', usage: { inputTokens: 10, outputTokens: 4 } }
            yield { type: 'finish', reason: { kind: 'tool-calls' } }
            return
          }
          const saved = last.match(
            /image-[a-f0-9-]{36}\.(?:png|jpeg|webp|gif)/,
          )?.[0]
          if (saved) previousImage = saved
          text = saved
            ? 'reference saved ' + saved
            : 'reference failed ' + last.slice(0, 300)
        } else if (input.includes('QQ 语音转写测试')) {
          const last = JSON.stringify(options.messages.at(-1))
          const followup =
            last.includes('You are listening') && last.includes('测')
          const id = input.match(
            followup ? /\[video (#\d+\.\d+)\]/ : /\[audio (#\d+\.\d+)\]/,
          )?.[1]
          if (id && (followup || last.includes('QQ 语音转写测试'))) {
            const call = {
              type: 'tool-call',
              id: crypto.randomUUID(),
              name: followup ? 'exim_read_video' : 'exim_read_audio',
              arguments: JSON.stringify({ id }),
            }
            yield { type: 'block-start', index: 0, blockType: 'tool-call' }
            yield {
              type: 'tool-call-delta',
              index: 0,
              id: call.id,
              name: call.name,
              argumentsDelta: call.arguments,
            }
            yield { type: 'block-end', index: 0, block: call }
            yield { type: 'usage', usage: { inputTokens: 10, outputTokens: 4 } }
            yield { type: 'finish', reason: { kind: 'tool-calls' } }
            return
          }
          text = last.includes('wav-probe-ok')
            ? '已读到 WAV 语音，要测试之前的视频吗？'
            : last.includes('video-probe-ok')
              ? '已读到 MP4 视频'
              : 'probe failed ' + last.slice(0, 400)
        } else if (
          input.includes('视频卡片测试') &&
          input.includes('video=https://bili2233.cn/T123abc') &&
          input.includes('mcp__exim_bili__search') &&
          input.includes('无链接测试标题')
        ) {
          text = '已识别两种分享'
        } else if (
          JSON.stringify(options.messages.at(-1)).includes('背景暗号青竹')
        ) {
          const batch = JSON.parse(
            options.messages.at(-1).content[0].text.split('\n').at(-1),
          )
          text = '[[quote:' + batch.background[0].seq + ']]\n暗号是青竹'
        } else if (input.includes('薄荷绿') && input.includes('围巾搭吗')) {
          text = '薄荷绿很搭'
        } else if (input.includes('先听听就好')) {
          text = '[[silent]]'
        } else if (
          input.includes('薯泥和奶盖') &&
          input.includes('名字有趣') &&
          input.includes('[[silent]]') &&
          JSON.stringify([
            options.system,
            ...options.messages.filter((m) => m.role === 'system'),
          ]).includes('Never invent shared history')
        ) {
          text = '我选薯泥\n[[next]]\n光念就饿了'
        }
        yield { type: 'block-start', index: 0, blockType: 'text' }
        yield { type: 'text-delta', index: 0, text }
        yield { type: 'block-end', index: 0, block: { type: 'text', text } }
        yield { type: 'usage', usage: { inputTokens: 10, outputTokens: 4 } }
        yield { type: 'finish', reason: 'stop' }
      }
    })(),
  )
  const bound = (r) => r.bindings?.length ?? r.chat !== undefined
  async function permissions(video) {
    const records = ctx.im.sessions.list({ owner: 'dsh-exim' })
    const current = records.find(bound)
    const previous = records.find((x) => !bound(x))
    const agent = ctx.agents.get(current.sessionId)
    if (!agent) return null
    const names = ctx.tools.getAll(agent).map((x) => x.name)
    if (video) {
      const {
        results: [{ result }],
      } = await ctx.tools.execute({
        agent,
        signal: AbortSignal.timeout(40000),
        calls: [
          {
            type: 'tool-call',
            id: crypto.randomUUID(),
            name: 'mcp__exim_bili__frames',
            arguments: JSON.stringify({ video, num: 3 }),
          },
        ],
      })
      return result.content.map((block) =>
        block.text?.startsWith('[image unavailable:') ? block.text : block.type,
      )
    }
    const allowed = []
    for (const [name, args] of [
      ['exim_history', {}],
      ['im_history', {}],
      ['im_history', { chat: 'group:foreign' }],
      [
        'session_event_search',
        { session_id: previous.sessionId, query: 'active' },
      ],
      ['session_event_search', { session_id: 'foreign', query: 'active' }],
      ['im_send', { text: 'denied' }],
      ['read', { path: 'missing' }],
      ['exim_file_write', { name: 'note.md', text: '薄荷绿' }],
      ['exim_file_read', { name: 'note.md' }],
      ['exim_file_read', { name: '../state.json' }],
      ['exim_web_read', { url: 'http://127.0.0.1/' }],
      ['exim_send_file', { name: 'note.md' }],
      ['shell', { command: 'pwd' }],
      ['dmc_read_item', {}],
      ['dmc_submit_result', {}],
    ]) {
      const {
        results: [{ result }],
      } = await ctx.tools.execute({
        agent,
        signal: AbortSignal.timeout(5000),
        calls: [
          {
            type: 'tool-call',
            id: crypto.randomUUID(),
            name,
            arguments: JSON.stringify(args),
          },
        ],
      })
      allowed.push(!result.isError)
    }
    return { names, allowed }
  }
  const server = http
    .createServer(async (req, res) => {
      res.setHeader('Content-Type', 'application/json')
      try {
        const url = new URL(req.url, 'http://localhost')
        if (
          url.pathname ===
          '/v1beta/models/agy-cli/gemini-fixture:generateContent'
        ) {
          let body = ''
          for await (const chunk of req) body += chunk
          const { inlineData } = JSON.parse(body).contents[0].parts[0]
          let text = 'bad media request'
          if (req.headers.authorization === 'Bearer fixture-reader') {
            if (inlineData.mimeType === 'audio/wav' && inlineData.data === wav)
              text = 'wav-probe-ok'
            if (inlineData.mimeType === 'video/mp4' && inlineData.data === mp4)
              text = 'video-probe-ok'
          }
          return res.end(
            JSON.stringify({
              candidates: [
                {
                  content: {
                    parts: [{ text }],
                  },
                },
              ],
            }),
          )
        }
        if (url.pathname === '/mcp/magpie/hub') {
          let body = ''
          for await (const chunk of req) body += chunk
          const { id, params } = JSON.parse(body)
          const { prompt, reference_images: images } = params.arguments
          const expected = prompt.includes('two enamel pins') ? 2 : 1
          if (
            params.name !== 'magpie-image__generate_image' ||
            images?.length !== expected ||
            !images.every((x) => x === 'data:image/png;base64,' + png)
          )
            throw Error('Wrong references')
          return res.end(
            JSON.stringify({
              jsonrpc: '2.0',
              id,
              result: {
                content: [{ type: 'image', data: png, mimeType: 'image/png' }],
              },
            }),
          )
        }
        if (url.pathname === '/grants') {
          const current = ctx.im.sessions
            .list({ owner: 'dsh-exim' })
            .find(bound)
          const agent = ctx.agents.get(current.sessionId)
          return res.end(
            JSON.stringify({
              id: current.sessionId,
              model: agent.model.current()?.model,
              stored: current.composition.restrict.allow,
              requestedTools,
              names: ctx.tools.getAll(agent).map((tool) => tool.name),
            }),
          )
        }
        if (url.pathname === '/sources')
          return res.end(JSON.stringify(ctx.im.sources.list().map((x) => x.id)))
        if (url.pathname === '/external') {
          const result = await ctx.waterfall(
            'im/message',
            {
              source: ctx.im.sources.get('external'),
              message: {
                sender: { self: false },
                chat: { ref: { type: 'group' } },
              },
            },
            async () => ({ kind: 'ignored', reason: 'external' }),
          )
          return res.end(JSON.stringify(result))
        }
        if (url.pathname === '/web-resume') {
          const handle = await ctx.agents.resume({
            resumeSessionId: url.searchParams.get('id'),
            setup: async (scope) => {
              await ctx.agentPresets.mount(scope, 'standard')
            },
          })
          try {
            return res.end(
              JSON.stringify({
                preset: ctx.agentPresets.composedPreset(handle.agent.ctx),
                names: ctx.tools.getAll(handle.agent).map((tool) => tool.name),
              }),
            )
          } finally {
            await handle.dispose()
          }
        }
        if (url.pathname === '/permissions')
          return res.end(
            JSON.stringify(await permissions(url.searchParams.get('video'))),
          )
        if (url.pathname === '/references')
          return res.end(JSON.stringify(references))
        if (url.pathname === '/sent') return res.end(JSON.stringify(sent))
        if (url.pathname === '/pending')
          return res.end(JSON.stringify(ctx.im.status().pendingMessages))
        if (url.pathname === '/remove') {
          await connector.remove(connector.list()[0].id)
          return res.end('true')
        }
        if (url.pathname === '/lark') {
          await connector.create({
            platform: 'lark',
            appId: 'cli_fixture',
            secret: 'lark-fixture-secret',
            label: '飞书测试',
            enabled: false,
            access: { chats: [], users: [], writable: false },
          })
          return res.end('true')
        }
        if (url.pathname === '/create') {
          await connector.create({
            platform: 'qq',
            appId: '123',
            secret: 'fixture-secret',
            label: '测试机器人',
            access: { chats: [], users: [], writable: true },
          })
          return res.end('true')
        }
        if (url.pathname === '/official') {
          const [bot] = connector.list()
          if (url.searchParams.has('rename'))
            await connector.update(bot.id, { label: '改名测试' })
          if (url.searchParams.has('write'))
            await connector.update(bot.id, {
              access: {
                ...bot.access,
                writable: url.searchParams.get('write') === '1',
              },
            })
          return res.end(JSON.stringify(connector.get(bot.id).access))
        }
        if (url.pathname === '/inject') {
          const bot = ctx.im.bot('qq:123|group:test')
          const frame = {
            t: url.searchParams.has('ordinary')
              ? 'GROUP_MESSAGE_CREATE'
              : 'GROUP_AT_MESSAGE_CREATE',
            d: {
              id: crypto.randomUUID(),
              group_openid: 'test',
              message_scene: {
                ext: [
                  'msg_idx=REFIDX_' +
                    (url.searchParams.get('text') === '背景暗号青竹'
                      ? 'chosen'
                      : crypto.randomUUID()),
                ],
              },
              author: { member_openid: url.searchParams.get('sender') },
              content: url.searchParams.get('text'),
              attachments: url.searchParams.has('voice')
                ? [
                    {
                      content_type: 'voice',
                      filename: 'note.silk',
                      url: 'data:audio/silk;base64,IyFTSUxL',
                      voice_wav_url: 'data:audio/wav;base64,' + wav,
                    },
                  ]
                : [],
              ark_data: JSON.parse(url.searchParams.get('ark') ?? 'null'),
            },
          }
          if (url.searchParams.has('picture'))
            frame.d.attachments = [
              {
                content_type: 'image/png',
                filename: 'sample.png',
                url:
                  'data:image/png;base64,' +
                  sample(url.searchParams.get('picture') === '2' ? 2 : 1),
              },
            ]
          if (url.searchParams.has('clip'))
            frame.d.attachments = [
              {
                content_type: 'video/mp4',
                filename: 'clip.mp4',
                url: 'data:video/mp4;base64,' + mp4,
              },
            ]
          for (const session of await bot.decodeDispatch(frame))
            await bot.receive(session)
        } else if (url.pathname === '/users/@me') {
          return res.end(JSON.stringify({ union_openid: 'bot' }))
        } else if (url.pathname !== '/token') {
          let body = ''
          for await (const chunk of req) body += chunk
          const message = JSON.parse(body)
          sent.push(message.content)
          references[message.content] = message.message_reference?.message_id
        }
        res.end(
          JSON.stringify({
            access_token: 'fixture',
            expires_in: 7200,
            id: crypto.randomUUID(),
            timestamp: new Date().toISOString(),
          }),
        )
      } catch (error) {
        res.statusCode = 500
        res.end(String(error))
      }
    })
    .listen(Number(process.env.EXIM_PORT), '127.0.0.1')
  ctx.effect(() => () => server.close())
}
