import test from 'node:test'
import assert from 'node:assert/strict'

import {
  INTERRUPTED_CONTINUATION_KEY,
  interruptedContinuationProjection,
} from '../src/continuation/projection.ts'
import {
  CONTINUATION_CHANNEL,
  CONTINUATION_METHOD,
  parseContinueInterruptedRequest,
} from '../src/continuation/request.ts'
import {
  buildRetrySource,
  createContinuationHandler,
} from '../src/continuation/continuation.ts'

const OWNER = Object.freeze({ id: 'peer-owner', principal: { kind: 'owner' } })
const VIEWER = Object.freeze({ id: 'peer-viewer', principal: { kind: 'viewer', id: 'viewer-1' } })
const signal = () => new AbortController().signal
const TEXT = [{ type: 'text', text: 'hello' }]

const turnStart = (seq, turn = 1) => ({ type: 'turn/start', seq, time: 1, data: { turn } })
const turnEnd = (seq, reason, turn = 1) => ({ type: 'turn/end', seq, time: 1, data: { turn, reason } })
const userMessage = (seq, overrides = {}) => ({
  type: 'user/message',
  seq,
  time: 1,
  surfaceOp: overrides.surfaceOp ?? 'append',
  data: {
    id: `user-${seq}`,
    role: 'user',
    content: overrides.content ?? TEXT,
    source: overrides.source ?? { kind: 'user' },
  },
})
const inboxSpliced = (seq, inserted, target = 'next-turn') => ({
  type: 'agent/inbox/spliced',
  seq,
  time: 1,
  data: { target, start: 0, inserted },
})
const aborted = (cause = { kind: 'disposed' }) => ({ kind: 'aborted', reason: cause })

function fold(events) {
  let state = interruptedContinuationProjection.init()
  for (const event of events) state = interruptedContinuationProjection.apply(state, event)
  return state
}

function projectionHandle() {
  return {
    stateOf: session => fold(session.events),
    readerFor: session => () => fold(session.events),
    dispose: async () => {},
  }
}

class FakeSession {
  constructor(id, { origin, events = [], inheritedEventCount = 0 } = {}) {
    this.id = id
    this.inheritedEventCount = inheritedEventCount
    this.header = {
      id,
      version: 4,
      createdAt: 1,
      isSeeded: false,
      ...(origin === undefined ? {} : { origin }),
    }
    this.events = []
    for (const event of events) this.append(event)
  }

  get seq() {
    return this.events.length
  }

  snapshotEvents(fromSeq = 0) {
    return this.events.slice(fromSeq)
  }

  append(event) {
    const stored = { ...event, seq: this.events.length }
    this.events.push(stored)
    return stored
  }
}

class FakeAgent {
  constructor(session, { busy = false } = {}) {
    this.id = session.id
    this.session = session
    this.status = busy ? 'running' : 'idle'
    this.busy = busy
    this.inbox = { nextTurn: [], nextStep: [] }
    this.followups = []
    this.steers = []
    this.maintenanceCalls = 0
    this.maintenanceActive = false
    this.followupsOutsideMaintenance = 0
    this.steersOutsideMaintenance = 0
  }

  runMaintenance(job) {
    if (this.busy || this.maintenanceActive) throw new Error('agent already has active work')
    this.maintenanceCalls += 1
    this.maintenanceActive = true
    let task
    try {
      task = Promise.resolve(job(new AbortController().signal))
    } catch (error) {
      this.maintenanceActive = false
      throw error
    }
    return task.finally(() => { this.maintenanceActive = false })
  }

  followup(message) {
    if (!this.maintenanceActive) this.followupsOutsideMaintenance += 1
    this.followups.push(message)
    this.inbox.nextTurn.push(message)
    this.session.append(inboxSpliced(this.session.seq, [message]))
  }

  steer(message) {
    if (!this.maintenanceActive) this.steersOutsideMaintenance += 1
    this.steers.push(message)
    this.inbox.nextStep.push(message)
    this.session.append(inboxSpliced(this.session.seq, [message], 'next-step'))
  }

  /** Simulate the driver claiming the pending retry and opening its turn. */
  beginTurn() {
    const claimed = this.inbox.nextTurn.shift()
    this.session.append(turnStart(this.session.seq, this.session.events.filter(event => event.type === 'turn/start').length + 1))
    if (claimed !== undefined) {
      this.session.append(userMessage(this.session.seq, { content: claimed.content, source: claimed.source }))
    }
  }
}

