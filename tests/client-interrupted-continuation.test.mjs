import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  CONTINUE_INTERRUPTED_METHOD,
  DSH_ICON_RPC_CHANNEL,
  InterruptedContinuationBridge,
  createContinuationRequestId,
  installInterruptedContinuationHook,
  interruptedEndingSeq,
  isEmptyQueuePromptForSession,
} from '../src/client/interrupted-continuation.ts'

const __dirname = dirname(fileURLToPath(import.meta.url))
const rootDir = join(__dirname, '..')

function createProjectionStore(initial = {}) {
  const values = new Map(Object.entries(initial))
  const faces = new Map()
  return {
    faces,
    faceOf(key) {
      let face = faces.get(key)
      if (face === undefined) {
        const listeners = new Set()
        face = {
          getSnapshot: () => values.get(key),
          subscribe: (listener) => {
            listeners.add(listener)
            return () => { listeners.delete(listener) }
          },
          notify: () => { for (const listener of [...listeners]) listener() },
        }
        faces.set(key, face)
      }
      return face
    },
    set(key, value) {
      values.set(key, value)
      faces.get(key)?.notify()
    },
  }
}

function createFakeSession({ sessionId = 'session-1', initial = {} } = {}) {
  const projections = createProjectionStore(initial)
  const nativePrompts = []
  let nativeResult = { ok: true, value: { accepted: true } }
  const remote = {
    session: {
      prompt: async (payload, signal) => {
        nativePrompts.push({ payload, signal })
        return typeof nativeResult === 'function' ? nativeResult(payload, signal) : nativeResult
      },
    },
  }
  let snapshotCache
  const session = {
    sessionId,
    projections,
    remote,
    promptError: null,
    pendingSubmissions: [],
    async prompt(content, mode, signal, requestId) {
      this.promptError = null
      const result = await this.remote.session.prompt({
        requestId: requestId ?? 'generated-request',
        sessionId,
        mode,
        content,
      }, signal)
      if (!result.ok) this.promptError = { op: 'send', error: result.error }
      return result
    },
    getSnapshot() {
      if (snapshotCache === undefined
        || snapshotCache.promptError !== this.promptError
        || snapshotCache.pendingSubmissions !== this.pendingSubmissions) {
        snapshotCache = {
          sessionId,
          promptError: this.promptError,
          pendingSubmissions: this.pendingSubmissions,
        }
      }
      return snapshotCache
    },
  }
  return {
    session,
    projections,
    nativePrompts,
    setNativeResult(value) { nativeResult = value },
  }
}

function deferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

function install(options = {}) {
  const fixture = createFakeSession({
    sessionId: options.sessionId ?? 'session-1',
    initial: options.initial ?? {
      conversationContinuation: null,
      dshIconInterruptedContinuation: 42,
    },
  })
  const calls = []
  const call = options.call ?? (async (payload) => {
    calls.push(payload)
    return { ok: true, value: { accepted: true } }
  })
  const originalRemote = fixture.session.remote
  const originalFaceOf = fixture.projections.faceOf
  const hook = installInterruptedContinuationHook({
    session: fixture.session,
    sessionId: fixture.session.sessionId,
    call,
    ...(options.createRequestId === undefined ? {} : { createRequestId: options.createRequestId }),
    ...(options.isActive === undefined ? {} : { isActive: options.isActive }),
  })
  assert.ok(hook, 'hook should install on a DSH-shaped Session')
  return { ...fixture, calls, call, originalRemote, originalFaceOf, hook }
}

