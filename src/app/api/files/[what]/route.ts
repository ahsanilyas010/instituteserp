import { NextResponse, type NextRequest } from 'next/server'
import writeExcelFile from 'write-excel-file/node'
import { ctx, type Ctx } from '@/lib/auth'
import type { Sql } from '@/lib/db'
import { isDate, isUuid } from '@/lib/format'
import { safeCell } from '@/lib/sheet'

type Rows = Record<string, unknown>[]
const sheet = (name: string, rows: Rows) => {
  const heads = Object.keys(rows[0] ?? { 'No rows': '' })
  return { sheet: name, stickyRowsCount: 1, columns: heads.map((h) => ({ width: Math.min(40, Math.max(h.length, ...rows.slice(0, 200).map((r) => String(r[h] ?? '').length)) + 2) })),
    data: [heads.map((h) => ({ value: h, fontWeight: 'bold' as const })), ...rows.map((r) => heads.map((h) => (typeof r[h] === 'number' ? { value: r[h] as number, type: Number } : { value: safeCell(r[h] instanceof Date ? (r[h] as Date).toISOString() : r[h]), type: String })))] }
}
const contacts = (tx: Sql, section: string | null, phones: boolean) => tx`select k.name as "Class", x.name as "Section", p.name as "Campus", s.admission_no as "Admission no.", s.full_name as "Student", s.father_name as "Father" ${phones ? tx`, g.full_name as "Guardian", sg.relation as "Relation", g.phone as "Phone"` : tx``}
  from institutify.enrollments e join institutify.students s on s.id = e.student_id join institutify.sections x on x.id = e.section_id join institutify.classes k on k.id = x.class_id join institutify.campuses p on p.id = x.campus_id
  ${phones ? tx`left join institutify.student_guardians sg on sg.student_id = s.id left join institutify.guardians g on g.id = sg.guardian_id` : tx``}
  where e.ends_on is null ${section ? tx`and e.section_id = ${section}` : tx``} order by p.name, k.sort_order, x.name, s.full_name`

const dues = (tx: Sql, branch: string | null) => tx`select k.name || ' ' || x.name as "Class", s.admission_no as "Admission no.", s.full_name as "Student", s.father_name as "Father", b.due::float as "Owes", coalesce(u.overdue, 0)::float as "Late", u.late_since as "Late since"
  from (select student_id, branch_id, due from institutify.student_balances where due > 0) b join institutify.students s on s.id = b.student_id left join institutify.student_dues u on u.student_id = b.student_id and u.branch_id = b.branch_id
  join lateral (select section_id from institutify.enrollments e where e.student_id = s.id order by starts_on desc limit 1) e on true join institutify.sections x on x.id = e.section_id join institutify.classes k on k.id = x.class_id
  where true ${branch ? tx`and b.branch_id = ${branch}` : tx``} order by k.sort_order, k.name, x.name, s.full_name`
const payments = (tx: Sql, branch: string | null, from: string | null, to: string | null) => tx`select p.receipt_no as "Receipt", p.business_date as "Day", s.admission_no as "Admission no.", coalesce(s.full_name, 'Name hidden') as "Student", p.amount::float as "Amount", p.mode as "How", a.name as "Into", p.bank_reference as "Bank reference", m.full_name as "Taken by", p.status as "Status"
  from institutify.payments p join institutify.ledger_accounts a on a.id = p.account_id join institutify.memberships m on m.id = p.received_by left join institutify.students s on s.id = p.student_id
  where true ${branch ? tx`and p.branch_id = ${branch}` : tx``} ${from && to ? tx`and p.business_date between ${from} and ${to}` : tx``} order by p.receipt_no`

