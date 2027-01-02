import type { Metadata } from 'next'
import Link from 'next/link'
import { Empty, More, Page, Sheet, Tag } from '@/components/ui'
import { Choice, Field, Form, Submit } from '@/components/form'
import { Branches, FeeTabs, NoBranch } from '@/components/money'
import { mayIn, moneyPage } from '@/lib/money'
import { addDays, addMonths, count, day, isDate, isUuid, month, monthChoices, monthOf, rs } from '@/lib/format'
import { fines, runMonth } from '../actions'

export const metadata: Metadata = { title: 'Challans' }
const WORD: Record<string, ['good' | 'warn', string]> = { paid: ['good', 'Paid'], part_paid: ['warn', 'Part paid'], unpaid: ['warn', 'Not paid'] }
export default async function Challans({ searchParams }: PageProps<'/fees/challans'>) {
  const { c, sp, branches, branch } = await moneyPage(searchParams)
  if (!branch) return <Page title="Challans"><NoBranch /></Page>
  const M = isDate(sp.month) ? monthOf(sp.month) : monthOf(c.today), section = isUuid(sp.section) ? sp.section : null
  const d = await c.q(async (tx) => ({
    may: await mayIn(tx, branch.id, ['challans.issue']),
    rows: await tx`select h.id, h.challan_no, h.kind, h.total, h.due_date, h.status, coalesce(s.full_name, 'Name hidden') as name, h.student_id, k.name || ' ' || x.name as class, coalesce(t.status, case when h.total = 0 then 'paid' else 'unpaid' end) as paid
      from institutify.challans h left join institutify.students s on s.id = h.student_id left join institutify.enrollments e on e.id = h.enrollment_id left join institutify.sections x on x.id = e.section_id left join institutify.classes k on k.id = x.class_id
      left join institutify.charge_status t on t.source_type = 'challan' and t.source_id = h.id
      where h.branch_id = ${branch.id} and ((h.billing_month = ${M}) or (h.billing_month is null and h.issue_date >= ${M} and h.issue_date < ${addMonths(M, 1)})) ${section ? tx`and e.section_id = ${section}` : tx``} order by k.sort_order, k.name, x.name, name, h.challan_no`,
    run: (await tx`select r.*, m.full_name as who from institutify.challan_runs r join institutify.memberships m on m.id = r.started_by where r.branch_id = ${branch.id} and r.billing_month = ${M} order by r.started_at desc limit 1`)[0],
    skips: await tx`select s.id, coalesce(s.full_name, 'Name hidden') as name, k.reason from institutify.challan_run_skips k left join institutify.students s on s.id = k.student_id
      where k.run_id = (select id from institutify.challan_runs where branch_id = ${branch.id} and billing_month = ${M} order by started_at desc limit 1) order by k.reason, 2`,
    sections: await tx`select x.id, k.name || ' ' || x.name as name, x.academic_year from institutify.sections x join institutify.classes k on k.id = x.class_id where x.branch_id = ${branch.id} order by x.academic_year desc, k.sort_order, k.name, x.name`,
    set: (await tx`select institutify_core.setting(${c.school.id}, ${branch.id}, 'fees.due_day', ${c.today}) as due, institutify_core.setting(${c.school.id}, ${branch.id}, 'fees.late_fine_method', ${c.today}) as fine, institutify_core.setting(${c.school.id}, ${branch.id}, 'fees.late_fine_amount', ${c.today}) as amount`)[0],
  }))
  const live = d.rows.filter((r) => r.status === 'issued'), next = monthOf(c.today) === M || M > c.today ? M : monthOf(c.today)
  const planned = d.set.due ? addDays(next, Number(d.set.due) - 1) : null, due = planned && planned >= c.today ? planned : addDays(c.today, 10)
  return (
    <Page title="Challans" actions={live.length > 0 && <Link className="btn-quiet" href={`/fees/print?branch=${branch.id}&month=${M}${section ? `&section=${section}` : ''}`}>Print {section ? 'this class' : `all ${live.length}`}</Link>}>
      <FeeTabs now="/fees/challans" branch={branch.id} setup={c.can('fees.setup')} /><Branches list={branches} now={branch.id} path="/fees/challans" />
      {d.may.has('challans.issue') && <Sheet title="Make the monthly challans" flush note="For every student in this branch. Pressing it again makes only the missing ones, so nobody is charged twice.">
        <Form action={runMonth} className="grid gap-3 p-4 sm:grid-cols-[1fr_1fr_auto] sm:items-end"><input type="hidden" name="branch" value={branch.id} /><Choice label="Month" name="month" required defaultValue={next} options={monthChoices(c.today, -1, 1)} /><Field label="Last day to pay" name="due" type="date" required defaultValue={due} /><Submit>Make challans</Submit></Form>
        {d.set.fine === 'flat' && <More label={`Add the late fine of ${rs(d.set.amount)}`}><Form action={fines} className="grid gap-3"><input type="hidden" name="branch" value={branch.id} /><p className="text-soft">Every challan that is past its last day and not fully paid gets the fine once.</p><div><Submit small quiet>Add late fines now</Submit></div></Form></More>}
      </Sheet>}
      {d.run && d.skips.length > 0 && <Sheet title={`${count(d.skips.length, 'student')} left out of ${month(M)}`} flush note={`From the last run, by ${d.run.who}. Fix the reason and press the button again.`}><ul>{d.skips.map((k, i) => <li key={i} className="flex flex-wrap justify-between gap-x-6 border-b border-rule px-4 py-2.5 last:border-b-0">{k.id ? <Link className="link" href={`/fees/${k.id}`}>{k.name}</Link> : k.name}<span className="text-soft">{k.reason}</span></li>)}</ul></Sheet>}
      <form className="no-print flex flex-wrap items-end gap-3"><input type="hidden" name="branch" value={branch.id} />
        <div className="min-w-44"><label htmlFor="month" className="mb-1 block font-semibold">Month</label><select id="month" name="month" defaultValue={M} className="input">{monthChoices(c.today, -12, 1).reverse().map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}</select></div>
        <div className="min-w-44"><label htmlFor="section" className="mb-1 block font-semibold">Class</label><select id="section" name="section" defaultValue={section ?? ''} className="input"><option value="">All classes</option>{d.sections.map((s) => <option key={s.id} value={s.id}>{s.name}, {s.academic_year}</option>)}</select></div><button className="btn-quiet">Show</button></form>
      <Sheet title={`${count(live.length, 'challan')} in ${month(M)}`} aside={live.length > 0 && <span className="text-sm text-soft">{rs(live.reduce((a, r) => a + Number(r.total), 0))} in all, {live.filter((r) => r.paid === 'paid').length} paid</span>} flush>
        {d.rows.length === 0 ? <Empty>No challans for this month yet.</Empty> : <table className="register"><thead><tr><th>Challan</th><th>Student</th><th>Class</th><th>Last day</th><th className="text-right">Amount</th><th></th></tr></thead><tbody>{d.rows.map((r) => <tr key={r.id} className={r.status === 'cancelled' ? 'text-soft' : ''}><td className="whitespace-nowrap">{r.status === 'issued' ? <Link className="link" href={`/fees/print?challan=${r.id}`}>{r.challan_no}</Link> : r.challan_no}</td><td>{c.can('students.read') ? <Link className="link" href={`/fees/${r.student_id}`}>{r.name}</Link> : r.name}</td><td className="whitespace-nowrap">{r.class}</td><td className="whitespace-nowrap">{day(r.due_date)}</td><td className="text-right whitespace-nowrap">{rs(r.total)}</td><td>{r.status === 'cancelled' ? <Tag>Cancelled</Tag> : <Tag tone={WORD[r.paid][0]}>{WORD[r.paid][1]}</Tag>}</td></tr>)}</tbody></table>}
      </Sheet>
    </Page>
  )
}
