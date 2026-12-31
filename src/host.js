import {
  sessionsOf,
  sameOwner,
  registerContext,
  contextTool,
  memberWork,
} from './member-sessions.js'
import { reportChat, reportMessage, progress } from './report-chat.js'
import { boundChat, setChat, workspacePath } from './im-compat.js'
import { randomUUID } from 'node:crypto'
import { realpath } from 'node:fs/promises'
import { chatContext, groupStyle } from './conversation.js'

import { availableTools, safeTools } from './catalog.js'
import { checkImages, grants } from './grants.js'
import { biliTools } from './bili.js'
import { managedTool, observeMcp } from './mcp.js'
import { admission } from './accounts.js'
import { memberAllows } from './member-access.js'
import { isBlocked, routes, sameTools } from './settings.js'
export function host(ctx, state) {
  const { im, workspaceRegistry: spaces, sessionPersistence: logs } = ctx
  const sessions = im.sessions
  const access = grants(ctx)
  observeMcp(ctx)
  const subject = (id) =>
    id && sessionsOf(state).find((s) => s.active?.id === id)
  // Drop host UI instructions before Tavern assembles the selected character.
  const hostSections = new Set([
    'harness:identity',
    'context:file-reference',
    'ui:deliverable-file-references',
    'harness:source',
    'app:web-surface',
    'tool:im',
    'tool:session-query',
  ])
  ctx.on(
    'system-prompt/assemble',
    (assembly, { session }, next) => {
      const s = session && subject(session.id)
      if (s?.active.composition.agentPreset === 'exim-chat') {
        assembly.sections = assembly.sections.filter(
          (section) => !hostSections.has(section.name),
        )
        assembly.sections.push({
          name: 'exim:chat-context',
          order: 490,
          text: chatContext(s.direct),
        })
        if (!s.direct)
          assembly.sections.push({
            name: 'exim:group-style',
            order: 500,
            text: groupStyle,
          })
      }
      return next()
    },
    { prepend: true },
  )
  const busy = (id) => !!id && ctx.agents.get(id)?.status === 'running'
  const owned = (id) => sessions.of(id)?.owner === 'dsh-exim'
  const writable = (key, sender) =>
    !!admission(ctx, state, im.chat(key), sender)?.writable
  registerContext(
    ctx,
    subject,
    (s, sender) => isBlocked(state, s, sender) || !writable(s.key, s.member),
  )
  const canBind = (key) => !!admission(ctx, state, im.chat(key))?.canBind
  // The stdio client discovers tools asynchronously on a cold start. RC1
  // rejects an unknown grant, so wait without weakening the saved allowlist.
  async function waitForMcp(names) {
    const pending = names.filter((name) => name.startsWith('mcp__'))
    if (!pending.length) return
    // tools/change can precede the status handle's registration. Check both
    // after the change, including the case of a late manager activation.
    const deadline = Date.now() + 30000
    while (
      !pending.every((name) => {
        const tool = ctx.tools.get(name)
        return biliTools.includes(name) ? !!tool : managedTool(ctx, name, tool)
      })
    ) {
      if (Date.now() >= deadline) throw Error('请检查已授权的 MCP 服务是否启动')
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
  }
  // Web can resume the session before the IM host gets a chance to run its setup.
  async function restrictRestored(agent) {
    const id = agent.session.id
    const record = sessions.of(id)
    const saved =
      subject(id)?.active ??
      sessionsOf(state)
        .flatMap((s) => s.history)
        .find((row) => row.id === id)
    const composition =
      record?.owner === 'dsh-exim' ? record.composition : saved?.composition
    if (!composition) return
    // Web can claim a blank session with the default preset. RC1 validates
    // every allowed name against the mounted preset, including history tools.
    const { agentPreset, restrict } = composition
    await waitForMcp(restrict.allow)
    if (ctx.agentPresets.composedPreset(agent.ctx) !== agentPreset)
      await ctx.agentPresets.select(agent, agentPreset)
    await access.apply(agent, composition)
  }
  ctx.on('agent/created', ({ agent }) => restrictRestored(agent))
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
    const s = subject(id)
    if (!s) {
      // A historical session can resume from Web after IM retires it.
      // Keep it read-only even when it no longer has a live IM record.
      if (
        biliTools.includes(exec.name) ||
        (id &&
          (owned(id) ||
            sessionsOf(state).some((chat) =>
              chat.history?.some((row) => row.id === id),
            )))
      )
        return 'Outside chat tool permissions'
      return
    }
    if (exec.name === contextTool && !s.member) return 'Not a member session'
    if (
      s.member &&
      (!memberWork(im, s) ||
        (exec.name !== contextTool &&
          (!s.parent.active.tools.includes(exec.name) ||
            !s.parent.policy.tools.includes(exec.name))))
    )
      return 'Outside member session'
    if (
      s.unavailable ||
      s.task?.denied ||
      !writable(s.key, s.task?.sender) ||
      isBlocked(state, s, s.task?.sender) ||
      (!safeTools.includes(exec.name) &&
        !managedTool(ctx, exec.name, exec.definition)) ||
      !s.active.tools.includes(exec.name)
    )
      return 'Outside chat tool permissions'
    if (!memberAllows(im, s, exec.name))
      return 'Outside member tool permissions'
    if (
      exec.name.startsWith('im_') &&
      exec.arguments.chat &&
      ![s.key, im.chat(s.key)?.ref.id].includes(exec.arguments.chat)
    )
      return 'Outside chat binding'
    if (exec.name === 'im_read_image') {
      const source = im.config.media?.source
      if (!source || source.file || source.internal)
        return 'Chat images require restricted media sources'
    }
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
    memberWork: (s) => memberWork(im, s),
    updateTools: access.update,
    current(row) {
      const agent = row && ctx.agents.get(row.id)
      if (!agent) return
      const { model, provider } = agent.model.current() ?? row.composition
      return {
        model,
        provider,
        tools: ctx.tools.getAll(agent).map((t) => t.name),
      }
    },
    async restrictLive() {
      for (const s of sessionsOf(state)) {
        for (const row of [...s.history, s.active]) {
          const agent = row && ctx.agents.get(row.id)
          if (agent) await restrictRestored(agent)
        }
      }
    },
    history,
    busy,
    writable,
    canBind,
    accepts(m) {
      const rule = admission(ctx, state, m.chat, m.sender.id)
      return !!rule && (m.addressed || rule.store === 'all')
    },
    async restore(s) {
      const row = s.active
      // A crash can interrupt the two official bind calls before the local
      // snapshot commits. Roll the host back to the last committed binding.
      for (const candidate of sessions.list({
        owner: 'dsh-exim',
        chat: s.key,
      })) {
        if (sameOwner(s, candidate) && candidate.sessionId !== row?.id)
          await setChat(sessions, candidate.sessionId)
      }
      if (!row) return false
      const record = sessions.of(row.id)
      if (
        !record ||
        !owned(row.id) ||
        !sameOwner(s, record) ||
        !(await visible(row, row))
      )
        throw Error('会话已删除或工作区不可访问')
      const chat = boundChat(record)
      if (chat !== undefined && chat !== s.key) throw Error('绑定冲突')
      if (chat === undefined) await this.attach(s, row)
      await waitForMcp(row.tools)
      if (!sameTools(record.composition.restrict.allow, row.tools)) {
        // The local snapshot commits last. Recover interrupted batch saves.
        const latest = sessions.get(row.id)
        await sessions.ensure({ ...latest, composition: row.composition })
        await access.apply(await sessions.agent(row.id), row.composition)
      } else await sessions.agent(row.id)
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
          boundChat(record) !== undefined ||
          !sameOwner(s, record) ||
          busy(id) ||
          !(await logs.stat(id)))
      )
        throw Error('仅可恢复本主体空闲且未绑定的托管会话')
      const workspace = record?.meta.workspace ?? c.workspace
      const space = spaces.get(workspace)
      if (!space) throw Error('请选择工作区')
      if (!canBind(s.key))
        throw Error('请先在机器人配置的接入规则中允许发送消息')
      if (record?.meta.writable === false)
        throw Error('旧会话为只读，请新建会话')
      if (!record) {
        const cwd = await realpath(workspacePath(spaces, space))
        const { agentPreset, provider, model } = c
        if (
          !(await ctx.agentPresets.list()).some(
            (p) => !p.broken && p.id === agentPreset,
          ) ||
          !provider ||
          !model ||
          !(await ctx.llm.isModelInCatalog(provider, model))
        )
          throw Error('请检查预设、提供商和模型')
        await waitForMcp(c.tools)
        const available = availableTools(ctx)
        if (s.member) available.push(contextTool)
        if (c.tools.some((t) => !available.includes(t)))
          throw Error('当前可用群聊工具为 ' + available.join(', '))
        const tools = c.tools
        await checkImages(ctx, tools, { provider, model })
        record = await sessions.ensure({
          key: 'exim:' + randomUUID(),
          owner: 'dsh-exim',
          ...(sessions.setChat ? {} : { bindings: [] }),
          composition: {
            cwd,
            agentPreset,
            provider,
            model,
            restrict: { allow: tools },
          },
          meta: {
            subject: s.key,
            ...(s.member && { member: s.member }),
            workspace,
            writable: true,
          },
        })
      }
      if (id) await waitForMcp(record.composition.restrict.allow)
      const agent = await sessions.agent(record.sessionId)
      if (id) {
        // Restoring history must not restore revoked grants or silently add
        // permissions the historical binding never had.
        const before = record.composition.restrict.allow
        const allow = before.filter((name) => c.tools.includes(name))
        if (!sameTools(before, allow)) {
          const composition = { ...record.composition, restrict: { allow } }
          try {
            await access.apply(agent, composition)
            record = await sessions.ensure({ ...record, composition })
          } catch (error) {
            await access.apply(agent, record.composition)
            throw error
          }
        }
      }
      const exposed = ctx.tools.getAll(agent).map((tool) => tool.name)
      if (!sameTools(exposed, record.composition.restrict.allow))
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

        tools: record.composition.restrict.allow,
        composition: record.composition,
        start: Date.now(),
      }
    },
    attach: (s, row) => setChat(sessions, row.id, s.key, row.writable),
    detach: (row) => (owned(row.id) ? setChat(sessions, row.id) : undefined),
    stop: (s) => sessions.stop(s.active.id),
    deliver: (s, d) =>
      sessions.deliver(s.active.id, {
        ...d,
        content: [{ type: 'text', text: d.content }],
      }),
    async reply(s, m, text) {
      if (s.active?.writable === false || !writable(s.key, m.sender.id)) return
      const result = await im.send(s.key, text, {
        session: s.active?.id,
        quote: m.key,
        operationId: 'exim:ack:' + m.key,
      })
      if (result.status !== 'confirmed') s.error = '指令或队列回执未确认'
    },
    progress: (s, phase) => progress(im, s, writable, phase),
    async publish(s, text, key, part = 0) {
      if (!writable(s.key, s.task.sender)) return false
      const result = await im.send(
        s.key,
        reportChat(s) && s.task.memberTrigger ? reportMessage(text) : text,
        {
          session: s.active.id,
          operationId: part
            ? 'exim:part:' + part + ':' + s.task.id
            : 'exim:result:' + s.task.id,
          ...(key && im.history.get(key) && { quote: key }),
        },
      )
      return result.status === 'confirmed'
    },
    async judge(c, kind, data) {
      let text = ''
      for await (const chunk of ctx.llm.stream({
        ...routes(c).judge,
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