test('wire contract: channel, method, ending seq normalization and request ids', () => {
  assert.equal(DSH_ICON_RPC_CHANNEL, '/dsh-icon')
  assert.equal(CONTINUE_INTERRUPTED_METHOD, 'continueInterrupted')

  assert.equal(interruptedEndingSeq(0), 0)
  assert.equal(interruptedEndingSeq(42), 42)
  assert.equal(interruptedEndingSeq(null), null)
  assert.equal(interruptedEndingSeq(undefined), null)
  assert.equal(interruptedEndingSeq(Number.NaN), null)
  assert.equal(interruptedEndingSeq(1.5), null)
  assert.equal(interruptedEndingSeq(-1), null)
  assert.equal(interruptedEndingSeq('42'), null)

  assert.equal(isEmptyQueuePromptForSession({ sessionId: 's', mode: 'queue', content: [] }, 's'), true)
  assert.equal(isEmptyQueuePromptForSession({ sessionId: 'other', mode: 'queue', content: [] }, 's'), false)
  assert.equal(isEmptyQueuePromptForSession({ sessionId: 's', mode: 'steer', content: [] }, 's'), false)
  assert.equal(isEmptyQueuePromptForSession({ sessionId: 's', mode: 'queue', content: [{ type: 'text', text: 'hi' }] }, 's'), false)
  assert.equal(isEmptyQueuePromptForSession(null, 's'), false)

  const ids = new Set(Array.from({ length: 20 }, () => createContinuationRequestId()))
  assert.equal(ids.size, 20)
  for (const id of ids) assert.match(id, /^[0-9a-f-]{20,}$|^dsh-icon-/)
})

test('merged conversationContinuation face is stable, plugin-backed, and native wins', () => {
  const fixture = install({ initial: { conversationContinuation: null, dshIconInterruptedContinuation: 42 } })
  const merged = fixture.session.projections.faceOf('conversationContinuation')
  assert.equal(merged, fixture.session.projections.faceOf('conversationContinuation'), 'face identity stays stable')
  assert.equal(merged.getSnapshot(), 42, 'native InputBar sees the interrupted ending seq')

  const seen = []
  const stop = merged.subscribe(() => { seen.push(merged.getSnapshot()) })
  fixture.projections.set('dshIconInterruptedContinuation', 43)
  assert.equal(merged.getSnapshot(), 43)
  fixture.projections.set('conversationContinuation', 99)
  assert.equal(merged.getSnapshot(), 99, 'native continuation takes priority')
  fixture.projections.set('dshIconInterruptedContinuation', null)
  assert.equal(merged.getSnapshot(), 99)
  fixture.projections.set('conversationContinuation', null)
  assert.equal(merged.getSnapshot(), null)
  fixture.projections.set('conversationContinuation', 0)
  assert.equal(merged.getSnapshot(), 0, 'seq 0 is a present native continuation')
  stop()
  assert.ok(seen.includes(43))
  assert.ok(seen.includes(99))
  assert.ok(seen.includes(0))

  // Unrelated projection keys are untouched.
  fixture.projections.set('title', 'hello')
  assert.equal(fixture.session.projections.faceOf('title').getSnapshot(), 'hello')
  fixture.hook.dispose()
})

