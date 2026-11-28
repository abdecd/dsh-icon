/** Settings are local to this browser; absent values default to enabled. */
export const ENABLED_KEY = 'dsh-icon:notification-enabled'
export const PREVIEW_KEY = 'dsh-icon:notification-preview'

export function readNotificationSetting(key: string): boolean {
  try {
    return typeof localStorage === 'undefined' || localStorage.getItem(key) !== 'false'
  } catch {
    return true
  }
}
