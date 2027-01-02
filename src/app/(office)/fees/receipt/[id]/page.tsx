import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { need } from '@/lib/auth'
import { PrintButton } from '@/components/print'
import { Back } from '@/components/ui'
import { day, isUuid, rs, stamp } from '@/lib/format'

export const metadata: Metadata = { title: 'Receipt' }
export default async function Receipt({ params }: PageProps<'/fees/receipt/[id]'>) {
  const c = await need('money.read'), { id } = await params
  if (!isUuid(id)) notFound()
  const d = await c.q(async (tx) => {
    const [p] = await tx`select p.*, a.name as account, m.full_name as who, coalesce(s.full_name, 'Name hidden') as name, s.father_name, s.admission_no, b.name as branch, (select count(*)::int from institutify.branches) as branches,
      (select k.name || ' ' || x.name from institutify.enrollments e join institutify.sections x on x.id = e.section_id join institutify.classes k on k.id = x.class_id where e.student_id = p.student_id and e.starts_on <= p.business_date order by e.starts_on desc limit 1) as class,
      (select coalesce(sum(due), 0) from institutify.student_balances where student_id = p.student_id) as due
      from institutify.payments p join institutify.ledger_accounts a on a.id = p.account_id join institutify.memberships m on m.id = p.received_by join institutify.branches b on b.id = p.branch_id left join institutify.students s on s.id = p.student_id where p.id = ${id}`
    return p && { p, school: (await tx`select name, address, phone from institutify.schools where id = ${c.school.id}`)[0], phones: await tx`select g.full_name, g.phone from institutify.student_guardians sg join institutify.guardians g on g.id = sg.guardian_id where sg.student_id = ${p.student_id} order by g.full_name` }
  })
  if (!d) notFound()
  const { p, school } = d, good = p.status === 'posted', wait = p.status === 'pending_verification', left = Number(p.due)
  const now = left > 0 ? `Still owed: ${rs(left)}.` : left < 0 ? `Paid ahead: ${rs(-left)}.` : 'Nothing more is owed.'
  const words = `${school.name}\n${wait ? 'We noted your transfer and are checking it with the bank' : `Receipt ${p.receipt_no}`}: ${rs(p.amount)} for ${p.name}${p.class ? `, ${p.class}` : ''}, ${day(p.paid_on ?? p.business_date)}.${good ? ` ${now}` : ''}`
  return (
    <><div className="no-print"><Back href={`/fees/${p.student_id}`}>{p.name}</Back></div>
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,26rem)_1fr]">
        <section className="border border-ink/50 bg-sheet p-5">
          <p className="text-lg leading-tight font-bold">{school.name}</p><p className="text-sm">{[p.branches > 1 && p.branch, school.address, school.phone].filter(Boolean).join(', ')}</p>
          <h1 className="mt-4 border-t border-ink/50 pt-3">{wait ? 'Transfer being checked' : p.status === 'rejected' ? 'Not found in the bank' : p.status === 'reversed' ? 'Taken back' : 'Receipt'}</h1>
          <p className="mt-1 text-3xl font-bold tabular-nums">{rs(p.amount)}</p>
          <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">{[['Number', p.receipt_no], ['Student', p.name], ['Father', p.father_name], ['Class', p.class], ['Admission no.', p.admission_no], ['Paid', p.mode === 'cash' ? 'In cash' : `To ${p.account}, reference ${p.bank_reference}, on ${day(p.paid_on)}`], ['Received by', p.who], ['Time', stamp(p.received_at, c.school.timezone)]].filter((x) => x[1]).map(([k, v]) => <div key={k} className="contents"><dt className="text-soft">{k}</dt><dd className="font-semibold">{v}</dd></div>)}</dl>
          <p className="mt-3 border-t border-ink/50 pt-3 font-semibold">{good ? now : wait ? 'This is not a receipt yet. It counts after the school finds the money in the bank.' : p.check_note ?? 'This receipt no longer counts.'}</p>
        </section>
        <div className="no-print grid gap-3">
          <div className="flex flex-wrap gap-2"><PrintButton /><Link className="btn" href={`/fees?branch=${p.branch_id}`}>Next student</Link></div>
          {['posted', 'pending_verification'].includes(p.status) && d.phones.map((g) => <a key={g.phone} className="btn-quiet justify-self-start" target="_blank" rel="noreferrer" href={`https://wa.me/${g.phone.replace('+', '')}?text=${encodeURIComponent(words)}`}>Send to {g.full_name} on WhatsApp</a>)}
        </div>
      </div></>
  )
}