function continuableAgent(id = 'session-1', { origin, reason = aborted(), busy = false } = {}) {
  const session = new FakeSession(id, {
    origin,
    events: [turnStart(0), userMessage(1), turnEnd(2, reason)],
  })
  return new FakeAgent(session, { busy })
}

function createHost({ archived = [], agents = [] } = {}) {
  const agentMap = new Map()
  const sessionMap = new Map()
  const workspaceRegistry = { archivedSessionIds: [...archived] }
  const resolveCalls = []
  const host = {
    agentMap,
    sessionMap,
    workspaceRegistry,
    resolveCalls,
    ctx: {
      agents: { get: id => agentMap.get(id) },
      sessions: { get: id => sessionMap.get(id) },
      workspaceRegistry,
      sessionController: {
        resolveAgent: async (id) => {
          resolveCalls.push(id)
          if (host.resolveAgent !== undefined) return host.resolveAgent(id)
          const agent = agentMap.get(id)
          return agent === undefined
            ? { error: { code: 'session/not-found', message: 'not found' } }
            : { agent }
        },
      },
    },
    add(agent) {
      agentMap.set(agent.id, agent)
      sessionMap.set(agent.id, agent.session)
      return agent
    },
    remove(agent) {
      agentMap.delete(agent.id)
      sessionMap.delete(agent.id)
    },
  }
  for (const agent of agents) host.add(agent)
  return host
}

function createHandler(host) {
  let messageSeq = 0
  return createContinuationHandler({
    ctx: host.ctx,
    projection: projectionHandle(),
    createUserMessage: input => ({
      id: `message-${++messageSeq}`,
      role: 'user',
      content: input.content,
      source: input.source,
    }),
  })
}

function request(overrides = {}) {
  return { sessionId: 'session-1', requestId: 'request-1', endingSeq: 2, ...overrides }
}

test('interrupted projection: key, wire number|null, and aborted/interrupted eligibility', () => {
  assert.equal(INTERRUPTED_CONTINUATION_KEY, 'dshIconInterruptedContinuation')
  assert.equal(interruptedContinuationProjection.key, 'dshIconInterruptedContinuation')

  for (const reason of [
    aborted(),
    aborted({ kind: 'user' }),
    aborted({ kind: 'parent' }),
    aborted({ kind: 'hook', reason: 'stop' }),
    { kind: 'interrupted' },
  ]) {
    const state = fold([turnStart(0), userMessage(1), turnEnd(2, reason)])
    assert.deepEqual(state, { admitted: true, ending: 2 }, `ending for ${JSON.stringify(reason)}`)
    assert.equal(interruptedContinuationProjection.wire.view(state), 2)
  }

  for (const reason of [
    { kind: 'completed' },
    { kind: 'blocked' },
    { kind: 'max-tokens' },
    { kind: 'error', error: { code: 'SERVER', message: 'failed' } },
    { kind: 'forked' },
  ]) {
    const state = fold([turnStart(0), userMessage(1), turnEnd(2, reason)])
    assert.deepEqual(state, { admitted: false, ending: null }, `no ending for ${JSON.stringify(reason)}`)
    assert.equal(interruptedContinuationProjection.wire.view(state), null)
  }
})

