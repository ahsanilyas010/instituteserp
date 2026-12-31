import type { Metadata } from 'next'
import { randomUUID } from 'node:crypto'
import Link from 'next/link'
import { Empty, Page, Sheet, Tag } from '@/components/ui'
import { Choice, Field, Form, Submit } from '@/components/form'
import { Branches, NoBranch } from '@/components/money'
import { accounts, mayIn, moneyPage, myCash } from '@/lib/money'
import { addMonths, day, isDate, month, monthChoices, monthOf, rs } from '@/lib/format'
import { spend } from '../cash/actions'

export const metadata: Metadata = { title: 'Expenses' }
const WORD: Record<string, ['good' | 'warn' | 'soft', string]> = { pending: ['warn', 'Waits for approval'], approved: ['good', 'Approved'], rejected: ['warn', 'Refused'], not_needed: ['soft', 'No approval needed'] }
export default async function Expenses({ searchParams }: PageProps<'/expenses'>) {
  const { c, sp, branches, branch } = await moneyPage(searchParams)
  if (!branch) return <Page title="Expenses"><NoBranch /></Page>
  const M = isDate(sp.month) ? monthOf(sp.month) : monthOf(c.today)
  const d = await c.q(async (tx) => ({
    may: await mayIn(tx, branch.id, ['expenses.enter']), mine: await myCash(tx, c, branch.id), all: (await accounts(tx, branch.id, ['expense', 'owner_drawings', 'bank', 'wallet', 'owner_account'])).filter((a) => a.active),
    people: await tx`select id, full_name from institutify.memberships where status = 'active' order by 2`,
    rows: await tx`select x.*, a.name as category, f.name as paid_from_name, s.full_name as spent_name, e.full_name as entered_name, z.full_name as decided_name, r.name as role from institutify.expenses x join institutify.ledger_accounts a on a.id = x.category_account join institutify.ledger_accounts f on f.id = x.paid_from join institutify.memberships s on s.id = x.spent_by join institutify.memberships e on e.id = x.entered_by left join institutify.memberships z on z.id = x.decided_by left join institutify.roles r on r.id = x.needs_role
      where x.branch_id = ${branch.id} and x.spent_on >= ${M} and x.spent_on < ${addMonths(M, 1)} order by x.spent_on desc, x.id`,
  }))
  const kinds = d.all.filter((a) => a.kind === 'expense'), from = [...(d.mine && Number(d.mine.balance) > 0 ? [{ value: d.mine.id, label: `Your cash (${rs(d.mine.balance)})` }] : []), ...d.all.filter((a) => ['bank', 'wallet', 'owner_account'].includes(a.kind)).map((a) => ({ value: a.id, label: a.name }))]
  const counted = d.rows.filter((r) => r.approval !== 'rejected')
  return (
    <Page title="Expenses">
      <Branches list={branches} now={branch.id} path="/expenses" />
      {d.may.has('expenses.enter') && <Sheet title="Write down an expense">{kinds.length === 0 ? <p className="text-soft">{c.can('fees.setup') ? <>First add what the school spends on, such as Electricity, under <Link className="link" href={`/fees/setup?branch=${branch.id}`}>Fees, Set up</Link>.</> : 'The owner first adds what the school spends on, under Fees, Set up.'}</p> : from.length === 0 ? <p className="text-soft">You hold no cash, and there is no bank account yet. Whoever holds the cash enters what was spent from it.</p> : (
        <Form action={spend} className="grid gap-3 sm:grid-cols-2"><input type="hidden" name="key" value={randomUUID()} /><Field label="Amount" name="amount" inputMode="numeric" required /><Choice label="Spent on" name="category" required empty="Choose" options={[...kinds.map((a) => ({ value: a.id, label: a.name })), ...d.all.filter((a) => a.kind === 'owner_drawings').map((a) => ({ value: a.id, label: 'Taken by the owner, not a school cost' }))]} /><Field label="What for" name="reason" required /><Choice label="Paid from" name="from" required defaultValue={from[0].value} options={from} /><Choice label="Who spent it" name="by" required defaultValue={c.me.membership_id} options={d.people.map((p) => ({ value: p.id, label: p.full_name }))} /><div className="self-end"><Submit>Save expense</Submit></div></Form>)}</Sheet>}
      <form className="no-print flex items-end gap-3"><input type="hidden" name="branch" value={branch.id} /><div className="min-w-44"><label htmlFor="month" className="mb-1 block font-semibold">Month</label><select id="month" name="month" defaultValue={M} className="input">{monthChoices(c.today, -12, 0).reverse().map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}</select></div><button className="btn-quiet">Show</button></form>
      <Sheet title={`${rs(counted.reduce((a, r) => a + Number(r.amount), 0))} in ${month(M)}`} flush>{d.rows.length === 0 ? <Empty>No expense in this month.</Empty> : <table className="register"><thead><tr><th>Day</th><th>For</th><th>Paid from</th><th>Spent by</th><th>Approval</th><th className="text-right">Amount</th></tr></thead><tbody>{d.rows.map((r) => <tr key={r.id}><td className="whitespace-nowrap">{day(r.spent_on)}</td><td><strong>{r.category}</strong><span className="block text-sm text-soft">{r.reason}</span></td><td>{r.paid_from_name}</td><td>{r.spent_name}{r.entered_name !== r.spent_name && <span className="block text-sm text-soft">entered by {r.entered_name}</span>}</td><td><Tag tone={WORD[r.approval][0]}>{WORD[r.approval][1]}</Tag><span className="block text-sm text-soft">{r.approval === 'pending' ? r.role ?? 'Owner / CEO' : r.decided_name}{r.decision_note && `: ${r.decision_note}`}</span></td><td className={`text-right font-semibold whitespace-nowrap ${r.approval === 'rejected' ? 'text-soft line-through' : ''}`}>{rs(r.amount)}</td></tr>)}</tbody></table>}</Sheet>
    </Page>
  )
}
