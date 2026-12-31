import type { Metadata } from 'next'
import Link from 'next/link'
import { need } from '@/lib/auth'
import { Page, Sheet, Empty, Tag } from '@/components/ui'
import { count, day, isUuid } from '@/lib/format'

export const metadata: Metadata = { title: 'Students' }
const SIZE = 50
export default async function Students({ searchParams }: PageProps<'/students'>) {
  const c = await need('students.read'), sp = await searchParams
  const q = String(sp.q ?? '').trim(), section = isUuid(sp.section) ? sp.section : null, left = sp.left === '1', page = Math.max(1, Number(sp.page) || 1)
  const { rows, total, sections, any } = await c.q(async (tx) => {
    const like = `%${q.replace(/[%_\\]/g, '\\$&')}%`
    const where = tx`from institutify.students s
      join lateral (select * from institutify.enrollments e where e.student_id = s.id order by starts_on desc limit 1) e on true
      join institutify.sections x on x.id = e.section_id join institutify.classes k on k.id = x.class_id join institutify.campuses p on p.id = x.campus_id
      where (e.ends_on is ${left ? tx`not` : tx``} null) ${section ? tx`and e.section_id = ${section}` : tx``}
      ${q ? tx`and (s.full_name ilike ${like} or s.admission_no ilike ${like} or s.father_name ilike ${like}
        or exists (select 1 from institutify.student_guardians sg join institutify.guardians g on g.id = sg.guardian_id where sg.student_id = s.id and (g.full_name ilike ${like} or (${/\d{4}/.test(q)} and g.phone like '%' || right(regexp_replace(${q}, '\\D', '', 'g'), 9) || '%'))))` : tx``}`
    return {
      rows: await tx`select s.id, s.full_name, s.admission_no, s.father_name, k.name || ' ' || x.name as class, p.name as campus, e.ends_on ${where} order by k.sort_order, k.name, x.name, s.full_name limit ${SIZE} offset ${(page - 1) * SIZE}`,
      total: (await tx<{ n: number }[]>`select count(*)::int as n ${where}`)[0].n,
      sections: await tx`select x.id, k.name || ' ' || x.name as name, p.name as campus, x.academic_year from institutify.sections x join institutify.classes k on k.id = x.class_id join institutify.campuses p on p.id = x.campus_id order by x.academic_year desc, p.name, k.sort_order, x.name`,
      any: (await tx<{ y: boolean }[]>`select exists (select 1 from institutify.students) as y`)[0].y,
    }
  })
  const link = (p: number) => `/students?${new URLSearchParams({ ...(q && { q }), ...(section && { section }), ...(left && { left: '1' }), page: String(p) })}`
  const campuses = new Set(sections.map((s) => s.campus)).size
  const manage = c.can('students.manage')
  return (
    <Page title="Students" actions={manage && <><Link className="btn-quiet" href="/students/import">Import from Excel</Link><Link className="btn" href="/students/new">Admit a student</Link></>}>
      <form className="no-print flex flex-wrap items-end gap-3" role="search">
        <div className="min-w-56 flex-1"><label htmlFor="q" className="mb-1 block font-semibold">Find</label><input id="q" name="q" defaultValue={q} className="input" placeholder="Name, admission number or phone" /></div>
        <div className="min-w-48"><label htmlFor="section" className="mb-1 block font-semibold">Class</label>
          <select id="section" name="section" defaultValue={section ?? ''} className="input"><option value="">All classes</option>{sections.map((s) => <option key={s.id} value={s.id}>{s.name}, {s.campus}, {s.academic_year}</option>)}</select></div>
        <label className="flex min-h-11 items-center gap-2"><input type="checkbox" name="left" value="1" defaultChecked={left} className="size-5" />Students who left</label>
        <button className="btn-quiet">Show</button>
      </form>
      <Sheet flush title={count(total, 'student')}>
        {rows.length === 0 ? (
          <Empty action={!any && manage ? <Link className="btn" href="/students/import">Import from Excel</Link> : undefined}>{any ? 'No student matches. Try part of the name, or another class.' : 'There are no students yet. Bring in your whole list from Excel, or admit them one at a time.'}</Empty>
        ) : (
          <table className="register"><thead><tr><th>Name</th><th>Admission no.</th><th>Class</th><th>Father</th>{left && <th>Left on</th>}</tr></thead>
            <tbody>{rows.map((r) => <tr key={r.id}><td><Link className="link" href={`/students/${r.id}`}>{r.full_name}</Link></td><td>{r.admission_no}</td><td>{r.class} {campuses > 1 && <Tag>{r.campus}</Tag>}</td><td>{r.father_name ?? ''}</td>{left && <td>{day(r.ends_on)}</td>}</tr>)}</tbody></table>
        )}
      </Sheet>
      {total > SIZE && <nav aria-label="Pages" className="flex items-center gap-4">{page > 1 && <Link className="link" href={link(page - 1)}>Previous</Link>}<span className="text-soft">Page {page} of {Math.ceil(total / SIZE)}</span>{page * SIZE < total && <Link className="link" href={link(page + 1)}>Next</Link>}</nav>}
    </Page>
  )
}
