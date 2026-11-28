import test from 'node:test'
import assert from 'node:assert/strict'
import { TaskNotificationManager, requestTaskNotificationPermission } from '../src/client/task-notifications.ts'

function setup(t, { registration, focus = false, visible = 'hidden', permission = 'granted' } = {}) {
  const saved = Object.getOwnPropertyDescriptors(globalThis)
  t.after(() => {
    for (const key of ['Notification', 'navigator', 'document']) {
      if (saved[key]) Object.defineProperty(globalThis, key, saved[key])
      else delete globalThis[key]
    }
  })
  const calls = []
  class MockNotification {
    static permission = permission
    static requestPermission() { calls.push('request'); return Promise.resolve('granted') }
    constructor(title, options) { calls.push(['desktop', title, options]) }
  }
  Object.defineProperty(globalThis, 'Notification', { configurable: true, value: MockNotification })
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { visibilityState: visible, hasFocus: () => focus } })
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { serviceWorker: { getRegistration: async () => registration } } })
  let snapshot = new Map()
  let listener
  const status = { getSnapshot: () => snapshot, subscribe: fn => { listener = fn; return () => { listener = undefined } } }
  return { calls, status, set(value) { snapshot = new Map(value); listener?.() } }
}
const flush = () => new Promise(resolve => setImmediate(resolve))

test('permission is requested only explicitly', async t => {
  const env = setup(t)
  const manager = new TaskNotificationManager({ uiSession: { sessionStatus: env.status } })
  manager.start()
  assert.deepEqual(env.calls, [])
  assert.equal(await requestTaskNotificationPermission(), 'granted')
  assert.deepEqual(env.calls, ['request'])
  manager.dispose()
})

test('each explicit running transition sends once, missing entries do not complete', async t => {
  const sent = []
  const env = setup(t, { registration: { showNotification: async (...args) => sent.push(args) } })
  const manager = new TaskNotificationManager({ uiSession: { sessionStatus: env.status } })
  env.set([['a', { running: true }], ['b', { running: true }]])
  manager.start()
  env.set([['a', { running: false }]])
  env.set([['a', { running: false }], ['b', { running: false }]])
  await flush()
  assert.equal(sent.length, 1)
  assert.match(sent[0][0], /运行已结束/)
  env.set([['a', { running: true }], ['b', { running: true }]])
  env.set([['a', { running: false }], ['b', { running: false }]])
  await flush()
  assert.equal(sent.length, 3)
  assert.deepEqual(env.calls, [])
  manager.dispose()
  env.set([['a', { running: true }]])
  env.set([['a', { running: false }]])
  await flush()
  assert.equal(sent.length, 3)
})

test('foreground and permission denied suppress; desktop fallback works', async t => {
  const env = setup(t, { visible: 'visible', focus: true })
  const manager = new TaskNotificationManager({ uiSession: { sessionStatus: env.status } })
  manager.start()
  env.set([['a', { running: true }]])
  env.set([['a', { running: false }]])
  await flush()
  assert.equal(env.calls.length, 0)
  globalThis.document.visibilityState = 'hidden'
  globalThis.Notification.permission = 'denied'
  env.set([['a', { running: true }]])
  env.set([['a', { running: false }]])
  await flush()
  assert.equal(env.calls.length, 0)
  globalThis.Notification.permission = 'granted'
  env.set([['a', { running: true }]])
  env.set([['a', { running: false }]])
  await flush()
  assert.equal(env.calls[0][0], 'desktop')
  manager.dispose()
})

test('failed existing worker notification falls back, disposal cancels pending lookup', async t => {
  const env = setup(t, { registration: { showNotification: async () => { throw Error('failed') } } })
  const manager = new TaskNotificationManager({ uiSession: { sessionStatus: env.status } })
  manager.start()
  env.set([['x', { running: true }]])
  env.set([['x', { running: false }]])
  await flush()
  assert.equal(env.calls.length, 1)
  env.set([['x', { running: true }]])
  env.set([['x', { running: false }]])
  manager.dispose()
  await flush()
  assert.equal(env.calls.length, 1)
})

test('unsupported Notification and unknown status do not notify', async t => {
  const env = setup(t)
  const manager = new TaskNotificationManager({ uiSession: { sessionStatus: env.status } })
  env.set([['a', { running: false }]])
  manager.start()
  env.set([['a', { running: true }]])
  env.set([['a', {}]])
  env.set([['a', { running: false }]])
  await flush()
  assert.deepEqual(env.calls, [])
  delete globalThis.Notification
  assert.equal(await requestTaskNotificationPermission(), 'unsupported')
  manager.dispose()
})

