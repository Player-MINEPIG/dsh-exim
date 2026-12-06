function name(value) {
  return typeof value === 'string' ? value.trim() : ''
}

async function larkName(im, key, ref, peerId) {
  const { api } = im.bot(key)
  const signal = AbortSignal.timeout(5000)
  if (ref.type === 'direct') {
    const page = await api.getChatMembers(
      ref.id,
      { member_id_type: 'open_id' },
      signal,
    )
    return name(page.items?.find((m) => m.member_id === peerId)?.name)
  }
  return name((await api.getChat(ref.id, {}, signal)).name)
}

export function chatNames(im) {
  const cache = new Map()
  const peers = new Map()
  return (key, admitted) => {
    const chat = im.chat(key)
    const ref = chat?.ref
    if (!ref) return {}
    const type = ref.type
    let title = name(ref.name)
    let peer
    if (!title && type === 'direct') {
      const seq = im.history.latest(key)?.seq
      if (peers.get(key)?.seq !== seq) {
        const incoming = (m) => !m.sender.self && m.via !== 'self'
        const latest = (keep) =>
          im.history.before(key, Number.MAX_SAFE_INTEGER, 1, keep)[0]?.sender
        const sender =
          latest((m) => incoming(m) && name(m.sender.name)) ?? latest(incoming)
        peers.set(key, { seq, sender })
      }
      peer = peers.get(key)?.sender
      title = name(peer?.name)
    }
    if (
      title ||
      !admitted ||
      !chat.bot.startsWith('lark:') ||
      (type === 'direct' && !peer?.id)
    )
      return { type, name: title }

    // The panel polls every five seconds. Let the next poll pick up platform
    // metadata so a slow or unavailable adapter cannot block the whole panel.
    const cached = cache.get(key)
    if (!cached || cached.until <= Date.now()) {
      const entry = { name: cached?.name ?? '', until: Date.now() + 600_000 }
      cache.set(key, entry)
      larkName(im, key, ref, peer?.id).then(
        (value) => {
          entry.name = value
        },
        () => {
          entry.until = Date.now() + 60_000
        },
      )
    }
    return { type, name: cache.get(key).name }
  }
}