test('pending inbox rows and steering echoes are masked only while plugin continuation is offered', () => {
  const pendingTurn = { id: 'pending-turn', role: 'user', content: [{ type: 'text', text: 'later' }], source: { kind: 'user' } }
  const pendingSteer = { id: 'pending-steer', role: 'user', content: [{ type: 'text', text: '没反应' }], source: { kind: 'user' } }
  const injected = { id: 'ctx', role: 'user', content: [{ type: 'text', text: 'ctx' }], source: { kind: 'runtime-context' } }
  const nativeInbox = { 'next-turn': [pendingTurn], 'next-step': [injected, pendingSteer] }
  const fixture = install({
    initial: {
      conversationContinuation: null,
      dshIconInterruptedContinuation: 42,
      inbox: nativeInbox,
    },
  })
  fixture.session.pendingSubmissions = [
    { requestId: 'req-steer', placement: 'steering', text: '没反应' },
  ]

  const inbox = fixture.session.projections.faceOf('inbox')
  assert.equal(inbox, fixture.session.projections.faceOf('inbox'), 'masked inbox face identity stays stable')
  assert.deepEqual(inbox.getSnapshot(), { 'next-turn': [], 'next-step': [injected] })
  assert.equal(inbox.getSnapshot(), inbox.getSnapshot(), 'masked snapshot identity stays stable')
  assert.deepEqual(fixture.session.getSnapshot().pendingSubmissions, [])
  assert.equal(fixture.session.getSnapshot(), fixture.session.getSnapshot(), 'masked Session snapshot identity stays stable')

  // The native projection gains priority: DSH's own retry rules apply again.
  fixture.projections.set('conversationContinuation', 7)
  assert.equal(inbox.getSnapshot(), nativeInbox)
  assert.deepEqual(fixture.session.getSnapshot().pendingSubmissions, [
    { requestId: 'req-steer', placement: 'steering', text: '没反应' },
  ])

  // Back to the plugin continuation: masking resumes with the same identity contract.
  fixture.projections.set('conversationContinuation', null)
  assert.deepEqual(inbox.getSnapshot(), { 'next-turn': [], 'next-step': [injected] })
  assert.deepEqual(fixture.session.getSnapshot().pendingSubmissions, [])

  // A completed/live turn clears the interruption: the real inbox and echoes return.
  const seen = []
  const stopInbox = inbox.subscribe(() => { seen.push(inbox.getSnapshot()) })
  fixture.projections.set('dshIconInterruptedContinuation', null)
  assert.equal(inbox.getSnapshot(), nativeInbox)
  assert.deepEqual(fixture.session.getSnapshot().pendingSubmissions, [
    { requestId: 'req-steer', placement: 'steering', text: '没反应' },
  ])
  assert.ok(seen.some(value => value === nativeInbox), 'inbox readers are notified when the mask clears')
  stopInbox()

  // Disposing the plugin restores both patched views.
  fixture.projections.set('dshIconInterruptedContinuation', 42)
  assert.deepEqual(inbox.getSnapshot(), { 'next-turn': [], 'next-step': [injected] })
  fixture.hook.dispose()
  assert.equal(inbox.getSnapshot(), nativeInbox)
  assert.deepEqual(fixture.session.getSnapshot().pendingSubmissions, [
    { requestId: 'req-steer', placement: 'steering', text: '没反应' },
  ])
})

test('pending inbox input does not block the custom empty continuation route', async () => {
  const pendingSteer = { id: 'pending-steer', role: 'user', content: [{ type: 'text', text: '没反应' }], source: { kind: 'user' } }
  const fixture = install({
    initial: {
      conversationContinuation: null,
      dshIconInterruptedContinuation: 42,
      inbox: { 'next-turn': [], 'next-step': [pendingSteer] },
    },
  })
  fixture.session.pendingSubmissions = [{ requestId: 'req-steer', placement: 'steering', text: '没反应' }]

  const result = await fixture.session.prompt([], 'queue', undefined, 'req-continue')
  assert.deepEqual(result, { ok: true, value: { accepted: true } })
  assert.deepEqual(fixture.calls, [{ sessionId: 'session-1', requestId: 'req-continue', endingSeq: 42 }])
  assert.equal(fixture.nativePrompts.length, 0)
  fixture.hook.dispose()
})