const assistant = content => ({ type: 'event', event: { type: 'assistant/message', data: { message: { role: 'assistant', content } } } })
const text = value => ({ type: 'text', text: value })

test('preview uses the completing session durable assistant text only', async t => {
  const env = setup(t)
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  t.after(() => saved ? Object.defineProperty(globalThis, 'localStorage', saved) : delete globalThis.localStorage)
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: key => key === 'dsh-icon:notification-preview' ? 'true' : null } })
  const entries = new Map([
    ['a', [assistant([text('old')]), { type: 'event', event: { type: 'user/message', data: { message: { content: [text('secret user')] } } } }, assistant([{ type: 'reasoning', text: 'secret reasoning' }, text('  hello\nworld\u202e! '), { type: 'tool_call', text: 'secret tool' }])]],
    ['b', [assistant([text('other session')])]],
  ])
  const sessions = { binding: id => ({ eventSource: { getSnapshot: () => ({ entries: entries.get(id) }) } }) }
  const manager = new TaskNotificationManager({ uiSession: { sessionStatus: env.status }, sessions })
  manager.start()
  env.set([['a', { running: true }], ['b', { running: true }]])
  env.set([['a', { running: false }], ['b', { running: false }]])
  await flush()
  assert.deepEqual(env.calls.map(call => call[2].body), ['hello world !', 'other session'])
  manager.dispose()
})

test('preview is bounded by Unicode code points and does not reuse an older reply', async t => {
  const env = setup(t)
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  t.after(() => saved ? Object.defineProperty(globalThis, 'localStorage', saved) : delete globalThis.localStorage)
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => 'true' } })
  let entries = [assistant([text('😀'.repeat(130))])]
  const manager = new TaskNotificationManager({ uiSession: { sessionStatus: env.status }, sessions: { binding: () => ({ eventSource: { getSnapshot: () => ({ entries }) } }) } })
  manager.start()
  env.set([['a', { running: true }]])
  env.set([['a', { running: false }]])
  await flush()
  assert.equal(env.calls[0][2].body, '😀'.repeat(119) + '…')
  entries = [assistant([text('older')]), assistant([{ type: 'reasoning', text: 'private' }])]
  env.set([['a', { running: true }]])
  env.set([['a', { running: false }]])
  await flush()
  assert.equal(env.calls[1][2].body, '一个会话的任务运行已结束。')
  manager.dispose()
})

test('preview handles explicit off and storage or binding failures safely', async t => {
  const env = setup(t)
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  t.after(() => saved ? Object.defineProperty(globalThis, 'localStorage', saved) : delete globalThis.localStorage)
  let mode = 'off'
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: key => { if (mode === 'error') throw Error('blocked'); return key === 'dsh-icon:notification-preview' && mode === 'off' ? 'false' : 'true' } } })
  let reads = 0
  const sessions = { binding: () => { reads++; throw Error('disposed') } }
  const manager = new TaskNotificationManager({ uiSession: { sessionStatus: env.status }, sessions })
  manager.start()
  for (const next of ['off', 'error', 'on']) {
    mode = next
    env.set([['a', { running: true }]])
    env.set([['a', { running: false }]])
    await flush()
  }
  assert.ok(reads >= 8)
  assert.deepEqual(env.calls.map(call => call[2].body), Array(3).fill('一个会话的任务运行已结束。'))
  manager.dispose()
})

test('a new turn without an assistant reply never exposes an old answer', async t => {
  const env = setup(t)
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  t.after(() => saved ? Object.defineProperty(globalThis, 'localStorage', saved) : delete globalThis.localStorage)
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => 'true' } })
  const entries = [assistant([text('old answer')]), { type: 'event', event: { type: 'turn/start', data: {} } }]
  const manager = new TaskNotificationManager({ uiSession: { sessionStatus: env.status }, sessions: { binding: () => ({ eventSource: { getSnapshot: () => ({ entries }) } }) } })
  manager.start()
  env.set([['a', { running: true }]])
  env.set([['a', { running: false }]])
  await flush()
  assert.equal(env.calls[0][2].body, '一个会话的任务运行已结束。')
  manager.dispose()
})


test('only confirmed subagents are suppressed, including background and forked main sessions', async t => {
  const env = setup(t)
  const rows = {
    main: { id: 'main' },
    fork: { id: 'fork', parentId: 'main' },
    child: { id: 'child', origin: 'subagent', parentId: 'main' },
  }
  const sessions = {
    list: { getSnapshot: () => ({ byId: rows }) },
    subagentAddress: id => id === 'addressed' ? { parentSessionId: 'main', childSessionId: id } : undefined,
    binding: id => id === 'bound' ? { session: { getSnapshot: () => ({ subagent: { address: {} } }) } } : undefined,
  }
  const manager = new TaskNotificationManager({ uiSession: { sessionStatus: env.status }, sessions })
  manager.start()
  const ids = ['main', 'fork', 'child', 'addressed', 'bound', 'unknown']
  env.set(ids.map(id => [id, { running: true }]))
  env.set(ids.map(id => [id, { running: false }]))
  await flush()
  assert.equal(env.calls.length, 3, 'main, ordinary fork, and unknown metadata notify')
  manager.dispose()
})


