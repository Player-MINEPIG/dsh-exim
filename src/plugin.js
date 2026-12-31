import {
  loadSessions,
  members,
  sessionsOf,
  validLane,
} from './member-sessions.js'
import { guardPublications, workspacePath } from './im-compat.js'
import { loadStewardRoute, routeStewardOwner } from './steward-routing.js'
import { migrate } from './migrate.js'
import {
  accounts,
  changeAccount,
  managedSource,
  defaultRule,
  initAccounts,
  ruleTemplate,
} from './accounts.js'
import fs from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import path from 'node:path'
import { Router } from './router.js'
import { registerFiles } from './files.js'
import { maxReferences, registerMedia } from './media.js'
import { createAttachmentCache } from './attachment-cache.js'
import { registerAttachments, restrictedDownloads } from './attachments.js'
import { registerWeb } from './web.js'
import { changesFor } from './grants.js'
import { host } from './host.js'
import { availableTools, checkSettings, models } from './catalog.js'
import { defaults, allowed } from './settings.js'

export const name = 'dsh-exim'
export const inject = [
  'im',
  'imConnector',
  'tools',
  'agents',
  'agentPresets',
  'llm',
  'workspaceRegistry',
  'sessionPersistence',
]
export async function apply(
  ctx,
  { storageDir, imageSettingsPath, geminiSettingsPath, geminiModel },
) {
  const stewardRoute = await loadStewardRoute()
  fs.mkdirSync(storageDir, { recursive: true, mode: 0o700 })
  const file = path.join(storageDir, 'state.json')
  const state = fs.existsSync(file)
    ? JSON.parse(fs.readFileSync(file, 'utf8'))
    : { global: {}, subjects: {} }
  migrate(state)
  initAccounts(ctx.im, state)
  loadSessions(state, storageDir)
  function save() {
    fs.writeFileSync(file + '.tmp', JSON.stringify(state), {
      mode: 0o600,
      flush: true,
    })
    fs.renameSync(file + '.tmp', file)
  }
  save()
  const io = host(ctx, state)
  const router = new Router(state, io, save)
  const files = registerFiles(ctx, storageDir, io.subject)
  registerMedia(ctx, files, io.subject, io.writable, (s) => router.config(s), {
    imageSettingsPath,
    storageDir,
    accepts: io.accepts,
    blocked: (chat, sender) => router.blocked(chat, sender),
  })
  const cache = createAttachmentCache(ctx, storageDir, io, router)
  router.attachmentCache = cache
  registerAttachments(ctx, io, router, {
    geminiSettingsPath,
    geminiModel,
    cache,
  })
  registerWeb(ctx, io.subject)
  // Restored allowlists may refer to any of the tools registered above.
  await io.restrictLive()
  Object.assign(ctx.im.config, state.retention)
  const subjects = () => Object.values(state.subjects)
  const failed = (s) => {
    s.error = '操作失败，请检查接入、模型或会话状态'
    save()
  }
  ctx.on(
    'im/message',
    async (event, next) => {
      const owner = await routeStewardOwner(ctx, event, stewardRoute)
      if (owner !== undefined) return owner
      if (!managedSource(state, event.message.chat)) return next()
      const { message, bot } = event
      await router.receive(message, bot.selfId)
      return { kind: 'handled', by: name }
    },
    { prepend: true },
  )
  guardPublications(ctx, (out) => {
    const ack = out.options.operationId?.startsWith('exim:ack:')
    const s = ack ? state.subjects[out.chat] : io.subject(out.options.session)
    const sender = ack ? io.get(out.options.quote)?.sender.id : s?.task?.sender
    if (ack && (!s || !sender)) return 'Unknown receipt'
    if (
      !s &&
      out.options.session &&
      ctx.im.sessions.of(out.options.session)?.owner === name
    )
      return 'Unbound session'
    if (
      s &&
      ((s.member && (!validLane(s) || sender !== s.member)) ||
        out.chat !== s.key ||
        (s.active && !s.active.writable) ||
        router.blocked(s, sender) ||
        (!ack &&
          s.task?.denied &&
          out.options.operationId !== 'exim:result:' + s.task.id) ||
        (!ack && s.task?.auto && !allowed(router.config(s), Date.now())))
    ) {
      return 'Chat policy'
    }
  })
  ctx.on('im/activity', (activity, change) => {
    const s = io.subject(activity.session.sessionId)
    if (!s?.task) return
    if (
      change !== 'end' &&
      s.task.memberTrigger &&
      s.task.reportStart !== undefined
    ) {
      s.task.lastActivity = Date.now()
      if (change === 'tool')
        s.task.toolsDone = activity.segments.filter(
          (x) => x.kind === 'tool' && x.status === 'done',
        ).length
    }
    if (change === 'tool')
      router
        .onTool(s, activity.segments.filter((x) => x.kind === 'tool').length)
        .catch(() => failed(s))
    if (change === 'end')
      router
        .serial(s.key, () => router.finish(s, activity))
        .catch(() => failed(s))
  })
  // Restore through IM before a Web client can choose its default composition.
  for (const s of sessionsOf(state)) {
    router.serial(s.key, async () => {
      try {
        const admitted = await io.restore(s)
        if (s.unavailable) delete s.error
        s.unavailable = false
        if (admitted && s.task?.receivingThrough) {
          const end = s.receiving?.indexOf(s.task.receivingThrough) ?? -1
          if (end >= 0) s.receiving.splice(0, end + 1)
          delete s.task.receivingThrough
        }
        if (s.task && !io.busy(s.active.id)) {
          if (admitted) {
            s.queue = s.queue.filter((q) => q.key !== s.task.id)
            if (!s.task.quotes) {
              s.pending = []
              s.checked = 0
            }
          }
          s.error = '上次任务中断，请核对会话记录'
          s.task = null
        }
      } catch {
        s.unavailable = true
        s.error = '无法恢复托管会话，请检查工作区、预设或重新绑定'
      }
      save()
    })
  }
  void cache.sweep()
  const cleanup = setInterval(() => cache.sweep(), 60000)
  ctx.effect(() => () => {
    clearInterval(cleanup)
    for (const { controller } of router.sending.values()) controller.abort()
    return cache.close()
  })
  const timer = setInterval(() => {
    for (const s of subjects())
      if (!router.jobs.has(s.key))
        router.serial(s.key, () => router.tick(s)).catch(() => failed(s))
  }, 1000)
  ctx.effect(() => () => clearInterval(timer))

  function currentSession(row) {
    const current = io.current(row)
    if (current?.tools.includes('exim_generate_image')) {
      current.imageModel = 'Magpie MCP'
      current.imageReferences = {
        max: maxReferences,
        message:
          current.tools.includes('im_read_image') &&
          !!restrictedDownloads(ctx.im.config.media),
      }
    }
    return current
  }

  async function view() {
    const { retentionMs, maxRecords } = ctx.im.config
    const presets = (await ctx.agentPresets.list())
      .filter((p) => !p.broken)
      .map(({ id, name }) => ({ id, name }))
    const providers = ctx.llm
      .listProviders()
      .map(({ id, name }) => ({ id, name }))
    return {
      defaults,
      global: state.global,
      bots: state.bots ?? {},
      ...accounts(ctx, state),
      ruleTemplate: state.ruleTemplate ?? defaultRule,
      retention: { retentionMs, maxRecords },
      workspaces: ctx.workspaceRegistry.list().map((space) => ({
        id: space.id,
        path: workspacePath(ctx.workspaceRegistry, space),
        title: space.title,
      })),
      // Keep the ID lists readable by clients still open during an upgrade.
      presets: presets.map((p) => p.id),
      providers: providers.map((p) => p.id),
      options: { presets, providers },
      safeTools: availableTools(ctx),
      subjects: await Promise.all(
        subjects().map(async (s) => ({
          key: s.key,
          active: s.active,
          current: currentSession(s.active),
          paused: !!s.paused,
          canSend: io.canBind(s.key),
          lastOrdinary: s.lastOrdinary,
          receivingUntil: router.receivingUntil(s),
          receivingCount: s.receiving?.length ?? 0,
          pendingCount: router.messages(s).length,
          task: s.task ?? members(s).find((r) => r.task)?.task,
          error: s.error ?? members(s).find((r) => r.error)?.error,
          queue: [...s.queue, ...members(s).flatMap((r) => r.queue)].map(
            ({ id, sender }) => ({ id, sender }),
          ),
          overrides: s.overrides,
          history: await io.history(s),
        })),
      ),
    }
  }
  const accountActions = [
    'access',
    'manage',
    'rule',
    'moveRule',
    'applyDefaultRule',
  ]
  async function change(body) {
    const { key, action, values, id, text } = body
    if (action === 'ruleTemplate') {
      state.ruleTemplate = ruleTemplate(values)
      save()
      return
    }
    if (accountActions.includes(action)) {
      if (
        sessionsOf(state).some(
          (s) => s.task || s.queue.length || io.busy(s.active?.id),
        )
      )
        throw Error('请等待任务和队列结束后再调整接入')
      await changeAccount(ctx, state, body)
      save()
      return
    }
    if (action === 'syncTools') {
      if (!id || !Object.hasOwn(state.subjects, key))
        throw Error('请选择当前会话')
      return router.serial('bindings', async () => {
        const s = state.subjects[key]
        const changes = changesFor(state, 'subject', key, s.overrides, id)
        await io.updateTools(changes, save)
      })
    }
    if (action === 'settings' || action === 'botSettings') {
      const scope =
        action === 'botSettings'
          ? 'bot'
          : key === undefined
            ? 'global'
            : 'subject'
      if (
        scope === 'bot' &&
        (typeof key !== 'string' || !/^(qq|lark):[^|\s]+$/.test(key))
      )
        throw Error('机器人标识无效')
      if (scope === 'subject' && !Object.hasOwn(state.subjects, key))
        throw Error('主体不存在')
      if (scope === 'subject' && values && typeof values === 'object') {
        const current = state.subjects[key].overrides.toolMembers
        if (!Object.hasOwn(values, 'toolMembers')) {
          // Older clients must not remove or relax an existing policy.
          if (current) values.toolMembers = current
        } else if (
          !isDeepStrictEqual(body.previousToolMembers ?? {}, current ?? {})
        ) {
          throw Error('工具成员名单已变化，请放弃修改并刷新后重试')
        }
      }
      await checkSettings(ctx, state, scope, key, values)
      return router.serial('bindings', async () => {
        const changes = changesFor(state, scope, key, values)
        const owner =
          scope === 'bot'
            ? (state.bots ??= {})
            : scope === 'global'
              ? state
              : state.subjects[key]
        const field =
          scope === 'bot' ? key : scope === 'global' ? 'global' : 'overrides'
        const prior = owner[field]
        await io.updateTools(changes, () => {
          owner[field] = values
          try {
            save()
          } catch (error) {
            owner[field] = prior
            throw error
          }
        })
      })
    }
    if (action === 'retention') {
      const { retentionMs, maxRecords } = values
      if (
        ![retentionMs, maxRecords].every(
          (x) => Number.isSafeInteger(x) && x > 0,
        )
      )
        throw Error('请输入正整数')
      state.retention = { retentionMs, maxRecords }
      Object.assign(ctx.im.config, state.retention)
    } else {
      const s = state.subjects[key]
      if (!s || !Object.hasOwn(state.subjects, key)) throw Error('主体不存在')
      if (action === 'resume') {
        await router.serial(key, () => {
          s.paused = false
          delete s.error
        })
      } else if (action === 'bind')
        await router.serial(key, () => router.bind(s, id))
      else {
        const row = s.history.find((x) => x.entry === id)
        if (!row) throw Error('记录不存在')
        if (action === 'summarize') await router.summarize(s, row)
        else if (action === 'edit' && typeof text === 'string')
          row.summary = text
        else throw Error('未知操作')
      }
    }
    save()
  }
  ctx.inject(
    ['webServer', 'connection', 'connection.authentication'],
    (web) => {
      web.effect(() =>
        web.webServer.register({
          kind: 'prefix',
          path: '/api/dsh-exim',
          async handler(req, res) {
            const send = (status, data) => {
              res.writeHead(status, {
                'Content-Type': 'application/json; charset=utf-8',
                'Cache-Control': 'no-store',
              })
              res.end(JSON.stringify(data))
            }
            try {
              const admission = web.connection.admit(req)
              if (admission?.peer?.principal?.kind !== 'owner')
                return send(403, { error: '请以 DSH 所有者身份登录' })
              const provider = new URL(
                req.url,
                'http://localhost',
              ).searchParams.get('models')
              if (req.method === 'GET' && provider !== null)
                return send(200, await models(ctx.llm, provider))
              if (req.method === 'POST') {
                if (req.headers['x-exim'] !== '1')
                  return send(403, { error: '请求未授权' })
                const chunks = []
                let size = 0
                for await (const chunk of req) {
                  size += chunk.length
                  if (size > 131072) return send(413, { error: '请求过大' })
                  chunks.push(chunk)
                }
                const body = JSON.parse(Buffer.concat(chunks).toString())
                if (
                  accountActions.includes(body.action) ||
                  body.action === 'ruleTemplate'
                ) {
                  await router.serial('accounts', () => change(body))
                } else if (
                  ['settings', 'botSettings', 'syncTools'].includes(body.action)
                )
                  await router.serial('settings', () => change(body))
                else await change(body)
                await cache.sweep()
              } else if (req.method !== 'GET') return send(405, {})
              send(200, await view())
            } catch (error) {
              send(400, { error: error.message })
            }
          },
        }),
      )
    },
  )
}
