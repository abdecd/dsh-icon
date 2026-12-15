/**
 * Host-only Session projection that identifies the latest interrupted turn
 * with admitted user work, and exposes the interrupted turn-end seq on the wire.
 */

import type {} from '@deepseek-ai/dsh-api-session-controller'
import type { SessionEvent, UserMessage } from '@deepseek-ai/dsh-session'
import type { ProjectionDefinition } from '@deepseek-ai/dsh-session-projection'

/** Projection key owned by this plugin. */
export const INTERRUPTED_CONTINUATION_KEY = 'dshIconInterruptedContinuation' as const

declare module '@deepseek-ai/dsh-session-projection/types' {
  interface SessionProjectionMap {
    /**
     * Seq of the latest `turn/end` that left the turn interrupted/aborted after
     * admitted user work in that turn, or null when no such turn is latest.
     */
    dshIconInterruptedContinuation: number | null
  }
}

/** Host-side projection state; `ending` is the wire value. */
export interface InterruptedContinuationState {
  /** Whether the current turn admitted human work (ordinary prompt or empty retry). */
  readonly admitted: boolean
  /** `turn/end` seq when the latest turn is interrupted with admitted work, else null. */
  readonly ending: number | null
}

const EMPTY: InterruptedContinuationState = Object.freeze({ admitted: false, ending: null })

function isNonNegativeSafeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

/**
 * Whether a surface-appended user message represents admitted human work.
 * Mirrors the native `conversationContinuation` fold: an ordinary user message
 * needs non-empty content, while an empty `retry` message is itself admitted.
 */
function isAdmittedUserWork(message: UserMessage): boolean {
  const source = message.source
  return (source.kind === 'user' && message.content.length > 0)
    || (source.kind === 'retry' && message.content.length === 0)
}

/**
 * Whether a turn settlement is an interruption that may be continued.
 * Only `aborted` and `interrupted` qualify; `max-tokens` and every other
 * settlement (completed, error, blocked, forked, plugin-defined) do not.
 */
function isInterruptedEnd(reason: SessionEvent<'turn/end'>['data']['reason']): boolean {
  return reason.kind === 'aborted' || reason.kind === 'interrupted'
}

function parseState(value: unknown): InterruptedContinuationState {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('dshIconInterruptedContinuation state must be an object')
  }
  const record = value as Record<string, unknown>
  const keys = Object.keys(record)
  if (keys.length !== 2 || !Object.hasOwn(record, 'admitted') || !Object.hasOwn(record, 'ending')) {
    throw new Error('dshIconInterruptedContinuation state must contain exactly admitted and ending')
  }
  if (typeof record.admitted !== 'boolean') {
    throw new Error('dshIconInterruptedContinuation.admitted must be a boolean')
  }
  if (record.ending !== null && !isNonNegativeSafeInteger(record.ending)) {
    throw new Error('dshIconInterruptedContinuation.ending must be a non-negative safe integer or null')
  }
  if (record.ending !== null && !record.admitted) {
    throw new Error('dshIconInterruptedContinuation cannot hold an ending without admitted work')
  }
  return { admitted: record.admitted, ending: record.ending }
}

function parseWire(value: unknown): number | null {
  if (value === null || isNonNegativeSafeInteger(value)) return value
  throw new Error('dshIconInterruptedContinuation wire value must be a non-negative safe integer or null')
}

type Definition = ProjectionDefinition<'dshIconInterruptedContinuation', InterruptedContinuationState>
type ViewSchema = NonNullable<Definition['wire']>['viewSchema']

/**
 * Independent projection over the complete Session log.
 *
 * `turn/start` resets the turn; the first surface-appended admitted user work
 * marks the turn; a qualifying `turn/end` records its own seq only when that
 * work exists. A later non-interrupted settlement clears it.
 */
export const interruptedContinuationProjection = {
  key: INTERRUPTED_CONTINUATION_KEY,
  stateVersion: 1,
  stateSchema: { parse: parseState } as unknown as Definition['stateSchema'],
  init: (): InterruptedContinuationState => EMPTY,
  apply: (state: InterruptedContinuationState, event: SessionEvent): InterruptedContinuationState => {
    switch (event.type) {
      case 'turn/start':
        return state === EMPTY ? state : EMPTY
      case 'user/message':
        if (state.admitted || event.surfaceOp !== 'append' || !isAdmittedUserWork(event.data)) return state
        return { admitted: true, ending: null }
      case 'turn/end':
        if (isInterruptedEnd(event.data.reason) && state.admitted) {
          return state.ending === event.seq ? state : { admitted: true, ending: event.seq }
        }
        return state === EMPTY ? state : EMPTY
      default:
        return state
    }
  },
  wire: {
    viewSchema: { parse: parseWire } as unknown as ViewSchema,
    view: (state: InterruptedContinuationState): number | null => state.ending,
  },
} satisfies Definition
