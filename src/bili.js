const search = 'mcp__exim_bili__search'
export const biliTools = [
  'mcp__exim_bili__frames',
  'mcp__exim_bili__subtitle',
  search,
]

function videoLink(value) {
  if (typeof value !== 'string' || value.length > 2048) return
  const match = value.match(
    /^https?:\/\/((?:b23\.tv|bili2233\.cn)\/[a-zA-Z0-9]{1,32}|(?:(?:www|m)\.)?bilibili\.com\/video\/BV[a-zA-Z0-9]{10})\/?(?:[?#]|$)/,
  )
  if (!match || new URL(value).searchParams.getAll('p').some((p) => p !== '1'))
    return
  return 'https://' + match[1]
}

function cardHint(ark, canSearch) {
  const fields = ark?.fields
  if (!fields) return
  const link = videoLink(fields.jump_url)
  if (link) return '【B 站视频卡片】video=' + link
  if (
    !canSearch ||
    ark.ark_type !== 'miniapp' ||
    typeof fields.source !== 'string' ||
    !/^(哔哩哔哩|bilibili|B站)$/i.test(fields.source) ||
    typeof fields.title !== 'string'
  )
    return
  const title = fields.title.trim().replace(/\s+/g, ' ').slice(0, 160)
  if (!title) return
  const preview =
    typeof fields.preview === 'string' &&
    /^https:\/\/(?:pic|qq)\.ugcimg\.cn\/[a-zA-Z0-9_./-]{1,480}$/.test(
      fields.preview,
    )
      ? fields.preview
      : undefined
  return (
    '【B 站小程序卡片】' + search + ' ' + JSON.stringify({ title, preview })
  )
}

// Extract only structured share targets. Defer all network access to the MCP.
export function withVideoLinks(s, message) {
  const tools = s.active?.tools
  if (!tools?.some((name) => biliTools.includes(name))) return message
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
      } else if (/^(href|url|jump_?url|qqdocurl)$/i.test(key)) {
        const link = videoLink(value)
        if (link && !message.text?.includes(link.slice(8))) links.add(link)
      }
    } else if (typeof value === 'object') {
      if (value.ark_type) {
        const hint = cardHint(value, tools.includes(search))
        if (hint) {
          links.add(hint)
          return
        }
      }
      for (const field of Object.keys(value)) {
        if (remaining <= 0 || links.size >= 3) break
        visit(value[field], depth + 1, field)
      }
    }
  }
  visit(message.content?.children, 0)
  const extra = [...links].filter((line) => !message.text?.includes(line))
  if (!extra.length) return message
  return {
    ...message,
    text: [message.text, ...extra].filter(Boolean).join('\n'),
  }
}
