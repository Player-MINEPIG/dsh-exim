import React, { useState } from 'react'
import { RuleOrder } from './rule-order.jsx'

function Connection({ account, run, canToggle, template }) {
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
      <summary>
        接入凭据与启停{(id !== null || secret) && <small>未保存</small>}
      </summary>
      <div className="ex-module">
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
        {template?.enabled && id && id !== appId && (
          <p>
            若新账号没有专属规则，保存时会复制全局默认接入规则并重新加载官方
            IM。允许的聊天为 {template.chats?.join('、') ?? '全部'}，成员为{' '}
            {template.users?.join('、') ?? '全部'}。
            {template.store === 'all' ? '接收全部消息' : '仅接收提及'}，
            {template.writable ? '允许发送' : '禁止发送'}。
          </p>
        )}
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
function cleanRule(value) {
  return {
    ...value,
    chats: value.chats?.filter((x) => x.trim()) ?? null,
    users: value.users?.filter((x) => x.trim()) ?? null,
  }
}
function RuleFields({ value, update }) {
  return (
    <>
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
      <small>在已允许收发消息的群里 @机器人 发送 /whoami，可查看自己的平台发送者 ID。</small>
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
    </>
  )
}
export function DefaultRule({ row, run }) {
  const [draft, set] = useState(null)
  const value = draft ?? row
  const update = (key, v) => set({ ...value, [key]: v })
  return (
    <details className="ex-card">
      <summary>
        新机器人的默认接入规则{' '}
        <small>{draft ? '未保存' : row.enabled ? '已启用' : '已关闭'}</small>
      </summary>
      <p>
        在「机器人配置」首次保存或更换应用 ID
        时，若该账号没有专属规则，就复制此规则并置顶。以后修改这里仅影响新建规则。
      </p>
      <label>
        <input
          type="checkbox"
          checked={value.enabled}
          onChange={(e) => update('enabled', e.target.checked)}
        />
        自动创建接入规则
      </label>
      <div className="ex-grid">
        <RuleFields value={value} update={update} />
      </div>
      <div className="ex-actions">
        <button
          className="primary"
          disabled={!draft}
          onClick={async () => {
            if (await run({ action: 'ruleTemplate', values: cleanRule(value) }))
              set(null)
          }}
        >
          保存默认规则
        </button>
        {draft && <button onClick={() => set(null)}>放弃修改</button>}
      </div>
    </details>
  )
}
function scopeSummary(ids, all, unit) {
  if (!ids) return all
  return ids.length === 1 ? ids[0] : ids.length + unit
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
    <details className={row ? 'ex-rule' : 'ex-new-rule'}>
      <summary>
        {row ? (
          <span className="ex-rule-title">
            {row.id}
            {row.bot === '*' ? ' · 共享' : !bot && ' · ' + row.bot}
            <small>
              {scopeSummary(row.chats, '全部聊天', ' 个聊天')} ·{' '}
              {scopeSummary(row.users, '全部成员', ' 位成员')} ·{' '}
              {row.store === 'all' ? '全部消息' : '仅提及'} ·{' '}
              {row.writable ? '允许发送' : '禁止发送'}
            </small>
          </span>
        ) : (
          '新增接入规则'
        )}
        {draft && <small>未保存</small>}
      </summary>
      <div className="ex-rule-editor">
        {row?.bot === '*' && (
          <p>此规则由所有机器人共享，修改会影响其他机器人。</p>
        )}
        {!row && <p>保存后排在第一位。</p>}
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
          <RuleFields value={value} update={update} />
        </div>
        <div className="ex-actions">
          <button
            className="primary"
            disabled={!draft || !value.id.trim() || !value.bot}
            onClick={() => save(cleanRule(value))}
          >
            保存规则
          </button>
          {draft && <button onClick={() => set(null)}>放弃修改</button>}
          {row && <button onClick={() => save(null)}>删除规则</button>}
        </div>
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
      <p>机器人收到符合接入规则的首条消息后，聊天会出现在「聊天管理」。</p>
      {!adapters.length && (
        <p role="status">
          未找到可配置的官方适配器。请检查服务端插件版本、官方 IM 组合包和 DSH
          配置编辑服务。
        </p>
      )}
      <div className="ex-cards ex-accounts">
        {adapters.map((a) => {
          const applicable = rules.filter(
            (r) => r.bot === a.bot || r.bot === '*',
          )
          return (
            <details className="ex-card" key={a.entry}>
              <summary>
                <strong>
                  {a.platform === 'lark' ? '飞书 / Lark' : 'QQ'} ·{' '}
                  {a.name && a.name + ' · '}
                  {a.appId || '待配置'}
                </strong>
                <small>{a.enabled ? '已启用' : '已停用'}</small>
              </summary>
              <Connection
                key={a.entry + ':' + a.appId}
                account={a}
                template={data.ruleTemplate}
                run={run}
                canToggle={data.canToggle}
              />
              {a.bot ? (
                <React.Fragment key={a.bot}>
                  <details className="ex-rules">
                    <summary>
                      接入规则<small>{applicable.length} 条</small>
                    </summary>
                    <div className="ex-module">
                      <p className="ex-order">
                        从上到下匹配，第一条符合条件的规则生效。
                        {applicable.length > 1 &&
                          data.canEditRules &&
                          '拖动或点击序号调整顺序。'}
                      </p>
                      <fieldset disabled={!data.canEditRules}>
                        <RuleOrder
                          rules={applicable}
                          allRules={rules}
                          run={run}
                        >
                          {(row) => <Rule row={row} bot={a.bot} run={run} />}
                        </RuleOrder>
                      </fieldset>
                      {data.canEditRules ? (
                        <>
                          <Rule row={null} bot={a.bot} run={run} />
                          {data.ruleTemplate?.enabled &&
                            !rules.some((r) => r.bot === a.bot) && (
                              <button
                                onClick={() => {
                                  if (
                                    confirm(
                                      '复制全局默认接入规则并置顶？这会重新加载官方 IM 服务。',
                                    )
                                  )
                                    run({
                                      action: 'applyDefaultRule',
                                      entry: a.entry,
                                      previousId: a.appId,
                                    })
                                }}
                              >
                                从默认规则创建
                              </button>
                            )}
                        </>
                      ) : (
                        <p>当前实例无法编辑官方 IM 接入规则。</p>
                      )}
                    </div>
                  </details>
                  <Settings data={data} bot={a.bot} run={run} />
                </React.Fragment>
              ) : (
                <p>保存应用 ID 后即可设置接入规则、模型、权限和发言策略。</p>
              )}
            </details>
          )
        })}
      </div>
      {data.canEditRules && unassigned.length > 0 && (
        <details className="ex-rules">
          <summary>未关联当前账号的接入规则</summary>
          <div className="ex-module">
            <RuleOrder rules={unassigned} allRules={rules} run={run}>
              {(row) => <Rule row={row} run={run} />}
            </RuleOrder>
          </div>
        </details>
      )}
    </>
  )
}
