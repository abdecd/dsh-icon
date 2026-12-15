/**
 * Owner-only `continueInterrupted` RPC handler. It re-checks Session
 * eligibility, idempotency, pending input, and the projected ending inside
 * `agent.runMaintenance` before delivering the native empty-retry message.
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { SessionRequestId } from '@deepseek-ai/dsh-api-session-controller'
import type {
  ConnectionRpcHandler,
  ConnectionRpcHandlerResult,
  PeerScope,
  Principal,
} from '@deepseek-ai/dsh-client-connection'
import type { createUserMessage, MessageSource } from '@deepseek-ai/dsh-llm'
import type { Session, SessionId, SessionLogOffset, SessionStore, UserMessage } from '@deepseek-ai/dsh-session'
import type { ProjectionHandle } from '@deepseek-ai/dsh-session-projection'
import type {} from '@deepseek-ai/dsh-workspace'
import {
  CONTINUATION_METHOD,
  parseContinueInterruptedRequest,
  type ContinueInterruptedRequest,
} from './request.ts'
import type { InterruptedContinuationState } from './projection.ts'

/** Native user-message constructor injected by the plugin entry point. */
export type CreateUserMessage = typeof createUserMessage

/** Dependencies required by the continuation RPC handler. */
export interface ContinuationHandlerDeps {
  readonly ctx: Context
  readonly projection: ProjectionHandle<InterruptedContinuationState>
  readonly createUserMessage: CreateUserMessage
}

type ReceiptKind = 'retry' | 'other'

interface ReceiptCache {
  offset: SessionLogOffset
  readonly receipts: Map<string, ReceiptKind>
}

function failure(code: string, message: string): ConnectionRpcHandlerResult {
  return { ok: false, error: { code, message, details: {} } }
}

function isOwner(peer: PeerScope): boolean {
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- other plugins extend PrincipalMap.
  return peer.principal.kind === 'owner'
}

/** The native prompt records a principal only for callers other than the owner. */
function principalOfPeer(peer: PeerScope): Principal | undefined {
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- other plugins extend PrincipalMap.
  return peer.principal.kind === 'owner' ? undefined : peer.principal
}

/**
 * Build the native empty-retry message source: `kind: 'retry'` with the
 * caller-minted requestId as `rpcId`, plus `principal` only for a non-owner
 * caller (owner calls omit it, matching `SessionController.prompt`).
 */
export function buildRetrySource(requestId: string, principal?: Principal | undefined): MessageSource {
  const source: MessageSource = {
    kind: 'retry',
    rpcId: requestId as SessionRequestId,
  }
  if (principal === undefined || (principal as { readonly kind: string }).kind === 'owner') return source
  return { ...source, principal }
}

function receiptOfMessage(message: UserMessage): { readonly rpcId: string; readonly kind: ReceiptKind } | undefined {
  const source = message.source as { readonly kind?: unknown; readonly rpcId?: unknown }
  if (typeof source.rpcId !== 'string') return undefined
  if (source.kind === 'retry') return { rpcId: source.rpcId, kind: 'retry' }
  if (source.kind === 'user') return { rpcId: source.rpcId, kind: 'other' }
  return undefined
}

function recordReceipts(receipts: Map<string, ReceiptKind>, messages: readonly UserMessage[]): void {
  for (const message of messages) {
    const receipt = receiptOfMessage(message)
    if (receipt === undefined) continue
    if (receipt.kind === 'retry' || !receipts.has(receipt.rpcId)) receipts.set(receipt.rpcId, receipt.kind)
  }
}

/**
 * Create the Connection RPC handler for `/dsh-icon`.
 * @param deps - Host context, registered projection handle, and native message factory.
 * @returns handler accepting only owner `continueInterrupted` calls.
 */
