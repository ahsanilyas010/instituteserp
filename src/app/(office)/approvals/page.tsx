import type { Metadata } from 'next'
import Link from 'next/link'
import { Empty, More, Page, Sheet } from '@/components/ui'
import { Field, Form, Submit } from '@/components/form'
import { Branches, NoBranch } from '@/components/money'
import { moneyPage, waiting, type Waiting } from '@/lib/money'
import { rs, stamp } from '@/lib/format'
import { decide } from '../cash/actions'

export const metadata: Metadata = { title: 'Approvals' }
const TITLE: Record<string, string> = { expense: 'Expense', change: 'Fee change', credit: 'Waiver', reversal: 'Wrong receipt', transfer: 'Bank transfer' }
export default async function Approvals({ searchParams }: PageProps<'/approvals'>) {
  const { c, branches, branch } = await moneyPage(searchParams)
  if (!branch) return <Page title="Approvals"><NoBranch /></Page>
  const rows = await c.q((tx) => waiting(tx, branch.id, c.me.membership_id)), mine = rows.filter((r) => r.can), rest = rows.filter((r) => !r.can)
  const What = ({ w }: { w: Waiting }) => <div className="px-4 py-3"><p><strong>{TITLE[w.kind]}{w.amount !== null && `, ${w.percent ? `${Number(w.amount)}%` : rs(w.amount)}`}</strong>{w.student && <> for {w.student_id && c.can('students.read') ? <Link className="link" href={`/fees/${w.student_id}`}>{w.student}</Link> : w.student}</>}</p><p>{w.about}{w.reason && `. Reason: ${w.reason}`}</p><p className="text-sm text-soft">{w.kind === 'transfer' ? 'Entered' : 'Asked'} by {w.asked_by}, {stamp(w.at, c.school.timezone)}</p></div>
  return (
    <Page title="Approvals" lead="Nobody approves what they asked for or spent themselves. What waits here is not counted yet, except an expense: that money is already gone.">
      <Branches list={branches} now={branch.id} path="/approvals" />
      <Sheet title="For you to decide" flush>{mine.length === 0 ? <Empty>Nothing waits for you.</Empty> : <ul>{mine.map((w) => { const key = <><input type="hidden" name="id" value={w.id} /><input type="hidden" name="kind" value={w.kind} /></>, bank = w.kind === 'transfer'; return (
        <li key={w.id} className="border-b border-rule last:border-b-0"><What w={w} /><Form action={decide} className="px-4 pb-3">{key}<input type="hidden" name="say" value="yes" /><Submit small>{bank ? 'It is in the bank' : 'Approve'}</Submit></Form>
          <More label={bank ? 'It is not there' : 'Refuse'}><Form action={decide} className="grid gap-3">{key}<input type="hidden" name="say" value="no" /><Field label="Why" name="note" required hint={w.kind === 'expense' ? 'The money is then owed back by the person who spent it.' : 'The person who asked sees this.'} /><div><Submit small quiet danger>{bank ? 'Not found' : 'Refuse'}</Submit></div></Form></More></li>) })}</ul>}</Sheet>
      {rest.length > 0 && <Sheet title="Waiting for someone else" flush><ul>{rest.map((w) => <li key={w.id} className="border-b border-rule last:border-b-0"><What w={w} /><p className="-mt-2 px-4 pb-3 text-sm text-late">{w.kind === 'transfer' ? 'Someone else has to find it in the bank' : `Waits for: ${w.role}`}</p></li>)}</ul></Sheet>}
    </Page>
  )
}
