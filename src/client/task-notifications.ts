import type { Context } from '@deepseek-ai/cordis'
import { ENABLED_KEY, PREVIEW_KEY, readNotificationSetting as enabled } from './notification-settings.ts'

const FALLBACK_BODY = '一个会话的任务运行已结束。'
const PREVIEW_LIMIT = 120

function cleanText(value: string): string {
  const text = value.replace(/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .replace(/\s+/gu, ' ').trim()
  const chars = Array.from(text)
  return chars.length > PREVIEW_LIMIT ? chars.slice(0, PREVIEW_LIMIT - 1).join('') + '…' : text
}

type Run = { end: unknown; cancelled: boolean; cancelWait?: () => void }

/** Must be called directly from a user gesture; never prompts on startup. */
export async function requestTaskNotificationPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (typeof Notification === 'undefined' || typeof Notification.requestPermission !== 'function') return 'unsupported'
  try {
    return await Notification.requestPermission()
  } catch {
    return Notification.permission
  }
}

export class TaskNotificationManager {
  private previous = new Map<string, boolean>()
  private knownSubagents = new Set<string>()
  private unsubscribe: (() => void) | undefined
  private active = false
  private runs = new Map<string, Run>()
  private inflight = new Map<string, Set<Run>>()
  private pending = new Set<() => void>()

  private readonly ctx: Context

  constructor(ctx: Context) { this.ctx = ctx }

  start(): void {
    if (this.active) return
    const status = this.ctx.uiSession?.sessionStatus
    if (!status) return
    this.active = true
    // A session already finished before startup is not a transition.
    this.capture(false)
    this.unsubscribe = status.subscribe(() => this.capture(true))
    // Close a possible gap between reading and subscribing.
    this.capture(true)
  }

  dispose(): void {
    this.active = false
    this.unsubscribe?.()
    this.unsubscribe = undefined
    for (const cancel of this.pending) cancel()
    this.pending.clear()
    for (const id of this.inflight.keys()) this.cancelInflight(id)
    this.runs.clear()
    this.previous.clear()
    this.knownSubagents.clear()
  }

  private capture(notify: boolean): void {
    if (!this.active) return
    const snapshot = this.ctx.uiSession?.sessionStatus?.getSnapshot()
    if (!snapshot) return
    const next = new Map<string, boolean>()
    const nextSubagents = new Set<string>()
    for (const [id, state] of snapshot) {
      // Only an explicit false is a completion. Missing/unknown entries are not.
      if (state?.running !== true && state?.running !== false) continue
      next.set(id, state.running)
      const subagent = this.knownSubagents.has(id) || this.isSubagent(id)
      if (subagent) nextSubagents.add(id)
      if (state.running && this.previous.get(id) !== true) {
        this.cancelInflight(id)
        this.runs.set(id, { end: this.latestEnd(id), cancelled: false })
      }
      if (notify && this.previous.get(id) === true && state.running === false && this.isBackground() && !subagent) {
        const run = this.runs.get(id)
        if (run) {
          const pending = this.inflight.get(id) ?? new Set<Run>()
          pending.add(run)
          this.inflight.set(id, pending)
          void this.send(id, run).finally(() => {
            pending.delete(run)
            if (!pending.size && this.inflight.get(id) === pending) this.inflight.delete(id)
          })
        }
      }
      if (!state.running) this.runs.delete(id)
    }
    for (const id of this.runs.keys()) if (!next.has(id)) this.runs.delete(id)
    for (const id of this.inflight.keys()) if (!next.has(id)) this.cancelInflight(id)
    this.previous = next
    this.knownSubagents = nextSubagents
  }

  private cancelInflight(id: string): void {
    const pending = this.inflight.get(id)
    if (!pending) return
    this.inflight.delete(id)
    for (const run of pending) {
      run.cancelled = true
      run.cancelWait?.()
    }
  }

  private isSubagent(id: string): boolean {
    // Status contains only runtime state. Origin is projected onto the catalog;
    // parentId alone is not evidence, since ordinary forked sessions have one too.
    const sessionId = id as Parameters<NonNullable<typeof this.ctx.sessions>['binding']>[0]
    try {
      if (this.ctx.sessions?.list?.getSnapshot()?.byId?.[sessionId]?.origin === 'subagent') return true
    } catch {}
    try {
      if (this.ctx.sessions?.subagentAddress?.(sessionId)) return true
    } catch {}
    try {
      // binding() is a lookup of an existing generation; it does not retain/open it.
      if (this.ctx.sessions?.binding(sessionId)?.session?.getSnapshot()?.subagent != null) return true
    } catch {}
    // Metadata can be unavailable during startup/teardown; do not mute normal sessions.
    return false
  }

