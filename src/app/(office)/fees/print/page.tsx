import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { need } from '@/lib/auth'
import { Back } from '@/components/ui'
import { PrintButton } from '@/components/print'
import { day, isDate, isUuid, month, rs } from '@/lib/format'

export const metadata: Metadata = { title: 'Print challans' }
export default async function Print({ searchParams }: PageProps<'/fees/print'>) {
  const c = await need('money.read'), sp = await searchParams, one = isUuid(sp.challan) ? sp.challan : null, branch = isUuid(sp.branch) ? sp.branch : null, M = isDate(sp.month) ? sp.month : null, section = isUuid(sp.section) ? sp.section : null
  if (!one && !(branch && M)) notFound()
  const { rows, school } = await c.q(async (tx) => ({
    school: (await tx`select name, address, phone from institutify.schools where id = ${c.school.id}`)[0],
    rows: await tx`select h.id, h.challan_no, h.billing_month, h.issue_date, h.due_date, h.gross, h.discount, h.total, h.arrears_shown, coalesce(s.full_name, 'Name hidden') as name, s.father_name, s.admission_no, k.name || ' ' || x.name as class, b.name as branch, (select count(*)::int from institutify.branches) as branches,
      (select jsonb_agg(jsonb_build_object('name', f.name, 'gross', l.gross) order by f.name) from institutify.challan_lines l join institutify.fee_heads f on f.id = l.fee_head_id where l.challan_id = h.id) as lines
      from institutify.challans h join institutify.branches b on b.id = h.branch_id left join institutify.students s on s.id = h.student_id left join institutify.enrollments e on e.id = h.enrollment_id left join institutify.sections x on x.id = e.section_id left join institutify.classes k on k.id = x.class_id
      where h.status = 'issued' and ${one ? tx`h.id = ${one}` : tx`h.branch_id = ${branch} and h.billing_month = ${M} ${section ? tx`and e.section_id = ${section}` : tx``}`} order by k.sort_order, k.name, x.name, name`,
  }))
  if (!rows.length) notFound()
  return (
    <><div className="no-print mb-6 flex flex-wrap items-center justify-between gap-4"><div><Back href={`/fees/challans${branch ? `?branch=${branch}&month=${M}` : ''}`}>Challans</Back><p className="text-soft">Each sheet has a copy for the parent and one for the school. To get a PDF, choose “Save as PDF” in the print window.</p></div><PrintButton /></div>
      {rows.map((r) => { const old = Number(r.arrears_shown), lines = (r.lines ?? [{ name: 'Fee', gross: r.gross }]) as { name: string; gross: number }[]; return (
        <section key={r.id} className="challan mb-8 grid gap-6 bg-sheet p-4 sm:grid-cols-2">{['Parent’s copy', 'School’s copy'].map((copy) => (
          <div key={copy} className="border border-ink/50 p-4 text-sm"><div className="flex justify-between gap-3 border-b border-ink/50 pb-2"><div><p className="text-base leading-tight font-bold">{school.name}</p><p>{[r.branches > 1 && r.branch, school.address, school.phone].filter(Boolean).join(', ')}</p></div><p className="shrink-0 text-right">{copy}<br /><strong>{r.challan_no}</strong></p></div>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-0.5 py-2">{[['Student', r.name], ['Father', r.father_name], ['Class', r.class], ['Admission no.', r.admission_no], ['For', r.billing_month ? month(r.billing_month) : lines.map((l) => l.name).join(', ')], ['Made on', day(r.issue_date)]].filter((x) => x[1]).map(([k, v]) => <div key={k} className="contents"><dt className="text-soft">{k}</dt><dd className="font-semibold">{v}</dd></div>)}</dl>
            <table className="w-full border-y border-ink/50"><tbody>{lines.map((l, i) => <tr key={i}><td className="py-0.5">{l.name}</td><td className="text-right">{rs(l.gross)}</td></tr>)}{Number(r.discount) > 0 && <tr><td className="py-0.5">Discount</td><td className="text-right">−{rs(r.discount)}</td></tr>}{old !== 0 && <><tr><td className="py-0.5">This challan</td><td className="text-right">{rs(r.total)}</td></tr><tr><td className="py-0.5">{old > 0 ? 'Still owed from before' : 'Paid ahead'}</td><td className="text-right">{rs(old)}</td></tr></>}
              <tr className="border-t border-ink/50 text-base font-bold"><td className="py-1.5">To pay by {day(r.due_date)}</td><td className="text-right">{rs(Math.max(0, Number(r.total) + old))}</td></tr></tbody></table>
            <p className="pt-2">Your payment counts only with a receipt from the school’s system. If you do not get one the same day, call the school{school.phone && ` on ${school.phone}`}.</p></div>))}</section>) })}</>
  )
}
