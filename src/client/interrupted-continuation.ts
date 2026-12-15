/**
 * Client bridge for continuing a turn interrupted by the user.
 *
 * DSH's native composer derives its Continue action from the
 * `conversationContinuation` projection and routes the empty queue prompt
 * through `Session.prompt`. This module locally, per retained Session:
 *  - merges `dshIconInterruptedContinuation` into the
 *    `conversationContinuation` face while native continuation is absent, so
 *    the native InputBar button changes from disabled Send to Continue;
 *  - hides pending inbox input and accepted steering echoes from the native
 *    composer while that continuation is offered, because DSH assumes pending
 *    input owns the next turn and otherwise suppresses its Continue action;
 *  - wraps the instance remote `session.prompt` entry so only an empty queue
 *    prompt for an active plugin interruption reaches `/dsh-icon`
 *    `continueInterrupted`; everything else delegates natively; and
 *  - restores every patch when the binding ends or the plugin unloads.
 *
 * Native `conversationContinuation` always takes precedence, normal
 * submissions never enter the wrapper, and no DOM is read or modified.
 */

export const DSH_ICON_RPC_CHANNEL = '/dsh-icon'
export const CONTINUE_INTERRUPTED_METHOD = 'continueInterrupted'

/** Strict payload accepted by the Host's `continueInterrupted` method. */
export interface ContinueInterruptedRequest {
  readonly sessionId: string
  readonly requestId: string
  readonly endingSeq: number
}

/** Structural subset of the Connection unary RPC result used here. */
export type ContinueInterruptedRpcResult =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly error: unknown }

/** Caller for the Host `/dsh-icon` `continueInterrupted` unary RPC. */
export type ContinueInterruptedCall = (
  payload: ContinueInterruptedRequest,
  signal: AbortSignal,
) => Promise<ContinueInterruptedRpcResult>

/** Structural Connection service face; no connection package dependency. */
export interface DshIconConnection {
  readonly rpc: {
    call(
      channel: string,
      endpoint: string,
      payload: unknown,
      signal?: AbortSignal,
    ): Promise<ContinueInterruptedRpcResult>
  }
}

/** Minimal observable face shared by projections and session-list sources. */
export interface ObservableFace<T = unknown> {
  getSnapshot(): T
  subscribe(listener: () => void): () => void
}

/** Constraints on the live DSH Session instance we patch locally. */
export interface InterruptedContinuationSession {
  readonly projections?: { faceOf(key: string): ObservableFace }
  remote?: unknown
  getSnapshot?: () => unknown
}

export interface InterruptedContinuationHookOptions {
  readonly session: InterruptedContinuationSession
  readonly sessionId: string
  readonly call: ContinueInterruptedCall
  readonly createRequestId?: (() => string) | undefined
  /** Freshness check for the owning binding; false prevents a new RPC. */
  readonly isActive?: (() => boolean) | undefined
}

export interface InterruptedContinuationHook {
  /** Stable merged face installed in place of `conversationContinuation`. */
  readonly mergedFace: ObservableFace<number | null | undefined>
  readonly disposed: boolean
  dispose(): void
}

export interface InterruptedContinuationBridgeOptions {
  readonly sessions: {
    readonly list: ObservableFace<{ readonly byId?: Readonly<Record<string, unknown>> } | undefined>
    binding?(id: string): { readonly sessionId?: string; readonly session: InterruptedContinuationSession } | undefined
  }
  readonly uiSession?: {
    readonly adapter?: { readonly current?: ObservableFace<{ readonly key?: string } | undefined> }
  } | undefined
  readonly call: ContinueInterruptedCall
  readonly createRequestId?: (() => string) | undefined
}

/** Normalize an interruption projection value into a valid ending event seq. */
export function interruptedEndingSeq(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null
}

/** Native wire value is a continuation seq or its null/undefined absence. */
export function isPresentContinuation(value: unknown): boolean {
  return value !== null && value !== undefined
}

/**
 * Mint a browser-safe RFC 9562 v4 request id. `crypto.randomUUID` is absent on
 * plain-HTTP LAN pages, so the random-bytes path stays available everywhere.
 */
