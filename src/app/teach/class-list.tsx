'use client'
import { useEffect, useState } from 'react'
import { read } from '@/lib/outbox'
import { count, day, weekday } from '@/lib/format'
import { CHANGED } from '@/components/offline'

export type Row = { id: string; name: string; campus: string; students: number; sent: boolean; absent: number; late: number; mine: boolean; subjects: string | null; school_day: boolean }
export const phoneDay = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }

export function ClassList({ rows, date, user }: { rows: Row[]; date: string; user: string }) {
  // A page kept from an earlier day still opens the right day's register.
  const [now, setNow] = useState(date)
  const [local, setLocal] = useState<Record<string, string | undefined>>({})
  useEffect(() => {
    const today = !navigator.onLine && phoneDay() > date ? phoneDay() : date
    const look = () => { setNow(today); setLocal(Object.fromEntries(rows.map((r) => { const e = read(localStorage, user, r.id, today); return [r.id, e?.state === 'draft' && Object.keys(e.marks).length ? 'started' : e?.state] }))) }
    look(); addEventListener(CHANGED, look); return () => removeEventListener(CHANGED, look)
  }, [rows, date, user])
  const old = now !== date
  return (
    <div className="p-4">
      <h1>{weekday(now)}, {day(now)}</h1>
      {old && <p className="mt-1 text-late">No connection. The class lists are from {day(date)}.</p>}
      {!old && rows[0] && !rows[0].school_day && <p className="mt-1 text-soft">The school is closed today. No attendance is expected.</p>}
      {rows.length === 0 && <p className="mt-6 text-soft">No class has been given to you yet. The office does that under Classes. Then it appears here.</p>}
      <ul className="mt-5 grid gap-3">
        {rows.map((r) => {
          const sent = !old && r.sent, mine = local[r.id]
          const say = sent || mine === 'sent' ? `Sent${sent ? `. ${count(r.absent, 'absent', 'absent')}, ${r.late} late` : ''}` : mine === 'waiting' ? 'Saved on this phone, not sent yet' : mine === 'started' ? 'Started, not submitted' : r.mine ? 'Attendance not sent yet' : 'Not sent by the class teacher yet'
          return (
            <li key={r.id}>
              <a href={`/teach/${r.id}?d=${now}`} className={`flex min-h-20 items-center justify-between gap-4 rounded-lg border-2 p-4 no-underline ${r.mine && !sent && mine !== 'sent' && mine !== 'waiting' ? 'border-school' : 'border-rule'}`}>
                <span><span className="block text-xl font-bold">{r.name}</span><span className="block text-sm text-soft">{r.mine ? 'Class teacher' : r.subjects} · {count(r.students, 'student')}</span></span>
                <span className={`max-w-[45%] text-right text-sm ${sent || mine === 'sent' ? 'text-present' : mine === 'waiting' ? 'text-late' : 'text-ink'}`}>{say}</span>
              </a>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
