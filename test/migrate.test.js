import test from 'node:test'
import assert from 'node:assert/strict'
import { migrate } from '../src/migrate.js'
import { Router } from '../src/router.js'

test('migration retains scoped restrictions and existing grants without granting future chats', () => {
  const key = 'qq:123|group',
    other = 'lark:app|group'
  const state = {
    global: {
      admins: ['old'],
      readable: false,
      writable: false,
      auto: true,
      provider: 'a',
      model: 'one',
      judgeModel: 'two',
      start: '09:00',
    },
    bots: { 'lark:app': { readable: true, writable: true, admins: ['local'] } },
    subjects: {
      [key]: {
        key,
        overrides: { tools: ['im_history', 'exim_history'] },
        active: { writable: false },
      },
      [other]: { key: other, overrides: {} },
    },
  }
  migrate(state)
  const router = new Router(state)
  const c = router.config(state.subjects[key])
  assert.deepEqual(c.tools, ['exim_history'])
  assert.equal(c.auto, false)
  assert.equal(c.judgeProvider, 'a')
  assert.equal(c.judgeModel, 'two')
  assert.equal(state.global.end, '23:00')
  assert.equal(state.subjects[key].active.writable, false)
  assert.deepEqual(c.admins, ['old'])
  assert.deepEqual(router.config({ key: 'qq:123|new' }).admins, [])
  const lark = router.config(state.subjects[other])
  assert.deepEqual(lark.admins, ['local'])
  assert.ok(lark.tools.includes('im_history'))
  assert.equal(lark.auto, true)
  const copy = structuredClone(state)
  migrate(state)
  assert.deepEqual(state, copy)
})

test('copy legacy command grants once and respect subsequent independent edits', () => {
  const state = {
    global: {},
    bots: { 'qq:1': { admins: ['a'] } },
    subjects: { g: { key: 'qq:1|g', overrides: { admins: [] } } },
  }
  migrate(state)
  assert.deepEqual(state.bots['qq:1'].workers, ['a'])
  assert.deepEqual(state.subjects.g.overrides.workers, [])
  delete state.subjects.g.overrides.workers
  state.bots['qq:1'].admins.push('b')
  migrate(state)
  assert.deepEqual(new Router(state).config(state.subjects.g).workers, ['a'])
})