test('only an interrupted empty queue prompt takes the custom route', async () => {
  const fixture = install()
  const result = await fixture.session.prompt([], 'queue', undefined, 'req-1')
  assert.deepEqual(result, { ok: true, value: { accepted: true } })
  assert.equal(fixture.calls.length, 1)
  assert.deepEqual(Object.keys(fixture.calls[0]).sort(), ['endingSeq', 'requestId', 'sessionId'])
  assert.deepEqual(fixture.calls[0], { sessionId: 'session-1', requestId: 'req-1', endingSeq: 42 })
  assert.equal(Object.isFrozen(fixture.calls[0]), true)
  assert.ok(fixture.calls[0] instanceof Object)
  assert.equal(fixture.nativePrompts.length, 0, 'native session/prompt is bypassed only for this call')
  assert.equal(fixture.session.promptError, null)

  // Normal non-empty submission stays completely native.
  const normal = await fixture.session.prompt([{ type: 'text', text: 'hello' }], 'queue', undefined, 'req-2')
  assert.deepEqual(normal, { ok: true, value: { accepted: true } })
  assert.equal(fixture.calls.length, 1)
  assert.equal(fixture.nativePrompts.length, 1)
  assert.equal(fixture.nativePrompts[0].payload.requestId, 'req-2')
  assert.equal(fixture.nativePrompts[0].payload.content[0].text, 'hello')

  // Empty steer stays native too.
  await fixture.session.prompt([], 'steer', undefined, 'req-3')
  assert.equal(fixture.calls.length, 1)
  assert.equal(fixture.nativePrompts.length, 2)

  // Another session's payload is never hijacked.
  await fixture.session.remote.session.prompt({ sessionId: 'session-2', mode: 'queue', content: [] })
  assert.equal(fixture.calls.length, 1)
  assert.equal(fixture.nativePrompts.length, 3)

  // A new interruption binds the next attempt to the new endingSeq.
  fixture.projections.set('dshIconInterruptedContinuation', 43)
  await fixture.session.prompt([], 'queue', undefined, 'req-4')
  assert.equal(fixture.calls.length, 2)
  assert.deepEqual(fixture.calls[1], { sessionId: 'session-1', requestId: 'req-4', endingSeq: 43 })
  fixture.hook.dispose()
})

test('native continuation and native TIMEOUT failures keep priority', async () => {
  const fixture = install({ initial: { conversationContinuation: 7, dshIconInterruptedContinuation: 42 } })
  assert.equal(fixture.session.projections.faceOf('conversationContinuation').getSnapshot(), 7)
  await fixture.session.prompt([], 'queue', undefined, 'req-native')
  assert.equal(fixture.calls.length, 0, 'plugin continuation is not called while native continuation exists')
  assert.equal(fixture.nativePrompts.length, 1)
  assert.deepEqual(fixture.nativePrompts[0].payload, {
    requestId: 'req-native', sessionId: 'session-1', mode: 'queue', content: [],
  })

  // Native TIMEOUT failures are surfaced through the same native projection.
  fixture.projections.set('conversationContinuation', 8)
  fixture.projections.set('dshIconInterruptedContinuation', 42)
  await fixture.session.prompt([], 'queue', undefined, 'req-timeout')
  assert.equal(fixture.calls.length, 0)
  assert.equal(fixture.nativePrompts.length, 2)
  fixture.hook.dispose()
})

test('accepted:false, transport failures, and invalid responses roll back for retry', async () => {
  let mode = 'declined'
  const calls = []
  const fixture = install({
    call: async (payload, signal) => {
      calls.push({ payload, signal })
      if (mode === 'declined') return { ok: true, value: { accepted: false } }
      if (mode === 'error') return { ok: false, error: { code: 'dsh-icon/agent-busy', message: 'busy', details: {} } }
      if (mode === 'throw') throw new Error('offline')
      if (mode === 'invalid') return { ok: true, value: {} }
      return { ok: true, value: { accepted: true } }
    },
  })

  const declined = await fixture.session.prompt([], 'queue', undefined, 'req-a')
  assert.equal(declined.ok, false)
  assert.equal(declined.error.code, 'dsh-icon/continuation-rejected')
  assert.equal(declined.error.isDSHRemoteError, true)
  assert.equal(declined.error.details.endingSeq, 42)
  assert.ok(fixture.session.promptError, 'native prompt failure state is populated for rollback/toast')

  mode = 'error'
  const failed = await fixture.session.prompt([], 'queue', undefined, 'req-b')
  assert.equal(failed.ok, false)
  assert.equal(failed.error.code, 'dsh-icon/agent-busy')
  assert.equal(failed.error.message, 'busy')

  mode = 'throw'
  const thrown = await fixture.session.prompt([], 'queue', undefined, 'req-c')
  assert.equal(thrown.ok, false)
  assert.equal(thrown.error.code, 'dsh-icon/continuation-failed')
  assert.match(thrown.error.message, /offline/)

  mode = 'invalid'
  const invalid = await fixture.session.prompt([], 'queue', undefined, 'req-d')
  assert.equal(invalid.ok, false)
  assert.equal(invalid.error.code, 'dsh-icon/continuation-invalid-response')

  mode = 'ok'
  const retried = await fixture.session.prompt([], 'queue', undefined, 'req-e')
  assert.deepEqual(retried, { ok: true, value: { accepted: true } })
  assert.equal(fixture.session.promptError, null)
  assert.deepEqual(calls.map(call => call.payload.requestId), ['req-a', 'req-b', 'req-c', 'req-d', 'req-e'])
  assert.ok(calls.every(call => call.payload.endingSeq === 42), 'endingSeq stays bound to this interruption')
  assert.ok(calls.every(call => call.signal instanceof AbortSignal))
  fixture.hook.dispose()
})

