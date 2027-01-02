// Attendance on a phone with bad internet. Marks are kept on the phone until the school's server has them.
// Only student ids are stored here, never names. One entry per person, class and day.
import type { Status } from './format'

export type Entry = { section: string; date: string; key: string; marks: Record<string, Status>; state: 'draft' | 'waiting' | 'sent'; pressed?: string; error?: string }
export type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>
export type Send = (body: { section: string; date: string; key: string; phone_time?: string; marks: { student: string; status: Status }[] }) => Promise<{ status: number; error?: string }>

const id = (user: string, section: string, date: string) => `att:${user}:${section}:${date}`
export function read(s: Store, user: string, section: string, date: string): Entry | null {
  try { return JSON.parse(s.getItem(id(user, section, date)) ?? 'null') } catch { return null }
}
export function write(s: Store, user: string, e: Entry) { s.setItem(id(user, e.section, e.date), JSON.stringify(e)) }
export const fresh = (section: string, date: string, key: string): Entry => ({ section, date, key, marks: {}, state: 'draft' })
export function all(s: Store, user: string): Entry[] {
  const out: Entry[] = []
  for (let i = 0; i < s.length; i++) {
    const k = s.key(i)
    if (k?.startsWith(`att:${user}:`)) try { out.push(JSON.parse(s.getItem(k)!)) } catch { /* not ours */ }
  }
  return out
}
export const waiting = (s: Store, user: string) => all(s, user).filter((e) => e.state === 'waiting')

let busy: Promise<void> | null = null
/** Sends everything that is waiting. The key inside each entry makes a repeated send count once. */
export function flush(s: Store, user: string, send: Send): Promise<void> {
  return (busy ??= (async () => {
    for (const e of waiting(s, user)) {
      let r: { status: number; error?: string }
      try {
        r = await send({ section: e.section, date: e.date, key: e.key, phone_time: e.pressed, marks: Object.entries(e.marks).map(([student, status]) => ({ student, status })) })
      } catch { return } // no signal: everything stays and is tried again later
      if (r.status === 200) write(s, user, { ...e, marks: {}, state: 'sent', error: undefined })
      else if (r.status === 401 || r.status >= 500) return // signed out, or the server is busy: keep it
      else write(s, user, { ...e, state: 'draft', error: r.error ?? 'It was not accepted' }) // the teacher has to look
    }
  })().finally(() => { busy = null }))
}
/** Old entries are of no use to anyone. Anything still waiting is never thrown away. */
export function tidy(s: Store, user: string, today: string) {
  const limit = new Date(Date.parse(today) - 14 * 864e5).toISOString().slice(0, 10)
  for (const e of all(s, user)) if (e.state !== 'waiting' && e.date < limit) s.removeItem(id(user, e.section, e.date))
}
