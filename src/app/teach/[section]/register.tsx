'use client'
import { useCallback, useEffect, useRef, useState } from 'react'
import { flush, fresh, read, write, type Entry } from '@/lib/outbox'
import { STATUS, count, day, time, weekday, type Status } from '@/lib/format'
import { announce, CHANGED, send } from '@/components/offline'
import { Mark } from '@/components/ui'
import { Field, Form, Submit } from '@/components/form'
import { correctMark } from '@/app/attendance-actions'

export type Kid = { id: string; name: string; no: string }
type Props = { section: string; name: string; date: string; today: string; user: string; kids: Kid[]; canMark: boolean; session: string | null; by: string | null; sentAt: string | null; zone: string; marks: Record<string, Status>; allButton: boolean }
const ORDER = Object.keys(STATUS) as Status[]
const on: Record<Status, string> = { present: 'bg-present border-present text-white', absent: 'bg-absent border-absent text-white', late: 'bg-late border-late text-white', leave: 'bg-leave border-leave text-white' }

export function Register(p: Props) {
  // Without a connection the browser may open a page kept from an earlier day. The address says which day is meant.
  const [date, setDate] = useState(p.date)
  const [e, setE] = useState<Entry | null>(null)
  const [missing, setMissing] = useState(false)
  const first = useRef<HTMLLIElement>(null)
  const old = date !== p.date
  useEffect(() => {
    const asked = new URLSearchParams(location.search).get('d') ?? p.date
    const look = () => { setDate(asked); setE(read(localStorage, p.user, p.section, asked) ?? fresh(p.section, asked, crypto.randomUUID())) }
    look(); addEventListener(CHANGED, look); return () => removeEventListener(CHANGED, look)
  }, [p.date, p.section, p.user])
  const save = useCallback((next: Entry) => { write(localStorage, p.user, next); setE(next) }, [p.user])

  const sentHere = !old && p.session
  const head = <><a href="/teach" className="link text-sm">All my classes</a><h1 className="mt-2">{p.name}</h1><p className="text-soft">{weekday(date)}, {day(date)}{old && `. The list is from ${day(p.date)}`}</p></>

  if (sentHere) return (
    <div className="p-4">
      {head}
      <p className="mt-3 text-present">Sent by {p.by} at {time(p.sentAt!, p.zone)}.</p>
      <ul className="mt-4 border-t border-rule">
        {p.kids.map((k) => (
          <li key={k.id} className="border-b border-rule">
            {p.canMark && p.date === p.today ? (
              <details><summary className="flex min-h-13 items-center gap-3 py-2 marker:content-none">{p.marks[k.id] && <Mark status={p.marks[k.id]} />}<span className="flex-1">{k.name}</span><span className="text-sm text-soft underline underline-offset-4">Correct</span></summary>
                <Form action={correctMark} className="grid gap-3 pb-4">
                  <input type="hidden" name="session" value={p.session!} /><input type="hidden" name="student" value={k.id} />
                  <fieldset className="flex flex-wrap gap-x-5 gap-y-2"><legend className="mb-1 font-semibold">Should be</legend>{ORDER.filter((s) => s !== p.marks[k.id]).map((s) => <label key={s} className="flex min-h-9 items-center gap-2"><input type="radio" name="status" value={s} required className="size-5" />{STATUS[s][1]}</label>)}</fieldset>
                  <Field label="Reason" name="reason" required hint="The old mark stays visible to the office." />
                  <div><Submit small>Save the correction</Submit></div>
                </Form>
              </details>
            ) : <div className="flex min-h-13 items-center gap-3 py-2">{p.marks[k.id] && <Mark status={p.marks[k.id]} />}<span>{k.name}</span></div>}
          </li>
        ))}
      </ul>
    </div>
  )
  if (!p.canMark) return <div className="p-4">{head}<p className="mt-4">The class teacher has not sent attendance for this day yet. The marks appear here when it is sent.</p><ul className="mt-4 border-t border-rule">{p.kids.map((k) => <li key={k.id} className="flex min-h-12 items-center border-b border-rule">{k.name}</li>)}</ul></div>
  if (e?.state === 'waiting' || e?.state === 'sent') return (
    <div className="p-4">
      {head}
      <p role="status" className={`mt-6 rounded-lg border-2 p-4 text-lg font-bold ${e.state === 'sent' ? 'border-present text-present' : 'border-late text-late'}`}>{e.state === 'sent' ? 'Sent to the school.' : 'Saved on this phone. Not sent yet.'}</p>
      {e.state === 'waiting' ? <p className="mt-3 text-soft">It goes by itself when the signal is back. Keep this app installed and signed in until then.</p> : <p className="mt-3"><a className="link" href={`/teach/${p.section}?d=${date}`}>See the marks</a></p>}
    </div>
  )

  const marks = e?.marks ?? {}, left = p.kids.filter((k) => !marks[k.id]), firstLeft = left[0]?.id
  const submit = async () => {
    if (!e) return
    if (left.length) { setMissing(true); first.current?.scrollIntoView({ block: 'center' }); return }
    const now: Entry = { ...e, marks: Object.fromEntries(p.kids.map((k) => [k.id, marks[k.id]])), state: 'waiting', pressed: new Date().toISOString(), error: undefined }
    save(now); announce()
    await flush(localStorage, p.user, send)
    setE(read(localStorage, p.user, p.section, date)); announce()
  }
  return (
    <div>
      <div className="p-4 pb-2">
        {head}
        {e?.error && <p role="alert" className="mt-3 rounded-md border border-absent/40 bg-absent/5 px-3 py-2 text-absent">Not accepted: {e.error}. <a className="underline" href={`/teach/${p.section}?d=${date}`}>Load the class again</a></p>}
        {p.allButton && e && <button type="button" className="btn-quiet btn-small mt-3" onClick={() => save({ ...e, marks: { ...Object.fromEntries(p.kids.map((k) => [k.id, 'present' as Status])), ...marks } })}>Mark the rest present</button>}
      </div>
      {p.kids.length === 0 && <p className="px-4 text-soft">This class has no students on this day.</p>}
      <ul className="pb-32">
        {p.kids.map((k, i) => {
          const need = missing && !marks[k.id]
          return (
            <li key={k.id} ref={k.id === firstLeft ? first : undefined} className={`border-b border-rule px-4 py-2.5 ${need ? 'bg-late/10' : ''}`}>
              <fieldset disabled={!e}>
                <legend className="flex w-full items-baseline gap-2 pb-1.5"><span className="w-6 text-right text-sm text-soft tabular-nums">{i + 1}</span><span className="text-lg">{k.name}</span>{need && <span className="text-sm text-late">No mark yet</span>}</legend>
                <div className="grid grid-cols-4 gap-2 pl-8">
                  {ORDER.map((s) => (
                    <label key={s} className={`fade flex min-h-11 cursor-pointer items-center justify-center rounded-md border has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-school ${marks[k.id] === s ? on[s] : 'border-[#aab4c0] bg-sheet'}`}>
                      <input type="radio" className="sr-only" name={k.id} checked={marks[k.id] === s} onChange={() => save({ ...e!, marks: { ...marks, [k.id]: s }, error: undefined })} />
                      <span className="text-sm font-semibold">{s === 'leave' ? 'Leave' : STATUS[s][1]}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
            </li>
          )
        })}
      </ul>
      {p.kids.length > 0 && (
        <div className="sticky bottom-0 border-t border-rule bg-sheet px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          {missing && left.length > 0 && <p role="alert" className="mb-2 text-late">{count(left.length, 'student')} still {left.length === 1 ? 'has' : 'have'} no mark.</p>}
          <div className="flex items-center justify-between gap-4">
            <p className="text-sm text-soft"><strong className="text-ink">{p.kids.length - left.length}</strong> of {p.kids.length} marked<br />{ORDER.slice(1).map((s) => `${Object.entries(marks).filter(([id, v]) => v === s && p.kids.some((k) => k.id === id)).length} ${s === 'leave' ? 'on leave' : s}`).join(', ')}</p>
            <button type="button" className="btn min-w-32" onClick={submit} disabled={!e}>Submit</button>
          </div>
        </div>
      )}
    </div>
  )
}
