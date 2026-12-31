// Only a live, manager-owned ToolDefinition can enter the dynamic catalog.
// The MCP manager's public list() exposes status, not tool ownership. On the
// supported 0.3/0.4 RCs only the manager's instance table exposes ready, whose
// public status handle has registers(definition). Keep the non-public lookup
// here and fail closed on incompatible hosts. Never inspect server credentials.
const handles = new WeakMap()

function instances(ctx) {
  return ctx.get?.('mcpManager', false)?.instances
}

function status(record) {
  const ready = record?.instance?.ready
  if (record?.retired || typeof ready?.then !== 'function') return
  if (!handles.has(ready)) {
    handles.set(ready, null)
    ready.then(
      (cell) => handles.set(ready, cell),
      () => {}, // The host reports activation failures in its MCP settings.
    )
  }
  return handles.get(ready)
}

export function observeMcp(ctx) {
  for (const record of instances(ctx)?.values?.() ?? []) status(record)
  ctx.on('mcp-manager/status', (name) => {
    status(instances(ctx)?.get?.(name))
  })
}

export function managedTool(ctx, name, definition) {
  if (!definition || definition.name !== name || name.length > 64) return false
  // Pin each public ID to one unambiguous server namespace. Keep the legacy
  // exim_bili client separate. A loader could add arbitrary tools in a turn.
  const match = /^mcp__([A-Za-z0-9_-]{1,32}?)__([A-Za-z0-9_-]+)$/.exec(name)
  if (!match || match[1] === 'exim_bili' || match[2] === 'load_tools')
    return false
  const cell = status(instances(ctx)?.get?.(match[1]))
  return (
    cell?.current?.()?.state === 'connected' &&
    cell.registers?.(definition) === true
  )
}

export function managedNames(ctx) {
  if (!instances(ctx)?.size) return []
  return ctx.tools
    .getAll()
    .filter((tool) => managedTool(ctx, tool.name, tool))
    .map((tool) => tool.name)
    .sort()
}
