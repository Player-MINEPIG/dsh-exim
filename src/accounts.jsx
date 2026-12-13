import React, { useState } from 'react'
import { RuleOrder } from './rule-order.jsx'

const statuses = {
  stopped: '已停用',
  starting: '启动中',
  running: '适配器运行中',
  conflict: '账号冲突',
  unavailable: '平台不可用',
  failed: '启动失败',
}

function identity({ entry, bot, updatedAt }) {
  return { entry, bot, updatedAt }
}

function Access({ account, run }) {
  const [draft, set] = useState(null)
  const value = draft?.values ?? account.access
  const stale =
    draft &&
    (draft.updatedAt !== account.updatedAt ||
      JSON.stringify(draft.previous) !== JSON.stringify(account.access))
  function update(key, ids) {
    set({
      ...(draft ?? { ...identity(account), previous: account.access }),
      values: { ...value, [key]: ids },
    })
  }
  async function save() {
    if (!confirm('将更新官方机器人的接入名单，影响整个账号。确认保存？')) return
    if (await run({ ...draft, action: 'access', values: cleanRule(value) }))
      set(null)
  }
  return (
    <details>
      <summary>
        官方接入范围{' '}
        <small>
          {draft
            ? '未保存'
            : account.access.writable
              ? '官方允许发送'
              : '官方禁止发送'}
        </small>
      </summary>
      <div className="ex-module">
        <p>
          官方来源 ID <code>{account.source}</code>
        </p>
        <p>
          官方 IM
          先按此名单接收和存储消息。更改会同步到官方机器人，发送权限和官方 Agent
          配置保持原值。
        </p>
        <div className="ex-grid">
          <Scope
            label="官方允许的聊天"
            value={value.chats}
            set={(ids) => update('chats', ids)}
          />
          <Scope
            label="官方允许的成员"
            value={value.users}
            set={(ids) => update('users', ids)}
          />
        </div>
        {stale && <p role="alert">官方配置已变化，请放弃修改后重新编辑。</p>}
        <div className="ex-actions">
          <button className="primary" disabled={!draft || stale} onClick={save}>
            保存官方名单
          </button>
          {draft && <button onClick={() => set(null)}>放弃修改</button>}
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
      <small>
        在已允许收发消息的群里 @机器人 发送 /whoami，可查看自己的平台发送者 ID。
      </small>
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
        <small>还需官方允许发送。关闭后不执行请求、不回执、不主动发言。</small>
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
        新托管机器人的默认群聊规则{' '}
        <small>{draft ? '未保存' : row.enabled ? '已启用' : '已关闭'}</small>
      </summary>
      <p>
        开启托管时，若没有专属或共享规则，就复制此模板并置顶。之后修改模板只影响新建规则。
      </p>
      <label>
        <input
          type="checkbox"
          checked={value.enabled}
          onChange={(e) => update('enabled', e.target.checked)}
        />
        自动创建群聊规则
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
          ? '此规则仅在群聊插件内生效。请确认接入范围和回复权限。'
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
export function Accounts({ data, run, Settings, openBots }) {
  const { adapters, rules } = data
  const unassigned = rules.filter(
    (r) => !adapters.some((a) => a.bot === r.bot || r.bot === '*'),
  )
  function manage(a) {
    const prompt = a.managed
      ? '停止托管后，消息将交还官方路由。已有绑定和规则会保留。'
      : '开启后由群聊插件处理此账号的消息，未匹配群聊规则的消息也不会交给官方 Agent。请先确认名单和规则。'
    if (confirm(prompt))
      run({
        action: 'manage',
        ...identity(a),
        enabled: !a.managed,
        previous: a.managed,
      })
  }
  return (
    <>
      <div className="ex-actions">
        <button onClick={openBots}>打开官方机器人管理</button>
        <span>在官方页面添加账号、更换密钥、启停和检查连接。</span>
      </div>
      {!adapters.length && (
        <p role="status">
          还没有官方 QQ
          或飞书机器人。添加后会自动显示在这里，确认规则后再开启托管。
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
                  {a.platform === 'lark' ? '飞书 / Lark' : 'QQ'} · {a.name} ·{' '}
                  {a.appId}
                </strong>
                <small>
                  {statuses[a.status] ?? a.status} ·{' '}
                  {a.managed ? '已托管' : '未托管'}
                </small>
              </summary>
              <div className="ex-actions">
                <button
                  className={a.managed ? '' : 'primary'}
                  onClick={() => manage(a)}
                >
                  {a.managed ? '停止托管' : '开启托管'}
                </button>
                <span>{a.managed ? '由群聊插件处理消息' : '沿用官方路由'}</span>
              </div>
              {a.dispatcher && (
                <p>
                  已配置官方
                  Agent。托管期间优先使用下方的群聊策略，停止托管后恢复官方路由。
                </p>
              )}
              <Access account={a} run={run} />
              <details className="ex-rules">
                <summary>
                  群聊规则<small>{applicable.length} 条</small>
                </summary>
                <div className="ex-module">
                  <p className="ex-order">
                    官方接纳后，按顺序采用第一条匹配规则。未匹配时不处理。发送需要两层都允许。
                    {applicable.length > 1 && '拖动或点击序号调整顺序。'}
                  </p>
                  <RuleOrder rules={applicable} allRules={rules} run={run}>
                    {(row) => <Rule row={row} bot={a.bot} run={run} />}
                  </RuleOrder>
                  <Rule row={null} bot={a.bot} run={run} />
                  {data.ruleTemplate.enabled &&
                    !rules.some((r) => r.bot === a.bot) && (
                      <button
                        onClick={() => {
                          if (confirm('复制默认群聊规则并置顶？'))
                            run({ action: 'applyDefaultRule', ...identity(a) })
                        }}
                      >
                        从默认规则创建
                      </button>
                    )}
                </div>
              </details>
              <Settings data={data} bot={a.bot} run={run} />
            </details>
          )
        })}
      </div>
      {unassigned.length > 0 && (
        <details className="ex-rules">
          <summary>未关联当前账号的群聊规则</summary>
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
