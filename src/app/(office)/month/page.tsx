import type { Metadata } from 'next'
import { Empty, Page, Sheet, Tag } from '@/components/ui'
import { Field, Form, Submit } from '@/components/form'
import { PrintButton } from '@/components/print'
import { Branches, NoBranch } from '@/components/money'
import { mayIn, moneyPage } from '@/lib/money'
import { count, day, isDate, month, monthChoices, monthOf, rs, stamp } from '@/lib/format'
import { closeMonth, reviewMonth } from '../cash/actions'

export const metadata: Metadata = { title: 'Month report' }
type Part = { name: string; kind: string; amount: number }
type Report = { money_in: Part[]; money_out: Part[]; held: Part[]; billed: number; fines: number; discounts: number; waivers: number; write_offs: number; collected: number; old_dues_added: number; dues_before: number; dues_after: number; cancelled_challans: number; reversed_receipts: number; cash_differences: { name: string; day: string; amount: number; reason: string }[]; not_checked: { reason: string; amount: number; by: string; day: string }[] }
const sum = (p: Part[]) => p.reduce((a, x) => a + Number(x.amount), 0)
const Lines = ({ rows, total }: { rows: [string, number][]; total: [string, number] }) => <dl className="p-4">{rows.map(([k, v]) => <div key={k} className="flex justify-between gap-4 py-1"><dt>{k}</dt><dd className="tabular-nums">{rs(v)}</dd></div>)}<div className="mt-1 flex justify-between gap-4 border-t border-rule pt-2 font-bold"><dt>{total[0]}</dt><dd className="tabular-nums">{rs(total[1])}</dd></div></dl>
export default async function Month({ searchParams }: PageProps<'/month'>) {
  const { c, sp, branches, branch } = await moneyPage(searchParams)
  if (!branch) return <Page title="Month report"><NoBranch /></Page>
  const M = isDate(sp.month) ? monthOf(sp.month) : monthOf(c.today)
  const d = await c.q(async (tx) => {
    const closed = (await tx`select x.*, a.full_name as closer, b.full_name as reviewer from institutify.month_closings x join institutify.memberships a on a.id = x.closed_by left join institutify.memberships b on b.id = x.reviewed_by where x.branch_id = ${branch.id} and x.month = ${M}`)[0]
    return { closed, r: (closed?.snapshot ?? (await tx`select institutify.month_report(${branch.id}, ${M}) as r`)[0].r) as Report, blocks: closed ? [] : await tx`select what from institutify.month_blocks(${branch.id}, ${M})`, may: await mayIn(tx, branch.id, ['month.close', 'month.review']),
      noReviewer: (await tx`select institutify_core.setting(${c.school.id}, null, 'school.reviewer', ${c.today}) = '"none"' as y`)[0].y as boolean | null }
  })
  const r = d.r, inn = sum(r.money_in), out = sum(r.money_out), n = Number
  return (
    <Page title={month(M)} lead={d.closed ? <>Closed by {d.closed.closer} on {stamp(d.closed.closed_at, c.school.timezone)}. {d.closed.reviewer ? <Tag tone="good">Checked by {d.closed.reviewer}</Tag> : <Tag tone="warn">Not checked by anyone else yet</Tag>}</> : 'Not closed yet, so the numbers can still change.'} actions={<PrintButton />}>
      <Branches list={branches} now={branch.id} path={`/month?month=${M}`} />
      <form className="no-print flex items-end gap-3"><input type="hidden" name="branch" value={branch.id} /><div className="min-w-44"><label htmlFor="month" className="mb-1 block font-semibold">Month</label><select id="month" name="month" defaultValue={M} className="input">{monthChoices(c.today, -24, 0).reverse().map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}</select></div><button className="btn-quiet">Show</button></form>
      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Sheet title="Money that came and went" flush note="What was really received and spent."><Lines rows={r.money_in.map((p) => [p.name, n(p.amount)])} total={['Received', inn]} /><div className="border-t border-rule" /><Lines rows={r.money_out.map((p) => [p.kind === 'owner_drawings' ? 'Taken by the owner' : p.name, n(p.amount)])} total={['Spent', out]} /><p className="flex justify-between border-t-2 border-ink/60 px-4 py-3 text-lg font-bold"><span>{inn - out < 0 ? 'More spent than received' : 'Left over'}</span><span className="tabular-nums">{rs(inn - out)}</span></p></Sheet>
        <Sheet title="Fees charged and collected" flush note="What students owed, and how it changed."><Lines rows={([['Owed at the start', n(r.dues_before)], ['Old dues entered', n(r.old_dues_added)], ['Charged', n(r.billed)], ['Late fines', n(r.fines)], ['Discounts', -n(r.discounts)], ['Waivers', -n(r.waivers)], ['Given up', -n(r.write_offs)], ['Collected', -n(r.collected)]] as [string, number][]).filter(([k, v]) => v !== 0 || ['Owed at the start', 'Charged', 'Collected'].includes(k))} total={['Owed at the end', n(r.dues_after)]} /></Sheet>
        <Sheet title="Where the money is at the end" flush>{r.held.length === 0 ? <Empty>Nothing is held.</Empty> : <Lines rows={r.held.map((p) => [p.kind === 'due_from_staff' ? p.name.replace(/ [0-9a-f]{8}$/, '') : p.name, n(p.amount)])} total={['In all', sum(r.held)]} />}</Sheet>
        <Sheet title="Worth a look" flush><ul>{[...r.not_checked.map((x) => `${rs(x.amount)} spent by ${x.by} on ${day(x.day)} was not approved by anyone else: ${x.reason}`), ...r.cash_differences.map((x) => `${x.name} was ${n(x.amount) < 0 ? 'short by' : 'over by'} ${rs(Math.abs(n(x.amount)))} on ${day(x.day)}: ${x.reason}`), ...(n(r.reversed_receipts) ? [`${count(n(r.reversed_receipts), 'receipt was', 'receipts were')} taken back`] : []), ...(n(r.cancelled_challans) ? [`${count(n(r.cancelled_challans), 'challan was', 'challans were')} cancelled`] : []), ...(d.noReviewer ? ['This school has no independent reviewer, so nobody checks the owner.'] : [])].map((t, i) => <li key={i} className="border-b border-rule px-4 py-3 last:border-b-0">{t}</li>)}</ul>{!r.not_checked.length && !r.cash_differences.length && !n(r.reversed_receipts) && !n(r.cancelled_challans) && !d.noReviewer && <Empty>Nothing unusual.</Empty>}</Sheet>
      </div>
      {!d.closed && d.may.has('month.close') && <div className="no-print"><Sheet title="Close the month">{d.blocks.length > 0 ? <><p>These come first:</p><ul className="mt-2 list-disc pl-5">{d.blocks.map((b, i) => <li key={i}>{b.what}</li>)}</ul></> : <Form action={closeMonth} className="grid gap-3"><input type="hidden" name="branch" value={branch.id} /><input type="hidden" name="month" value={M} /><p>Everything is settled. Closing keeps these numbers as they are and locks the month.</p><div><Submit>Close {month(M)}</Submit></div></Form>}</Sheet></div>}
      {d.closed && !d.closed.reviewer && d.may.has('month.review') && d.closed.closed_by !== c.me.membership_id && <div className="no-print"><Sheet title="Check this month"><Form action={reviewMonth} className="grid max-w-md gap-3"><input type="hidden" name="id" value={d.closed.id} /><Field label="Note" name="note" hint="For example what you compared it with." /><div><Submit>Sign as checked</Submit></div></Form></Sheet></div>}
      {d.closed?.review_note && <p className="text-soft">{d.closed.reviewer}: {d.closed.review_note}</p>}
    </Page>
  )
}
