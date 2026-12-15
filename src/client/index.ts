import React from 'react'
import type { Context } from '@deepseek-ai/cordis'
import { BlankSessionExpandButton } from './BlankSessionExpandButton.tsx'
import { FaviconRunningManager } from './favicon-running.ts'
import { TaskNotificationManager } from './task-notifications.ts'
import { NotificationPermissionButton } from './NotificationPermissionButton.tsx'
import {
  CONTINUE_INTERRUPTED_METHOD,
  DSH_ICON_RPC_CHANNEL,
  InterruptedContinuationBridge,
  type ContinueInterruptedCall,
  type DshIconConnection,
  type InterruptedContinuationBridgeOptions,
} from './interrupted-continuation.ts'

export const inject = ['slots', 'sessions', 'uiSession', 'uiSession.sessionStatus', 'sidebarRight', 'locale', 'connection']

export function apply(ctx: Context): void {
  // Feature 1: Top-right sidebar expand button on new blank sessions
  ctx.slots.inject('shell.overlay', () =>
    ctx.slots.register(
      {
        name: 'shell.overlay',
        id: 'dsh-icon:sidebar-expand-hero',
        order: 50,
      },
      () => React.createElement(BlankSessionExpandButton, { ctx })
    )
  )

  ctx.slots.inject('plugins.bundle.config', () =>
    ctx.slots.register(
      { name: 'plugins.bundle.config', key: 'dsh-icon', id: 'dsh-icon:notification-permission' },
      () => React.createElement(NotificationPermissionButton)
    )
  )

  const notificationManager = new TaskNotificationManager(ctx)
  notificationManager.start()

  // Feature 2: Browser tab icon indicates running state
  const faviconManager = new FaviconRunningManager(ctx)
  faviconManager.start()

  // Feature 3: Continue a user-interrupted turn through the native InputBar.
  // The native composer reads `conversationContinuation`, so the bridge
  // locally merges the Host projection into that face and routes only the
  // resulting empty queue prompt to `/dsh-icon` `continueInterrupted`.
  const connection = (ctx as unknown as { connection?: DshIconConnection }).connection
    ?? (typeof (ctx as { get?: (name: string) => unknown }).get === 'function'
      ? (ctx as unknown as { get(name: string): DshIconConnection | undefined }).get('connection')
      : undefined)
  let continuationBridge: InterruptedContinuationBridge | undefined
  if (connection !== undefined && typeof connection.rpc?.call === 'function'
    && ctx.sessions !== undefined && typeof ctx.sessions.list?.getSnapshot === 'function') {
    const call: ContinueInterruptedCall = (payload, signal) =>
      connection.rpc.call(DSH_ICON_RPC_CHANNEL, CONTINUE_INTERRUPTED_METHOD, payload, signal)
    continuationBridge = new InterruptedContinuationBridge({
      sessions: ctx.sessions as unknown as InterruptedContinuationBridgeOptions['sessions'],
      ...(ctx.uiSession === undefined
        ? {}
        : { uiSession: ctx.uiSession as unknown as InterruptedContinuationBridgeOptions['uiSession'] }),
      call,
    })
    continuationBridge.start()
  }

  ctx.effect(() => {
    return () => {
      continuationBridge?.dispose()
      faviconManager.dispose()
      notificationManager.dispose()
    }
  }, 'dsh-icon: runtime feature lifecycle')
}
