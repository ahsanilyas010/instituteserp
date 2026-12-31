import type { Metadata } from 'next'
import Link from 'next/link'
import { need } from '@/lib/auth'
import { Back, Empty, Page, Sheet, Tag } from '@/components/ui'
import { campusOptions, setting } from '@/lib/options'
import { count, stamp } from '@/lib/format'
import { Import } from './import'

export const metadata: Metadata = { title: 'Import students' }
export default async function ImportPage() {
  const c = await need('students.manage')
  const d = await c.q(async (tx) => ({
    campuses: await campusOptions(tx, 'students.manage'), year: await setting<string>(tx, c.school.id, 'school.academic_year', c.today),
    batches: await tx`select b.id, b.file_name, b.row_count, b.status, b.created_at, m.full_name as who from institutify.import_batches b join institutify.memberships m on m.id = b.created_by where b.status <> 'discarded' order by b.created_at desc limit 20`,
  }))
  return (
    <><Back href="/students">Students</Back>
      <Page title="Import students from Excel" lead="Use the file you already have. You match its columns here, see every problem row by row, and only then are the students saved.">
        <Sheet><Import campuses={d.campuses} year={d.year} today={c.today} /></Sheet>
        <Sheet title="Earlier imports" flush>{d.batches.length === 0 ? <Empty>Nothing has been imported yet.</Empty> : <table className="register"><thead><tr><th>File</th><th>Students</th><th>Started</th><th></th></tr></thead><tbody>{d.batches.map((b) => <tr key={b.id}><td><Link className="link" href={`/students/import/${b.id}`}>{b.file_name}</Link></td><td>{count(b.row_count, 'row')}</td><td>{b.who}, {stamp(b.created_at, c.school.timezone)}</td><td><Tag tone={b.status === 'posted' ? 'good' : 'warn'}>{b.status === 'posted' ? 'Saved' : 'Not finished'}</Tag></td></tr>)}</tbody></table>}</Sheet>
      </Page></>
  )
}
