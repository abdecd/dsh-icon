import React, { useState } from 'react'
import { requestTaskNotificationPermission } from './task-notifications.ts'

import { ENABLED_KEY, PREVIEW_KEY, readNotificationSetting } from './notification-settings.ts'

/** Notification permission is requested only in response to an explicit gesture. */
export function NotificationPermissionButton() {
  const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>(() =>
    typeof Notification === 'undefined' ? 'unsupported' : Notification.permission
  )
  const [enabled, setEnabled] = useState(() => readNotificationSetting(ENABLED_KEY))
  const [preview, setPreview] = useState(() => readNotificationSetting(PREVIEW_KEY))
  const [message, setMessage] = useState('')

  const request = async () => {
    const result = await requestTaskNotificationPermission()
    setPermission(result)
    if (result === 'default') setMessage('未获得通知授权')
  }
  const changeSetting = (key: string, value: boolean, update: (value: boolean) => void) => {
    try {
      localStorage.setItem(key, String(value))
      update(value)
      setMessage('')
    } catch {
      setMessage('无法保存通知设置')
    }
  }

  return (
    <section aria-label="通知设置" style={{ padding: '16px 0' }}>
      <h3>通知设置</h3>
      <div>
        {permission === 'default' && <button type="button" onClick={request}>开启任务结束通知</button>}
        {permission === 'denied' && <p>通知已被禁止，请在浏览器设置中开启。</p>}
        {permission === 'unsupported' && <p>当前浏览器不支持通知。</p>}
        <label style={{ display: 'block' }}>
          <input type="checkbox" checked={enabled} onChange={e => changeSetting(ENABLED_KEY, e.target.checked, setEnabled)} />
          任务结束时发送通知
        </label>
        <label style={{ display: 'block' }}>
          <input type="checkbox" checked={preview} onChange={e => changeSetting(PREVIEW_KEY, e.target.checked, setPreview)} />
          通知显示 AI 回复摘要（可能显示在锁屏）
        </label>
        {message && <span role="status">{message}</span>}
      </div>
    </section>
  )
}