test('single-flight, frozen request binding, and requestId fallback', async () => {
  const pending = deferred()
  const calls = []
  const fixture = install({
    call: (payload, signal) => {
      calls.push({ payload, signal })
      return pending.promise
    },
  })

  const first = fixture.session.prompt([], 'queue', undefined, 'req-first')
  await Promise.resolve()
  const second = await fixture.session.prompt([], 'queue', undefined, 'req-second')
  assert.equal(second.ok, false)
  assert.equal(second.error.code, 'dsh-icon/continuation-busy')
  assert.equal(calls.length, 1, 'a second click cannot emit a second RPC')
  assert.equal(Object.isFrozen(calls[0].payload), true)
  assert.deepEqual(calls[0].payload, { sessionId: 'session-1', requestId: 'req-first', endingSeq: 42 })

  pending.resolve({ ok: true, value: { accepted: true } })
  assert.deepEqual(await first, { ok: true, value: { accepted: true } })
  fixture.hook.dispose()

  // Direct empty prompt without a native request id mints one per call.
  const fallbackCalls = []
  const session2 = install({
    createRequestId: (() => {
      let n = 0
      return () => `minted-${++n}`
    })(),
    call: async (payload) => {
      fallbackCalls.push(payload)
      return { ok: true, value: { accepted: true } }
    },
  })
  await session2.session.remote.session.prompt({ sessionId: 'session-1', mode: 'queue', content: [] })
  await session2.session.remote.session.prompt({ sessionId: 'session-1', mode: 'queue', content: [] })
  assert.deepEqual(fallbackCalls.map(call => call.requestId), ['minted-1', 'minted-2'])
  session2.hook.dispose()
})

test('stale interruption responses are rejected and never reported accepted', async () => {
  const pending = deferred()
  const calls = []
  const fixture = install({
    call: (payload, signal) => {
      calls.push({ payload, signal })
      return pending.promise
    },
  })

  const submission = fixture.session.prompt([], 'queue', undefined, 'req-stale')
  await Promise.resolve()
  assert.deepEqual(calls[0].payload, { sessionId: 'session-1', requestId: 'req-stale', endingSeq: 42 })
  // A newer interruption appears while the first request is in flight.
  fixture.projections.set('dshIconInterruptedContinuation', 43)
  pending.resolve({ ok: true, value: { accepted: true } })
  const result = await submission
  assert.equal(result.ok, false)
  assert.equal(result.error.code, 'dsh-icon/continuation-stale')
  assert.deepEqual(calls[0].payload, { sessionId: 'session-1', requestId: 'req-stale', endingSeq: 42 })
  assert.equal(calls.length, 1)
  fixture.hook.dispose()
})

