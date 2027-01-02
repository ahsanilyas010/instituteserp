'use server'
import { redirect } from 'next/navigation'
import { readSheet } from 'read-excel-file/node'
import { need } from '@/lib/auth'
import { act, type State } from '@/lib/act'
import { cell, FIELDS, guess, parseCsv, split, toRows, type Mapping } from '@/lib/sheet'

export type Loaded = { error?: string; file?: string; headers?: string[]; body?: { n: number; cells: string[] }[]; map?: Mapping } | null
export async function load(_: Loaded, form: FormData): Promise<Loaded> {
  const c = await need('students.manage')
  const f = form.get('file')
  if (!(f instanceof File) || f.size === 0) return { error: 'Choose a file first' }
  if (f.size > 3_000_000) return { error: 'The file is larger than 3 MB. Remove pictures or other sheets and try again' }
  let rows: string[][]
  try {
    if (/\.csv$/i.test(f.name)) rows = parseCsv(await f.text()).map((r) => r.map(cell))
    else if (/\.xlsx$/i.test(f.name)) rows = (await readSheet(Buffer.from(await f.arrayBuffer()))).map((r) => r.map(cell))
    else return { error: 'Use an Excel file (.xlsx) or a CSV file. An old .xls file has to be saved as .xlsx first' }
  } catch { return { error: 'This file could not be read. Open it in Excel, save it again as .xlsx, and try once more' } }
  const got = split(rows)
  if (!got || got.body.length === 0) return { error: 'No list was found. The first sheet needs a row of headings with the students under it' }
  if (got.body.length > 5000) return { error: 'The list is longer than 5,000 students. Split it into two files' }
  const [saved] = await c.q((tx) => tx<{ mapping: Mapping }[]>`select mapping from institutify.import_profiles where school_id = ${c.school.id} and kind = 'students'`)
  return { file: f.name.slice(0, 120), ...got, map: guess(got.headers, saved?.mapping ?? null) }
}
export async function begin(prev: State, form: FormData): Promise<State> {
  let id = ''
  const out = await act(prev, form, async (tx, _c, t) => {
    const map = Object.fromEntries(FIELDS.map((f) => [f.key, t('map_' + f.key)]).filter((x) => x[1])) as Mapping
    const { headers, body } = JSON.parse(String(form.get('data'))) as { headers: string[]; body: { n: number; cells: string[] }[] }
    const rows = toRows(headers, body, map, { dayFirst: t('order') !== 'month', admitted: t('admitted') ?? '' })
    id = (await tx`select institutify.start_import(${t('campus')}, ${t('year')}, ${t('file')}, ${tx.json(rows)}, ${tx.json(map)}) as id`)[0].id
  })
  if (out?.error) return { ...out, values: { ...out.values, data: '' } }
  redirect(`/students/import/${id}`)
}
export async function makeSections(prev: State, form: FormData): Promise<State> {
  return act(prev, form, async (tx, _c, t) => { const n = (await tx`select institutify.import_make_sections(${t('id')}) as n`)[0].n; return `Added ${n} section${n === 1 ? '' : 's'}` })
}
export async function post(prev: State, form: FormData): Promise<State> {
  return act(prev, form, async (tx, _c, t) => { const n = (await tx`select institutify.post_import(${t('id')}) as n`)[0].n; return `${n} students are in the school list` })
}
export async function discard(_: State, form: FormData): Promise<State> {
  const out = await act(null, form, async (tx, _c, t) => { await tx`select institutify.discard_import(${t('id')})` })
  if (out?.error) return out
  redirect('/students/import')
}
