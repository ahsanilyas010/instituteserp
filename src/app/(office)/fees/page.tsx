import type { Metadata } from 'next'
import Link from 'next/link'
import { Empty, Page, Sheet } from '@/components/ui'
import { Branches, Due, FeeTabs, Figures, NoBranch } from '@/components/money'
import { moneyPage } from '@/lib/money'
import { count, day, isUuid, month, monthOf, rs } from '@/lib/format'

export const metadata: Metadata = { title: 'Fees' }
const SIZE = 50
export default async function Fees({ searchParams }: PageProps<'/fees'>) {
  const { c, sp, branches, branch } = await moneyPage(searchParams)
  if (!branch) return <Page title="Fees"><NoBranch /></Page>
  const q = String(sp.q ?? '').trim(), show = sp.show === 'late' ? 'late' : sp.show === 'all' ? 'all' : 'owing', section = isUuid(sp.section) ? sp.section : null, page = Math.max(1, Number(sp.page) || 1), M = monthOf(c.today)
  const d = await c.q(async (tx) => {
    const like = `%${q.replace(/[%_\\]/g, '\\$&')}%`
    const from = tx`from institutify.students s join lateral (select * from institutify.enrollments e where e.student_id = s.id and e.branch_id = ${branch.id} order by starts_on desc limit 1) e on true
      join institutify.sections x on x.id = e.section_id join institutify.classes k on k.id = x.class_id
      left join institutify.student_balances b on b.student_id = s.id and b.branch_id = ${branch.id} left join institutify.student_dues u on u.student_id = s.id and u.branch_id = ${branch.id}
      where true ${section ? tx`and e.section_id = ${section}` : tx``} ${q ? tx`and (s.full_name ilike ${like} or s.admission_no ilike ${like} or s.father_name ilike ${like}
        or exists (select 1 from institutify.student_guardians sg join institutify.guardians g on g.id = sg.guardian_id where sg.student_id = s.id and (g.full_name ilike ${like} or (${/\d{4}/.test(q)} and g.phone like '%' || right(regexp_replace(${q}, '\\D', '', 'g'), 9) || '%'))))`
        : show === 'late' ? tx`and u.overdue > 0` : show === 'owing' ? tx`and b.due > 0` : tx`and e.ends_on is null`}`
    return {
      rows: await tx`select s.id, s.full_name, s.admission_no, s.father_name, k.name || ' ' || x.name as class, e.ends_on, coalesce(b.due, 0) as due, coalesce(u.overdue, 0) as overdue, u.late_since ${from} order by ${q || show === 'all' ? tx`k.sort_order, k.name, x.name, s.full_name` : tx`coalesce(u.overdue, 0) desc, b.due desc, s.full_name`} limit ${SIZE} offset ${(page - 1) * SIZE}`,
      n: (await tx`select count(*)::int as n ${from}`)[0].n as number,
      sum: (await tx`select (select coalesce(sum(due) filter (where due > 0), 0) from institutify.student_balances where branch_id = ${branch.id}) as owed, (select coalesce(sum(-due) filter (where due < 0), 0) from institutify.student_balances where branch_id = ${branch.id}) as ahead,
        (select coalesce(sum(overdue), 0) from institutify.student_dues where branch_id = ${branch.id}) as overdue, (select count(*)::int from institutify.student_dues where branch_id = ${branch.id} and overdue > 0) as late,
        (select coalesce(sum(amount), 0) from institutify.payments where branch_id = ${branch.id} and status = 'posted' and business_date >= ${M}) as got, (select coalesce(sum(amount), 0) from institutify.payments where branch_id = ${branch.id} and status = 'posted' and business_date = ${c.today}) as got_today,
        (select count(*)::int from institutify.challans where branch_id = ${branch.id} and billing_month = ${M} and status = 'issued') as made`)[0],
      sections: await tx`select x.id, k.name || ' ' || x.name as name, x.academic_year from institutify.sections x join institutify.classes k on k.id = x.class_id where x.branch_id = ${branch.id} order by x.academic_year desc, k.sort_order, k.name, x.name`,
      priced: (await tx`select exists (select 1 from institutify.fee_structures where branch_id = ${branch.id}) as y`)[0].y as boolean,
    }
  })
  const link = (o: Record<string, string>) => `/fees?${new URLSearchParams({ branch: branch.id, ...(q && { q }), ...(section && { section }), show, ...o })}`
  const names = c.can('students.read')
  return (
    <Page title="Fees" lead="Find a student to take a payment, or see who still owes.">
      <FeeTabs now="/fees" branch={branch.id} setup={c.can('fees.setup')} /><Branches list={branches} now={branch.id} path="/fees" />
      {!d.priced && <Sheet><p><strong>No prices yet.</strong> {c.can('fees.setup') ? <>Start with <Link className="link" href={`/fees/setup?branch=${branch.id}`}>the fee of each class</Link>. After that the monthly challans can be made.</> : 'The owner sets the fee of each class first. After that the monthly challans can be made.'}</p></Sheet>}
      <Sheet flush><Figures items={[['Students owe', rs(d.sum.owed), Number(d.sum.ahead) > 0 && `${rs(d.sum.ahead)} paid ahead`], ['Of this, late', rs(d.sum.overdue), count(d.sum.late, 'student')], [`Received in ${month(M).split(' ')[0]}`, rs(d.sum.got), `${rs(d.sum.got_today)} today`], [`Challans for ${month(M).split(' ')[0]}`, d.sum.made, d.sum.made === 0 && 'not made yet']]} /></Sheet>
      {!names ? <Sheet flush><Empty>Your role shows amounts, not the names of students.</Empty></Sheet> : <>
        <form className="no-print flex flex-wrap items-end gap-3" role="search"><input type="hidden" name="branch" value={branch.id} />
          <div className="min-w-56 flex-1"><label htmlFor="q" className="mb-1 block font-semibold">Find a student</label><input id="q" name="q" defaultValue={q} className="input" placeholder="Name, admission number or phone" /></div>
          <div className="min-w-40"><label htmlFor="section" className="mb-1 block font-semibold">Class</label><select id="section" name="section" defaultValue={section ?? ''} className="input"><option value="">All classes</option>{d.sections.map((s) => <option key={s.id} value={s.id}>{s.name}, {s.academic_year}</option>)}</select></div>
          <div className="min-w-40"><label htmlFor="show" className="mb-1 block font-semibold">Who</label><select id="show" name="show" defaultValue={show} className="input"><option value="owing">Who owes</option><option value="late">Who is late</option><option value="all">Everyone</option></select></div>
          <button className="btn">Show</button></form>
        <Sheet flush title={q ? count(d.n, 'student') : show === 'late' ? `${count(d.n, 'student')} late` : show === 'owing' ? `${count(d.n, 'student owes', 'students owe')}` : count(d.n, 'student')} aside={d.n > 0 && <a className="link no-print text-sm" href={`/api/files/dues?branch=${branch.id}`} download>Download who owes</a>}>
          {d.rows.length === 0 ? <Empty>{q ? 'No student matches. Try part of the name, or the admission number.' : show === 'late' ? 'Nobody is late.' : show === 'owing' ? 'Nobody owes anything.' : 'There are no students here.'}</Empty> : (
            <table className="register"><thead><tr><th>Student</th><th className="max-sm:hidden">Admission no.</th><th>Class</th><th className="max-sm:hidden">Father</th><th className="text-right">Owes</th><th className="text-right">Late</th><th className="max-sm:hidden">Since</th></tr></thead>
              <tbody>{d.rows.map((r) => <tr key={r.id}><td><Link className="link" href={`/fees/${r.id}`}>{r.full_name}</Link>{r.ends_on && <span className="text-sm text-late"> left</span>}</td><td className="max-sm:hidden">{r.admission_no}</td><td className="whitespace-nowrap">{r.class}</td><td className="max-sm:hidden">{r.father_name}</td><td className="text-right whitespace-nowrap"><Due v={r.due} /></td><td className="text-right font-semibold whitespace-nowrap text-late">{Number(r.overdue) > 0 && rs(r.overdue)}</td><td className="text-sm whitespace-nowrap text-soft max-sm:hidden">{Number(r.overdue) > 0 && day(r.late_since)}</td></tr>)}</tbody></table>)}
        </Sheet>
        {d.n > SIZE && <nav aria-label="Pages" className="no-print flex items-center gap-4">{page > 1 && <Link className="link" href={link({ page: String(page - 1) })}>Previous</Link>}<span className="text-soft">Page {page} of {Math.ceil(d.n / SIZE)}</span>{page * SIZE < d.n && <Link className="link" href={link({ page: String(page + 1) })}>Next</Link>}</nav>}</>}
    </Page>
  )
}
