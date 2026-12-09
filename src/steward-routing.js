import { createHash } from 'node:crypto'

export async function loadStewardRoute(load = () => import('@dsh-task/task-system/channels')) {
  try {
    const module = await load()
    return typeof module.routeConfiguredStewardIm === 'function'
      ? module.routeConfiguredStewardIm
      : undefined
  } catch {
    return undefined
  }
}

/** This fallback can only refuse routing; it never grants central access. */
function declaredOwner(ctx, event) {
  const declarations = [...(ctx.get('loader', false)?.entries() ?? [])]
    .filter((entry) => entry.options.name === '@dsh-task/task-system/plugin')
    .map((entry) => entry.options.config?.stewardImBindings)
    .filter(Array.isArray)
  const bindings = declarations.at(-1)
    ?? ctx.get('taskSystem')?.config?.stewardImBindings
    ?? []
  const message = event.message
  return !message.sender.self && message.chat.ref.type === 'direct'
    && event.source.writable === true
    && bindings.some((binding) => binding && typeof binding.sourceId === 'string'
      && typeof binding.userId === 'string' && typeof binding.chatId === 'string'
      && binding.sourceId === message.chat.source
      && binding.userId === message.sender.id && binding.chatId === message.chat.ref.id)
}

/** Another router may be ahead of the owner listener after an IM hot reload. */
export async function routeStewardOwner(ctx, event, route) {
  if (route) {
    try {
      const outcome = await route(ctx, event)
      if (outcome !== undefined) return outcome
    } catch {
      // A declared owner remains reserved even when the optional handler fails.
    }
  }
  if (!declaredOwner(ctx, event)) return undefined
  const id = createHash('sha256').update(event.message.key).digest('hex')
  await event.reply('中央管家暂时不可用，请稍后重试。此消息不会转入普通会话。', {
    operationId: `central-steward-unavailable:${id}`,
  })
  return { kind: 'handled', by: 'central-steward-unavailable' }
}