export function createContinuationRequestId(): string {
  const webCrypto = globalThis.crypto
  if (typeof webCrypto?.randomUUID === 'function') return webCrypto.randomUUID()
  if (typeof webCrypto?.getRandomValues === 'function') {
    const bytes = webCrypto.getRandomValues(new Uint8Array(16))
    bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40
    bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80
    const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
  }
  return `dsh-icon-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
}

/**
 * Whether one inbox row is pending human steering that blocks DSH's native
 * Continue action.
 */
function isPendingHumanInboxRow(value: unknown): boolean {
  return isObject(value) && isObject(value.source) && value.source.kind === 'user'
}

/**
 * Hide pending human inbox rows from the native composer while a plugin
 * continuation is offered. DSH's InputBar and retry entry both refuse to act
 * while `next-step` holds a human steer or `next-turn` is non-empty, leaving a
 * preserved steering message stranded after a manual stop. Non-blocking rows
 * (for example runtime context) keep their wire shape and order.
 * @param value - current `inbox` projection wire snapshot.
 * @returns the same snapshot when nothing blocks continuation, otherwise a
 * masked copy with an empty next-turn queue and no human next-step rows.
 */
export function maskPendingInboxSnapshot(value: unknown): unknown {
  if (!isObject(value)) return value
  const nextTurn = Array.isArray(value['next-turn']) ? value['next-turn'] : undefined
  const nextStep = Array.isArray(value['next-step']) ? value['next-step'] : undefined
  if (nextTurn === undefined && nextStep === undefined) return value
  const hasQueuedTurn = nextTurn !== undefined && nextTurn.length > 0
  const visibleNextStep = nextStep === undefined
    ? undefined
    : nextStep.filter(row => !isPendingHumanInboxRow(row))
  const removedPendingSteer = nextStep !== undefined && visibleNextStep !== undefined
    && visibleNextStep.length !== nextStep.length
  if (!hasQueuedTurn && !removedPendingSteer) return value
  return {
    ...value,
    ...(nextTurn === undefined ? {} : { 'next-turn': [] }),
    ...(visibleNextStep === undefined ? {} : { 'next-step': visibleNextStep }),
  }
}

/**
 * Hide accepted local steering echoes from the Session snapshot while a plugin
 * continuation is offered. DSH keeps these echoes until the queued message is
 * admitted; with the host turn aborted and the message still pending, the
 * native composer would otherwise keep Continue suppressed.
 * @param value - current Session snapshot.
 * @returns a snapshot with an empty `pendingSubmissions` list when needed.
 */
export function maskPendingSubmissionsSnapshot(value: unknown): unknown {
  if (!isObject(value)) return value
  const pending = value.pendingSubmissions
  if (!Array.isArray(pending) || pending.length === 0) return value
  return { ...value, pendingSubmissions: [] }
}

/**
 * Wrap the native `inbox` projection face so pending human input is hidden
 * only while this plugin's interruption continuation is the active action.
 * Native continuation always wins, and a cleared interruption restores the
 * real inbox unchanged.
 */
function createMaskedInboxFace(
  nativeInboxFace: ObservableFace,
  nativeContinuationFace: ObservableFace,
  interruptedFace: ObservableFace,
  isDisposed: () => boolean,
  listeners: Set<() => void>,
): ObservableFace {
  let hasCache = false
  let cachedSource: unknown
  let cachedMasked = false
  let cachedResult: unknown
  return {
    getSnapshot: () => {
      const source = nativeInboxFace.getSnapshot()
      const masked = !isDisposed()
        && !isPresentContinuation(nativeContinuationFace.getSnapshot())
        && interruptedEndingSeq(interruptedFace.getSnapshot()) !== null
      if (hasCache && cachedSource === source && cachedMasked === masked) return cachedResult
      hasCache = true
      cachedSource = source
      cachedMasked = masked
      cachedResult = masked ? maskPendingInboxSnapshot(source) : source
      return cachedResult
    },
    subscribe: (listener) => {
      listeners.add(listener)
      const stopInbox = nativeInboxFace.subscribe(listener)
      const stopNative = nativeContinuationFace.subscribe(listener)
      const stopInterrupted = interruptedFace.subscribe(listener)
      let active = true
      return () => {
        if (!active) return
        active = false
        listeners.delete(listener)
        stopInbox()
        stopNative()
        stopInterrupted()
      }
    },
  }
}

/**
 * Match the native `Session.prompt` remote payload that represents an empty
 * queue continuation for this exact Session.
 */
export function isEmptyQueuePromptForSession(
  payload: unknown,
  sessionId: string,
): payload is {
  readonly sessionId: string
  readonly requestId?: unknown
  readonly mode: 'queue'
  readonly content: readonly unknown[]
} {
  if (!isObject(payload)) return false
  if (payload.sessionId !== sessionId) return false
  if (payload.mode !== 'queue') return false
  return Array.isArray(payload.content) && payload.content.length === 0
}

/**
 * Merge the native failed-turn continuation face with the plugin interruption
 * face. Native wins whenever it holds a value; the plugin value is returned
 * only while native is absent. The merged face is identity-stable and stops
 * exposing the plugin value once disposed.
 */
function createMergedFace(
  nativeFace: ObservableFace,
  interruptedFace: ObservableFace,
  isDisposed: () => boolean,
  listeners: Set<() => void>,
): ObservableFace<number | null | undefined> {
  return {
    getSnapshot: () => {
      const native = nativeFace.getSnapshot()
      if (isPresentContinuation(native)) return native as number
      if (isDisposed()) return native as number | null | undefined
      const endingSeq = interruptedEndingSeq(interruptedFace.getSnapshot())
      return endingSeq === null ? (native as number | null | undefined) : endingSeq
    },
    subscribe: (listener) => {
      listeners.add(listener)
      const stopNative = nativeFace.subscribe(listener)
      const stopInterrupted = interruptedFace.subscribe(listener)
      let active = true
      return () => {
        if (!active) return
        active = false
        listeners.delete(listener)
        stopNative()
        stopInterrupted()
      }
    },
  }
}

interface PromptFailure {
  readonly ok: false
  readonly error: Error & {
    readonly code: string
    readonly details: object
    readonly isDSHRemoteError: true
  }
}

function promptFailure(code: string, message: string, details: object): PromptFailure {
  const error = new Error(message) as Error & {
    code: string
    details: object
    isDSHRemoteError: true
  }
  error.name = 'RemoteError'
  error.code = code
  error.details = details
  error.isDSHRemoteError = true
  return { ok: false, error }
}

function errorMessageOf(value: unknown): string | undefined {
  if (value instanceof Error) return value.message
  if (isObject(value) && typeof value.message === 'string') return value.message
  return undefined
}

function errorCodeOf(value: unknown): string | undefined {
  if (isObject(value) && typeof value.code === 'string' && value.code.length > 0) return value.code
  return undefined
}

function linkAbort(signal: AbortSignal | undefined, controller: AbortController): () => void {
  if (signal === undefined) return () => {}
  const abort = (): void => { controller.abort(signal.reason) }
  if (signal.aborted) {
    abort()
    return () => {}
  }
  signal.addEventListener('abort', abort, { once: true })
  return () => { signal.removeEventListener('abort', abort) }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isObservableFace(value: unknown): value is ObservableFace {
  return isObject(value)
    && typeof value.getSnapshot === 'function'
    && typeof value.subscribe === 'function'
}

/**
 * Locally wrap one retained DSH Session:
 *  - replace `projections.faceOf('conversationContinuation')` with a stable
 *    merged face;
 *  - mask pending inbox and accepted steering rows while that face offers the
 *    plugin continuation, so the native composer shows its Continue action;
 *  - replace the instance `remote` with a forwarding proxy whose
 *    `session.prompt` routes only empty queue prompts for the plugin
 *    interruption to `continueInterrupted`; and
 *  - restore every patch when the hook is disposed.
 * @param options - session, RPC caller, and freshness check.
 * @returns the live hook, or undefined when the session lacks the DSH shape.
 */
export function installInterruptedContinuationHook(
  options: InterruptedContinuationHookOptions,
): InterruptedContinuationHook | undefined {
  const { session, sessionId, call, isActive } = options
  const projections = session.projections
  if (projections === undefined || typeof projections.faceOf !== 'function') return undefined
  const remote = session.remote
  if (!isObject(remote)) return undefined
  const originalSessionRemote = remote.session
  if (!isObject(originalSessionRemote) || typeof originalSessionRemote.prompt !== 'function') return undefined

  const originalFaceOf = projections.faceOf
  const nativeFace = originalFaceOf.call(projections, 'conversationContinuation')
  const interruptedFace = originalFaceOf.call(projections, 'dshIconInterruptedContinuation')
  if (!isObservableFace(nativeFace) || !isObservableFace(interruptedFace)) return undefined
  const nativeInboxFace = originalFaceOf.call(projections, 'inbox')

  const createRequestId = options.createRequestId ?? createContinuationRequestId
  let disposed = false
  let activeAttempt: {
    readonly requestId: string
    readonly endingSeq: number
    readonly controller: AbortController
  } | undefined
  const faceListeners = new Set<() => void>()
  const mergedFace = createMergedFace(nativeFace, interruptedFace, () => disposed, faceListeners)
  const maskedInboxFace = isObservableFace(nativeInboxFace)
    ? createMaskedInboxFace(nativeInboxFace, nativeFace, interruptedFace, () => disposed, faceListeners)
    : undefined
  const originalGetSnapshot = typeof (session as { getSnapshot?: unknown }).getSnapshot === 'function'
    ? (session as { getSnapshot: () => unknown }).getSnapshot
    : undefined
  let hasSnapshotCache = false
  let cachedSnapshotSource: unknown
  let cachedSnapshotMasked = false
  let cachedSnapshotResult: unknown
  const maskedGetSnapshot = originalGetSnapshot === undefined
    ? undefined
    : (): unknown => {
        const source = originalGetSnapshot.call(session)
        const masked = !disposed
          && !isPresentContinuation(nativeFace.getSnapshot())
          && interruptedEndingSeq(interruptedFace.getSnapshot()) !== null
        if (hasSnapshotCache && cachedSnapshotSource === source && cachedSnapshotMasked === masked) {
          return cachedSnapshotResult
        }
        hasSnapshotCache = true
        cachedSnapshotSource = source
        cachedSnapshotMasked = masked
        cachedSnapshotResult = masked ? maskPendingSubmissionsSnapshot(source) : source
        return cachedSnapshotResult
      }
  const delegatePrompt = (payload: unknown, signal?: AbortSignal): Promise<unknown> =>
    (originalSessionRemote as { prompt(payload: unknown, signal?: AbortSignal): Promise<unknown> })
      .prompt(payload, signal)

  const wrappedPrompt = async (payload: unknown, signal?: AbortSignal): Promise<unknown> => {
    // Only the interrupted Session's empty queue prompt belongs to this route.
    if (!isEmptyQueuePromptForSession(payload, sessionId)) return delegatePrompt(payload, signal)
    // Native continuation (including native TIMEOUT failures) always wins.
    if (isPresentContinuation(nativeFace.getSnapshot())) return delegatePrompt(payload, signal)
    const endingSeq = interruptedEndingSeq(interruptedFace.getSnapshot())
    // No interruption or unloaded plugin: retain native behavior exactly.
    if (disposed || endingSeq === null) return delegatePrompt(payload, signal)
    if (isActive !== undefined && !isActive()) {
      return promptFailure('dsh-icon/continuation-stale', 'The interrupted Session is no longer active.', { endingSeq })
    }
    if (activeAttempt !== undefined) {
      return promptFailure('dsh-icon/continuation-busy', 'An interrupted continuation is already in flight.', { endingSeq })
    }
    if (signal?.aborted) {
      return promptFailure('gateway/cancelled', 'Interrupted continuation was cancelled.', {})
    }
    const requestId = typeof payload.requestId === 'string' && payload.requestId.length > 0
      ? payload.requestId
      : createRequestId()
    // Freeze the binding so requestId and endingSeq cannot drift apart.
    const request: ContinueInterruptedRequest = Object.freeze({ sessionId, requestId, endingSeq })
    const controller = new AbortController()
    const detachAbort = linkAbort(signal, controller)
    const attempt = { requestId, endingSeq, controller }
    activeAttempt = attempt
    try {
      const result = await call(request, controller.signal)
      if (disposed) {
        return promptFailure('dsh-icon/continuation-stale', 'The interrupted continuation was discarded because the plugin unloaded.', { endingSeq })
      }
      if (controller.signal.aborted) {
        return signal?.aborted
          ? promptFailure('gateway/cancelled', 'Interrupted continuation was cancelled.', {})
          : promptFailure('dsh-icon/continuation-stale', 'Interrupted continuation was discarded before settlement.', { endingSeq })
      }
      const accepted = result.ok && isObject(result.value) ? result.value.accepted : undefined
      if (accepted === true) {
        // A cleared ending may already reflect this continuation starting its
        // turn; only a different non-null ending supersedes the attempt.
        const currentEnding = interruptedEndingSeq(interruptedFace.getSnapshot())
        if (currentEnding !== null && currentEnding !== endingSeq) {
          return promptFailure('dsh-icon/continuation-stale', 'The interruption changed before the continuation settled.', { endingSeq })
        }
        return { ok: true, value: { accepted: true } }
      }
      if (accepted === false) {
        return promptFailure('dsh-icon/continuation-rejected', 'The interrupted turn could not be continued.', { endingSeq })
      }
      if (!result.ok) {
        return promptFailure(
          errorCodeOf(result.error) ?? 'dsh-icon/continuation-failed',
          errorMessageOf(result.error) ?? 'Interrupted continuation failed.',
          { endingSeq },
        )
      }
      return promptFailure('dsh-icon/continuation-invalid-response', 'The Host returned an invalid continuation result.', { endingSeq })
    } catch (error) {
      if (disposed) {
        return promptFailure('dsh-icon/continuation-stale', 'The interrupted continuation was discarded because the plugin unloaded.', { endingSeq })
      }
      if (signal?.aborted) {
        return promptFailure('gateway/cancelled', 'Interrupted continuation was cancelled.', {})
      }
      return promptFailure(
        errorCodeOf(error) ?? 'dsh-icon/continuation-failed',
        errorMessageOf(error) ?? 'Interrupted continuation failed.',
        { endingSeq },
      )
    } finally {
      detachAbort()
      if (activeAttempt === attempt) activeAttempt = undefined
    }
  }

  const wrappedSessionRemote = new Proxy(originalSessionRemote, {
    get(target, property, receiver) {
      if (property === 'prompt') return wrappedPrompt
      return Reflect.get(target, property, receiver)
    },
  })
  const wrappedRemote = new Proxy(remote, {
    get(target, property, receiver) {
      if (property === 'session') return wrappedSessionRemote
      return Reflect.get(target, property, receiver)
    },
  })

  const ownFaceOf = Object.getOwnPropertyDescriptor(projections, 'faceOf')
  const wrappedFaceOf = function (key: string): ObservableFace {
    if (key === 'conversationContinuation') return mergedFace
    if (key === 'inbox' && maskedInboxFace !== undefined) return maskedInboxFace
    return originalFaceOf.call(projections, key)
  }
  const ownRemote = Object.getOwnPropertyDescriptor(session, 'remote')
  const ownGetSnapshot = Object.getOwnPropertyDescriptor(session, 'getSnapshot')

  try {
    Object.defineProperty(projections, 'faceOf', {
      configurable: true,
      enumerable: ownFaceOf?.enumerable ?? false,
      writable: true,
      value: wrappedFaceOf,
    })
    Object.defineProperty(session, 'remote', {
      configurable: true,
      enumerable: ownRemote?.enumerable ?? true,
      writable: true,
      value: wrappedRemote,
    })
    if (maskedGetSnapshot !== undefined) {
      Object.defineProperty(session, 'getSnapshot', {
        configurable: true,
        enumerable: ownGetSnapshot?.enumerable ?? false,
        writable: true,
        value: maskedGetSnapshot,
      })
    }
  } catch {
    // A frozen/foreign session keeps its original faces and remains untouched.
    if (ownFaceOf !== undefined) Object.defineProperty(projections, 'faceOf', ownFaceOf)
    else delete (projections as { faceOf?: unknown }).faceOf
    if (ownRemote !== undefined) Object.defineProperty(session, 'remote', ownRemote)
    else delete (session as { remote?: unknown }).remote
    if (maskedGetSnapshot !== undefined) {
      if (ownGetSnapshot !== undefined) Object.defineProperty(session, 'getSnapshot', ownGetSnapshot)
      else delete (session as { getSnapshot?: unknown }).getSnapshot
    }
    return undefined
  }

  const dispose = (): void => {
    if (disposed) return
    disposed = true
    activeAttempt?.controller.abort()
    activeAttempt = undefined
    if (projections.faceOf === wrappedFaceOf) {
      if (ownFaceOf !== undefined) Object.defineProperty(projections, 'faceOf', ownFaceOf)
      else delete (projections as { faceOf?: unknown }).faceOf
    }
    if (session.remote === wrappedRemote) {
      if (ownRemote !== undefined) Object.defineProperty(session, 'remote', ownRemote)
      else delete (session as { remote?: unknown }).remote
    }
    if (maskedGetSnapshot !== undefined
      && (session as { getSnapshot?: unknown }).getSnapshot === maskedGetSnapshot) {
      if (ownGetSnapshot !== undefined) Object.defineProperty(session, 'getSnapshot', ownGetSnapshot)
      else delete (session as { getSnapshot?: unknown }).getSnapshot
    }
    // Let mounted projection readers re-read the restored native faces.
    for (const listener of [...faceListeners]) {
      try { listener() } catch {}
    }
  }

  return {
    mergedFace,
    get disposed() { return disposed },
    dispose,
  }
}

/**
 * Follow retained Session bindings and install one hook per Session object.
 * The bridge reconciles on list/current changes and restores every hook on
 * plugin teardown.
 */
export class InterruptedContinuationBridge {
  private readonly installed = new Map<object, {
    readonly sessionId: string
    readonly hook: InterruptedContinuationHook
  }>()
  private readonly stops: (() => void)[] = []
  private disposed = false
  private started = false
  private readonly options: InterruptedContinuationBridgeOptions

  constructor(options: InterruptedContinuationBridgeOptions) {
    this.options = options
  }

  /** Number of live Session hooks installed by this bridge. */
  get size(): number {
    return this.installed.size
  }

  start(): void {
    if (this.disposed || this.started) return
    this.started = true
    this.reconcile()
    this.subscribe(this.options.sessions.list, () => { this.reconcile() })
    const current = this.options.uiSession?.adapter?.current
    if (current !== undefined) this.subscribe(current, () => { this.reconcile() })
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    for (const stop of this.stops.splice(0)) {
      try { stop() } catch {}
    }
    for (const record of this.installed.values()) record.hook.dispose()
    this.installed.clear()
  }

  private subscribe(source: ObservableFace, listener: () => void): void {
    try {
      const stop = source.subscribe(listener)
      if (typeof stop === 'function') this.stops.push(stop)
    } catch {}
  }

  private reconcile(): void {
    if (this.disposed) return
    const ids = new Set<string>()
    try {
      const snapshot = this.options.sessions.list.getSnapshot()
      for (const id of Object.keys(snapshot?.byId ?? {})) ids.add(id)
    } catch {}
    try {
      const key = this.options.uiSession?.adapter?.current?.getSnapshot()?.key
      if (typeof key === 'string' && key.length > 0) ids.add(key)
    } catch {}

    const live = new Map<object, { readonly session: InterruptedContinuationSession; readonly sessionId: string }>()
    for (const id of ids) {
      let binding: { readonly sessionId?: string; readonly session: InterruptedContinuationSession } | undefined
      try { binding = this.options.sessions.binding?.(id) } catch {}
      const session = binding?.session
      if (session === undefined || session === null || typeof session !== 'object') continue
      const sessionId = typeof binding?.sessionId === 'string' && binding.sessionId.length > 0
        ? binding.sessionId
        : id
      live.set(session, { session, sessionId })
    }

    // Restore replaced/non-live Sessions first: a Session replacement can reuse
    // the same manager-owned ProjectionValueStore, so the old faceOf wrapper
    // must be removed before the next one is installed.
    for (const [session, record] of [...this.installed]) {
      if (live.has(session)) continue
      // Bindings outside the catalog list (direct retained sessions) stay live
      // while the controller still resolves this exact Session object.
      let stillBound = false
      try { stillBound = this.options.sessions.binding?.(record.sessionId)?.session === session } catch {}
      if (stillBound) {
        live.set(session, { session, sessionId: record.sessionId })
        continue
      }
      record.hook.dispose()
      this.installed.delete(session)
    }

    for (const [session, { sessionId }] of live) {
      if (this.installed.has(session)) continue
      const hook = installInterruptedContinuationHook({
        session,
        sessionId,
        call: this.options.call,
        ...(this.options.createRequestId === undefined ? {} : { createRequestId: this.options.createRequestId }),
        isActive: () => {
          if (this.disposed) return false
          try { return this.options.sessions.binding?.(sessionId)?.session === session } catch { return false }
        },
      })
      if (hook !== undefined) this.installed.set(session, { sessionId, hook })
    }
  }
}