async function everything(tx: Sql, c: Ctx) {
  return [
    ['Students', await tx`select s.admission_no as "Admission no.", s.full_name as "Name", s.father_name as "Father", s.gender as "Gender", s.date_of_birth as "Date of birth", s.admission_date as "Admitted" from institutify.students s order by s.admission_no`],
    ['Class history', await tx`select s.admission_no as "Admission no.", s.full_name as "Student", b.name as "Branch", p.name as "Campus", k.name as "Class", x.name as "Section", x.academic_year as "Year", e.starts_on as "From", e.ends_on as "To", e.end_reason as "Why it ended" from institutify.enrollments e join institutify.students s on s.id = e.student_id join institutify.sections x on x.id = e.section_id join institutify.classes k on k.id = x.class_id join institutify.campuses p on p.id = x.campus_id join institutify.branches b on b.id = x.branch_id order by s.admission_no, e.starts_on`],
    ['Guardians', await tx`select s.admission_no as "Admission no.", s.full_name as "Student", g.full_name as "Guardian", sg.relation as "Relation", g.phone as "Phone" from institutify.student_guardians sg join institutify.students s on s.id = sg.student_id join institutify.guardians g on g.id = sg.guardian_id order by s.admission_no`],
    ['Attendance', await tx`select m.on_date as "Day", k.name || ' ' || x.name as "Class", s.admission_no as "Admission no.", s.full_name as "Student", m.status as "Mark" from institutify.attendance_marks m join institutify.students s on s.id = m.student_id join institutify.sections x on x.id = m.section_id join institutify.classes k on k.id = x.class_id order by m.on_date, 2, s.full_name`],
    ['Attendance corrections', await tx`select h.on_date as "Day", s.admission_no as "Admission no.", s.full_name as "Student", h.old_status as "Was", h.new_status as "Now", h.reason as "Reason", w.full_name as "By", h.changed_at as "At" from institutify.attendance_mark_changes h join institutify.students s on s.id = h.student_id join institutify.memberships w on w.id = h.changed_by order by h.id`],
    ['Staff', await tx`select l.full_name as "Name", l.email as "Email", l.phone as "Phone", l.status as "Status", (select string_agg(r->>'role', ', ') from jsonb_array_elements(l.roles) r) as "Roles" from institutify.staff_list(${c.school.id}) l`],
    ['Teachers of classes', await tx`select k.name || ' ' || x.name as "Class", m.full_name as "Teacher", t.subject as "Subject", case when t.is_class_teacher then 'yes' end as "Class teacher", t.starts_on as "From", t.ends_on as "To" from institutify.teaching_assignments t join institutify.sections x on x.id = t.section_id join institutify.classes k on k.id = x.class_id join institutify.memberships m on m.id = t.membership_id order by 1, t.starts_on`],
    ['Challans', await tx`select h.challan_no as "Challan", b.name as "Branch", s.admission_no as "Admission no.", s.full_name as "Student", h.kind as "Kind", h.billing_month as "Month", h.issue_date as "Made on", h.due_date as "Last day", h.gross::float as "Before discount", h.discount::float as "Discount", h.total::float as "Amount", h.status as "Status" from institutify.challans h join institutify.students s on s.id = h.student_id join institutify.branches b on b.id = h.branch_id order by h.challan_no`],
    ['Payments', await payments(tx, null, null, null)],
    ['Owed now', await dues(tx, null)],
    ['Expenses', await tx`select x.spent_on as "Day", a.name as "Spent on", x.reason as "For", x.amount::float as "Amount", f.name as "Paid from", m.full_name as "Spent by", x.approval as "Approval" from institutify.expenses x join institutify.ledger_accounts a on a.id = x.category_account join institutify.ledger_accounts f on f.id = x.paid_from join institutify.memberships m on m.id = x.spent_by order by x.spent_on`],
    ['Money journal', await tx`select e.seq::int as "Entry", e.business_date as "Day", e.source_type as "What", a.name as "Account", s.admission_no as "Admission no.", l.debit::float as "In", l.credit::float as "Out", e.memo as "Note" from institutify.journal_lines l join institutify.journal_entries e on e.id = l.entry_id join institutify.ledger_accounts a on a.id = l.account_id left join institutify.students s on s.id = l.student_id order by e.seq, l.id`],
    ['Holidays', await tx`select name as "Name", from_date as "From", to_date as "To" from institutify.holidays order by from_date`],
  ] as [string, Rows][]
}
export async function GET(req: NextRequest, { params }: RouteContext<'/api/files/[what]'>) {
  const { what } = await params, c = await ctx(), sp = req.nextUrl.searchParams, q = sp.get('section'), section = isUuid(q) ? q : null, b = sp.get('branch'), branch = isUuid(b) ? b : null, from = sp.get('from'), to = sp.get('to')
  const right = { contacts: 'contacts.read', class: 'students.read', everything: 'export.full', dues: 'money.read', payments: 'money.read' }[what]
  if (!right || !c.can(right)) return new NextResponse('Not allowed', { status: 403 })
  const sheets = await c.q(async (tx) => {
    const list = what === 'everything' ? await everything(tx, c) : what === 'dues' ? [['Who owes', await dues(tx, branch)] as [string, Rows]] : what === 'payments' ? [['Payments', await payments(tx, branch, isDate(from) ? from : null, isDate(to) ? to : null)] as [string, Rows]] : [['Class list', await contacts(tx, section, what === 'contacts')] as [string, Rows]]
    // written before the file leaves, in the same transaction
    await tx`select institutify.log_export(${c.school.id}, ${what === 'everything' ? 'everything' : ({ contacts: 'contact list', dues: 'list of dues', payments: 'payments list' } as Record<string, string>)[what] ?? 'class list'}, ${list.reduce((a, l) => a + l[1].length, 0)})`
    return list
  })
  const file = await writeExcelFile(sheets.map(([n, r]) => sheet(n, r)) as never).toBuffer()
  return new NextResponse(new Uint8Array(file), { headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="${c.school.slug}-${what}-${c.today}.xlsx"`, 'Cache-Control': 'private, no-store' } })
}
