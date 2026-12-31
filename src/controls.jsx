import React, { useState } from 'react'

const seconds = [
  ['秒', 1],
  ['分钟', 60],
  ['小时', 3600],
  ['天', 86400],
]
const milliseconds = [
  ['毫秒', 1],
  ...seconds.map(([name, n]) => [name, n * 1000]),
]
export const durations = [
  'receiveSeconds',
  'extendReceiveSeconds',
  'activeSeconds',
  'idleSeconds',
  'cooldownSeconds',
  'retentionMs',
]

export function Duration({ field, label, value, set }) {
  const units = field === 'retentionMs' ? milliseconds : seconds
  const [chosen, choose] = useState(null)
  const scale =
    chosen ??
    (value ? units.filter(([, n]) => value % n === 0).at(-1)?.[1] : 3600) ??
    1
  return (
    <div className="ex-inline">
      <input
        aria-label={label}
        type="number"
        min={0}
        step="any"
        value={value / scale}
        onChange={(e) => {
          choose(scale)
          set(Number(e.target.value) * scale)
        }}
      />
      <select
        aria-label={label + '单位'}
        value={scale}
        onChange={(e) => choose(Number(e.target.value))}
      >
        {units.map(([name, n]) => (
          <option key={name} value={n}>
            {name}
          </option>
        ))}
      </select>
    </div>
  )
}

export function Hours({ start, end, set }) {
  const all = start === end
  const [last, remember] = useState(null)
  return (
    <div className="ex-hours">
      <label>
        <input
          type="checkbox"
          checked={all}
          onChange={(e) => {
            if (e.target.checked) {
              remember({ start, end })
              set({ start, end: start })
            } else set(last ?? { start: '08:00', end: '23:00' })
          }}
        />
        全天
      </label>
      {!all && (
        <div className="ex-inline">
          <input
            type="time"
            aria-label="开始时间"
            value={start}
            onChange={(e) => set({ start: e.target.value, end })}
          />
          <span>至</span>
          <input
            type="time"
            aria-label="结束时间"
            value={end}
            onChange={(e) => set({ start, end: e.target.value })}
          />
          {end < start && <small>次日</small>}
        </div>
      )}
    </div>
  )
}

export const toolNames = {
  im_read_image: ['看图', '读取本聊天消息中的图片'],
  exim_read_video: ['读取视频', '按请求将本聊天的视频和音轨交给 Gemini 分析'],
  exim_read_audio: [
    '读取音频',
    '按请求将本聊天的音频或 QQ 语音交给 Gemini 分析',
  ],
  exim_read_pdf: ['读取 PDF', '按请求将本聊天的 PDF 原件交给 Gemini 分析'],
  exim_web_search: ['联网搜索', '向已配置的搜索服务发送检索词'],
  exim_web_read: ['阅读网页', '匿名读取公开网页正文'],
  mcp__exim_bili__frames: ['B 站看画面', '读取第一分 P 的故事板预览图，无音轨'],
  mcp__exim_bili__subtitle: [
    'B 站读字幕',
    '读取第一分 P 的字幕，需另配 B 站登录凭据',
  ],
  mcp__exim_bili__search: [
    'B 站搜视频',
    '向 B 站发送视频标题或关键词，可读取 QQ 卡片封面辅助匹配',
  ],
  exim_file_list: ['列出文件', '查看本聊天保存的文件名'],
  exim_file_read: ['读取笔记', '读取本聊天的文本文件'],
  exim_file_write: ['保存笔记', '创建或覆盖本聊天的文本文件'],
  exim_generate_image: [
    '生成图片',
    '默认跟随 Magpie，可按次指定。可向 Magpie 提交本聊天生成的图片和已授权查看的群聊图片进行编辑或融合',
  ],
  exim_send_report: ['发送统计报表', '仅向本聊天发送本次获准 MCP 的报表图片、Excel 或 CSV'],
  exim_send_file: ['发送附件', '将本聊天保存的图片或文件发到本聊天'],
  im_history: ['查阅聊天记录', '按时间查看本聊天的消息'],
  im_read: ['读取指定消息', '按标识读取消息和可用附件'],
  im_members: ['查询群成员', '查看本群成员及其标识'],
  exim_history: ['查看绑定历史', '读取本聊天曾绑定的会话和摘要'],
  session_event_search: ['搜索会话记录', '在可访问的会话中检索内容'],
  session_event_read: ['读取会话原文', '查看可访问的会话事件详情'],
}

export function ToolLabel({ name, available }) {
  const [title, detail] = toolNames[name] ?? []
  const mcp = /^mcp__(.+?)__(.+)$/.exec(name)
  return (
    <span>
      {title ?? mcp?.[2] ?? name}
      <small>
        {available
          ? (detail ?? (mcp && `MCP · ${mcp[1]} · 需在具体聊天授权成员`))
          : '该工具已不可用，可取消勾选以撤权'}
      </small>
      <code>{name}</code>
    </span>
  )
}