test('inactive binding refuses to route and disposal aborts/restores late results', async () => {
  let active = false
  const calls = []
  const fixture = install({
    isActive: () => active,
    call: async (payload, signal) => {
      calls.push({ payload, signal })
      return { ok: true, value: { accepted: true } }
    },
  })
  const inactive = await fixture.session.prompt([], 'queue', undefined, 'req-inactive')
  assert.equal(inactive.ok, false)
  assert.equal(inactive.error.code, 'dsh-icon/continuation-stale')
  assert.equal(calls.length, 0)

  // Fresh hook for the in-flight disposal path.
  fixture.hook.dispose()
  const pending = deferred()
  const activeCalls = []
  const activeFixture = install({
    call: (payload, signal) => {
      activeCalls.push({ payload, signal })
      return pending.promise
    },
  })
  const merged = activeFixture.session.projections.faceOf('conversationContinuation')
  let notified = 0
  const stop = merged.subscribe(() => { notified++ })
  const submission = activeFixture.session.prompt([], 'queue', undefined, 'req-unload')
  await Promise.resolve()
  activeFixture.hook.dispose()
  assert.equal(activeCalls[0].signal.aborted, true, 'unload aborts the in-flight RPC')
  assert.equal(activeFixture.session.remote, activeFixture.originalRemote, 'instance remote restored')
  assert.equal(activeFixture.session.projections.faceOf, activeFixture.originalFaceOf, 'faceOf restored')
  assert.equal(merged.getSnapshot(), null, 'merged face exposes native state only after disposal')
  assert.ok(notified >= 1, 'mounted projection readers are notified to revert the button')
  pending.resolve({ ok: true, value: { accepted: true } })
  const result = await submission
  assert.equal(result.ok, false)
  assert.equal(result.error.code, 'dsh-icon/continuation-stale')
  stop()

  // After unload the empty queue prompt is native again.
  const nativeBefore = activeFixture.nativePrompts.length
  await activeFixture.session.prompt([], 'queue', undefined, 'req-native-after')
  assert.equal(activeFixture.nativePrompts.length, nativeBefore + 1)
  assert.equal(activeCalls.length, 1)
  activeFixture.hook.dispose() // idempotent
})

test('bridge follows retained bindings and restores every patch on teardown', async () => {
  const listListeners = new Set()
  const list = {
    getSnapshot: () => ({ byId: Object.fromEntries([...bindings.keys()].map(id => [id, {}])) }),
    subscribe: (listener) => {
      listListeners.add(listener)
      return () => { listListeners.delete(listener) }
    },
  }
  const notify = () => { for (const listener of [...listListeners]) listener() }
  const bindings = new Map()
  const currentListeners = new Set()
  const current = {
    getSnapshot: () => ({ key: 'a' }),
    subscribe: (listener) => {
      currentListeners.add(listener)
      return () => { currentListeners.delete(listener) }
    },
  }
  const first = createFakeSession({ sessionId: 'a', initial: { conversationContinuation: null, dshIconInterruptedContinuation: 5 } })
  const second = createFakeSession({ sessionId: 'b', initial: { conversationContinuation: null, dshIconInterruptedContinuation: 8 } })
  const originalA = first.session.remote
  const originalB = second.session.remote
  bindings.set('a', { sessionId: 'a', session: first.session })

  const calls = []
  const bridge = new InterruptedContinuationBridge({
    sessions: {
      list,
      binding: id => bindings.get(id),
    },
    uiSession: { adapter: { current } },
    call: async (payload, signal) => {
      calls.push({ payload, signal })
      return { ok: true, value: { accepted: true } }
    },
  })
  bridge.start()
  assert.equal(bridge.size, 1)
  assert.notEqual(first.session.remote, originalA)

  // A second retained binding is picked up when the list updates.
  bindings.set('b', { sessionId: 'b', session: second.session })
  notify()
  assert.equal(bridge.size, 2)
  assert.notEqual(second.session.remote, originalB)
  await second.session.prompt([], 'queue', undefined, 'req-b')
  assert.deepEqual(calls.at(-1).payload, { sessionId: 'b', requestId: 'req-b', endingSeq: 8 })

  // Releasing the first binding restores it while the second stays patched.
  bindings.delete('a')
  notify()
  assert.equal(bridge.size, 1)
  assert.equal(first.session.remote, originalA)
  assert.notEqual(second.session.remote, originalB)

  bridge.dispose()
  assert.equal(bridge.size, 0)
  assert.equal(second.session.remote, originalB)
  assert.equal(currentListeners.size, 0)
  assert.equal(listListeners.size, 0)
})