test('interrupted projection: requires admitted user work in the latest turn', () => {
  // No user message at all.
  assert.deepEqual(fold([turnStart(0), turnEnd(1, aborted())]), { admitted: false, ending: null })

  // Injected context is not admitted human work.
  assert.deepEqual(
    fold([
      turnStart(0),
      userMessage(1, { source: { kind: 'runtime-context' }, content: TEXT }),
      turnEnd(2, aborted()),
    ]),
    { admitted: false, ending: null },
  )

  // Only surface-appended messages count; a replacement does not.
  assert.deepEqual(
    fold([
      turnStart(0),
      userMessage(1, { surfaceOp: { op: 'replace', startSeq: 0, endSeq: 0 } }),
      turnEnd(2, aborted()),
    ]),
    { admitted: false, ending: null },
  )

  // Empty ordinary user content is not work, while an admitted empty retry is.
  assert.deepEqual(
    fold([turnStart(0), userMessage(1, { content: [] }), turnEnd(2, aborted())]),
    { admitted: false, ending: null },
  )
  assert.deepEqual(
    fold([
      turnStart(0),
      userMessage(1, { content: [], source: { kind: 'retry', rpcId: 'old' } }),
      turnEnd(2, aborted()),
    ]),
    { admitted: true, ending: 2 },
  )

  // A later turn start resets the previous ending, and a later clean settlement clears it.
  assert.deepEqual(
    fold([turnStart(0), userMessage(1), turnEnd(2, aborted()), turnStart(3), turnEnd(4, aborted())]),
    { admitted: false, ending: null },
  )
  assert.deepEqual(
    fold([turnStart(0), userMessage(1), turnEnd(2, aborted()), turnStart(3), userMessage(4), turnEnd(5, { kind: 'completed' })]),
    { admitted: false, ending: null },
  )

  // Unrelated events return the identical state reference so the drive compares by Object.is.
  const settled = fold([turnStart(0), userMessage(1), turnEnd(2, aborted())])
  assert.equal(interruptedContinuationProjection.apply(settled, { type: 'step/start', seq: 3, time: 1, data: { turn: 1, step: 1 } }), settled)
})