test('a child identified while running remains suppressed if metadata disappears at completion', async t => {
  const env = setup(t)
  let byId = { child: { origin: 'subagent' } }
  const manager = new TaskNotificationManager({ uiSession: { sessionStatus: env.status }, sessions: { list: { getSnapshot: () => ({ byId }) } } })
  manager.start()
  env.set([['child', { running: true }]])
  byId = {}
  env.set([['child', { running: false }]])
  await flush()
  assert.equal(env.calls.length, 0)
  manager.dispose()
})


test('notification and preview default on, explicit false disables each, storage failure defaults on', async t => {
  const env = setup(t)
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  t.after(() => saved ? Object.defineProperty(globalThis, 'localStorage', saved) : delete globalThis.localStorage)
  const values = new Map()
  let unavailable = false
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: key => {
    if (unavailable) throw Error('blocked')
    return values.get(key) ?? null
  } } })
  const sessions = { binding: () => ({ eventSource: { getSnapshot: () => ({ entries: [assistant([text('answer')])] }) } }) }
  const manager = new TaskNotificationManager({ uiSession: { sessionStatus: env.status }, sessions })
  manager.start()
  const complete = async () => {
    env.set([['a', { running: true }]])
    env.set([['a', { running: false }]])
    await flush()
  }
  await complete()
  assert.equal(env.calls[0][2].body, 'answer')
  values.set('dsh-icon:notification-enabled', 'false')
  await complete()
  assert.equal(env.calls.length, 1)
  values.set('dsh-icon:notification-enabled', 'true')
  values.set('dsh-icon:notification-preview', 'false')
  await complete()
  assert.equal(env.calls[1][2].body, '一个会话的任务运行已结束。')
  unavailable = true
  await complete()
  assert.equal(env.calls[2][2].body, 'answer')
  delete globalThis.localStorage
  await complete()
  assert.equal(env.calls[3][2].body, 'answer')
  manager.dispose()
})


test('delayed durable turn/end yields current reply and failure message; cleans subscription', async t => {
  const env = setup(t)
  let entries = [{ type: 'event', event: { type: 'turn/end', seq: 1, data: { reason: { kind: 'completed' } } } }]
  const listeners = new Set()
  const source = { getSnapshot: () => ({ entries, revision: 1, hasMore: false }), subscribe: fn => { listeners.add(fn); return () => listeners.delete(fn) } }
  const manager = new TaskNotificationManager({ uiSession: { sessionStatus: env.status }, sessions: { binding: () => ({ eventSource: source }) } })
  manager.start()
  env.set([['a', { running: true }]])
  env.set([['a', { running: false }]])
  assert.equal(env.calls.length, 0)
  entries = [...entries, { type: 'event', event: { type: 'turn/start', data: {} } }, assistant([text('完成截图')]), { type: 'event', event: { type: 'turn/end', seq: 4, data: { reason: { kind: 'completed' } } } }]
  for (const fn of listeners) fn()
  await flush()
  assert.equal(env.calls[0][2].body, '完成截图')
  assert.equal(listeners.size, 0)
  env.set([['a', { running: true }]])
  env.set([['a', { running: false }]])
  entries = [...entries, { type: 'event', event: { type: 'turn/start', data: {} } }, { type: 'event', event: { type: 'turn/end', seq: 6, data: { reason: { kind: 'error', error: { message: '截图失败\n无权限' } } } } }]
  for (const fn of listeners) fn()
  await flush()
  assert.equal(env.calls[1][1], '生成失败')
  assert.equal(env.calls[1][2].body, '截图失败 无权限')
  assert.equal(listeners.size, 0)
  manager.dispose()
})

test('dispose cancels pending event wait', async t => {
  const env = setup(t)
  const listeners = new Set()
  const source = { getSnapshot: () => ({ entries: [] }), subscribe: fn => { listeners.add(fn); return () => listeners.delete(fn) } }
  const manager = new TaskNotificationManager({ uiSession: { sessionStatus: env.status }, sessions: { binding: () => ({ eventSource: source }) } })
  manager.start()
  env.set([['a', { running: true }]])
  env.set([['a', { running: false }]])
  assert.equal(listeners.size, 1)
  manager.dispose()
  await flush()
  assert.equal(listeners.size, 0)
  assert.equal(env.calls.length, 0)
})


