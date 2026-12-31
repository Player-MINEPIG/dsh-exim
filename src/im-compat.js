// DSH 0.4 gives each workspace a default environment. Resolve its current
// directory on demand, never substitute the host's process directory.
export function workspacePath(registry, space) {
  return space.defaultEnvironmentId === undefined
    ? space.path
    : registry.environments.mainDirectory(space.defaultEnvironmentId)
}

// ExIM always permits at most one chat, even on the 0.3 multi-binding API.
export function boundChat(record) {
  if (!record.bindings) return record.chat
  if (record.bindings.length > 1) throw Error('绑定冲突')
  return record.bindings[0]?.chat
}

export function setChat(sessions, id, chat, writable) {
  if (sessions.setChat) return sessions.setChat(id, chat)
  return sessions.bind(
    id,
    chat === undefined ? [] : [{ chat, home: true, writable }],
  )
}

export function guardPublications(ctx, denied) {
  const modern = !!ctx.im.sessions.setChat
  ctx.on(modern ? 'im/publish' : 'im/before-send', async (out, next) => {
    // IM 0.4 may send the original content on a listener exception. Always
    // return an explicit drop when our authorization check fails.
    let reason
    try {
      reason = denied(out)
    } catch {
      reason = 'Chat policy unavailable'
    }
    if (!reason) return next()
    if (modern) return { status: 'failed', dropped: true, error: reason }
    out.drop = reason
  })
}

// 0.4 removed the readFile admission callback. Check the exact stored owner
// before download so a thread cannot fall back to a parent chat's message.
export async function readMediaFile(im, chat, id, signal, allow) {
  if (!im.sessions?.setChat) return im.media.readFile(chat, id, signal, allow)
  const seq = Number(id.replace(/^#/, '').split('.')[0])
  const [owner] = im.history.after(chat, seq - 1, 1)
  if (owner?.seq !== seq || owner.chat.key !== chat || !allow(owner))
    throw Error('Chat media permission denied')
  const item = await im.media.readFile(chat, id, signal)
  if (item.ref?.message !== owner.key || item.ref.chat !== chat)
    throw Error('Chat media owner changed')
  return item
}
