import React, { useEffect, useMemo, useRef, useState } from 'react'
import css from './style.css'
import { ToolMembers } from './member-access.jsx'
import { Accounts, DefaultRule } from './accounts.jsx'
import { Duration, durations, Hours, toolNames } from './controls.jsx'
import { creation, choices, botOf, sameTools } from './settings.js'

export const inject = ['slots', 'uiWorkspace', 'layout']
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
        inject: () => ({
          openBots: () => ctx.layout.selectPanel('im-bots'),
          open: (id) => ctx.uiWorkspace.openSession(id),
        }),
      },
      Panel,
    ),
  )
}
const labels = {
  attachmentCacheHours: '附件缓存时长（小时）',
  attachmentCacheMiB: '每个聊天的缓存容量（MiB）',
  workspace: '工作区',
  agentPreset: 'Agent 预设',
  provider: '模型提供商',
  model: '会话模型',
  auto: '自动创建并绑定会话',
  tools: '工具权限',
  judgeProvider: '判断提供商',
  judgeModel: '判断模型',
  filter: '使用模型筛选上下文',
  filterMin: '开始筛选的最少背景条数',
  filterPrompt: '背景筛选提示词',
  join: '主动接话',
  joinMin: '判断接话的最少背景条数',
  joinPrompt: '接话提示词',
  open: '主动开题',
  openPrompt: '开题提示词',
  summary: '解绑后自动生成会话摘要',
  summaryMin: '自动摘要所需最少文本字符数',
  summaryPrompt: '摘要提示词',
  limit: '自动附带的历史消息上限',
  budget: '背景字符上限',
  batch: '累计多少条新消息后判断接话',
  receiveEnabled: '唤起后保持接收',
  receiveSeconds: '初始保持时长',
  extendReceive: '收到新消息时延长接收',
  extendReceiveSeconds: '新消息后至少保持',
  activeSeconds: '有新消息时的检查间隔',
  idleSeconds: '无新消息时的开题检查间隔',
  method: '开题判断',
  probability: '每次检查的开题概率',
  cooldownSeconds: '主动开题冷却时间',
  topicMode: '选题方式',
  topics: '候选话题',
  admins: '指令授权成员',
  workers: '任务授权成员',
  blocked: '成员黑名单',
  blockedChats: '聊天黑名单',
  qqMentionId: '本群机器人的提及 ID',
  workTools: '自动进入工作状态的工具调用次数',
  start: '主动发言时段',

  zone: '时区',
  retentionMs: '消息保留期限',
  maxRecords: '每个聊天的消息上限',
}
const hints = {
  auto: '未绑定的聊天收到消息时创建会话。已暂停的聊天需手动恢复。',
  tools:
    '保存后更新当前会话及继承此设置的聊天。下一次模型请求使用新工具，撤权后拒绝新的调用。已开始的操作可能继续执行。',
  limit: '触发本轮的消息单独投递。设为 0 可关闭自动附带。',
  extendReceiveSeconds:
    '从最新消息到达时算起。原截止时间更晚时保留原时间，多条消息不累加。',
  attachmentCacheHours:
    '仅预取已授权读取的视频、音频和 PDF，不调用模型。设为 0 关闭并清理缓存。',
  attachmentCacheMiB: '超出容量时优先清理最早存入的附件。',
  receiveSeconds: '设为 0 也可关闭保持接收。',
  receiveEnabled:
    '群聊 @、主动接话或开题后，普通消息等当前回复结束后合并处理。机器人可引用一条、继续话题或保持沉默。需允许接收普通群消息。',
  filter: '从近期消息中挑选与本轮有关的内容。',
  join: '判断模型提出接话理由，主模型结合人格决定是否开口。无需有人 @ 机器人。',
  joinPrompt: '接话时须返回 {"join":true,"seq":1,"motivation":"简短的接话理由"}，序号取自本批消息。沉默时返回 {"join":false}。',
  open: '定时检查时，如果没有合适的讨论，可以主动发起话题。',
  qqMentionId:
    '全量消息模式下，若 @ 被当作普通消息，填写官方消息中 @ 本机器人的平台 ID。留空沿用适配器识别。',
  admins:
    '请成员在群里 @机器人 发送 /whoami，将回复中的平台发送者 ID 填在这里，每行一个。可查看状态、管理话题和停止任务。/work 还需要任务权限。',
  workers:
    '每行一个发送者 ID。允许普通对话转入工作状态。未授权时会要求模型终止任务并说明原因。',
  blocked:
    '每行一个发送者 ID。机器人和本聊天的黑名单同时生效，优先于授权。忽略消息、提及和指令。',
  blockedChats:
    '每行一个完整聊天标识（如 qq:123|group:456）。屏蔽该聊天的消息和主动发言。',
  workTools:
    '单次任务达到该次数后进入工作状态。派发者可继续调整，其他请求排队。',
  summary: '换绑也会结束旧绑定。关闭后仍可从绑定历史手动生成摘要。',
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
function ModelSelect({ provider, cache, ...props }) {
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
  return (
    <>
      <Select
        {...props}
        options={options}
        disabled={!!hint && !props.empty}
        pending={!!hint}
      />
      {hint && <small role="status">{hint}</small>}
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
  if (field === 'agentPreset')
    return <Select {...select} options={data.presets} />
  if (field === 'provider' || field === 'judgeProvider')
    return <Select {...select} options={data.providers} />
  if (field === 'model' || field === 'judgeModel') {
    const provider =
      field === 'judgeModel' ? effective.judgeProvider : effective.provider
    return (
      <ModelSelect
        {...select}
        cache={data.catalog}
        provider={data.providers.some((p) => p.id === provider) ? provider : ''}
      />
    )
  }
  if (durations.includes(field))
    return <Duration {...select} label={labels[field]} />
  if (field === 'probability')
    return (
      <div className="ex-inline">
        <input
          {...props}
          type="number"
          min="0"
          max="100"
          step="any"
          value={Number((value * 100).toPrecision(12))}
          onChange={(e) => set(Number(e.target.value) / 100)}
        />
        <span>%</span>
      </div>
    )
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
            <span>
              {toolNames[tool]?.[0] ?? tool}
              <small>{toolNames[tool]?.[1] ?? '该工具已不可用'}</small>
              <code>{tool}</code>
            </span>
          </label>
        ))}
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
const sections = [
  '会话配置',
  '上下文策略',
  '发言策略',
  '任务与成员',
  '高级设置',
]
function Settings({ data, s, bot, run, retention = false }) {
  const initial = retention
    ? data.retention
    : s
      ? s.overrides
      : bot
        ? (data.bots[bot] ?? {})
        : data.global
  const [section, selectSection] = useState(sections[0])
  const [draft, set] = useState(null)
  const previousMembers = useRef()
  const values = draft ?? initial
  const parentBot = s ? data.bots?.[botOf(s.key)] : undefined
  const inherited = {
    ...data.defaults,
    ...((s || bot) && data.global),
    ...parentBot,
  }
  const effective = { ...inherited, ...values }
  const [problem, notifyError] = useState('')
  const [custom, chooseCustom] = useState(null)
  const separate = custom ?? !!(effective.judgeProvider || effective.judgeModel)
  const session = s?.active?.composition ?? effective
  const scoped = !!(s || bot)
  function update(patch) {
    if (!draft) previousMembers.current = initial.toolMembers ?? {}
    set({ ...values, ...patch })
  }
  function reset(keys) {
    if (!draft) previousMembers.current = initial.toolMembers ?? {}
    const next = { ...values }
    for (const k of keys) delete next[k]
    if (keys.includes('judgeProvider')) chooseCustom(null)
    set(next)
  }
  async function save() {
    notifyError('')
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
    if (cleaned.toolMembers) {
      cleaned.toolMembers = Object.fromEntries(
        Object.entries(cleaned.toolMembers).map(([name, ids]) => [
          name,
          ids.map((id) => id.trim()).filter(Boolean),
        ]),
      )
    }
    if (
      !retention &&
      separate &&
      (!effective.judgeProvider || !effective.judgeModel)
    ) {
      notifyError('请在高级设置中选择判断提供商和模型。')
      return
    }
    if (
      await run({
        action: retention ? 'retention' : bot ? 'botSettings' : 'settings',
        key: bot ?? s?.key,
        values: cleaned,
        previousToolMembers: s ? previousMembers.current : undefined,
      })
    ) {
      set(null)
      chooseCustom(null)
    }
  }
  function row(keys, title, control, hint, wide = false) {
    const own = keys.some((k) => Object.hasOwn(values, k))
    const blockList = ['blocked', 'blockedChats'].includes(keys[0])
    const source = blockList
      ? own
        ? '本级名单'
        : '本级未屏蔽'
      : retention
        ? '整个 IM 服务'
        : own
          ? s
            ? '聊天覆盖'
            : bot
              ? '机器人覆盖'
              : '全局设置'
          : keys.some((k) => Object.hasOwn(parentBot ?? {}, k))
            ? '继承机器人'
            : ['admins', 'workers'].includes(keys[0])
              ? '未授权'
              : scoped
                ? '继承全局'
                : '内置默认'
    return (
      <div className={'ex-row' + (wide ? ' ex-wide' : '')} key={keys[0]}>
        <div className="ex-label">{title}</div>
        <small className="ex-source">
          {source}
          {own && !retention && (
            <button onClick={() => reset(keys)}>
              {blockList ? '清空本级' : scoped ? '恢复继承' : '恢复默认'}
            </button>
          )}
        </small>
        {control}
        {hint && <small>{hint}</small>}
      </div>
    )
  }
  function field(k) {
    return row(
      [k],
      labels[k],
      <Field
        field={k}
        effective={effective}
        data={data}
        value={k === 'blocked' ? (values.blocked ?? []) : effective[k]}
        set={(v) => update({ [k]: v })}
      />,
      hints[k],
      k === 'tools' || k.endsWith('Prompt'),
    )
  }
  function more(title, keys) {
    return (
      <details className="ex-wide">
        <summary>{title}</summary>
        <div className="ex-grid">{keys.map(field)}</div>
      </details>
    )
  }
  const content = (
    <section className="ex-settings">
      {retention ? (
        <>
          <p>
            消息留存对整个官方 IM
            服务生效，包括所有聊天和发送回执。缩短期限或降低上限可能清理已有记录。
          </p>
          <div className="ex-grid">
            {field('retentionMs')}
            {field('maxRecords')}
          </div>
        </>
      ) : (
        <>
          <div className="ex-sections" role="group" aria-label="配置分类">
            {sections.map((name) => (
              <button
                key={name}
                aria-pressed={section === name}
                onClick={() => selectSection(name)}
              >
                {name}
              </button>
            ))}
          </div>
          {section === '会话配置' && (
            <>
              <div className="ex-grid">
                <div className="ex-wide ex-auto">{field('auto')}</div>
                {field('tools')}
                {s ? (
                  <ToolMembers
                    tools={effective.tools}
                    grants={values.toolMembers ?? {}}
                    set={(toolMembers) => update({ toolMembers })}
                  />
                ) : (
                  <small className="ex-wide">
                    通用 MCP 工具还需在具体聊天中设置「工具成员授权」。
                  </small>
                )}
                {field('attachmentCacheHours')}
                {effective.attachmentCacheHours > 0 &&
                  field('attachmentCacheMiB')}
                {!draft &&
                  s?.active?.writable &&
                  !sameTools(effective.tools, s.active.tools) && (
                    <div className="ex-wide">
                      <p>
                        已保存的工具权限与当前会话不同。同步会保留原会话、模型和聊天记录。
                      </p>
                      <button
                        onClick={() =>
                          run({
                            action: 'syncTools',
                            key: s.key,
                            id: s.active.id,
                          })
                        }
                      >
                        同步工具权限到当前会话
                      </button>
                    </div>
                  )}
                <p className="ex-heading">
                  新建会话时使用 · 已绑定会话保留创建时的配置
                </p>
                {creation.map(field)}
              </div>
            </>
          )}
          {section === '上下文策略' && (
            <>
              <div className="ex-grid">
                {field('limit')}
                {field('filter')}
                {effective.filter && field('filterMin')}
                {more('高级选项', [
                  'budget',
                  ...(effective.filter ? ['filterPrompt'] : []),
                ])}
              </div>
            </>
          )}
          {section === '发言策略' && (
            <>
              <div className="ex-grid">
                {field('receiveEnabled')}
                {effective.receiveEnabled && (
                  <>
                    {field('receiveSeconds')}
                    {field('extendReceive')}
                    {effective.extendReceive && field('extendReceiveSeconds')}
                  </>
                )}
                {field('join')}
                {field('open')}
                {(effective.join || effective.open) && (
                  <>
                    <p className="ex-heading">
                      主动发言时段 · 用户 @、指令反馈和任务结果全天有效
                    </p>
                    {row(
                      ['start', 'end'],
                      '允许发言的时间',
                      <Hours
                        start={effective.start}
                        end={effective.end}
                        set={update}
                      />,
                    )}
                    {field('zone')}
                    {field('activeSeconds')}
                    {effective.join && field('batch')}
                  </>
                )}
                {effective.join && (
                  <>{more('接话高级选项', ['joinMin', 'joinPrompt'])}</>
                )}
                {effective.open && (
                  <>
                    <p className="ex-heading">开题条件与选题</p>
                    {field('idleSeconds')}
                    {field('cooldownSeconds')}
                    {field('method')}
                    {effective.method === 'random' && field('probability')}
                    {field('topicMode')}
                    {effective.topicMode !== 'free' && field('topics')}
                    {effective.method === 'model' &&
                      more('开题提示词', ['openPrompt'])}
                  </>
                )}
              </div>
            </>
          )}
          {section === '任务与成员' && (
            <>
              <div className="ex-grid">
                {field('workTools')}
                {s?.key.startsWith('qq:') && field('qqMentionId')}
                {scoped ? (
                  <>
                    {field('admins')}
                    {field('workers')}
                    {field('blocked')}
                    {s && !!parentBot?.blocked?.length && (
                      <small>
                        机器人已屏蔽 · {parentBot.blocked.join('、')}
                      </small>
                    )}
                    {bot && !s && field('blockedChats')}
                  </>
                ) : (
                  <p>
                    请在机器人或聊天中设置成员权限，避免不同平台共用成员 ID。
                  </p>
                )}
              </div>
            </>
          )}
          {section === '高级设置' && (
            <>
              <div className="ex-grid">
                {row(
                  ['judgeProvider', 'judgeModel'],
                  '判断模型',
                  <>
                    <select
                      aria-label="判断模型来源"
                      value={separate ? 'custom' : 'session'}
                      onChange={(e) => {
                        const enabled = e.target.value === 'custom'
                        chooseCustom(enabled)
                        update({
                          judgeProvider: enabled ? session.provider : '',
                          judgeModel: enabled ? session.model : '',
                        })
                      }}
                    >
                      <option value="session">沿用会话模型</option>
                      <option value="custom">指定模型</option>
                    </select>
                    {!separate && (
                      <small>
                        {s?.active ? '当前会话' : '新会话'} ·{' '}
                        {session.provider || '未选择提供商'} /{' '}
                        {session.model || '未选择模型'}
                      </small>
                    )}
                  </>,
                  '用于上下文筛选、接话、开题和历史摘要。',
                )}
                {separate && (
                  <>
                    {['judgeProvider', 'judgeModel'].map((k) => (
                      <div className="ex-row" key={k}>
                        <div>{labels[k]}</div>
                        <small>随判断模型一起保存</small>
                        <Field
                          field={k}
                          effective={effective}
                          data={data}
                          value={effective[k]}
                          set={(v) =>
                            update({
                              judgeProvider: effective.judgeProvider,
                              judgeModel: effective.judgeModel,
                              [k]: v,
                            })
                          }
                        />
                      </div>
                    ))}
                  </>
                )}
                <p className="ex-heading">绑定历史</p>
                {field('summary')}
                {effective.summary && field('summaryMin')}
                {more('摘要提示词（手动生成也使用）', ['summaryPrompt'])}
              </div>
            </>
          )}
        </>
      )}
      {!retention && !scoped && (
        <details hidden={section !== '高级设置'} className="ex-retention">
          <summary>消息留存 · 整个 IM 服务</summary>
          <Settings data={data} run={run} retention />
        </details>
      )}
      {problem && <p role="alert">{problem}</p>}
      {draft && (
        <div className="ex-save">
          <span>有未保存的修改</span>
          <button className="primary" onClick={save}>
            {retention ? '保存留存设置' : '保存策略'}
          </button>{' '}
          <button
            onClick={() => {
              set(null)
              chooseCustom(null)
              notifyError('')
            }}
          >
            放弃修改
          </button>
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
const pages = ['聊天管理', '机器人配置', '全局默认配置']
function status(s) {
  return s.paused
    ? '已暂停'
    : !s.active
      ? '待激活'
      : s.task?.work
        ? '工作中'
        : '聊天'
}
function Panel({ open, openBots }) {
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
      if (body?.action === 'access') notify('官方名单已保存。')
      if (body?.action === 'manage')
        notify(body.enabled ? '已开启群聊托管。' : '已恢复官方路由。')
      if (
        ['rule', 'moveRule', 'applyDefaultRule', 'ruleTemplate'].includes(
          body?.action,
        )
      )
        notify('群聊规则已保存。')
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
              <Accounts
                openBots={openBots}
                data={formData}
                run={run}
                Settings={Settings}
              />
            </div>
            <div hidden={page !== pages[2]}>
              <p>
                机器人和聊天可单独覆盖以下设置。消息留存可在「高级设置」中调整。
              </p>
              <DefaultRule row={data.ruleTemplate} run={run} />
              <Settings data={formData} run={run} />
            </div>
            <div hidden={page !== pages[0]}>
              <div className="ex-toolbar" hidden={!subjects.length}>
                <div className="ex-filters" role="group" aria-label="聊天状态">
                  {['全部', '待激活', '聊天', '工作中', '已暂停'].map(
                    (name) => (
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
                    ),
                  )}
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
                  <strong>暂无聊天</strong>
                  <p>
                    请在「机器人配置」开启托管，收到符合规则的首条消息后，聊天会出现在这里。
                  </p>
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
                      <p>
                        最近收到普通消息 ·{' '}
                        {s.lastOrdinary
                          ? new Date(s.lastOrdinary).toLocaleString()
                          : '暂无记录'}{' '}
                        · 待选背景 {s.pendingCount ?? 0} 条 · 待接收{' '}
                        {s.receivingCount ?? 0} 条
                        {s.receivingUntil &&
                          ' · 保持接收至 ' +
                            new Date(s.receivingUntil).toLocaleTimeString()}
                      </p>
                      {s.key.startsWith('qq:') && s.key.includes('|group:') && (
                        <small>
                          若只收到 @，请在手机 QQ
                          群内允许机器人获取全部消息，并在群聊规则中接收全部消息。保持接收期间无需另开主动接话。
                        </small>
                      )}
                      <div className="ex-session">
                        <div>
                          <strong>
                            {s.active ? '当前会话' : '尚未绑定会话'}
                          </strong>
                          <small>
                            {s.active
                              ? [
                                  s.current?.model ??
                                    s.active.composition.model,
                                  s.active.writable && s.canSend
                                    ? '可发送消息'
                                    : '禁止发送',
                                ]
                                  .filter(Boolean)
                                  .join(' · ')
                              : s.paused
                                ? '已暂停自动创建。手动绑定可立即恢复，取消暂停后按自动创建设置处理下一条消息。'
                                : '绑定后从下一条消息开始处理。'}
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
                            disabled={!s.canSend}
                            onClick={() => send({ action: 'bind' })}
                          >
                            新建并激活
                          </button>
                        )}
                      </div>
                      {!s.canSend && (
                        <p role="alert">
                          请检查账号启停、托管、官方名单与群聊发送权限。迁移后请先在群内发一条消息。
                        </p>
                      )}
                      {s.active && !s.active.writable && (
                        <p role="alert">
                          此旧会话保留只读权限。需要回复时，请新建并换绑。
                        </p>
                      )}
                      {s.paused && (
                        <button onClick={() => send({ action: 'resume' })}>
                          取消暂停
                        </button>
                      )}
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

                      <details>
                        <summary>
                          {s.active ? '当前会话参数与换绑' : '绑定说明'}
                        </summary>
                        {s.active && (
                          <dl>
                            {Object.entries({
                              '会话 ID': s.active.id,
                              绑定时的工作区路径: s.active.composition.cwd,
                              'Agent 预设': s.active.composition.agentPreset,
                              模型提供商:
                                s.current?.provider ??
                                s.active.composition.provider,
                              会话模型:
                                s.current?.model ?? s.active.composition.model,
                              ...(s.current?.imageModel && {
                                默认生图模型: s.current.imageModel,
                              }),
                              ...(s.current?.imageReferences && {
                                生图参考图: (s.current.imageReferences.message
                                  ? '本聊天的消息图片和生成图'
                                  : '仅本聊天的生成图') +
                                  '，最多 ' + s.current.imageReferences.max + ' 张',
                              }),
                              授权工具:
                                s.active.tools
                                  .map((t) => toolNames[t]?.[0] ?? t)
                                  .join(' · ') || '未授权工具',
                              ...(s.current &&
                                !sameTools(s.active.tools, s.current.tools) && {
                                  实际可用工具:
                                    s.current.tools
                                      .map((t) => toolNames[t]?.[0] ?? t)
                                      .join(' · ') || '无',
                                }),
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
                              onClick={() => {
                                if (
                                  confirm(
                                    '解除后暂停自动创建。原会话会保留在绑定历史中。继续？',
                                  )
                                )
                                  send({ action: 'bind', id: null })
                              }}
                            >
                              解除绑定并暂停
                            </button>
                          </div>
                        )}
                      </details>
                      <Settings data={formData} s={s} run={run} />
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
