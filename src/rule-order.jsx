import React, { useEffect, useRef, useState } from 'react'

// Keep every row in place while dragging so the insertion boundary stays stable.
function destination(list, from, x, y) {
  const bounds = list.getBoundingClientRect()
  if (
    x < bounds.left - 20 ||
    x > bounds.right + 20 ||
    y < bounds.top - 36 ||
    y > bounds.bottom + 36
  )
    return null
  let to = 0
  for (const [index, item] of Array.from(list.children).entries()) {
    if (index === from) continue
    const box = item.getBoundingClientRect()
    const middle = box.top + box.height / 2
    if (y > middle || (y === middle && index > from)) to++
  }
  return to
}

export function RuleOrder({ rules, allRules, run, children }) {
  const list = useRef(null)
  const gesture = useRef(null)
  const [drag, showDrag] = useState(null)
  const [controls, showControls] = useState(null)

  const dragging = drag !== null
  function cancel() {
    gesture.current = null
    showDrag(null)
  }
  useEffect(() => {
    if (!dragging) return
    function escape(event) {
      if (event.key === 'Escape') cancel()
    }
    window.addEventListener('keydown', escape)
    window.addEventListener('blur', cancel)
    return () => {
      window.removeEventListener('keydown', escape)
      window.removeEventListener('blur', cancel)
    }
  }, [dragging])

  function move(from, to, previous) {
    if (to === null) return
    const row = rules[from]
    const target = rules[to]
    if (!row || !target || from === to) return
    const shared =
      row.bot === '*' ? '移动共享规则可能改变其他机器人的匹配顺序。\n' : ''
    if (
      confirm(
        '将「' +
          row.id +
          '」从第 ' +
          (from + 1) +
          ' 位移到第 ' +
          (to + 1) +
          ' 位？\n' +
          shared +
          '保存顺序会重新加载官方 IM 服务。',
      )
    ) {
      showControls(null)
      run({ action: 'moveRule', previous, source: row.id, target: target.id })
    }
  }

  function start(event, from) {
    if (!event.isPrimary || event.button !== 0) return
    event.currentTarget.setPointerCapture(event.pointerId)
    gesture.current = {
      id: event.pointerId,
      from,
      previous: allRules,
      startY: event.clientY,
    }
  }
  function track(event) {
    const g = gesture.current
    if (!g || event.pointerId !== g.id) return
    if (!g.moving && Math.abs(event.clientY - g.startY) < 4) return
    g.x = event.clientX
    g.y = event.clientY
    if (g.moving) return
    g.moving = true
    const panel = list.current.closest('.ex-panel')
    function frame() {
      if (!list.current || gesture.current !== g) return
      const rect = panel.getBoundingClientRect()
      const top = Math.max(rect.top, 0)
      const bottom = Math.min(rect.bottom, window.innerHeight)
      if (g.y < top + 42) panel.scrollTop -= 10
      else if (g.y > bottom - 42) panel.scrollTop += 10
      const to = destination(list.current, g.from, g.x, g.y)
      if (to !== g.to) {
        g.to = to
        showDrag({ from: g.from, to })
      }
      requestAnimationFrame(frame)
    }
    frame()
  }
  function finish(event) {
    const g = gesture.current
    if (!g || event.pointerId !== g.id) return
    cancel()
    if (g.moving)
      move(
        g.from,
        destination(list.current, g.from, event.clientX, event.clientY),
        g.previous,
      )
    else if (rules[g.from])
      showControls(controls === rules[g.from].id ? null : rules[g.from].id)
  }
  if (!rules.length) return <p>暂无接入规则</p>
  return (
    <ol
      ref={list}
      role="list"
      className="ex-rule-list"
      aria-label="接入规则匹配顺序"
    >
      {rules.map((row, index) => {
        const origin = drag?.from === index
        const drop = drag?.to === index && !origin
        const expanded = controls === row.id
        return (
          <li key={row.id} className={origin ? 'ex-origin' : undefined}>
            {rules.length > 1 ? (
              <button
                type="button"
                className="ex-rank"
                aria-label={
                  '调整第 ' + (index + 1) + ' 条规则「' + row.id + '」的顺序'
                }
                aria-expanded={expanded}
                title="拖动排序，或点击选择上移、下移"
                onPointerDown={(e) => start(e, index)}
                onPointerMove={track}
                onPointerUp={finish}
                onPointerCancel={cancel}
                onLostPointerCapture={cancel}
                onClick={(e) => {
                  if (e.detail === 0) showControls(expanded ? null : row.id)
                }}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                    e.preventDefault()
                    move(
                      index,
                      index + (e.key === 'ArrowUp' ? -1 : 1),
                      allRules,
                    )
                  }
                }}
              >
                {index + 1}
              </button>
            ) : (
              <span className="ex-rank">1</span>
            )}
            {expanded && (
              <div className="ex-move-actions">
                <button
                  disabled={index === 0}
                  onClick={() => move(index, index - 1, allRules)}
                >
                  上移
                </button>
                <button
                  disabled={index === rules.length - 1}
                  onClick={() => move(index, index + 1, allRules)}
                >
                  下移
                </button>
              </div>
            )}
            {children(row)}
            {origin && <span className="ex-origin-label">原位</span>}
            {drop && (
              <div
                className={
                  'ex-drop ' + (index < drag.from ? 'ex-before' : 'ex-after')
                }
              >
                <span>
                  <b>{rules[drag.from]?.id}</b> 第 {drag.from + 1} 位 → 第{' '}
                  {index + 1} 位
                </span>
              </div>
            )}
          </li>
        )
      })}
    </ol>
  )
}
