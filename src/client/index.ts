import React from 'react'
import type { Context } from '@deepseek-ai/cordis'
import { BlankSessionExpandButton } from './BlankSessionExpandButton.tsx'
import { FaviconRunningManager } from './favicon-running.ts'
import { TaskNotificationManager } from './task-notifications.ts'
import { NotificationPermissionButton } from './NotificationPermissionButton.tsx'

export const inject = ['slots', 'sessions', 'uiSession', 'uiSession.sessionStatus', 'sidebarRight', 'locale']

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

  ctx.effect(() => {
    return () => {
      faviconManager.dispose()
      notificationManager.dispose()
    }
  }, 'dsh-icon: favicon running lifecycle')
}
