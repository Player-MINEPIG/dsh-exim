import { biliTools } from './bili.js'
import { botOf, defaults } from './settings.js'

// Existing curated tools keep their original policy unless explicitly narrowed.
export function requiresMembers(name) {
  return (
    name === 'exim_send_report' ||
    (name.startsWith('mcp__') && !biliTools.includes(name))
  )
}

export function checkToolMembers(state, scope, key, values, current) {
  if (!Object.hasOwn(values, 'toolMembers')) return
  if (scope !== 'subject') throw Error('请在具体聊天中配置工具成员')
  const selected =
    values.tools ??
    state.bots?.[botOf(key)]?.tools ??
    state.global.tools ??
    defaults.tools
  for (const [name, ids] of Object.entries(values.toolMembers)) {
    // Keep existing restrictions while a tool is disconnected or deselected.
    // They can be narrowed, but new grants require an enabled chat tool.
    const previous = current.toolMembers?.[name]
    if (
      !selected.includes(name) &&
      !(Array.isArray(previous) && ids.every((id) => previous.includes(id)))
    )
      throw Error('请先在本聊天勾选对应工具')
  }
}

// Read the active IM delivery and persisted platform message, never an ID
// supplied in a prompt, quote, model argument or optional attachment context.
export function memberAllows(im, s, name) {
  const grants = s.overrides?.toolMembers ?? {}
  if (!Object.hasOwn(grants, name) && !requiresMembers(name)) return true
  const ids = grants[name]
  const { task, active } = s
  if (
    !Array.isArray(ids) ||
    !task?.memberTrigger ||
    !task.trigger ||
    task.id !== task.trigger ||
    task.denied ||
    task.auto ||
    task.opening ||
    task.quotes ||
    !task.sender ||
    !active?.writable ||
    !active.tools.includes(name)
  )
    return false
  const record = im.sessions.of(active.id)
  if (
    record?.owner !== 'dsh-exim' ||
    record.sessionId !== active.id ||
    record.meta?.subject !== s.key ||
    record.meta?.member !== s.member ||
    (s.member &&
      (task.sender !== s.member ||
        !s.parent?.active?.writable ||
        s.parent.unavailable ||
        s.parent.paused ||
        !s.parent.overrides.toolMembers?.exim_send_report?.includes(
          '@lark-group-members',
        ) ||
        !s.parent.active.tools.includes(name) ||
        !s.parent.policy?.tools.includes(name))) ||
    record.meta?.writable === false ||
    (record.bindings === undefined
      ? record.chat !== s.key
      : record.bindings?.length !== 1 ||
        record.bindings[0].chat !== s.key ||
        !record.bindings[0].writable)
  )
    return false
  // The host starts the agent before it persists the delivery receipt.
  // A conflicting receipt denies the call. Even during that first step,
  // require both the live session trigger and the stored platform message.
  const receipt = im.sessions.deliveredTo(record.key, task.memberTrigger)
  if (receipt !== undefined && receipt !== active.id) return false
  const chat = im.chat(s.key)
  const groupGrant =
    ids.includes('@lark-group-members') &&
    requiresMembers(name) &&
    s.direct === false &&
    chat?.ref?.type === 'group' &&
    chat.bot?.startsWith('lark:') &&
    chat.source?.startsWith('im-connector:') &&
    /^ou_[A-Za-z0-9_-]+$/.test(task.sender)
  if (
    !groupGrant &&
    (!ids.includes(task.sender) || task.sender === '@lark-group-members')
  )
    return false
  const trigger = im.sessions.trigger(active.id)
  const original = im.history.get(task.memberTrigger)
  const valid = (m) =>
    m?.key === task.memberTrigger &&
    m.via === 'platform' &&
    m.addressed === true &&
    m.sender?.self === false &&
    m.sender.id === task.sender &&
    (!groupGrant || m.sender.isBot !== true) &&
    m.chat?.key === s.key &&
    m.chat.bot === chat.bot &&
    m.chat.source === chat.source &&
    m.chat.ref.id === chat.ref.id &&
    m.chat.ref.type === chat.ref.type
  return !!chat && valid(trigger) && valid(original)
}
