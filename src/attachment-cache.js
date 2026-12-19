import { createHash } from 'node:crypto'
import { lstat, readdir, rename, unlink, writeFile } from 'node:fs/promises'
import https from 'node:https'
import { join } from 'node:path'
import {
  attachments,
  attachmentTools,
  limit,
  matchesAttachment,
  restrictedDownloads,
} from './attachments.js'
import { inDirectory, readFile } from './files.js'
import { publicLookup } from './web.js'

const hash = (value) => createHash('sha256').update(value).digest('hex')
const MiB = 1024 * 1024

// IM readFile also archives the original in the host's durable store. For
// speculative downloads only use the adapter's bounded, temporary sources.
async function download(ctx, message, src, max, signal) {
  if (src.startsWith('data:') || src.startsWith('base64:')) {
    if (src.length > Math.ceil(max / 3) * 4 + 128) return
    const match =
      /^(?:data:[^,]{0,100};base64,|base64:\/\/)([a-zA-Z0-9+/]+=*)$/.exec(src)
    if (match) return Buffer.from(match[1], 'base64')
    return
  }
  const url = new URL(src)
  let body
  if (url.protocol === 'satori:') {
    const bot = ctx.im.bot(message.chat.key)
    const key = /\/resources\/([\w-]+)\?type=file$/.exec(src)?.[1]
    const id = message.key.slice(message.key.indexOf('|') + 1)
    if (
      !key ||
      !message.chat.key.startsWith('lark:') ||
      bot.getResourceUrl(id, key, 'file') !== src
    )
      return
    const response = await bot.ctx
      .get('http')
      .get(src, { signal, redirect: 'error', responseType: (r) => r })
    if (!response.ok) {
      await response.body?.cancel()
      return
    }
    body = response.body
  } else {
    if (
      !message.chat.key.startsWith('qq:') ||
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.port ||
      !/(^|\.)(qq\.com(\.cn)?|ugcimg\.cn|gtimg\.cn)$/.test(url.hostname)
    )
      return
    body = await new Promise((resolve, reject) => {
      https
        .get(
          url,
          {
            agent: false,
            family: 4,
            signal,
            lookup: (host, _, done) =>
              publicLookup(host, () => signal.throwIfAborted(), done),
          },
          resolve,
        )
        .on('error', reject)
    })
    if (
      body.statusCode !== 200 ||
      Number(body.headers['content-length']) > max
    ) {
      body.destroy()
      return
    }
  }
  const chunks = []
  let total = 0
  for await (const chunk of body) {
    signal.throwIfAborted()
    total += chunk.length
    if (total > max) return
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

export function createAttachmentCache(ctx, storageDir, io, router) {
  const root = join(storageDir, 'attachment-cache')
  const stopped = new AbortController()
  const pending = new Map()
  const lanes = Array(3).fill(Promise.resolve())
  let next = 0
  // Serialize directory mutations, including eviction, independently of chat delivery.
  let disk = Promise.resolve()
  function run(fn) {
    disk = disk.then(() => inDirectory(root, fn)).catch(() => undefined)
    return disk
  }
  function policy(chat) {
    const media = ctx.im.config.media
    if (
      !chat?.active?.writable ||
      chat.unavailable ||
      chat.paused ||
      !restrictedDownloads(media)
    )
      return
    const { attachmentCacheHours: hours, attachmentCacheMiB: size } =
      router.config(chat)
    if (!hours) return
    const capacity = size * MiB
    return {
      capacity,
      max: Math.min(limit, media.maxBytes, capacity),
      cutoff: Date.now() - hours * 3600000,
    }
  }
  function describe(chat, message, index) {
    if (
      !message ||
      message.chat.key !== chat.key ||
      message.sender.self ||
      !policy(chat) ||
      !io.accepts(message) ||
      router.blocked(chat, message.sender.id)
    )
      return
    const item = attachments(message, chat.active.tools).find(
      (x) => x.index === index,
    )
    if (!item?.src || typeof item.src !== 'string') return
    const { src, kind } = item
    const digest = hash(
      JSON.stringify([message.key, message.sender.id, kind, src]),
    )
    return { src, kind, name: message.seq + '.' + index + '.' + digest }
  }
  function lookup(chat, seq, index) {
    const [owner] = ctx.im.history.after(chat.key, seq - 1, 1)
    if (owner?.seq !== seq) return
    const item = describe(chat, owner, index)
    if (item) return { ...item, owner }
  }
  async function trim(dir, chat, reserved = 0) {
    const p = policy(chat)
    let remaining = (p?.capacity ?? 0) - reserved
    const entries = []
    for (const name of await readdir(dir)) {
      if (reserved && name === '.pending') continue
      const path = join(dir, name)
      const stat = await lstat(path)
      if (stat.isDirectory()) continue
      const parts = /^(\d+)\.(\d+)\.[a-f0-9]{64}$/.exec(name)
      if (
        !parts ||
        !p ||
        !stat.isFile() ||
        stat.nlink !== 1 ||
        stat.size > p.max ||
        stat.mtimeMs <= p.cutoff ||
        (!reserved && lookup(chat, +parts[1], +parts[2])?.name !== name)
      ) {
        await unlink(path)
      } else entries.push({ path, stat })
    }
    entries.sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs)
    for (const { path, stat } of entries) {
      remaining -= stat.size
      if (remaining < 0) await unlink(path)
    }
  }
  function sweep() {
    return run(async (base) => {
      const chats = new Map(
        Object.values(router.state.subjects).map((s) => [hash(s.key), s]),
      )
      for (const name of await readdir(base)) {
        if (/^[a-f0-9]{64}$/.test(name))
          await inDirectory(join(base, name), (dir) =>
            trim(dir, chats.get(name)),
          )
      }
    })
  }
  async function store(chat, message, index, item) {
    const current = () =>
      !stopped.signal.aborted &&
      describe(chat, io.get(message.key), index)?.name === item.name
    if (!current()) return
    const media = ctx.im.config.media
    const signal = AbortSignal.any([
      stopped.signal,
      AbortSignal.timeout(media.timeoutMs),
    ])
    const data = await download(
      ctx,
      message,
      item.src,
      policy(chat).max,
      signal,
    )
    if (
      !data?.length ||
      !current() ||
      data.length > policy(chat).max ||
      !matchesAttachment(data, item.kind)
    )
      return
    await run((base) =>
      inDirectory(join(base, hash(chat.key)), async (dir) => {
        if (!current() || data.length > policy(chat).max) return
        const temp = join(dir, '.pending')
        try {
          await writeFile(temp, data, { flag: 'wx', mode: 0o600 })
          if (!current()) return
          await trim(dir, chat, data.length)
          if (current()) await rename(temp, join(dir, item.name))
        } finally {
          await unlink(temp).catch(() => {})
        }
      }),
    )
  }
  function receive(chat, message) {
    if (
      !policy(chat) ||
      stopped.signal.aborted ||
      !chat.active.tools.some((name) => attachmentTools.includes(name))
    )
      return
    const items = attachments(message, chat.active.tools)
    for (const { index } of items.slice(0, ctx.im.config.media.maxItems)) {
      if (pending.size >= 32) break
      const item = describe(chat, message, index)
      if (!item) continue
      const key = chat.key + '|' + item.name
      if (pending.has(key)) continue
      const lane = next++ % lanes.length
      lanes[lane] = lanes[lane]
        .then(() => store(chat, message, index, item))
        .catch(() => {})
        .finally(() => pending.delete(key))
      pending.set(key, lanes[lane])
    }
  }
  async function read(chat, id, tool, signal) {
    if (!policy(chat)) return
    const [seq, index = 1] = id.replace(/^#/, '').split('.').map(Number)
    const item = lookup(chat, seq, index)
    if (!item || 'exim_read_' + item.kind !== tool) return
    const job = pending.get(chat.key + '|' + item.name)
    if (job) {
      // A busy prefetch queue must not take the whole tool deadline.
      const timeout = AbortSignal.timeout(ctx.im.config.media.timeoutMs)
      const stop = signal ? AbortSignal.any([timeout, signal]) : timeout
      stop.throwIfAborted()
      const { promise, resolve } = Promise.withResolvers()
      stop.addEventListener('abort', resolve, { once: true })
      try {
        await Promise.race([job, promise])
      } finally {
        stop.removeEventListener('abort', resolve)
      }
      if (stop.aborted) return
    }
    return run((base) =>
      inDirectory(join(base, hash(chat.key)), async (dir) => {
        const stat = await lstat(join(dir, item.name))
        const p = policy(chat)
        if (!p || stat.mtimeMs <= p.cutoff || stat.size > p.max) return
        const data = await readFile(dir, item.name)
        const latest = lookup(chat, seq, index)
        if (latest?.name !== item.name || !matchesAttachment(data, item.kind))
          return
        return {
          owner: latest.owner,
          ref: { chat: chat.key, message: latest.owner.key },
          data,
        }
      }),
    )
  }
  async function close() {
    stopped.abort()
    await Promise.all(lanes)
    await disk
  }
  return { receive, read, sweep, close }
}