test('interrupted projection: strict state and wire schemas', () => {
  const stateSchema = interruptedContinuationProjection.stateSchema
  const viewSchema = interruptedContinuationProjection.wire.viewSchema
  assert.deepEqual(stateSchema.parse({ admitted: false, ending: null }), { admitted: false, ending: null })
  assert.deepEqual(stateSchema.parse({ admitted: true, ending: 0 }), { admitted: true, ending: 0 })
  for (const bad of [
    null,
    [],
    { admitted: false },
    { admitted: false, ending: null, extra: 1 },
    { admitted: 'yes', ending: null },
    { admitted: false, ending: 1 },
    { admitted: true, ending: -1 },
    { admitted: true, ending: 1.5 },
  ]) {
    assert.throws(() => stateSchema.parse(bad), `stateSchema should reject ${JSON.stringify(bad)}`)
  }
  assert.equal(viewSchema.parse(null), null)
  assert.equal(viewSchema.parse(0), 0)
  assert.equal(viewSchema.parse(7), 7)
  for (const bad of [undefined, '7', -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(() => viewSchema.parse(bad), `viewSchema should reject ${String(bad)}`)
  }
})

test('continueInterrupted request validation is exact and strict', () => {
  const valid = request({ endingSeq: 0 })
  assert.deepEqual(parseContinueInterruptedRequest(valid), valid)

  for (const bad of [
    undefined,
    null,
    [],
    'payload',
    {},
    { sessionId: 's', requestId: 'r' },
    { sessionId: 's', requestId: 'r', endingSeq: 1, extra: true },
    { sessionId: '', requestId: 'r', endingSeq: 1 },
    { sessionId: 's', requestId: '', endingSeq: 1 },
    { sessionId: 1, requestId: 'r', endingSeq: 1 },
    { sessionId: 's', requestId: 1, endingSeq: 1 },
    { sessionId: 's', requestId: 'r', endingSeq: -1 },
    { sessionId: 's', requestId: 'r', endingSeq: 1.2 },
    { sessionId: 's', requestId: 'r', endingSeq: '1' },
    { sessionId: 's', requestId: 'r', endingSeq: Number.NaN },
  ]) {
    assert.equal(parseContinueInterruptedRequest(bad), undefined, `should reject ${JSON.stringify(bad)}`)
  }
})

test('native retry source carries rpcId and omits owner principal', async () => {
  assert.deepEqual(buildRetrySource('req-1'), { kind: 'retry', rpcId: 'req-1' })
  assert.equal('principal' in buildRetrySource('req-1'), false)
  assert.deepEqual(buildRetrySource('req-1', { kind: 'owner' }), { kind: 'retry', rpcId: 'req-1' })
  const viewer = { kind: 'viewer', id: 'v-1' }
  assert.deepEqual(buildRetrySource('req-1', viewer), { kind: 'retry', rpcId: 'req-1', principal: viewer })

  // The real DSH constructor accepts the exact empty retry message we deliver.
  const { createUserMessage } = await import('@deepseek-ai/dsh-llm')
  const message = createUserMessage({ content: [], source: buildRetrySource('req-1') })
  assert.equal(message.role, 'user')
  assert.deepEqual(message.content, [])
  assert.deepEqual(message.source, { kind: 'retry', rpcId: 'req-1' })
})

test('continueInterrupted accepts a live interrupted session with native empty retry inside maintenance', async () => {
  const agent = continuableAgent()
  const host = createHost({ agents: [agent] })
  const handler = createHandler(host)

  const result = await handler(CONTINUATION_METHOD, request(), signal(), OWNER)
  assert.deepEqual(result, { ok: true, value: { accepted: true } })
  assert.equal(agent.maintenanceCalls, 1)
  assert.equal(agent.followups.length, 1)
  assert.equal(agent.followupsOutsideMaintenance, 0, 'followup must happen inside runMaintenance')
  assert.equal(host.resolveCalls.length, 1, 'resolveAgent deduplicates live/unloaded resolution')
  assert.equal(agent.followups[0].role, 'user')
  assert.deepEqual(agent.followups[0].content, [])
  assert.deepEqual(agent.followups[0].source, { kind: 'retry', rpcId: 'request-1' })
})

test('continueInterrupted loads an unloaded Agent after a restart', async () => {
  const cold = continuableAgent('session-cold')
  const host = createHost()
  host.resolveAgent = async (id) => {
    assert.equal(id, 'session-cold')
    host.add(cold)
    return { agent: cold }
  }
  const handler = createHandler(host)

  const result = await handler(
    CONTINUATION_METHOD,
    request({ sessionId: 'session-cold' }),
    signal(),
    OWNER,
  )
  assert.deepEqual(result, { ok: true, value: { accepted: true } })
  assert.equal(host.resolveCalls.length, 1)
  assert.equal(cold.followups.length, 1)
})

test('continueInterrupted returns accepted:false for missing, subagent, detached, or archived sessions', async () => {
  // Missing session from resolveAgent.
  {
    const host = createHost()
    const handler = createHandler(host)
    assert.deepEqual(
      await handler(CONTINUATION_METHOD, request(), signal(), OWNER),
      { ok: true, value: { accepted: false } },
    )
    assert.equal(host.resolveCalls.length, 1)
  }

  // resolveAgent throws rather than returning a failure union.
  {
    const host = createHost()
    host.resolveAgent = async () => { throw new Error('resume failed') }
    const handler = createHandler(host)
    assert.deepEqual(
      await handler(CONTINUATION_METHOD, request(), signal(), OWNER),
      { ok: true, value: { accepted: false } },
    )
  }

  // Subagent Sessions belong to subagent routing.
  {
    const agent = continuableAgent('session-sub', { origin: 'subagent' })
    const host = createHost({ agents: [agent] })
    const handler = createHandler(host)
    assert.deepEqual(
      await handler(CONTINUATION_METHOD, request({ sessionId: 'session-sub' }), signal(), OWNER),
      { ok: true, value: { accepted: false } },
    )
    assert.equal(agent.followups.length, 0)
  }

  // Session detached/deleted after resolution.
  {
    const agent = continuableAgent()
    const host = createHost({ agents: [agent] })
    host.sessionMap.delete(agent.id)
    const handler = createHandler(host)
    assert.deepEqual(
      await handler(CONTINUATION_METHOD, request(), signal(), OWNER),
      { ok: true, value: { accepted: false } },
    )
    assert.equal(agent.followups.length, 0)
  }

  // Archived before the call: reject without loading/resuming the Agent.
  {
    const agent = continuableAgent()
    const host = createHost({ archived: ['session-1'] })
    host.add(agent)
    const handler = createHandler(host)
    assert.deepEqual(
      await handler(CONTINUATION_METHOD, request(), signal(), OWNER),
      { ok: true, value: { accepted: false } },
    )
    assert.equal(host.resolveCalls.length, 0)
    assert.equal(agent.followups.length, 0)
  }

  // Archived concurrently during resolution: re-checked inside maintenance.
  {
    const agent = continuableAgent()
    const host = createHost()
    host.resolveAgent = async () => {
      host.workspaceRegistry.archivedSessionIds.push('session-1')
      host.add(agent)
      return { agent }
    }
    const handler = createHandler(host)
    assert.deepEqual(
      await handler(CONTINUATION_METHOD, request(), signal(), OWNER),
      { ok: true, value: { accepted: false } },
    )
    assert.equal(agent.followups.length, 0)
  }
})

test('continueInterrupted rejects stale ending, non-interrupted settlements, and running Agents', async () => {
  // Stale endingSeq.
  {
    const agent = continuableAgent()
    const host = createHost({ agents: [agent] })
    const handler = createHandler(host)
    for (const endingSeq of [0, 1, 3, 999]) {
      assert.deepEqual(
        await handler(CONTINUATION_METHOD, request({ endingSeq }), signal(), OWNER),
        { ok: true, value: { accepted: false } },
      )
    }
    assert.equal(agent.followups.length, 0)
  }

  // Latest turn ended with max-tokens (explicitly not continuable).
  {
    const agent = continuableAgent('session-max', { reason: { kind: 'max-tokens' } })
    const host = createHost({ agents: [agent] })
    const handler = createHandler(host)
    assert.deepEqual(
      await handler(CONTINUATION_METHOD, request({ sessionId: 'session-max' }), signal(), OWNER),
      { ok: true, value: { accepted: false } },
    )
    assert.equal(agent.followups.length, 0)
  }

  // Agent is running: runMaintenance throws synchronously and is contained.
  {
    const agent = continuableAgent('session-busy', { busy: true })
    const host = createHost({ agents: [agent] })
    const handler = createHandler(host)
    assert.deepEqual(
      await handler(CONTINUATION_METHOD, request({ sessionId: 'session-busy' }), signal(), OWNER),
      { ok: true, value: { accepted: false } },
    )
    assert.equal(agent.followups.length, 0)
  }

  // Non-human injected context stays eligible and keeps the native follow-up path.
  {
    const agent = continuableAgent('session-context')
    agent.inbox.nextStep.push({
      id: 'context',
      role: 'user',
      content: [{ type: 'text', text: 'injected' }],
      source: { kind: 'runtime-context' },
    })
    const host = createHost({ agents: [agent] })
    const handler = createHandler(host)
    assert.deepEqual(
      await handler(CONTINUATION_METHOD, request({ sessionId: 'session-context' }), signal(), OWNER),
      { ok: true, value: { accepted: true } },
    )
    assert.equal(agent.followups.length, 1)
    assert.equal(agent.steers.length, 0)
  }
})

test('continueInterrupted wakes preserved pending input instead of rejecting it', async () => {
  // Preserved next-turn work: steer the empty retry so the pending queue runs
  // in the same claimed batch rather than queuing an extra empty turn.
  {
    const agent = continuableAgent('session-pending-turn')
    const pending = { id: 'pending', role: 'user', content: TEXT, source: { kind: 'user', rpcId: 'old-prompt' } }
    agent.inbox.nextTurn.push(pending)
    const host = createHost({ agents: [agent] })
    const handler = createHandler(host)
    assert.deepEqual(
      await handler(CONTINUATION_METHOD, request({ sessionId: 'session-pending-turn' }), signal(), OWNER),
      { ok: true, value: { accepted: true } },
    )
    assert.equal(agent.followups.length, 0)
    assert.equal(agent.steers.length, 1)
    assert.equal(agent.steersOutsideMaintenance, 0, 'steer must happen inside runMaintenance')
    assert.equal(agent.steers[0].role, 'user')
    assert.deepEqual(agent.steers[0].content, [])
    assert.deepEqual(agent.steers[0].source, { kind: 'retry', rpcId: 'request-1' })
    assert.deepEqual(agent.inbox.nextTurn, [pending], 'pending next-turn work is preserved')
    assert.equal(agent.inbox.nextStep.length, 1, 'the retry trigger joins the pending batch')
  }

  // Preserved human steering: the retry trigger steers behind it and both are
  // claimed by the next turn; no second follow-up turn is queued.
  {
    const agent = continuableAgent('session-pending-steer')
    const pending = { id: 'steer', role: 'user', content: TEXT, source: { kind: 'user', rpcId: 'old-steer' } }
    agent.inbox.nextStep.push(pending)
    const host = createHost({ agents: [agent] })
    const handler = createHandler(host)
    assert.deepEqual(
      await handler(CONTINUATION_METHOD, request({ sessionId: 'session-pending-steer' }), signal(), OWNER),
      { ok: true, value: { accepted: true } },
    )
    assert.equal(agent.followups.length, 0)
    assert.equal(agent.steers.length, 1)
    assert.equal(agent.inbox.nextStep[0], pending, 'pending steering keeps its lead position')
    assert.deepEqual(agent.inbox.nextStep[1].source, { kind: 'retry', rpcId: 'request-1' })

    // A replay with the same requestId is idempotent while the retry is pending.
    assert.deepEqual(
      await handler(CONTINUATION_METHOD, request({ sessionId: 'session-pending-steer' }), signal(), OWNER),
      { ok: true, value: { accepted: true } },
    )
    assert.equal(agent.steers.length, 1)
  }

  // A different requestId cannot race a still-pending continuation token.
  {
    const agent = continuableAgent('session-pending-race')
    agent.inbox.nextStep.push({ id: 'steer', role: 'user', content: TEXT, source: { kind: 'user' } })
    const host = createHost({ agents: [agent] })
    const handler = createHandler(host)
    assert.deepEqual(
      await handler(CONTINUATION_METHOD, request({ sessionId: 'session-pending-race', requestId: 'first' }), signal(), OWNER),
      { ok: true, value: { accepted: true } },
    )
    assert.deepEqual(
      await handler(CONTINUATION_METHOD, request({ sessionId: 'session-pending-race', requestId: 'second' }), signal(), OWNER),
      { ok: true, value: { accepted: false } },
    )
    assert.equal(agent.steers.length, 1)
  }
})

test('continueInterrupted is idempotent per session requestId and detects prompt collisions', async () => {
  const agent = continuableAgent()
  const host = createHost({ agents: [agent] })
  const handler = createHandler(host)

  assert.deepEqual(
    await handler(CONTINUATION_METHOD, request(), signal(), OWNER),
    { ok: true, value: { accepted: true } },
  )
  assert.equal(agent.followups.length, 1)

  // The driver opens the continuation turn; the projection now has no ending.
  agent.beginTurn()
  assert.equal(fold(agent.session.events).ending, null)

  // Replaying the same requestId still returns accepted:true without a second message.
  assert.deepEqual(
    await handler(CONTINUATION_METHOD, request(), signal(), OWNER),
    { ok: true, value: { accepted: true } },
  )
  assert.equal(agent.followups.length, 1)

  // The same requestId already used by an ordinary user prompt is a conflict, not a replay.
  const collisionSession = new FakeSession('session-collision', {
    events: [
      turnStart(0),
      userMessage(1, { source: { kind: 'user', rpcId: 'colliding-request' } }),
      turnEnd(2, aborted()),
    ],
  })
  const collisionAgent = new FakeAgent(collisionSession)
  const collisionHost = createHost({ agents: [collisionAgent] })
  const collisionHandler = createHandler(collisionHost)
  assert.deepEqual(
    await collisionHandler(
      CONTINUATION_METHOD,
      request({ sessionId: 'session-collision', requestId: 'colliding-request' }),
      signal(),
      OWNER,
    ),
    { ok: true, value: { accepted: false } },
  )
  assert.equal(collisionAgent.followups.length, 0)
})

test('continueInterrupted replays an already accepted request after restart without loading side effects', async () => {
  const retryMessage = {
    id: 'prior-retry',
    role: 'user',
    content: [],
    source: { kind: 'retry', rpcId: 'request-restarted' },
  }
  const session = new FakeSession('session-restarted', {
    events: [
      turnStart(0),
      userMessage(1),
      turnEnd(2, aborted()),
      inboxSpliced(3, [retryMessage]),
      turnStart(4, 2),
      userMessage(5, { content: [], source: retryMessage.source }),
    ],
  })
  const agent = new FakeAgent(session)
  const host = createHost()
  host.resolveAgent = async () => {
    host.add(agent)
    return { agent }
  }
  const handler = createHandler(host)

  assert.deepEqual(
    await handler(
      CONTINUATION_METHOD,
      request({ sessionId: 'session-restarted', requestId: 'request-restarted', endingSeq: 2 }),
      signal(),
      OWNER,
    ),
    { ok: true, value: { accepted: true } },
  )
  assert.equal(agent.followups.length, 0)
})

test('continueInterrupted serializes concurrent calls: duplicate requestId wins once, competing request is rejected', async () => {
  // Same requestId concurrently.
  {
    const agent = continuableAgent('session-dup')
    const host = createHost({ agents: [agent] })
    const handler = createHandler(host)
    const [first, second] = await Promise.all([
      handler(CONTINUATION_METHOD, request({ sessionId: 'session-dup', requestId: 'same' }), signal(), OWNER),
      handler(CONTINUATION_METHOD, request({ sessionId: 'session-dup', requestId: 'same' }), signal(), OWNER),
    ])
    assert.deepEqual(first, { ok: true, value: { accepted: true } })
    assert.deepEqual(second, { ok: true, value: { accepted: true } })
    assert.equal(agent.followups.length, 1)
  }

  // Different requestIds racing for the same endingSeq.
  {
    const agent = continuableAgent('session-race')
    const host = createHost({ agents: [agent] })
    const handler = createHandler(host)
    const [first, second] = await Promise.all([
      handler(CONTINUATION_METHOD, request({ sessionId: 'session-race', requestId: 'race-a' }), signal(), OWNER),
      handler(CONTINUATION_METHOD, request({ sessionId: 'session-race', requestId: 'race-b' }), signal(), OWNER),
    ])
    assert.deepEqual(first, { ok: true, value: { accepted: true } })
    assert.deepEqual(second, { ok: true, value: { accepted: false } })
    assert.equal(agent.followups.length, 1)
  }
})

test('continueInterrupted enforces owner-only access and strict method/payload validation', async () => {
  const agent = continuableAgent()
  const host = createHost({ agents: [agent] })
  const handler = createHandler(host)

  assert.deepEqual(
    await handler(CONTINUATION_METHOD, request(), signal(), VIEWER),
    { ok: false, error: { code: 'dsh-icon/forbidden', message: 'dsh-icon requests require owner access.', details: {} } },
  )
  assert.equal(host.resolveCalls.length, 0)

  assert.equal(
    (await handler('other', request(), signal(), OWNER)).ok,
    false,
  )
  assert.equal(
    (await handler('other', request(), signal(), OWNER)).error.code,
    'gateway/bad-request',
  )

  for (const payload of [null, {}, { sessionId: 's', requestId: 'r' }, { ...request(), extra: 1 }]) {
    const result = await handler(CONTINUATION_METHOD, payload, signal(), OWNER)
    assert.equal(result.ok, false)
    assert.equal(result.error.code, 'gateway/bad-request')
  }
  assert.equal(host.resolveCalls.length, 0)

  const abortedController = new AbortController()
  abortedController.abort()
  const cancelled = await handler(CONTINUATION_METHOD, request(), abortedController.signal, OWNER)
  assert.equal(cancelled.ok, false)
  assert.equal(cancelled.error.code, 'gateway/cancelled')
})

test('host plugin registers the independent projection and /dsh-icon RPC channel', async () => {
  const plugin = await import('../src/index.ts')
  assert.equal(plugin.name, 'dsh-icon')
  for (const service of ['agents', 'sessions', 'sessionController', 'sessionProjections', 'workspaceRegistry']) {
    assert.ok(plugin.inject.includes(service), `host plugin must inject ${service}`)
  }

  let registered
  let injectedDeps
  let injectedCallback
  const ctx = {
    sessionProjections: {
      register: async (definition) => {
        registered = definition
        return projectionHandle()
      },
    },
    inject: (deps, callback) => {
      injectedDeps = deps
      injectedCallback = callback
      return {}
    },
  }
  await plugin.apply(ctx)
  assert.equal(registered.key, 'dshIconInterruptedContinuation')
  assert.deepEqual(registered.wire.view({ admitted: true, ending: 4 }), 4)
  assert.deepEqual(injectedDeps, ['connection', 'webServer'])

  const registrations = []
  injectedCallback({
    connection: {
      rpc: {
        handle: (channel, handler) => {
          registrations.push({ channel, handler })
          return async () => {}
        },
      },
    },
  })
  assert.equal(registrations.length, 1)
  assert.equal(registrations[0].channel, CONTINUATION_CHANNEL)
  assert.equal(CONTINUATION_CHANNEL, '/dsh-icon')
  assert.equal(typeof registrations[0].handler, 'function')

  // Connection's `handle` expects an explicit ConnectionRpcHandlerResult envelope.
  const denied = await registrations[0].handler(CONTINUATION_METHOD, request(), signal(), VIEWER)
  assert.equal(denied.ok, false)
  assert.equal(denied.error.code, 'dsh-icon/forbidden')
})