test('replacement of old turn/end with same seq does not settle pending notification', async t => {
  const env = setup(t)
  let entries = [{ type: 'event', event: { type: 'turn/end', seq: 10, data: { reason: { kind: 'completed' } } } }]
  const listeners = new Set()
  const source = { getSnapshot: () => ({ entries }), subscribe: fn => { listeners.add(fn); return () => listeners.delete(fn) } }
  const manager = new TaskNotificationManager({ uiSession: { sessionStatus: env.status }, sessions: { binding: () => ({ eventSource: source }) } })
  manager.start()
  env.set([['a', { running: true }]])
  env.set([['a', { running: false }]])
  entries = structuredClone(entries)
  for (const fn of listeners) fn()
  await flush()
  assert.equal(env.calls.length, 0)
  entries = [...entries, { type: 'event', event: { type: 'turn/start', seq: 11 } }, assistant([text('新回复')]), { type: 'event', event: { type: 'turn/end', seq: 13, data: { reason: { kind: 'completed' } } } }]
  for (const fn of listeners) fn()
  await flush()
  assert.equal(env.calls[0][2].body, '新回复')
  manager.dispose()
})

test('completed and disappeared runs are cleaned and pending waits cancelled', async t => {
  const env = setup(t)
  const listeners = new Set()
  const source = { getSnapshot: () => ({ entries: [] }), subscribe: fn => { listeners.add(fn); return () => listeners.delete(fn) } }
  const manager = new TaskNotificationManager({ uiSession: { sessionStatus: env.status }, sessions: { binding: () => ({ eventSource: source }) } })
  manager.start()
  env.set([['a', { running: true }], ['b', { running: true }]])
  env.set([['a', { running: false }]])
  assert.equal(manager.runs.size, 0)
  assert.equal(listeners.size, 1)
  env.set([])
  assert.equal(listeners.size, 0)
  await flush()
  assert.equal(env.calls.length, 0)
  assert.equal(manager.inflight.size, 0)
  manager.dispose()
})

test('new run cancels old event wait and delayed worker lookup or fallback', async t => {
  const env = setup(t)
  let resolveRegistration
  let rejectShow
  let phase = 0
  globalThis.navigator.serviceWorker.getRegistration = () => phase++ === 0
    ? new Promise(resolve => { resolveRegistration = resolve })
    : Promise.resolve({ showNotification: () => new Promise((_, reject) => { rejectShow = reject }) })
  const manager = new TaskNotificationManager({ uiSession: { sessionStatus: env.status } })
  manager.start()
  env.set([['a', { running: true }]])
  env.set([['a', { running: false }]])
  await flush()
  env.set([['a', { running: true }]])
  resolveRegistration({ showNotification: () => { throw Error('must not show') } })
  await flush()
  assert.equal(env.calls.length, 0)
  env.set([['a', { running: false }]])
  await flush()
  env.set([['a', { running: true }]])
  rejectShow(Error('worker failed'))
  await flush()
  assert.equal(env.calls.length, 0)
  manager.dispose()
})

test('new run immediately cancels old durable end subscription', async t => {
  const env = setup(t)
  const listeners = new Set()
  const source = { getSnapshot: () => ({ entries: [] }), subscribe: fn => { listeners.add(fn); return () => listeners.delete(fn) } }
  const manager = new TaskNotificationManager({ uiSession: { sessionStatus: env.status }, sessions: { binding: () => ({ eventSource: source }) } })
  manager.start()
  env.set([['a', { running: true }]])
  env.set([['a', { running: false }]])
  assert.equal(listeners.size, 1)
  env.set([['a', { running: true }]])
  assert.equal(listeners.size, 0)
  await flush()
  assert.equal(env.calls.length, 0)
  manager.dispose()
})

test('error text is sanitized and bounded by Unicode code points', async t => {
  const env = setup(t)
  let entries = []
  const listeners = new Set()
  const source = { getSnapshot: () => ({ entries }), subscribe: fn => { listeners.add(fn); return () => listeners.delete(fn) } }
  const manager = new TaskNotificationManager({ uiSession: { sessionStatus: env.status }, sessions: { binding: () => ({ eventSource: source }) } })
  manager.start()
  env.set([['a', { running: true }]])
  env.set([['a', { running: false }]])
  entries = [{ type: 'event', event: { type: 'turn/end', seq: 1, data: { reason: { kind: 'error', error: { message: '😀'.repeat(119) + '\u202e\n剩余' } } } } }]
  for (const fn of listeners) fn()
  await flush()
  assert.equal(env.calls[0][2].body, '😀'.repeat(119) + '…')
  manager.dispose()
})
