import { constants } from 'node:fs'
import { open } from 'node:fs/promises'
import { isAbsolute } from 'node:path'

// Only the host supplies the gateway and credentials. Never pass gateway
// diagnostics, local paths or remote download URLs to the chat.
export async function gatewaySettings(path, service) {
  try {
    if (!isAbsolute(path)) throw Error()
    const file = await open(
      path,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    )
    try {
      const stat = await file.stat()
      if (!stat.isFile() || stat.size > 65536) throw Error()
      const { baseUrl, apiKey, mcpEnabled } = JSON.parse(await file.readFile('utf8'))
      const url = new URL(baseUrl)
      if (
        !['https:', 'http:'].includes(url.protocol) ||
        url.username ||
        url.password ||
        url.search ||
        url.hash ||
        typeof apiKey !== 'string' ||
        !apiKey.trim()
      )
        throw Error()
      return { url, apiKey, mcpEnabled }
    } finally {
      await file.close()
    }
  } catch {
    throw Error(service + ' is not configured')
  }
}

export async function gatewayJson(response, limit) {
  const chunks = []
  let size = 0
  for await (const chunk of response.body) {
    size += chunk.length
    if (size > limit) throw Error()
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}
