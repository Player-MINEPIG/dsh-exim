import {
  lstat,
  realpath,
  mkdir,
  readFile,
  link,
  unlink,
  open,
} from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import path from 'node:path'

// Optional administrator setting outside the workspace. Only trusted session
// metadata selects the workspace. Never accept an archive path from a tool.
async function directory(dir, create = false) {
  if (create) {
    try {
      await mkdir(dir, { mode: 0o700 })
    } catch (e) {
      if (e.code !== 'EEXIST') throw e
    }
  }
  const info = await lstat(dir)
  if (
    !info.isDirectory() ||
    info.isSymbolicLink() ||
    path.relative(dir, await realpath(dir))
  )
    throw Error('Invalid archive directory')
}

async function archive(storage, session, report, format, bytes, check, now) {
  if (!storage) return false
  const setting = path.join(storage, 'report-archive.json')
  let raw
  try {
    raw = await readFile(setting, 'utf8')
  } catch (e) {
    if (e.code === 'ENOENT') return false
    throw e
  }
  const { workspace, subjects } = JSON.parse(raw.replace(/^\uFEFF/, ''))
  if (!Array.isArray(subjects) || !path.isAbsolute(workspace))
    throw Error('Invalid archive policy')
  if (!subjects.includes(session.key)) return false
  if (
    session.cwd !== workspace ||
    typeof session.direct !== 'boolean' ||
    !['xlsx', 'png', 'csv'].includes(format)
  )
    throw Error('Invalid archive binding')
  const local = new Date(now + 8 * 3600000).toISOString()
  const month = local.slice(0, 7),
    day = local.slice(8, 10)
  const time = local.slice(11, 19).replaceAll(':', '')
  const tag = session.direct ? '私聊' : '群聊'
  const title =
    report.title.replace(/[^a-zA-Z0-9一-龥]/gu, '').slice(0, 24) || '统计'
  const date = /^\d{4}-\d{2}-\d{2}$/.test(report.date) ? report.date : '汇总'
  const id = randomUUID()
  const name =
    [time, title, tag, date, id.slice(0, 12)].join('_') + '.' + format
  await directory(workspace)
  let dir = path.join(workspace, 'reports')
  // Pre-provision reports with ACLs suitable for both group and DM data.
  await directory(dir)
  for (const segment of [month, day]) {
    dir = path.join(dir, segment)
    await directory(dir, true)
  }
  check()
  const pending = path.join(dir, '.' + id + '.part')
  const file = await open(pending, 'wx', 0o600)
  try {
    try {
      await file.writeFile(bytes)
      await file.sync()
    } finally {
      await file.close()
    }
    await directory(dir)
    check()
    // Publish without replacing existing archives or exposing partial files.
    await link(pending, path.join(dir, name))
  } finally {
    await unlink(pending)
  }
  return true
}

export async function reportReceipt(
  result,
  storage,
  session,
  report,
  format,
  bytes,
  verify,
  now = Date.now(),
) {
  if (result.status !== 'confirmed')
    return 'Delivery unconfirmed. Do not retry automatically.'
  const sent = 'Report sent to this chat'
  try {
    return (await archive(storage, session, report, format, bytes, verify, now))
      ? sent + ' and archived'
      : sent
  } catch {
    return sent + '. Local archive failed. Tell the user. Do not resend.'
  }
}
