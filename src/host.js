import { randomUUID } from 'node:crypto'
import { realpath } from 'node:fs/promises'

const safeTools = [
  'im_history',
  'im_read',
  'im_members',
  'exim_history',
  'session_event_read',
  'session_event_search',
]
export function host(ctx, state) {
  const { im, workspaceRegistry: spaces, sessionPersistence: logs } = ctx
  const sessions = im.sessions
  const subject = (id) =>
    id && Object.values(state.subjects).find((s) => s.active?.id === id)
  const busy = (id) => !!id && ctx.agents.get(id)?.status === 'running'
  const owned = (id) => sessions.of(id)?.owner === 'dsh-exim'
  const sourceFor = (key) => {
    const chat = im.chat(key)
    if (!chat) return
    return im.config.sources.find(
      (x) =>
        x.id === chat.source &&
        (x.bot === '*' || x.bot === chat.bot) &&
        (!x.chats?.length || x.chats.includes(chat.ref.id)),
    )
  }
  // Web can resume the session before the IM host gets a chance to run its setup.
  function restrictRestored(agent) {
    const id = agent.session.id
    const record = sessions.of(id)
    const saved =
      subject(id)?.active ??
      Object.values(state.subjects)
        .flatMap((s) => s.history)
        .find((row) => row.id === id)
    const composition =
      record?.owner === 'dsh-exim' ? record.composition : saved?.composition
    if (composition) agent.ctx.tools.restrict(composition.restrict)
  }
  ctx.on('agent/created', ({ agent }) => restrictRestored(agent))
  for (const s of Object.values(state.subjects)) {
    for (const row of [...s.history, s.active]) {
      const agent = row && ctx.agents.get(row.id)
      if (agent) restrictRestored(agent)
    }
  }
  const visible = async (row, current) =>
    row.workspace === current.workspace &&
    !!spaces.get(row.workspace)?.sessionIds.includes(row.id) &&
    !!(await logs.stat(row.id))
  async function history(s) {
    return Promise.all(
      s.history.map(async (row) => ({
        ...row,
        available: !!s.active && (await visible(row, s.active)),
      })),
    )
  }
  ctx.tools.register({
    name: 'exim_history',
    description:
      'List previous session IDs and summaries for this chat. Use session_event_read for available originals.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    output: {
      schema: { type: 'string' },
      render: (_, text) => [{ type: 'text', text }],
    },
    async execute(_, exec) {
      const s = subject(exec.agent?.session.id)
      if (!s) throw Error('No active chat')
      return JSON.stringify(
        (await history(s)).map(({ id, summary, available }) => ({
          id,
          summary,
          available,
        })),
      )
    },
  })
  ctx.tools.guard((exec) => {
    const id = exec.agent?.session.id
    if (!id || (!owned(id) && !subject(id))) return
    const s = subject(id)
    if (
      !s ||
      !safeTools.includes(exec.name) ||
      !s.active.tools.includes(exec.name)
    )
      return 'Outside chat tool permissions'
    if (
      exec.name.startsWith('im_') &&
      exec.arguments.chat &&
      ![s.key, im.chat(s.key)?.ref.id].includes(exec.arguments.chat)
    )
      return 'Outside chat binding'
    if (exec.name.startsWith('session_event_')) {
      const target = exec.arguments.session_id ?? id
      if (
        target !== id &&
        !s.history.some(
          (r) =>
            r.id === target &&
            r.workspace === s.active.workspace &&
            spaces.get(r.workspace)?.sessionIds.includes(target),
        )
      )
        return 'Outside chat history'
    }
  })
  return {
    subject,
    history,
    busy,
    writable: (key) => !!sourceFor(key)?.writable,
    async restore(s) {
      const row = s.active
      // A crash can interrupt the two official bind calls before the local
      // snapshot commits. Roll the host back to the last committed binding.
      for (const candidate of sessions.list({
        owner: 'dsh-exim',
        chat: s.key,
      })) {
        if (
          candidate.meta?.subject === s.key &&
          candidate.sessionId !== row?.id
        )
          await sessions.bind(candidate.sessionId, [])
      }
      if (!row) return false
      const record = sessions.of(row.id)
      if (
        !record ||
        !owned(row.id) ||
        record.meta?.subject !== s.key ||
        !(await visible(row, row))
      )
        throw Error('会话已删除或工作区不可访问')
      if (record.bindings.some((binding) => binding.chat !== s.key))
        throw Error('绑定冲突')
      if (!record.bindings.length) await this.attach(s, row)
      await sessions.agent(row.id)
      return s.task && sessions.deliveredTo(record.key, s.task.id) === row.id
    },
    get: (key) => im.history.get(key),
    latest: (key) => im.history.latest(key)?.seq ?? 0,
    async prepare(s, id, c) {
      let record = id && sessions.of(id)
      if (
        id &&
        (!record ||
          !owned(id) ||
          record.bindings.length ||
          record.meta?.subject !== s.key ||
          busy(id) ||
          !(await logs.stat(id)))
      )
        throw Error('仅可恢复本主体空闲且未绑定的托管会话')
      const workspace = record?.meta.workspace ?? c.workspace
      const space = spaces.get(workspace)
      if (!space) throw Error('请选择工作区')
      const source = sourceFor(s.key)
      if ((record?.meta.writable ?? c.writable) && !source?.writable)
        throw Error('官方接入规则禁止写入')
      if (!record) {
        const cwd = await realpath(c.cwd || space.path)
        if (cwd !== (await realpath(space.path)))
          throw Error(
            '此版本 DSH 要求工作目录等于工作区目录。请为子目录建立工作区。',
          )
        const { agentPreset, provider, model } = c
        if (
          !(await ctx.agentPresets.list()).some((p) => p.id === agentPreset) ||
          !provider ||
          !model ||
          !ctx.llm.listProviders().some((p) => p.id === provider)
        )
          throw Error('请检查预设、提供商和模型')
        if (c.tools.some((t) => !safeTools.includes(t)))
          throw Error('群聊工具范围仅支持 ' + safeTools.join(', '))
        const tools = c.tools.filter((t) => c.readable || !t.startsWith('im_'))
        record = await sessions.ensure({
          key: 'exim:' + randomUUID(),
          owner: 'dsh-exim',
          bindings: [],
          composition: {
            cwd,
            agentPreset,
            provider,
            model,
            restrict: { allow: tools },
          },
          meta: {
            subject: s.key,
            workspace,
            writable: c.writable,
            readable: c.readable,
          },
        })
      }
      const agent = await sessions.agent(record.sessionId)
      const exposed = ctx.tools.getAll(agent).map((tool) => tool.name)
      if (
        exposed.some(
          (name) => !record.composition.restrict.allow.includes(name),
        ) ||
        record.composition.restrict.allow.some(
          (name) => !exposed.includes(name),
        )
      )
        throw Error('实际工具与白名单不一致，请选择 exim-chat 并核对工具')
      if (!id) {
        const { agentPreset, provider, model } = record.composition
        if (ctx.agentPresets.presetForSession(agent.session) !== agentPreset)
          agent.session.append('agent-preset/selected', { agentPreset })
        agent.model.select({ provider, model })
      }
      if (!space.sessionIds.includes(record.sessionId))
        await space.attachSession(record.sessionId)
      return {
        id: record.sessionId,
        workspace,
        writable: record.meta.writable,
        readable: record.meta.readable,
        tools: record.composition.restrict.allow,
        composition: record.composition,
        start: Date.now(),
      }
    },
    attach: (s, row) =>
      sessions.bind(row.id, [
        { chat: s.key, home: true, writable: row.writable },
      ]),
    detach: (row) => (owned(row.id) ? sessions.bind(row.id, []) : undefined),
    stop: (s) => sessions.stop(s.active.id),
    deliver: (s, d) =>
      sessions.deliver(s.active.id, {
        ...d,
        content: [{ type: 'text', text: d.content }],
      }),
    async reply(s, m, text) {
      if (!s.active.writable) return
      const result = await im.send(s.key, text, {
        session: s.active.id,
        quote: m.key,
        operationId: 'exim:ack:' + m.key,
      })
      if (result.status !== 'confirmed') s.error = '指令或队列回执未确认'
    },
    async publish(s, text) {
      const key = s.task.trigger
      const result = await im.send(s.key, text, {
        session: s.active.id,
        operationId: 'exim:result:' + s.task.id,
        ...(key && im.history.get(key) && { quote: key }),
      })
      return result.status === 'confirmed'
    },
    async judge(c, kind, data) {
      let text = ''
      for await (const chunk of ctx.llm.stream({
        provider: c.judgeProvider || c.provider,
        model: c.judgeModel || c.model,
        system: c[kind + 'Prompt'],
        messages: [
          {
            role: 'user',
            content: [{ type: 'text', text: JSON.stringify(data) }],
          },
        ],
        signal: AbortSignal.timeout(45000),
        maxTokens: 1200,
      }))
        if (chunk.type === 'text-delta') text += chunk.text
      if (!text.trim()) throw Error('判断模型未返回文本')
      return kind === 'summary'
        ? text.trim()
        : JSON.parse(text.trim().replace(/^\x60{3}(?:json)?|\x60{3}$/g, ''))
    },
    async transcript(row) {
      if (!(await visible(row, row))) throw Error('原会话不可访问')
      await logs.flush()
      const handle = await logs.open(row.id, 'read')
      try {
        const { events } = await handle.read(0)
        return events
          .filter(
            (e) =>
              e.time >= row.start &&
              e.time <= row.end &&
              ['user/message', 'assistant/message'].includes(e.type),
          )
          .map((e) => [
            e.type,
            (e.data.message ?? e.data).content
              .filter((b) => b.type === 'text')
              .map((b) => b.text)
              .join('\n'),
          ])
          .map((line) => JSON.stringify(line))
          .join('\n')
          .slice(-32000)
      } finally {
        await handle.close()
      }
    },
  }
}
