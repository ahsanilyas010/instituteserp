import type { Metadata } from 'next'
import Link from 'next/link'
import { Empty, Page, Sheet, Tag } from '@/components/ui'
import { Branches, FeeTabs, NoBranch } from '@/components/money'
import { moneyPage } from '@/lib/money'
import { count, day, isDate, monthOf, rs } from '@/lib/format'

export const metadata: Metadata = { title: 'Payments' }
export default async function Payments({ searchParams }: PageProps<'/fees/payments'>) {
  const { c, sp, branches, branch } = await moneyPage(searchParams)
  if (!branch) return <Page title="Payments"><NoBranch /></Page>
  const from = isDate(sp.from) ? sp.from : monthOf(c.today), to = isDate(sp.to) ? sp.to : c.today
  const d = await c.q(async (tx) => ({
    rows: await tx`select p.id, p.receipt_no, p.business_date, p.amount, p.status, p.mode, p.bank_reference, p.student_id, a.name as account, m.full_name as who, coalesce(s.full_name, 'Name hidden') as name from institutify.payments p join institutify.ledger_accounts a on a.id = p.account_id join institutify.memberships m on m.id = p.received_by left join institutify.students s on s.id = p.student_id
      where p.branch_id = ${branch.id} and p.business_date between ${from} and ${to} order by p.received_at desc limit 500`,
    sums: await tx`select a.name, count(*)::int as n, sum(p.amount) as amount from institutify.payments p join institutify.ledger_accounts a on a.id = p.account_id where p.branch_id = ${branch.id} and p.status = 'posted' and p.business_date between ${from} and ${to} group by 1 order by 3 desc`,
    wait: (await tx`select count(*)::int as n from institutify.payments where branch_id = ${branch.id} and status = 'pending_verification'`)[0].n as number,
  }))
  const total = d.sums.reduce((a, s) => a + Number(s.amount), 0)
  return (
    <Page title="Payments" lead="What came in, where it went and who took it." actions={<a className="btn-quiet" href={`/api/files/payments?branch=${branch.id}&from=${from}&to=${to}`} download>Download</a>}>
      <FeeTabs now="/fees/payments" branch={branch.id} setup={c.can('fees.setup')} /><Branches list={branches} now={branch.id} path="/fees/payments" />
      {d.wait > 0 && <p>{count(d.wait, 'bank transfer waits', 'bank transfers wait')} to be checked. <Link className="link" href={`/approvals?branch=${branch.id}`}>See them</Link></p>}
      <form className="no-print flex flex-wrap items-end gap-3"><input type="hidden" name="branch" value={branch.id} />{[['from', 'From', from], ['to', 'To', to]].map(([n, l, v]) => <div key={n}><label htmlFor={n} className="mb-1 block font-semibold">{l}</label><input id={n} name={n} type="date" defaultValue={v} className="input" /></div>)}<button className="btn-quiet">Show</button></form>
      <Sheet title={`${rs(total)} received`} flush note={`${day(from)} to ${day(to)}. Transfers count from the day they were found in the bank.`}>{d.sums.length === 0 ? <Empty>No payment in these days.</Empty> : <table className="register"><thead><tr><th>Into</th><th className="text-right">Receipts</th><th className="text-right">Amount</th></tr></thead><tbody>{d.sums.map((s) => <tr key={s.name}><td>{s.name}</td><td className="text-right">{s.n}</td><td className="text-right font-semibold">{rs(s.amount)}</td></tr>)}</tbody></table>}</Sheet>
      {d.rows.length > 0 && <Sheet title="Every payment" flush note={d.rows.length === 500 ? 'The newest 500. The download has all of them.' : undefined}><table className="register"><thead><tr><th>Receipt</th><th>Day</th><th>Student</th><th>How</th><th>Taken by</th><th className="text-right">Amount</th></tr></thead><tbody>{d.rows.map((p) => <tr key={p.id}><td className="whitespace-nowrap"><Link className="link" href={`/fees/receipt/${p.id}`}>{p.receipt_no}</Link></td><td className="whitespace-nowrap">{day(p.business_date)}</td><td>{p.name}</td><td>{p.mode === 'cash' ? 'Cash' : `${p.account}, ${p.bank_reference}`} {p.status === 'pending_verification' && <Tag tone="warn">Being checked</Tag>}{p.status === 'rejected' && <Tag tone="warn">Not found</Tag>}{p.status === 'reversed' && <Tag tone="warn">Taken back</Tag>}</td><td>{p.who}</td><td className={`text-right whitespace-nowrap ${['rejected', 'reversed'].includes(p.status) ? 'text-soft line-through' : p.status === 'posted' ? '' : 'text-soft'}`}>{rs(p.amount)}</td></tr>)}</tbody></table></Sheet>}
    </Page>
  )
}
