import { getSetting, ME } from './db'
const H = { 'x-mnemosyne': '1', 'content-type': 'application/json' }
export type Reminder = { on: boolean; time: string }
export const reminder = (): Reminder => { try { return { on: false, time: '20:00', ...JSON.parse(localStorage.getItem('reminder') ?? '{}') } } catch { return { on: false, time: '20:00' } } }
const keep = (r: Reminder) => { try { localStorage.setItem('reminder', JSON.stringify(r)) } catch { /* asked again next time */ } }
const send = async (method: string, body?: any) => { const r = await fetch('./api/reminders', { method, redirect: 'error', headers: { ...H, 'x-library': await getSetting('libraryBinding', '') }, body: body && JSON.stringify(body) }); if (!r.ok || !/json/.test(r.headers.get('content-type') ?? '')) throw new Error('unreachable'); return r.json() }
/** An iPhone or iPad allows reminders only from the app on the Home Screen. */
export const canRemind = (): 'yes' | 'home' | 'denied' | 'no' => { const ios = /iPhone|iPad/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1); if (!('PushManager' in window) || !('Notification' in window) || !('serviceWorker' in navigator)) return ios ? 'home' : 'no'; return Notification.permission === 'denied' ? 'denied' : 'yes' }
const bytes = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0))
export async function remindOn(time: string) {
  if (await Notification.requestPermission() !== 'granted') throw new Error('denied') // must come first: the phone only asks straight after a tap
  const reg = await Promise.race([navigator.serviceWorker.ready, new Promise<never>((_, no) => setTimeout(() => no(new Error('unreachable')), 8000))]), { key } = await send('GET'), want = bytes(key); let sub = await reg.pushManager.getSubscription()
  const have = sub?.options.applicationServerKey; if (sub && have && new Uint8Array(have).join() !== want.join()) { await sub.unsubscribe(); sub = null }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: want }); await send('POST', { device: ME, sub: sub.toJSON(), time, tz: Intl.DateTimeFormat().resolvedOptions().timeZone }); keep({ on: true, time })
}
export async function remindOff() { keep({ ...reminder(), on: false }); await send('DELETE', { device: ME }); await (await navigator.serviceWorker.ready).pushManager.getSubscription().then(s => s?.unsubscribe()) }
export const remindTest = () => send('POST', { device: ME, test: true }).then(r => r.ok as boolean)
/** Keeps the address and time zone current, since either can change while travelling or after an update. */
export function refreshReminder() { const r = reminder(); if (r.on && canRemind() === 'yes' && Notification.permission === 'granted' && navigator.onLine) void remindOn(r.time).catch(() => {}) }
