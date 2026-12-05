import http from 'node:http'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const { LlmAdapter } = await import(
  join(process.env.EXIM_HOST_PACKAGES, 'dsh-llm/lib/index.js')
)
export const inject = ['llm', 'im', 'tools', 'agents', 'workspaceRegistry']
export async function apply(ctx) {
  if (!ctx.workspaceRegistry.list().length)
    await ctx.workspaceRegistry.create(process.env.DSH_HOME, 'Exim test')
  const sent = []
  ctx.llm.registerAdapter(
    ['fixture'],
    new (class extends LlmAdapter {
      async listModels() {
        return [{ id: 'test', provider: 'fixture', name: 'test' }]
      }
      async *stream(options) {
        if (JSON.stringify(options.messages).includes('slow request'))
          await delay(2500)
        const text = 'Fixture response'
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
        if (url.pathname === '/permissions')
          return res.end(JSON.stringify(await permissions()))
        if (url.pathname === '/sent') return res.end(JSON.stringify(sent))
        if (url.pathname === '/inject') {
          const bot = ctx.im.bot('qq:123|group:test')
          const frame = {
            t: 'GROUP_AT_MESSAGE_CREATE',
            d: {
              id: crypto.randomUUID(),
              group_openid: 'test',
              author: { member_openid: url.searchParams.get('sender') },
              content: url.searchParams.get('text'),
            },
          }
          for (const session of await bot.decodeDispatch(frame))
            await bot.receive(session)
        } else if (url.pathname !== '/token') {
          let body = ''
          for await (const chunk of req) body += chunk
          sent.push(JSON.parse(body).content)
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
