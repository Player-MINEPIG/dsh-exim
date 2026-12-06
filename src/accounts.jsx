import React, { useState } from 'react'

function Connection({ account, run, canToggle }) {
  const { entry, appId, enabled } = account
  const [id, setId] = useState(null)
  const [secret, setSecret] = useState('')
  const base = { entry, previousId: appId }
  async function save() {
    if (
      id !== null &&
      id !== appId &&
      !confirm('更换应用 ID 后，旧账号的接入规则和策略仍归旧账号。继续保存？')
    )
      return
    if (
      await run({ ...base, action: 'credentials', appId: id ?? appId, secret })
    ) {
      setSecret('')
      setId(null)
    }
  }
  return (
    <details>
      <summary>接入凭据与启停</summary>
      <div className="ex-grid">
        <label>
          应用 ID
          <input
            value={id ?? appId}
            autoComplete="off"
            onChange={(e) => setId(e.target.value.trim())}
          />
        </label>
        <label>
          应用密钥
          <input
            type="password"
            autoComplete="new-password"
            placeholder="留空保留原密钥"
            value={secret}
            onChange={(e) => setSecret(e.target.value)}
          />
        </label>
      </div>
      <p>
        新填的凭据会明文写入当前 DSH
        配置文件。留空的密钥保留原配置和环境变量引用。启用前确认没有其他实例接收同一机器人的消息。
      </p>
      <div className="ex-actions">
        <button
          className="primary"
          disabled={
            !(id ?? appId) || (!secret && (id === null || id === appId))
          }
          onClick={save}
        >
          保存凭据
        </button>
        <button
          disabled={
            !canToggle || (!enabled && !appId) || id !== null || !!secret
          }
          onClick={() => {
            if (
              confirm(
                enabled
                  ? '停用后该机器人将断开连接。继续？'
                  : '启用此机器人接收消息？',
              )
            )
              run({ ...base, action: 'toggle', enabled: !enabled })
          }}
        >
          {enabled ? '停用机器人' : '启用机器人'}
        </button>
        {(id !== null || secret) && (
          <button
            onClick={() => {
              setId(null)
              setSecret('')
            }}
          >
            放弃修改
          </button>
        )}
      </div>
    </details>
  )
}
function Scope({ label, value, set }) {
  return (
    <div className="ex-scope">
      <span>{label}</span>
      <select
        aria-label={label}
        value={value === null ? 'all' : 'list'}
        onChange={(e) => set(e.target.value === 'all' ? null : [])}
      >
        <option value="list">仅允许指定 ID</option>
        <option value="all">不限制</option>
      </select>
      {value !== null && (
        <textarea
          aria-label={label + ' ID'}
          placeholder="每行一个平台 ID"
          value={value.join('\n')}
          onChange={(e) => set(e.target.value.split('\n'))}
        />
      )}
    </div>
  )
}
function Rule({ row, bot, run }) {
  const [draft, set] = useState(null)
  const initial = row ?? {
    id: '',
    bot,
    chats: [],
    users: null,
    writable: false,
    store: 'all',
  }
  const value = draft?.value ?? initial
  const update = (key, v) =>
    set({
      previous: draft ? draft.previous : row,
      value: { ...value, [key]: v },
    })
  async function save(rule) {
    if (
      !confirm(
        rule
          ? '保存会重新加载官方 IM 配置。请确认接入范围和回复权限。'
          : '删除此规则后，后续规则仍可能接纳这些消息。继续？',
      )
    )
      return
    if (
      await run({
        action: 'rule',
        previous: draft ? draft.previous : row,
        rule,
      })
    )
      set(null)
  }
  return (
    <details>
      <summary>
        {row ? row.id : '新增接入规则'}
        <small>
          {row?.bot === '*'
            ? '共享规则，修改会影响所有机器人'
            : !bot && row?.bot}
          {draft && ' 未保存'}
        </small>
      </summary>
      <div className="ex-grid">
        {!row && (
          <label>
            规则名称
            <input
              value={value.id}
              onChange={(e) => update('id', e.target.value)}
            />
          </label>
        )}
        <Scope
          label="允许的聊天"
          value={value.chats}
          set={(v) => update('chats', v)}
        />
        <Scope
          label="允许机器人接收其消息的成员"
          value={value.users}
          set={(v) => update('users', v)}
        />
        <label>
          接收消息
          <select
            value={value.store}
            onChange={(e) => update('store', e.target.value)}
          >
            <option value="all">全部消息</option>
            <option value="addressed">仅提及机器人</option>
          </select>
        </label>
        <label>
          允许向聊天发送消息
          <input
            type="checkbox"
            aria-label="允许向聊天发送消息"
            checked={value.writable}
            onChange={(e) => update('writable', e.target.checked)}
          />
          <small>包括回复、指令回执和主动发言。关闭后无法新建绑定。</small>
        </label>
      </div>
      <div className="ex-actions">
        <button
          className="primary"
          disabled={!draft || !value.id.trim() || !value.bot}
          onClick={() =>
            save({
              ...value,
              chats: value.chats?.filter((x) => x.trim()) ?? null,
              users: value.users?.filter((x) => x.trim()) ?? null,
            })
          }
        >
          保存规则
        </button>
        {draft && <button onClick={() => set(null)}>放弃修改</button>}
        {row && <button onClick={() => save(null)}>删除规则</button>}
      </div>
    </details>
  )
}
export function Accounts({ data, run, Settings }) {
  const adapters = data.adapters ?? []
  const bots = adapters.map((a) => a.bot).filter(Boolean)
  const rules = data.rules ?? []
  const unassigned = rules.filter(
    (r) => !bots.includes(r.bot) && (r.bot !== '*' || !bots.length),
  )
  return (
    <>
      <p>
        先配置平台账号和接入范围。机器人策略覆盖全局默认值，单个聊天仍可单独调整。
      </p>
      {!adapters.length && (
        <p role="status">
          未找到可配置的官方适配器。请检查服务端插件版本、官方 IM 组合包和 DSH
          配置编辑服务。
        </p>
      )}
      <div className="ex-cards ex-accounts">
        {adapters.map((a) => (
          <details className="ex-card" key={a.entry}>
            <summary>
              <strong>
                {a.platform === 'lark' ? '飞书 / Lark' : 'QQ'} ·{' '}
                {a.appId || '待配置'}
              </strong>
              <small>{a.enabled ? '已启用' : '已停用'}</small>
            </summary>
            <Connection
              key={a.entry + ':' + a.appId}
              account={a}
              run={run}
              canToggle={data.canToggle}
            />
            {a.bot ? (
              <React.Fragment key={a.bot}>
                <details className="ex-rules">
                  <summary>接入规则</summary>
                  <p>
                    新规则排在最前，按顺序采用第一条匹配规则。机器人收到符合规则的首条消息后，聊天才会出现在「聊天管理」。保存会重新加载官方
                    IM 服务。
                  </p>
                  {data.canEditRules ? (
                    <>
                      <Rule row={null} bot={a.bot} run={run} />
                      {rules
                        .filter((r) => r.bot === a.bot || r.bot === '*')
                        .map((r) => (
                          <Rule key={r.id} row={r} bot={a.bot} run={run} />
                        ))}
                    </>
                  ) : (
                    <p>当前实例无法编辑官方 IM 接入规则。</p>
                  )}
                </details>
                <Settings data={data} bot={a.bot} run={run} />
              </React.Fragment>
            ) : (
              <p>保存应用 ID 后即可设置接入规则、模型、权限和发言策略。</p>
            )}
          </details>
        ))}
      </div>
      {data.canEditRules && unassigned.length > 0 && (
        <details className="ex-rules">
          <summary>未关联当前账号的接入规则</summary>
          {unassigned.map((r) => (
            <Rule key={r.id} row={r} run={run} />
          ))}
        </details>
      )}
    </>
  )
}
