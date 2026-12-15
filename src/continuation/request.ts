/** Wire contract and strict payload validation for the dsh-icon continuation RPC. */

/** Authenticated Connection RPC channel owned by this plugin. */
export const CONTINUATION_CHANNEL = '/dsh-icon'
/** Endpoint continuing an interrupted turn. */
export const CONTINUATION_METHOD = 'continueInterrupted'

/** Strictly validated `continueInterrupted` payload. */
export interface ContinueInterruptedRequest {
  readonly sessionId: string
  readonly requestId: string
  readonly endingSeq: number
}

const REQUEST_KEYS = ['sessionId', 'requestId', 'endingSeq'] as const

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Validate exactly `{ sessionId, requestId, endingSeq }`: a plain object with
 * no unknown or missing fields, non-empty string ids, and a non-negative safe
 * integer ending seq.
 * @param payload - decoded Connection RPC payload, untrusted.
 * @returns the validated request, or undefined when the payload is malformed.
 */
export function parseContinueInterruptedRequest(payload: unknown): ContinueInterruptedRequest | undefined {
  if (!isRecord(payload)) return undefined
  const keys = Object.keys(payload)
  if (keys.length !== REQUEST_KEYS.length || !REQUEST_KEYS.every(key => Object.hasOwn(payload, key))) {
    return undefined
  }
  const { sessionId, requestId, endingSeq } = payload
  if (typeof sessionId !== 'string' || sessionId.length === 0) return undefined
  if (typeof requestId !== 'string' || requestId.length === 0) return undefined
  if (typeof endingSeq !== 'number' || !Number.isSafeInteger(endingSeq) || endingSeq < 0) return undefined
  return { sessionId, requestId, endingSeq }
}
