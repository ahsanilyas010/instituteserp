'use client'
import { useActionState } from 'react'
import { Choice, Field, Form, Submit } from '@/components/form'
import { FIELDS } from '@/lib/sheet'
import { begin, load } from './actions'

export function Import({ campuses, year, today }: { campuses: { value: string; label: string }[]; year: string | null; today: string }) {
  const [got, go, pending] = useActionState(load, null)
  if (!got?.headers) return (
    <form action={go} className="max-w-xl">
      <label htmlFor="file" className="block font-semibold">Excel or CSV file</label>
      <p className="mt-1 text-sm text-soft">One row for each student, with headings on top. The columns can have any names and any order.</p>
      <input id="file" name="file" type="file" required accept=".xlsx,.csv" className="input mt-3" />
      {got?.error && <p role="alert" className="mt-3 rounded-md border border-absent/40 bg-absent/5 px-3 py-2 text-absent">{got.error}.</p>}
      <button className="btn mt-4" disabled={pending}>{pending ? 'Reading…' : 'Read the file'}</button>
    </form>
  )
  const { headers, body, map, file } = got
  const example = (h?: string) => (h ? body!.map((r) => r.cells[headers!.indexOf(h)]).filter(Boolean).slice(0, 2).join(', ') : '')
  return (
    <Form action={begin}>
      <p><strong>{file}</strong> has {body!.length.toLocaleString('en-US')} students. Say which column is which. The match is remembered for next time.</p>
      <input type="hidden" name="data" value={JSON.stringify({ headers, body })} /><input type="hidden" name="file" value={file} />
      <div className="mt-5 grid gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
        {FIELDS.map((f) => <Choice key={f.key} label={f.label} name={`map_${f.key}`} required={f.must} empty={f.must ? 'Choose a column' : 'Not in the file'} defaultValue={map![f.key]}
          options={headers!.map((h) => ({ value: h, label: h }))} hint={example(map![f.key]) ? `For example ${example(map![f.key])}` : f.key === 'section' ? 'Leave empty if the class column says 5-A.' : undefined} />)}
      </div>
      <div className="mt-6 grid gap-x-6 gap-y-4 border-t border-rule pt-5 sm:grid-cols-2 lg:grid-cols-4">
        <Choice label="Campus" name="campus" required defaultValue={campuses.length === 1 ? campuses[0].value : ''} empty={campuses.length === 1 ? undefined : 'Choose a campus'} options={campuses} hint="All students in this file go here." />
        <Field label="Academic year" name="year" required defaultValue={year} hint="For example 2026-27" />
        <Choice label="Dates are written" name="order" required defaultValue="day" options={[{ value: 'day', label: 'Day first: 31/12/2026' }, { value: 'month', label: 'Month first: 12/31/2026' }]} />
        <Field label="Admission date, where missing" name="admitted" type="date" required defaultValue={today} hint="The class history starts here." />
      </div>
      <div className="mt-6 flex gap-3"><Submit>Check the list</Submit><a className="btn-quiet" href="/students/import">Choose another file</a></div>
    </Form>
  )
}
