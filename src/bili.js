export const biliTools = ['mcp__exim_bili__frames', 'mcp__exim_bili__subtitle']

// Extract only structured share targets. Defer all network access to the MCP.
export function withVideoLinks(s, message) {
  if (!s.active?.tools?.some((name) => biliTools.includes(name)))
    return message
  const links = new Set()
  let remaining = 512
  function visit(value, depth, key) {
    if (!value || depth > 12 || --remaining < 0 || links.size >= 3) return
    if (typeof value === 'string') {
      if (value.length > 32768) return
      if (value.trimStart().startsWith('{')) {
        try {
          visit(JSON.parse(value), depth + 1)
        } catch {
          // Some adapters also put plain text in data.
        }
      } else if (/^(href|url|jumpurl|qqdocurl)$/i.test(key)) {
        const match = value.match(
          /^https?:\/\/(b23\.tv\/[a-zA-Z0-9]{1,32}|(?:(?:www|m)\.)?bilibili\.com\/video\/BV[a-zA-Z0-9]{10})\/?(?:[?#]|$)/,
        )
        if (!match || message.text?.includes(match[1])) return
        const pages = new URL(value).searchParams.getAll('p')
        if (pages.some((p) => p !== '1')) return
        links.add('https://' + match[1])
      }
    } else if (typeof value === 'object') {
      for (const field of Object.keys(value)) {
        if (remaining <= 0 || links.size >= 3) break
        visit(value[field], depth + 1, field)
      }
    }
  }
  visit(message.content?.children, 0)
  if (!links.size) return message
  return { ...message, text: [message.text, ...links].filter(Boolean).join('\n') }
}
