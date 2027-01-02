import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { need } from '@/lib/auth'
import { Back, Page, Sheet } from '@/components/ui'
import { Form, Submit } from '@/components/form'
import { count, isUuid, stamp } from '@/lib/format'
import { discard, makeSections, post } from '../actions'

export const metadata: Metadata = { title: 'Check the import' }
export default async function Check({ params }: PageProps<'/students/import/[id]'>) {
  const c = await need('students.manage'), { id } = await params
  if (!isUuid(id)) notFound()
  const d = await c.q(async (tx) => {
    const [b] = await tx`select b.*, p.name as campus, r.name as branch, m.full_name as poster from institutify.import_batches b join institutify.campuses p on p.id = b.campus_id join institutify.branches r on r.id = p.branch_id left join institutify.memberships m on m.id = b.posted_by where b.id = ${id}`
    if (!b || b.status !== 'draft') return { b, problems: [], groups: [] }
    return {
      b, problems: [...await tx<{ row_no: number; problem: string; blocks: boolean }[]>`select * from institutify.import_problems(${id})`],
      groups: [...await tx<{ name: string; n: number; kids: string }[]>`select min(coalesce(nullif(trim(r->>'class'), ''), '?') || ' ' || coalesce(nullif(trim(r->>'section'), ''), '?')) as name, count(*)::int as n, string_agg(r->>'name', ', ' order by r->>'name') as kids
        from institutify.import_batches b, jsonb_array_elements(b.rows) r where b.id = ${id} group by lower(trim(r->>'class')), lower(trim(r->>'section')) order by 1`],
    }
  })
  if (!d.b) notFound()
  const { b, groups } = d, bad = d.problems.filter((p) => p.blocks), notes = d.problems.filter((p) => !p.blocks)
  const newSections = bad.filter((p) => / does not exist in this campus/.test(p.problem)), other = bad.filter((p) => !newSections.includes(p)), hidden = <input type="hidden" name="id" value={id} />
  const list = (rows: typeof bad) => <table className="register"><thead><tr><th>Row in Excel</th><th>What is wrong</th></tr></thead><tbody>{rows.slice(0, 200).map((p, i) => <tr key={i}><td>{p.row_no}</td><td>{p.problem}</td></tr>)}</tbody></table>
  if (b.status !== 'draft') return <><Back href="/students/import">Imports</Back><Page title={b.file_name}><Sheet><p className={b.status === 'posted' ? 'text-present' : ''}>{b.status === 'posted' ? `${count(b.row_count, 'student was', 'students were')} saved by ${b.poster}, ${stamp(b.posted_at, c.school.timezone)}.` : 'This import was thrown away. Nothing was saved.'}</p><p className="mt-3"><Link className="link" href="/students">See the students</Link></p></Sheet></Page></>
  return (
    <><Back href="/students/import">Imports</Back>
      <Page title={bad.length ? 'Some rows need fixing' : 'The list is ready'} lead={`${b.file_name}: ${count(b.row_count, 'student')} for ${b.branch}, ${b.campus}, ${b.academic_year}. Nothing is saved yet.`}>
        {newSections.length > 0 && <Sheet title="New classes in this file"><p>{[...new Set(newSections.map((p) => p.problem.replace(/^Class (.*) does not exist.*$/, '$1')))].join(', ')}. These sections do not exist in this campus yet. If the names are right, add them now. If one is a typing mistake, fix it in Excel.</p>
          {c.can('classes.manage') ? <Form action={makeSections} className="mt-4">{hidden}<Submit>Add these sections</Submit></Form> : <p className="mt-3 text-soft">Ask someone who sets up classes to add them.</p>}</Sheet>}
        {other.length > 0 && <Sheet title={count(other.length, 'problem')} note="Fix these in your Excel file and import it again. The columns are already matched." flush>{list(other)}{other.length > 200 && <p className="p-4 text-soft">And {other.length - 200} more.</p>}</Sheet>}
        {notes.length > 0 && <Sheet title="Worth a look" note="These do not stop the import." flush>{list(notes)}</Sheet>}
        <Sheet title="Students in each section" note="Compare these numbers with your own registers before saving." flush>
          <table className="register"><thead><tr><th>Section</th><th>Students</th><th>Names</th></tr></thead><tbody>{groups.map((g) => <tr key={g.name}><td className="whitespace-nowrap font-semibold">{g.name}</td><td>{g.n}</td><td className="text-sm text-soft"><span className="line-clamp-2">{g.kids}</span></td></tr>)}</tbody><tfoot><tr><td className="font-bold">Total</td><td className="font-bold">{b.row_count}</td><td /></tr></tfoot></table>
        </Sheet>
        <div className="flex flex-wrap items-start gap-3">
          {bad.length === 0 && <Form action={post}>{hidden}<Submit>Numbers are right. Save {count(b.row_count, 'student')}</Submit></Form>}
          <Form action={discard}>{hidden}<Submit quiet>Throw this import away</Submit></Form>
        </div>
      </Page></>
  )
}