export function createContinuationHandler(deps: ContinuationHandlerDeps): ConnectionRpcHandler {
  const { ctx, projection } = deps
  const lanes = new Map<SessionId, Promise<void>>()
  const receiptCache = new WeakMap<Session, ReceiptCache>()

  function archived(sessionId: SessionId): boolean {
    try {
      const registry = ctx.workspaceRegistry as { readonly archivedSessionIds?: readonly SessionId[] } | undefined
      return registry?.archivedSessionIds?.includes(sessionId) === true
    } catch {
      // Fail closed when archive state cannot be read: never continue an unverifiable Session.
      return true
    }
  }

  function sessions(): SessionStore {
    // The client-side ambient declaration narrows `ctx.sessions`; the Host service is SessionStore.
    return (ctx as unknown as { readonly sessions: SessionStore }).sessions
  }

  function isEligibleLiveAgent(agent: Agent, sessionId: SessionId): boolean {
    const session = agent.session
    if (agent.id !== sessionId || session.id !== sessionId || session.header.id !== sessionId) return false
    // Only ordinary top-level Sessions: subagent children belong to subagent routing.
    if (session.header.origin === 'subagent') return false
    // A detached or disposed Session is treated as deleted.
    if (ctx.agents.get(sessionId) !== agent) return false
    if (sessions().get(sessionId) !== session) return false
    // Re-check the archive set inside maintenance to catch a concurrent archive.
    return !archived(sessionId)
  }

  function receiptKindOf(agent: Agent, requestId: string): ReceiptKind | undefined {
    const session = agent.session
    let cache = receiptCache.get(session)
    if (cache === undefined) {
      cache = { offset: 0 as SessionLogOffset, receipts: new Map() }
      receiptCache.set(session, cache)
    }
    if (cache.offset !== session.seq && typeof session.snapshotEvents === 'function') {
      for (const event of session.snapshotEvents(cache.offset)) {
        // A copied fork prefix is not a receipt minted by this Session.
        if (event.seq < session.inheritedEventCount) continue
        if (event.type === 'user/message') recordReceipts(cache.receipts, [event.data])
        else if (event.type === 'agent/inbox/spliced') recordReceipts(cache.receipts, event.data.inserted)
      }
      cache.offset = session.seq
    }
    const logged = cache.receipts.get(requestId)
    let queued: ReceiptKind | undefined
    for (const message of [...agent.inbox.nextTurn, ...agent.inbox.nextStep]) {
      const receipt = receiptOfMessage(message)
      if (receipt?.rpcId !== requestId) continue
      if (receipt.kind === 'retry') return 'retry'
      queued ??= receipt.kind
    }
    return logged === 'retry' ? 'retry' : queued ?? logged
  }

  function hasPendingInput(agent: Agent): boolean {
    return agent.inbox.nextTurn.length > 0
      || agent.inbox.nextStep.some(message => message.source.kind === 'user' || message.source.kind === 'retry')
  }

  /** Whether another in-flight continuation already owns a pending retry slot. */
  function hasCompetingContinuation(agent: Agent, requestId: string): boolean {
    for (const message of [...agent.inbox.nextTurn, ...agent.inbox.nextStep]) {
      const receipt = receiptOfMessage(message)
      if (receipt?.kind === 'retry' && receipt.rpcId !== requestId) return true
    }
    return false
  }

  function acceptWhileIdle(agent: Agent, request: ContinueInterruptedRequest, principal: Principal | undefined): boolean {
    // Everything in this callback is synchronous. `runMaintenance` has claimed
    // the Agent's idle phase, so no turn, maintenance task, or competing
    // continuation can interleave between these checks and `followup`.
    if (!isEligibleLiveAgent(agent, request.sessionId as SessionId)) return false
    const receipt = receiptKindOf(agent, request.requestId)
    // Idempotent replay of the same accepted continuation.
    if (receipt === 'retry') return true
    // The requestId was already used by a different (non-retry) prompt.
    if (receipt === 'other') return false
    // Stale or no longer interrupted: the projected ending must still match.
    const state = projection.stateOf(agent.session)
    if (!state.admitted || state.ending === null || state.ending !== request.endingSeq) return false
    // Another continuation's retry token still owns the inbox: reject the
    // competing request until the driver claims it.
    if (hasCompetingContinuation(agent, request.requestId)) return false
    const retry = deps.createUserMessage({
      content: [],
      source: buildRetrySource(request.requestId, principal),
    })
    if (hasPendingInput(agent)) {
      // Pending work already owns the next turn. Steering the empty retry
      // latches a wake inside maintenance and joins the same claimed batch as
      // the pending input; a follow-up would queue an extra empty turn behind
      // pending next-turn messages.
      agent.steer(retry)
    } else {
      agent.followup(retry)
    }
    return true
  }

  async function continueInterrupted(
    request: ContinueInterruptedRequest,
    principal: Principal | undefined,
    signal: AbortSignal,
  ): Promise<boolean> {
    const sessionId = request.sessionId as SessionId
    // Avoid loading an archived Session's Agent just to reject it.
    if (archived(sessionId)) return false
    let resolved: Awaited<ReturnType<Context['sessionController']['resolveAgent']>>
    try {
      // Deduplicates resumes and restores an Agent left unloaded by a Host restart.
      resolved = await ctx.sessionController.resolveAgent(sessionId)
    } catch {
      return false
    }
    if (signal.aborted || 'error' in resolved) return false
    const agent = resolved.agent
    if (!isEligibleLiveAgent(agent, sessionId)) return false
    try {
      return await agent.runMaintenance(async () => acceptWhileIdle(agent, request, principal))
    } catch {
      // Active turn, competing maintenance, disposal, or followup failure.
      return false
    }
  }

  function serialize<T>(sessionId: SessionId, task: () => Promise<T>): Promise<T> {
    const previous = lanes.get(sessionId) ?? Promise.resolve()
    const run = previous.then(task)
    const settled = run.then(() => undefined, () => undefined)
    lanes.set(sessionId, settled)
    void settled.then(() => {
      if (lanes.get(sessionId) === settled) lanes.delete(sessionId)
    })
    return run
  }

  return async (endpoint, payload, signal, peer) => {
    if (!isOwner(peer)) {
      return failure('dsh-icon/forbidden', 'dsh-icon requests require owner access.')
    }
    if (endpoint !== CONTINUATION_METHOD) {
      return failure('gateway/bad-request', `unknown dsh-icon method ${JSON.stringify(endpoint)}`)
    }
    const request = parseContinueInterruptedRequest(payload)
    if (request === undefined) {
      return failure(
        'gateway/bad-request',
        'continueInterrupted expects exactly { sessionId, requestId, endingSeq } with non-empty string ids and a non-negative integer endingSeq.',
      )
    }
    if (signal.aborted) {
      return failure('gateway/cancelled', 'continueInterrupted was cancelled.')
    }
    const principal = principalOfPeer(peer)
    try {
      const accepted = await serialize(
        request.sessionId as SessionId,
        () => continueInterrupted(request, principal, signal),
      )
      return { ok: true, value: { accepted } }
    } catch {
      return { ok: true, value: { accepted: false } }
    }
  }
}