  private isBackground(): boolean {
    return typeof document !== 'undefined' &&
      (document.visibilityState !== 'visible' || (typeof document.hasFocus === 'function' && !document.hasFocus()))
  }

  private source(id: string) {
    try {
      return this.ctx.sessions?.binding(id as Parameters<NonNullable<typeof this.ctx.sessions>['binding']>[0])?.eventSource
    } catch { return undefined }
  }

  private latestEnd(id: string): any {
    try {
      const entries = this.source(id)?.getSnapshot().entries
      if (!Array.isArray(entries)) return undefined
      for (let i = entries.length - 1; i >= 0; i--) {
        if (entries[i]?.type === 'event' && entries[i].event?.type === 'turn/end') return entries[i].event
      }
    } catch {}
    return undefined
  }

  private async awaitEnd(id: string, run?: Run): Promise<any> {
    const source = this.source(id)
    if (!source || typeof source.subscribe !== 'function') return undefined
    return new Promise(resolve => {
      let done = false
      let unsubscribe: (() => void) | undefined
      let timer: ReturnType<typeof setTimeout> | undefined
      const finish = (event?: unknown) => {
        if (done) return
        done = true
        unsubscribe?.()
        if (timer) clearTimeout(timer)
        this.pending.delete(cancel)
        if (run?.cancelWait === cancel) delete run.cancelWait
        resolve(event)
      }
      const cancel = () => finish()
      const check = () => {
        if (!this.active || run?.cancelled) return finish()
        const end = this.latestEnd(id)
        // Durable session events have a monotonically increasing seq; a replace
        // can recreate identical event objects, so object identity is not a cursor.
        const previous = run?.end as { seq?: unknown } | undefined
        if (end && (typeof end.seq === 'number' && typeof previous?.seq === 'number'
          ? end.seq > previous.seq
          : previous === undefined)) finish(end)
      }
      this.pending.add(cancel)
      if (run) run.cancelWait = cancel
      try { unsubscribe = source.subscribe(check) } catch { finish(); return }
      // A store may synchronously invoke its subscriber during subscribe.
      if (done) { unsubscribe?.(); return }
      timer = setTimeout(finish, 500)
      check()
    })
  }

  private preview(id: string): string {
    try {
      if (!enabled(PREVIEW_KEY)) return FALLBACK_BODY
      // Borrow only this session's existing binding; never open or switch sessions.
      const entries = this.ctx.sessions?.binding(id as Parameters<NonNullable<typeof this.ctx.sessions>['binding']>[0])?.eventSource.getSnapshot().entries
      if (!Array.isArray(entries)) return FALLBACK_BODY
      for (let i = entries.length - 1; i >= 0; i--) {
        const entry = entries[i]
        if (entry?.type !== 'event') continue
        // Never report an earlier turn's answer when this run produced none.
        if (entry.event?.type === 'turn/start' || entry.event?.type === 'user/message') return FALLBACK_BODY
        if (entry.event?.type !== 'assistant/message') continue
        const content = entry.event.data?.message?.content
        if (!Array.isArray(content)) return FALLBACK_BODY
        const text = cleanText(content.filter(block => block?.type === 'text' && typeof block.text === 'string')
          .map(block => block.text).join(' '))
        return text || FALLBACK_BODY
      }
    } catch {
      // Storage, binding and snapshots can all be unavailable during teardown.
    }
    return FALLBACK_BODY
  }

  private async send(id: string, run?: Run): Promise<void> {
    if (!enabled(ENABLED_KEY) || typeof Notification === 'undefined' || Notification.permission !== 'granted') return
    const end = await this.awaitEnd(id, run)
    if (!this.active || run?.cancelled || !enabled(ENABLED_KEY)) return
    const reason = end?.data?.reason
    const error = reason?.kind === 'error' && typeof reason.error?.message === 'string' ? reason.error.message : ''
    const cleanError = cleanText(error)
    const title = reason?.kind === 'error' ? '生成失败' : '任务运行已结束'
    const body = enabled(PREVIEW_KEY) && cleanError ? cleanError : (this.source(id)?.subscribe && !end ? FALLBACK_BODY : this.preview(id))
    const options: NotificationOptions = { body }
    try {
      // Reuse only an existing registration for this page; never install a worker.
      if (typeof navigator !== 'undefined' && navigator.serviceWorker?.getRegistration) {
        const registration = await navigator.serviceWorker.getRegistration()
        if (!this.active || run?.cancelled || !enabled(ENABLED_KEY)) return
        if (registration?.showNotification) {
          await registration.showNotification(title, options)
          return
        }
      }
    } catch {
      // An unavailable or failed service worker can fall back to desktop Notification.
    }
    if (!this.active || run?.cancelled || !enabled(ENABLED_KEY)) return
    try {
      new Notification(title, options)
    } catch {
      // Some browsers (especially mobile) do not support the constructor.
    }
  }
}
