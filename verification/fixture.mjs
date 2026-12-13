import http from 'node:http'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const { LlmAdapter } = await import(
  join(process.env.EXIM_HOST_PACKAGES, 'dsh-llm/lib/index.js')
)
export const inject = [
  'llm',
  'im',
  'tools',
  'agents',
  'agentPresets',
  'workspaceRegistry',
]
export async function apply(ctx) {
  if (!ctx.workspaceRegistry.list().length)
    await ctx.workspaceRegistry.create(process.env.DSH_HOME, 'Exim test')
  const sent = []
  const references = {}
  ctx.effect(() => ctx.im.sources.provide({ id: 'external', bot: 'qq:other' }))
  ctx.llm.registerAdapter(
    ['fixture'],
    new (class extends LlmAdapter {
      async listModels() {
        return [{ id: 'test', provider: 'fixture', name: 'test' }]
      }
      async *stream(options) {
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
          text = JSON.stringify({ join: true, seq: rows.at(-1).seq })
        } else if (options.system?.startsWith('Summarize decisions')) {
          text = 'Fixture response'
        } else if (
          JSON.stringify(options.messages.at(-1)).includes('背景暗号青竹')
        ) {
          const batch = JSON.parse(
            options.messages.at(-1).content[0].text.split('\n').at(-1),
          )
          text = '[[quote:' + batch.background[0].seq + ']]\n暗号是青竹'
        } else if (input.includes('薄荷绿') && input.includes('围巾搭吗')) {
          text = '薄荷绿很搭'
        } else if (input.includes('薯泥和奶盖')) {
          text = '我选薯泥'
        }
        yield { type: 'block-start', index: 0, blockType: 'text' }
        yield { type: 'text-delta', index: 0, text }
        yield { type: 'block-end', index: 0, block: { type: 'text', text } }
        yield { type: 'usage', usage: { inputTokens: 10, outputTokens: 4 } }
        yield { type: 'finish', reason: 'stop' }
      }
    })(),
  )
  async function permissions() {
    const records = ctx.im.sessions.list({ owner: 'dsh-exim' })
    const current = records.find((x) => x.bindings.length)
    const previous = records.find((x) => !x.bindings.length)
    const agent = ctx.agents.get(current.sessionId)
    if (!agent) return null
    const names = ctx.tools.getAll(agent).map((x) => x.name)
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
          return res.end(JSON.stringify(await permissions()))
        if (url.pathname === '/references')
          return res.end(JSON.stringify(references))
        if (url.pathname === '/sent') return res.end(JSON.stringify(sent))
        if (url.pathname === '/identify') {
          ctx.im.bot('qq:123|group:test').user = {
            id: 'bot',
            name: '测试机器人',
            isBot: true,
          }
          return res.end('true')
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
            },
          }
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
