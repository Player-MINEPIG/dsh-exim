import { gatewayJson, gatewaySettings } from './gateway.js'

const generate = 'magpie-image__generate_image'
const result = 'magpie-image__generation_result'
const unknown = 'Image generation outcome unknown. Do not retry automatically.'
const failed = 'Magpie image generation failed. Do not retry automatically.'

// Resolve aliases only when the live catalog identifies a single model.
// No session model or cached provider defaults participate in routing.
function selectModel(tools, requested) {
  if (!Array.isArray(tools)) throw Error(failed)
  const choices = tools.find((tool) => tool?.name === generate)?.inputSchema
    ?.properties?.model?.enum
  if (Array.isArray(choices)) {
    if (choices.includes(requested)) return requested
    const pattern =
      requested === 'nano-banana'
        ? /\/gemini-[\w.-]*image/i
        : requested === 'gpt-image'
          ? /\/gpt-image(?:-|$)/i
          : null
    if (pattern) {
      const matches = choices.filter(
        (id) => typeof id === 'string' && pattern.test(id),
      )
      if (matches.length === 1) return matches[0]
    }
  }
  throw Error(
    'Unsupported or ambiguous image model. Use a Magpie provider/model ID.',
  )
}

// The DSH Magpie adapter renders only text. Use the same Hub directly to
// receive MCP image blocks without exposing signed links or general Hub tools.
export async function magpieImage(
  path,
  { prompt, model = 'auto', references },
  check,
  operationId,
  signal,
) {
  if (typeof model !== 'string' || !model.trim() || model.length > 200)
    throw Error('Unsupported image model')
  const { url, apiKey, mcpEnabled } = await gatewaySettings(path, 'Magpie MCP')
  if (mcpEnabled !== true) throw Error('Magpie MCP is disabled')
  url.pathname =
    url.pathname.replace(/\/+$/, '').replace(/\/v1$/, '') + '/mcp/magpie/hub'
  const deadline = AbortSignal.any([
    AbortSignal.timeout(210000),
    ...(signal ? [signal] : []),
  ])
  let sequence = 0
  async function rpc(method, params, creating = false) {
    check()
    const id = ++sequence
    const response = await fetch(url, {
      method: 'POST',
      redirect: 'error',
      headers: {
        Authorization: 'Bearer ' + apiKey,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        ...(creating && { 'Idempotency-Key': operationId }),
      },
      body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
      signal: deadline,
    }).catch(() => {
      throw Error(unknown)
    })
    if (!response.ok) {
      await response.body?.cancel().catch(() => {})
      throw Error(
        'Magpie MCP returned HTTP ' +
          response.status +
          '. Do not retry automatically.',
      )
    }
    const reply = await gatewayJson(response, 15 * 1024 * 1024).catch(
      () => null,
    )
    if (reply?.jsonrpc !== '2.0' || reply.id !== id) throw Error(unknown)
    if (reply.error || !reply.result || reply.result.isError)
      throw Error(failed)
    return reply.result
  }

  const args = { prompt, n: 1, size: '1024x1024', quality: 'medium' }
  if (references) args.reference_images = references
  if (model !== 'auto') {
    const { tools } = await rpc('tools/list', {})
    args.model = selectModel(tools, model)
  }
  let reply = await rpc('tools/call', { name: generate, arguments: args }, true)
  // Magpie long-polls for about 20 seconds per call. Only continue the
  // original job and never accept a job ID from a chat or another turn.
  let job
  for (let polls = 0; ; polls++) {
    if (!Array.isArray(reply.content)) throw Error(unknown)
    const images = reply.content.filter((block) => block?.type === 'image')
    if (images.length === 1) return images[0].data
    const pending = reply._meta?.['usemagpie.ai/pending']
    if (!pending || images.length || polls >= 11) throw Error(unknown)
    const id =
      (typeof pending === 'string' && pending.startsWith('img_')
        ? pending
        : pending.id) ??
      reply.content
        .find(
          (block) => block?.type === 'text' && typeof block.text === 'string',
        )
        ?.text?.match(/generation_result with id "(img_[\w-]+)"/)?.[1]
    if (
      typeof id !== 'string' ||
      !/^img_[\w-]{1,128}$/.test(id) ||
      (job && id !== job)
    )
      throw Error(unknown)
    job = id
    reply = await rpc('tools/call', { name: result, arguments: { id } })
  }
}
