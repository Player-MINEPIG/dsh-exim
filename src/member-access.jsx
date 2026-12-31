import React from 'react'
import { requiresMembers } from './member-access.js'

export function ToolMembers({ tools, grants, set }) {
  const names = [...new Set([...tools, ...Object.keys(grants)])]
  if (!names.length) return null
  const missing = tools.filter(
    (name) => requiresMembers(name) && !grants[name]?.some((id) => id.trim()),
  )
  function update(name, ids) {
    const next = { ...grants }
    if (ids === undefined) delete next[name]
    else next[name] = ids
    set(next)
  }
  return (
    <details className="ex-wide">
      <summary>
        工具成员授权
        <small>
          {missing.length
            ? missing.length + ' 项通用 MCP 工具尚无人可用'
            : '仅本聊天'}
        </small>
      </summary>
      <p>
        每行填写一个平台发送者 ID，可用 /whoami 查询。通用 MCP 必须单独授权。
        启用名单后仅处理获准成员的私聊或明确 @，留空禁止所有人调用。
        飞书群的通用 MCP 和发送统计报表可单独填 @lark-group-members，允许群内真人明确 @ 后调用。请先确认该工具适合所有新老群成员。
        群回复和会话历史仍会共享，敏感查询请使用独立私聊。
      </p>
      <div className="ex-grid">
        {names.map((name) => {
          const required = requiresMembers(name)
          const selected = tools.includes(name)
          const restricted = Object.hasOwn(grants, name)
          return (
            <div className="ex-row" key={name}>
              <code>{name}</code>
              {!selected ? (
                <small>工具未勾选。再次勾选时将沿用本名单。</small>
              ) : required ? (
                <small>仅名单成员可用</small>
              ) : (
                <label>
                  <input
                    type="checkbox"
                    checked={restricted}
                    onChange={(e) =>
                      update(name, e.target.checked ? [] : undefined)
                    }
                  />{' '}
                  {restricted ? '仅名单成员可用' : '沿用聊天权限，点击限制成员'}
                </label>
              )}
              {(required || restricted) && (
                <textarea
                  aria-label={name + ' 的授权成员'}
                  placeholder="无人可用"
                  value={(grants[name] ?? []).join('\n')}
                  onChange={(e) => update(name, e.target.value.split('\n'))}
                />
              )}
            </div>
          )
        })}
      </div>
    </details>
  )
}
