'use client'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { STATUS, count, type Status } from '@/lib/format'
import { send } from '@/components/offline'

/** The office marks a class whose teacher is away. It is saved under the name of whoever sends it. */
export function TakeForClass({ section, date, kids }: { section: string; date: string; kids: { id: string; name: string; no: string }[] }) {
  const [marks, setMarks] = useState<Record<string, Status>>({}), [error, setError] = useState(''), [busy, setBusy] = useState(false), [key] = useState(() => crypto.randomUUID())
  const router = useRouter(), left = kids.filter((k) => !marks[k.id]).length
  const go = async () => {
    if (left) return setError(`${count(left, 'student')} still without a mark`)
    setBusy(true)
    try {
      const r = await send({ section, date, key, phone_time: new Date().toISOString(), marks: Object.entries(marks).map(([student, status]) => ({ student, status })) })
      if (r.status === 200) return router.refresh()
      setError(r.error ?? 'It was not saved')
    } catch { setError('No connection. Nothing was saved. Try again') }
    setBusy(false)
  }
  return (
    <>
      <p className="border-b border-rule px-4 py-3 text-soft">Is the class teacher away? Mark the class here. It is saved under your name.</p>
      <table className="register"><thead><tr><th>Student</th><th>Admission no.</th>{Object.values(STATUS).map(([, l]) => <th key={l} className="text-center">{l}</th>)}</tr></thead>
        <tbody>{kids.map((k) => <tr key={k.id}><td>{k.name}</td><td>{k.no}</td>{(Object.keys(STATUS) as Status[]).map((s) => <td key={s} className="text-center"><input type="radio" className="size-5 accent-school" name={k.id} aria-label={`${k.name}: ${STATUS[s][1]}`} checked={marks[k.id] === s} onChange={() => { setMarks({ ...marks, [k.id]: s }); setError('') }} /></td>)}</tr>)}</tbody></table>
      <div className="flex flex-wrap items-center gap-4 border-t border-rule p-4"><button className="btn" type="button" disabled={busy} onClick={go}>{busy ? 'Saving…' : 'Submit'}</button><span className="text-soft">{kids.length - left} of {kids.length} marked</span>{error && <span role="alert" className="text-absent">{error}.</span>}</div>
    </>
  )
}
