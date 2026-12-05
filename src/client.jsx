import React, { useEffect, useMemo, useRef, useState } from 'react'
import css from './style.css'
import { Accounts } from './accounts.jsx'
import { creation, choices, botOf, routes } from './settings.js'

export const inject = ['slots', 'uiWorkspace']
export function apply(ctx) {
  const id = 'dsh-exim'
  ctx.slots.inject('sidebar.panellist', () =>
    ctx.slots.register(
      { name: 'sidebar.panellist', id, order: 21, label: () => '群聊机器人' },
      () => (
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-8l-6 4v-4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z" />
          <path d="M7 9h10M7 13h6" />
        </svg>
      ),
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
  cwd: '工作目录',
  agentPreset: 'Agent 预设',
  provider: '模型提供商',
  model: '会话模型',
  auto: '自动激活',
  readable: '允许工具读取群历史',
  writable: '允许回复',
  tools: '工具白名单',
  judgeProvider: '判断提供商',
  judgeModel: '判断模型',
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
function display({ id, name }) {
  return name && name !== id ? name + ' · ' + id : id
}
function Select({
  field,
  value,
  set,
  options,
  empty,
  disabled = false,
  pending = false,
}) {
  const missing = value && !options.some((o) => o.id === value)
  return (
    <>
      <select
        aria-label={labels[field]}
        value={value}
        disabled={disabled}
        onChange={(e) => set(e.target.value)}
      >
        <option value="" disabled={empty === undefined || empty === null}>
          {empty ?? '请选择'}
        </option>
        {missing && (
          <option disabled value={value}>
            {value}
            {pending ? '' : '（不在当前列表）'}
          </option>
        )}
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label ?? display(o)}
          </option>
        ))}
      </select>
      {missing && !pending && (
        <small role="status">请重新选择或恢复继承。</small>
      )}
    </>
  )
}
async function readModels(provider) {
  const response = await fetch(
    '/api/dsh-exim/state?models=' + encodeURIComponent(provider),
  )
  const result = await response.json()
  if (!response.ok || !Array.isArray(result))
    throw Error('模型列表读取失败，请刷新')
  return result
}
function ModelSelect({ provider, cache, fallback, ...props }) {
  const [result, setResult] = useState(null)
  useEffect(() => {
    let active = true
    if (provider) {
      if (!cache.has(provider)) cache.set(provider, readModels(provider))
      cache.get(provider).then(
        (options) => {
          if (active) setResult({ provider, cache, options })
        },
        () => {
          if (active) setResult({ provider, cache, error: true })
        },
      )
    }
    return () => {
      active = false
    }
  }, [provider, cache])
  const current =
    result?.provider === provider && result.cache === cache ? result : null
  const options = current?.options ?? []
  const hint = !provider
    ? '请先选择提供商'
    : !current
      ? '正在读取宿主模型…'
      : current.error
        ? '读取失败，请刷新重试'
        : !options.length
          ? '该提供商未列出模型'
          : ''
  const invalidFallback =
    !hint && !props.value && fallback && !options.some((o) => o.id === fallback)
  return (
    <>
      <Select
        {...props}
        options={options}
        disabled={!!hint && !props.empty}
        pending={!!hint}
      />
      {hint && <small role="status">{hint}</small>}
      {invalidFallback && (
        <small role="alert">
          此提供商没有会话模型 {fallback}，请单独选择判断模型。
        </small>
      )}
    </>
  )
}
const zones = [...new Set(['UTC', ...Intl.supportedValuesOf('timeZone')])].map(
  (id) => ({ id }),
)
function Field({ field, value, set, data, effective }) {
  const props = {
    'aria-label': labels[field],
    value,
    onChange: (e) => set(e.target.value),
  }
  const select = { field, value, set }
  const workspace = data.workspaces.find((w) => w.id === effective.workspace)
  const pair = routes(effective)
  if (field === 'workspace')
    return (
      <Select
        {...select}
        empty="请选择工作区"
        options={data.workspaces.map((w) => ({
          id: w.id,
          label: w.title ? w.title + ' · ' + w.path : w.path,
        }))}
      />
    )
  if (field === 'cwd') {
    const path = workspace?.path || '选择工作区后自动确定'
    return value ? (
      <>
        <Select
          {...select}
          empty={'跟随工作区 · ' + path}
          options={[{ id: value }]}
        />
        {value !== workspace?.path && (
          <small role="status">原目录与所选路径不同，建议跟随工作区。</small>
        )}
      </>
    ) : (
      <input aria-label={labels.cwd} readOnly value={path} />
    )
  }
  if (field === 'agentPreset')
    return <Select {...select} options={data.presets} />
  if (field === 'provider' || field === 'judgeProvider')
    return (
      <Select
        {...select}
        options={data.providers}
        empty={
          field === 'provider'
            ? undefined
            : '沿用会话 · ' + (effective.provider || '未配置')
        }
      />
    )
  if (field === 'model' || field === 'judgeModel') {
    const judge = field === 'judgeModel'
    const provider = (judge ? pair.judge : pair.session).provider
    return (
      <ModelSelect
        {...select}
        cache={data.catalog}
        fallback={judge ? effective.model : null}
        provider={data.providers.some((p) => p.id === provider) ? provider : ''}
        empty={
          judge ? '沿用会话 · ' + (effective.model || '未配置') : undefined
        }
      />
    )
  }
  if (field === 'zone')
    return (
      <Select
        {...select}
        options={
          value && !zones.some((o) => o.id === value)
            ? [{ id: value }, ...zones]
            : zones
        }
      />
    )
  if (field === 'tools')
    return (
      <div className="ex-tools" role="group" aria-label={labels.tools}>
        {[...new Set([...data.safeTools, ...value])].map((tool) => (
          <label key={tool}>
            <input
              type="checkbox"
              checked={value.includes(tool)}
              onChange={(e) =>
                set(
                  e.target.checked
                    ? [...value, tool]
                    : value.filter((t) => t !== tool),
                )
              }
            />
            {tool}
            {!data.safeTools.includes(tool)
              ? '（不可用）'
              : !effective.readable && tool.startsWith('im_')
                ? '（读取已关闭）'
                : ''}
          </label>
        ))}
        <small>创建会话时会核对预设实际提供的工具。</small>
      </div>
    )
  if (choices[field])
    return (
      <Select
        {...select}
        options={choices[field].map((id) => ({ id, label: names[id] }))}
      />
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
      type={['start', 'end'].includes(field) ? 'time' : 'text'}
    />
  )
}
function Group({ title, initiallyOpen, children }) {
  const [open, setOpen] = useState(initiallyOpen)
  return (
    <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>{title}</summary>
      {open && children}
    </details>
  )
}
function Settings({ data, s, bot, run, retention = false }) {
  const initial = retention
    ? data.retention
    : s
      ? s.overrides
      : bot
        ? (data.bots[bot] ?? {})
        : data.global
  const [draft, set] = useState(null)
  const values = draft ?? initial
  const parentBot = s ? data.bots?.[botOf(s.key)] : undefined
  const inherited = {
    ...data.defaults,
    ...((s || bot) && data.global),
    ...parentBot,
  }
  const sections = retention
    ? { '官方 IM 消息库': Object.keys(initial) }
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
        action: retention ? 'retention' : bot ? 'botSettings' : 'settings',
        key: bot ?? s?.key,
        values: cleaned,
      })
    )
      set(null)
  }
  function renderField(k) {
    const own = Object.hasOwn(values, k)
    return (
      <div className="ex-row" key={k}>
        <div className="ex-label">{labels[k]}</div>
        <Field
          field={k}
          effective={{ ...inherited, ...values }}
          data={data}
          value={values[k] ?? inherited[k]}
          set={(v) => set({ ...values, [k]: v })}
        />
        <small className="ex-source">
          {retention
            ? '服务级'
            : own
              ? s
                ? '聊天覆盖'
                : bot
                  ? '机器人覆盖'
                  : '全局设置'
              : Object.hasOwn(parentBot ?? {}, k)
                ? '继承机器人'
                : s || bot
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
              {s || bot ? '恢复继承' : '恢复默认'}
            </button>
          )}
        </small>
      </div>
    )
  }
  const content = (
    <section className="ex-settings">
      {Object.entries(sections).map(([title, keys]) => (
        <Group key={title} title={title} initiallyOpen={retention}>
          <div className="ex-grid">
            {keys.filter((k) => !k.endsWith('Prompt')).map(renderField)}
            {keys.some((k) => k.endsWith('Prompt')) && (
              <details>
                <summary>自定义提示词</summary>
                <div className="ex-grid">
                  {keys.filter((k) => k.endsWith('Prompt')).map(renderField)}
                </div>
              </details>
            )}
          </div>
        </Group>
      ))}
      {draft && (
        <div className="ex-save">
          <span>有未保存的修改</span>
          <button className="primary" onClick={save}>
            保存设置
          </button>{' '}
          <button onClick={() => set(null)}>放弃修改</button>
        </div>
      )}
    </section>
  )
  if (!s && !bot) return content
  return (
    <details>
      <summary>
        {bot ? '机器人策略' : '聊天配置'}
        <small>
          {draft
            ? '未保存'
            : Object.keys(initial).length
              ? Object.keys(initial).length + ' 项覆盖'
              : parentBot && Object.keys(parentBot).length
                ? '继承机器人'
                : '继承全局'}
        </small>
      </summary>
      {content}
    </details>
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
      <div className="ex-actions">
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
      </div>
    </section>
  )
}
const pages = ['聊天主体', '机器人配置', '全局默认配置', '消息留存']
function status(s) {
  return !s.active ? '待激活' : s.task?.work ? '工作中' : '聊天'
}
function Panel({ open }) {
  const [page, navigate] = useState(pages[0])
  const [query, search] = useState('')
  const [filter, select] = useState('全部')

  const [data, set] = useState(null),
    [error, warn] = useState(''),
    [notice, notify] = useState(''),
    [readError, reportRead] = useState(''),
    [busy, lock] = useState(false)
  // A write supersedes any in-flight snapshot. Polling resumes after it settles.
  const pending = useRef(null)
  async function run(body) {
    if (pending.current && (!body || pending.current.write)) return false
    const request = { write: Boolean(body) }
    pending.current = request
    if (body) {
      lock(true)
      notify('')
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
      if (pending.current !== request) return false
      if (body?.action === 'credentials')
        notify('凭据已保存。请在对应平台确认连接。')
      if (body?.action === 'toggle') notify('机器人启停设置已应用。')
      if (value.reload) {
        notify('接入规则已保存。')
        pending.current = null
        await run()
        return true
      }
      reportRead('')
      set(value)
      return true
    } catch (e) {
      if (pending.current === request) {
        if (body) warn(e.message)
        else reportRead(e.message)
      }
      return false
    } finally {
      if (pending.current === request) pending.current = null
      if (body) lock(false)
    }
  }
  useEffect(() => {
    run()
    const timer = setInterval(() => run(), 5000)
    return () => clearInterval(timer)
  }, [])
  const [revision, refreshCatalog] = useState(0)
  const providerKey = JSON.stringify(data?.options?.providers)
  const catalog = useMemo(() => new Map(), [revision, providerKey])
  const formData = data && { ...data, ...data.options, catalog }
  const subjects = data?.subjects ?? []
  const matches = (s) =>
    (filter === '全部' || status(s) === filter) &&
    s.key.toLowerCase().includes(query.trim().toLowerCase())
  return (
    <main className="ex-panel">
      <style>{css}</style>
      <div className="ex-body">
        <header>
          <h1>群聊机器人</h1>
          <button
            disabled={busy}
            onClick={() => {
              refreshCatalog((n) => n + 1)
              run()
            }}
          >
            刷新
          </button>
        </header>
        <nav aria-label="群聊机器人管理">
          {pages.map((name) => (
            <button
              key={name}
              aria-pressed={page === name}
              onClick={() => {
                notify('')
                navigate(name)
              }}
            >
              {name}
            </button>
          ))}
        </nav>
        {notice && <p role="status">{notice}</p>}
        {readError && <p role="alert">{readError}</p>}
        {!data && !readError && <p role="status">正在读取配置…</p>}
        {error && <p role="alert">{error}</p>}
        {data && (
          <fieldset disabled={busy}>
            <div hidden={page !== pages[1]}>
              <Accounts data={formData} run={run} Settings={Settings} />
            </div>
            <div hidden={page !== pages[2]}>
              <p>
                机器人和聊天未覆盖的字段继承以下设置。已有会话保留创建时的参数。
              </p>
              <Settings data={formData} run={run} />
            </div>
            <div hidden={page !== pages[3]}>
              <p>
                这些限制适用于整个官方 IM
                服务，包括所有聊天和发送回执。缩短期限或降低上限可能清理已有记录。
              </p>
              <Settings data={formData} run={run} retention />
            </div>
            <div hidden={page !== pages[0]}>
              <div className="ex-toolbar" hidden={!subjects.length}>
                <div className="ex-filters" role="group" aria-label="聊天状态">
                  {['全部', '待激活', '聊天', '工作中'].map((name) => (
                    <button
                      key={name}
                      aria-pressed={filter === name}
                      onClick={() => select(name)}
                    >
                      {name}{' '}
                      <span>
                        {name === '全部'
                          ? subjects.length
                          : subjects.filter((s) => status(s) === name).length}
                      </span>
                    </button>
                  ))}
                </div>
                <input
                  type="search"
                  aria-label="搜索聊天标识"
                  placeholder="搜索聊天标识"
                  value={query}
                  onChange={(e) => search(e.target.value)}
                />
              </div>
              {!subjects.length ? (
                <div className="ex-empty">
                  <strong>暂无聊天主体</strong>
                  <p>官方 IM 接纳首条消息后，聊天会出现在这里。</p>
                  <button
                    className="primary"
                    onClick={() => navigate(pages[1])}
                  >
                    配置机器人
                  </button>
                </div>
              ) : (
                !subjects.some(matches) && (
                  <div className="ex-empty">
                    没有符合条件的聊天。
                    <button
                      onClick={() => {
                        search('')
                        select('全部')
                      }}
                    >
                      清除筛选
                    </button>
                  </div>
                )
              )}
              <div className="ex-cards">
                {subjects.map((s) => {
                  const send = (body) => run({ ...body, key: s.key })
                  return (
                    <details
                      key={s.key}
                      hidden={!matches(s)}
                      className="ex-card"
                    >
                      <summary>
                        <strong>{s.key}</strong>
                        <span className="ex-state" data-state={status(s)}>
                          {status(s)}
                        </span>
                        {s.queue.length > 0 && (
                          <small>排队 {s.queue.length}</small>
                        )}
                      </summary>
                      {s.error && <p role="alert">{s.error}</p>}
                      <div className="ex-session">
                        <div>
                          <strong>
                            {s.active ? '当前会话' : '尚未绑定会话'}
                          </strong>
                          <small>
                            {s.active
                              ? [
                                  s.active.composition.model,
                                  s.active.writable ? '可回复' : '禁止回复',
                                ]
                                  .filter(Boolean)
                                  .join(' · ')
                              : '新建托管会话后，机器人将从下一条消息开始处理。'}
                          </small>
                        </div>
                        {s.active ? (
                          <button
                            className="primary"
                            onClick={() => open(s.active.id)}
                          >
                            打开会话 ↗
                          </button>
                        ) : (
                          <button
                            className="primary"
                            onClick={() => send({ action: 'bind' })}
                          >
                            新建并激活
                          </button>
                        )}
                      </div>
                      {s.queue.length > 0 && (
                        <details>
                          <summary>排队请求 · {s.queue.length}</summary>
                          {s.queue.map((q) => (
                            <p key={q.id}>
                              {q.sender} · /undo {q.id}
                            </p>
                          ))}
                        </details>
                      )}
                      <Settings data={formData} s={s} run={run} />
                      <details>
                        <summary>
                          {s.active ? '会话详情与换绑' : '绑定说明'}
                        </summary>
                        {s.active && (
                          <dl>
                            {Object.entries({
                              '会话 ID': s.active.id,
                              工作目录: s.active.composition.cwd,
                              'Agent 预设': s.active.composition.agentPreset,
                              模型提供商: s.active.composition.provider,
                              授权工具:
                                s.active.tools.join(' · ') || '未授权工具',
                            }).map(([label, value]) => (
                              <div key={label}>
                                <dt>{label}</dt>
                                <dd>{value || '—'}</dd>
                              </div>
                            ))}
                          </dl>
                        )}
                        <p>
                          仅支持官方 IM 托管会话。普通 Web 会话无法直接绑定。
                          {s.history.length > 0 &&
                            '可在绑定历史中恢复本聊天的会话。'}
                        </p>
                        {s.active && (
                          <div className="ex-actions">
                            <button onClick={() => send({ action: 'bind' })}>
                              新建并换绑
                            </button>
                            <button
                              onClick={() => send({ action: 'bind', id: null })}
                            >
                              解除绑定
                            </button>
                          </div>
                        )}
                      </details>
                      {s.history.length > 0 && (
                        <details>
                          <summary>绑定历史 · {s.history.length}</summary>
                          {s.history.toReversed().map((row) => (
                            <History key={row.entry} row={row} send={send} />
                          ))}
                        </details>
                      )}
                    </details>
                  )
                })}
              </div>
            </div>
          </fieldset>
        )}
      </div>
    </main>
  )
}
