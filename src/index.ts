import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-session-controller'
import type {} from '@deepseek-ai/dsh-client-connection'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-workspace'
import { createContinuationHandler } from './continuation/continuation.ts'
import { interruptedContinuationProjection } from './continuation/projection.ts'
import { CONTINUATION_CHANNEL } from './continuation/request.ts'

export const name = 'dsh-icon'
export const inject = [
  'agents',
  'sessions',
  'sessionController',
  'sessionProjections',
  'workspaceRegistry',
]

/**
 * Install the host-side interrupted-turn continuation: register the projection
 * and expose the owner-only `/dsh-icon` Connection RPC channel.
 * @param ctx - Host plugin context.
 */
export async function apply(ctx: Context): Promise<void> {
  const projection = await ctx.sessionProjections.register(interruptedContinuationProjection)
  const handler = createContinuationHandler({ ctx, projection, createUserMessage })
  ctx.inject(['connection', 'webServer'], (scope) => {
    scope.connection.rpc.handle(CONTINUATION_CHANNEL, handler)
  })
}