test('bridge handles Session replacement sharing a ProjectionValueStore and direct retained bindings', async () => {
  const sharedStore = createProjectionStore({
    conversationContinuation: null,
    dshIconInterruptedContinuation: 11,
  })
  const originalFaceOf = sharedStore.faceOf
  const listListeners = new Set()
  const bindings = new Map()
  const list = {
    getSnapshot: () => ({ byId: Object.fromEntries([...bindings.keys()].map(id => [id, {}])) }),
    subscribe: (listener) => {
      listListeners.add(listener)
      return () => { listListeners.delete(listener) }
    },
  }
  const notify = () => { for (const listener of [...listListeners]) listener() }

  const fixtureA = createFakeSession({ sessionId: 'a', initial: {} })
  const fixtureB = createFakeSession({ sessionId: 'a', initial: {} })
  fixtureA.session.projections = sharedStore
  fixtureB.session.projections = sharedStore
  const originalA = fixtureA.session.remote
  const originalB = fixtureB.session.remote
  bindings.set('a', { sessionId: 'a', session: fixtureA.session })

  const calls = []
  const bridge = new InterruptedContinuationBridge({
    sessions: { list, binding: id => bindings.get(id) },
    call: async (payload) => {
      calls.push(payload)
      return { ok: true, value: { accepted: true } }
    },
  })
  bridge.start()
  assert.equal(bridge.size, 1)
  assert.notEqual(fixtureA.session.remote, originalA)

  // Replacing the Session object for the same id must not stack faceOf wrappers.
  bindings.set('a', { sessionId: 'a', session: fixtureB.session })
  notify()
  assert.equal(bridge.size, 1)
  assert.equal(fixtureA.session.remote, originalA)
  assert.notEqual(fixtureB.session.remote, originalB)
  await fixtureB.session.prompt([], 'queue', undefined, 'req-replaced')
  assert.deepEqual(calls.at(-1), { sessionId: 'a', requestId: 'req-replaced', endingSeq: 11 })

  // A retained Session that leaves the catalog list stays patched while its
  // binding still resolves the exact Session object.
  const direct = createFakeSession({ sessionId: 'direct', initial: { conversationContinuation: null, dshIconInterruptedContinuation: 12 } })
  const originalDirect = direct.session.remote
  bindings.set('direct', { sessionId: 'direct', session: direct.session })
  notify()
  assert.equal(bridge.size, 2)
  assert.notEqual(direct.session.remote, originalDirect)
  list.getSnapshot = () => ({ byId: {} })
  notify()
  assert.equal(bridge.size, 2, 'still-bound direct Sessions are not dropped')

  bridge.dispose()
  assert.equal(bridge.size, 0)
  assert.equal(fixtureB.session.remote, originalB)
  assert.equal(direct.session.remote, originalDirect)
  assert.equal(sharedStore.faceOf, originalFaceOf, 'shared store faceOf is fully restored')
  assert.equal(sharedStore.faceOf('conversationContinuation').getSnapshot(), null)
})

test('source guards: connection inject, no independent button, no DOM mutation', () => {
  const pkg = JSON.parse(readFileSync(join(rootDir, 'package.json'), 'utf8'))
  assert.ok(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-connection'))

  const index = readFileSync(join(rootDir, 'src/client/index.ts'), 'utf8')
  assert.match(index, /'connection'/)
  assert.match(index, /InterruptedContinuationBridge/)
  assert.doesNotMatch(index, /conversation\.input\.(right|left|dock|overlay|activity)/, 'no independent composer button')

  const source = readFileSync(join(rootDir, 'src/client/interrupted-continuation.ts'), 'utf8')
  assert.doesNotMatch(source, /\b(document|window|MutationObserver|querySelector)\b/, 'no DOM access')
  assert.match(source, /faceOf\('conversationContinuation'\)|'conversationContinuation'/)
  assert.match(source, /DSH_ICON_RPC_CHANNEL/)
  assert.match(source, /CONTINUE_INTERRUPTED_METHOD/)
})
