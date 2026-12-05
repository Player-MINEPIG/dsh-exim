import React, { useEffect, useState } from 'react'
import css from './style.css'
import { creation, choices } from './settings.js'

export const inject = ['slots', 'uiWorkspace']
export function apply(ctx) {
  const id = 'dsh-exim'
  ctx.slots.inject('sidebar.panellist', () =>
    ctx.slots.register(
      { name: 'sidebar.panellist', id, order: 21, label: () => '群聊机器人' },
      () => <span>聊</span>,
    ),
  )
  ctx.slots.inject('main', () =>
    ctx.slots.register(
      {
        name: 'main',
        key: id,
        inject: () => ({ open: (id) => ctx.uiWorkspace.openSession(id) }),
      },
      Panel,
    ),
  )
}
const labels = {
  workspace: '工作区',
  cwd: '工作目录（留空使用工作区）',
  agentPreset: 'Agent 预设',
  provider: '模型提供商',
  model: '会话模型',
  auto: '自动激活',
  readable: '允许工具读取群历史',
  writable: '允许回复',
  tools: '工具白名单',
  judgeProvider: '判断提供商（默认沿用会话配置）',
  judgeModel: '判断模型（默认沿用会话配置）',
  filter: '筛选背景',
  filterMin: '筛选所需最少背景条数',
  filterPrompt: '背景筛选提示词',
  join: '主动接话',
  joinMin: '判断接话所需最少消息数',
  joinPrompt: '接话提示词',
  open: '主动开题',
  openPrompt: '开题提示词',
  summary: '解绑时摘要',
  summaryMin: '自动摘要所需最少文本字符数',
  summaryPrompt: '摘要提示词',
  limit: '背景条数',
  budget: '背景字符上限',
  batch: '接话检查条数',
  activeSeconds: '有新消息间隔（秒）',
  idleSeconds: '空闲间隔（秒）',
  method: '开题判断',
  probability: '随机概率（0 至 1）',
  cooldownSeconds: '成功开题间隔（秒）',
  topicMode: '选题方式',
  topics: '候选话题',
  admins: '指令成员平台 ID',
  workTools: '进入工作状态的工具调用数',
  start: '主动发言开始',
  end: '结束（与开始相同为全天）',
  zone: '时区',
  retentionMs: '保留期限（毫秒）',
  maxRecords: '每聊消息上限',
}
const groups = {
  托管会话: creation,
  判断模型与提示词: [
    'judgeProvider',
    'judgeModel',
    'filter',
    'filterMin',
    'filterPrompt',
    'join',
    'joinMin',
    'joinPrompt',
    'open',
    'openPrompt',
    'summary',
    'summaryMin',
    'summaryPrompt',
  ],
  聊天背景与工作状态: ['limit', 'budget', 'workTools', 'admins'],
  主动发言: [
    'start',
    'end',
    'zone',
    'batch',
    'activeSeconds',
    'idleSeconds',
    'method',
    'probability',
    'cooldownSeconds',
    'topicMode',
    'topics',
  ],
}
const names = {
  model: '模型判断',
  random: '随机',
  free: '自由选题',
  prefer: '优先候选',
  only: '限定候选',
}
function Field({ field, value, set, data }) {
  const options = {
    ...choices,
    workspace: data.workspaces.map((w) => w.id),
    agentPreset: data.presets,
  }[field]
  const props = {
    'aria-label': labels[field],
    value,
    onChange: (e) => set(e.target.value),
  }
  if (options)
    return (
      <select {...props}>
        <option value="">请选择</option>
        {options.map((x) => (
          <option key={x} value={x}>
            {data.workspaces.find((w) => w.id === x)?.path ?? names[x] ?? x}
          </option>
        ))}
      </select>
    )
  if (typeof value === 'boolean')
    return (
      <input
        aria-label={labels[field]}
        type="checkbox"
        checked={value}
        onChange={(e) => set(e.target.checked)}
      />
    )
  if (Array.isArray(value))
    return (
      <textarea
        aria-label={labels[field]}
        placeholder="每行一项"
        value={value.join('\n')}
        onChange={(e) => set(e.target.value.split('\n'))}
      />
    )
  if (field.endsWith('Prompt')) return <textarea {...props} />
  if (typeof value === 'number')
    return (
      <input
        {...props}
        type="number"
        step="any"
        onChange={(e) => set(Number(e.target.value))}
      />
    )
  return (
    <input
      {...props}
      list={
        field.toLowerCase().includes('provider') ? 'exim-providers' : undefined
      }
      type={['start', 'end'].includes(field) ? 'time' : 'text'}
    />
  )
}
function Settings({ data, s, run, retention = false }) {
  const initial = retention ? data.retention : s ? s.overrides : data.global
  const [draft, set] = useState(null)
  const values = draft ?? initial
  const inherited = { ...data.defaults, ...(s && data.global) }
  const sections = retention
    ? { '官方 IM 消息库 · 所有聊天及发送回执': Object.keys(initial) }
    : groups
  async function save() {
    if (
      retention &&
      !confirm(
        '更短的保留期限或更小的上限可能清理已有记录。应用到整个 IM 服务？',
      )
    )
      return
    const cleaned = Object.fromEntries(
      Object.entries(values).map(([k, v]) => [
        k,
        Array.isArray(v) ? v.map((x) => x.trim()).filter(Boolean) : v,
      ]),
    )
    if (
      await run({
        action: retention ? 'retention' : 'settings',
        key: s?.key,
        values: cleaned,
      })
    )
      set(null)
  }
  return (
    <section>
      {Object.entries(sections).map(([title, keys]) => (
        <details key={title}>
          <summary>{title}</summary>
          <div className="ex-grid">
            {keys.map((k) => {
              const own = Object.hasOwn(values, k)
              return (
                <div key={k}>
                  <b>{labels[k]}</b>
                  <Field
                    field={k}
                    data={data}
                    value={values[k] ?? inherited[k]}
                    set={(v) => set({ ...values, [k]: v })}
                  />
                  <small>
                    {retention
                      ? '服务级'
                      : own
                        ? s
                          ? '主体覆盖'
                          : '全局设置'
                        : s
                          ? '继承全局'
                          : '内置默认'}{' '}
                    ·{' '}
                    {k === 'auto'
                      ? '下次发现时'
                      : creation.includes(k)
                        ? '新建时'
                        : '保存后'}
                    {own && !retention && (
                      <button
                        onClick={() => {
                          const next = { ...values }
                          delete next[k]
                          set(next)
                        }}
                      >
                        {s ? '恢复继承' : '恢复默认'}
                      </button>
                    )}
                  </small>
                </div>
              )
            })}
          </div>
        </details>
      ))}
      <button className="primary" disabled={!draft} onClick={save}>
        保存设置
      </button>{' '}
      <button disabled={!draft} onClick={() => set(null)}>
        放弃修改
      </button>
    </section>
  )
}
function History({ row, send }) {
  const [text, set] = useState(null)
  return (
    <section>
      <b>{row.id}</b> · {new Date(row.end).toLocaleString()} ·{' '}
      {row.available ? '可回查' : '回查受限'}
      <textarea
        aria-label="历史摘要"
        value={text ?? row.summary}
        onChange={(e) => set(e.target.value)}
      />
      <button
        onClick={async () => {
          if (await send({ action: 'edit', id: row.entry, text })) set(null)
        }}
        disabled={text === null}
      >
        保存摘要
      </button>
      <button onClick={() => send({ action: 'summarize', id: row.entry })}>
        重新生成
      </button>
      <button onClick={() => send({ action: 'bind', id: row.id })}>
        绑定此会话
      </button>
    </section>
  )
}
function Panel({ open }) {
  const [data, set] = useState(null),
    [error, warn] = useState(''),
    [busy, lock] = useState(false)
  async function run(body) {
    if (body) {
      lock(true)
      warn('')
    }
    try {
      const response = await fetch(
        '/api/dsh-exim/state',
        body
          ? {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'X-Exim': '1' },
              body: JSON.stringify(body),
            }
          : {},
      )
      const value = await response.json()
      if (!response.ok) throw Error(value.error || '请求失败')
      set(value)
      return true
    } catch (e) {
      warn(e.message)
      return false
    } finally {
      if (body) lock(false)
    }
  }
  useEffect(() => {
    run()
    const timer = setInterval(() => run(), 5000)
    return () => clearInterval(timer)
  }, [])
  return (
    <main className="ex-panel">
      <style>{css}</style>
      <div className="ex-body">
        <h1>群聊机器人</h1>
        {error && <p role="alert">{error}</p>}
        {data && (
          <fieldset disabled={busy}>
            <datalist id="exim-providers">
              {data.providers.map((p) => (
                <option key={p}>{p}</option>
              ))}
            </datalist>
            <details className="ex-card">
              <summary>全局默认配置</summary>
              <Settings data={data} run={run} />
            </details>
            <div className="ex-card">
              <Settings data={data} run={run} retention />
            </div>
            <h2>聊天主体 · {data.subjects.length}</h2>
            <p>
              仅可绑定官方 IM 托管会话。普通 Web
              会话无法直接绑定。可从绑定历史恢复本群会话。
            </p>
            {!data.subjects.length && (
              <p>官方 IM 接纳首条消息后，聊天会出现在这里。</p>
            )}
            {data.subjects.map((s) => {
              const send = (body) => run({ ...body, key: s.key })
              return (
                <details key={s.key} className="ex-card">
                  <summary>
                    <strong>{s.key}</strong> ·{' '}
                    {s.active ? (s.task?.work ? '工作中' : '聊天') : '待激活'} ·
                    排队 {s.queue.length}
                  </summary>
                  {s.error && <p role="alert">{s.error}</p>}
                  {s.active && (
                    <section>
                      <button onClick={() => open(s.active.id)}>
                        打开会话 ↗
                      </button>{' '}
                      {s.active.id}
                      <p>
                        {s.active.composition.cwd} ·{' '}
                        {s.active.composition.agentPreset} ·{' '}
                        {s.active.composition.provider} /{' '}
                        {s.active.composition.model} ·{' '}
                        {s.active.writable ? '可回复' : '禁止回复'}
                      </p>
                      <small>
                        {s.active.tools.join(' · ') || '未授权工具'}
                      </small>
                    </section>
                  )}
                  <button onClick={() => send({ action: 'bind' })}>
                    {s.active ? '新建并换绑' : '新建并激活'}
                  </button>
                  {s.active && (
                    <button onClick={() => send({ action: 'bind', id: null })}>
                      解除绑定
                    </button>
                  )}
                  {s.queue.map((q) => (
                    <p key={q.id}>
                      {q.sender} · /undo {q.id}
                    </p>
                  ))}
                  <Settings data={data} s={s} run={run} />
                  <details>
                    <summary>绑定历史 · {s.history.length}</summary>
                    {s.history.toReversed().map((row) => (
                      <History key={row.entry} row={row} send={send} />
                    ))}
                  </details>
                </details>
              )
            })}
          </fieldset>
        )}
      </div>
    </main>
  )
}
