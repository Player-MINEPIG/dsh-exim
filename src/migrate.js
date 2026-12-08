import { botOf, defaults } from './settings.js'

// Resolve old layers before changing any of them. Keep historical bindings intact.
export function migrate(state) {
  const global = { ...defaults, ...state.global }
  const bots = state.bots ?? {}
  function convert(layer, old, parent) {
    delete layer.cwd
    delete layer.readable
    delete layer.writable
    const tools =
      old.readable === false
        ? old.tools.filter((t) => !t.startsWith('im_'))
        : old.tools
    if (
      Object.hasOwn(layer, 'tools') ||
      JSON.stringify(tools) !== JSON.stringify(parent.tools)
    )
      layer.tools = tools
    const auto = old.writable === false ? false : old.auto
    if (auto !== parent.auto || Object.hasOwn(layer, 'auto')) layer.auto = auto
    if (Object.hasOwn(layer, 'start') !== Object.hasOwn(layer, 'end')) {
      layer.start = old.start
      layer.end = old.end
    }
    const explicit =
      Object.hasOwn(layer, 'judgeProvider') ||
      Object.hasOwn(layer, 'judgeModel')
    const pair =
      old.judgeProvider || old.judgeModel
        ? [old.judgeProvider || old.provider, old.judgeModel || old.model]
        : ['', '']
    if (
      explicit ||
      pair[0] !== parent.judgeProvider ||
      pair[1] !== parent.judgeModel
    ) {
      layer.judgeProvider = pair[0]
      layer.judgeModel = pair[1]
    }
  }
  const priorBots = structuredClone(bots)
  convert(state.global, global, defaults)
  delete state.global.admins
  const base = { ...defaults, ...state.global }
  for (const [id, layer] of Object.entries(bots))
    convert(layer, { ...global, ...priorBots[id] }, base)
  for (const s of Object.values(state.subjects)) {
    const id = botOf(s.key)
    const old = { ...global, ...priorBots[id], ...s.overrides }
    convert(s.overrides, old, { ...base, ...bots[id] })
    if (global.admins.length && !priorBots[id]?.admins && !s.overrides.admins)
      s.overrides.admins = [...global.admins]
  }
  if (!state.splitPermissions) {
    for (const layer of [
      ...Object.values(bots),
      ...Object.values(state.subjects).map((s) => s.overrides),
    ]) {
      if (layer.admins && !layer.workers) layer.workers = [...layer.admins]
    }
    state.splitPermissions = true
  }
}
