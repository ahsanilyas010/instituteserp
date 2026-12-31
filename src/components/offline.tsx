'use client'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { flush, tidy, waiting, type Send } from '@/lib/outbox'
import { count } from '@/lib/format'

export const send: Send = async (body) => {
  const r = await fetch('/api/attendance', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  return { status: r.status, error: r.status === 200 ? undefined : (await r.json().catch(() => ({}))).error }
}
export const CHANGED = 'attendance-outbox'
export const announce = () => window.dispatchEvent(new Event(CHANGED))
const watchLine = (f: () => void) => { addEventListener('online', f); addEventListener('offline', f); return () => { removeEventListener('online', f); removeEventListener('offline', f) } }
export const useOnline = () => useSyncExternalStore(watchLine, () => navigator.onLine, () => true)

/** Sits in the teacher layout. Sends what is waiting, and keeps today's class pages for later. */
export function Sender({ user, today, keep }: { user: string; today: string; keep: string[] }) {
  const [left, setLeft] = useState(0)
  const online = useOnline()
  useEffect(() => {
    const look = () => setLeft(waiting(localStorage, user).length)
    const go = async () => { const before = waiting(localStorage, user).length; await flush(localStorage, user, send); look(); if (before && before !== waiting(localStorage, user).length) announce() }
    tidy(localStorage, user, today)
    go()
    addEventListener('online', go); addEventListener(CHANGED, look)
    const t = setInterval(() => { if (waiting(localStorage, user).length) go() }, 30000)
    return () => { removeEventListener('online', go); removeEventListener(CHANGED, look); clearInterval(t) }
  }, [user, today])
  const list = keep.join(' ')
  useEffect(() => {
    if (!('serviceWorker' in navigator) || !('caches' in window)) return
    navigator.serviceWorker.register('/sw.js').then(async () => {
      const pages = await caches.open('teach-pages-v1'), files = await caches.open('teach-files-v1')
      for (const path of ['/teach', ...list.split(' ').filter(Boolean)]) {
        const r = await fetch(path)
        if (!r.ok || r.redirected) continue
        const html = await r.clone().text()
        await pages.put(path, r)
        for (const f of new Set(html.match(/\/_next\/static\/[^"'\\\s<>)]+/g) ?? [])) if (!(await files.match(f))) await files.add(f).catch(() => {})
      }
    }).catch(() => { /* the page still works, only not without a connection */ })
  }, [list])
  if (online && !left) return null
  return (
    <p role="status" className="bg-ink px-4 py-2 text-center text-sm text-white">
      {left ? `${count(left, 'class', 'classes')} saved on this phone. ${online ? 'Sending…' : 'It will be sent when the signal is back.'}` : 'No connection. You can still mark your classes.'}
    </p>
  )
}
/** After signing out: remove the kept class pages, which hold children's names. */
export function ForgetPhone() {
  useEffect(() => { if ('caches' in window) caches.keys().then((k) => k.forEach((x) => caches.delete(x))) }, [])
  return null
}
