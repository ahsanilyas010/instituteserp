import { NextResponse, type NextRequest } from 'next/server'
import writeExcelFile from 'write-excel-file/node'
import { ctx, type Ctx } from '@/lib/auth'
import type { Sql } from '@/lib/db'
import { isUuid } from '@/lib/format'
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

async function everything(tx: Sql, c: Ctx) {
  return [
    ['Students', await tx`select s.admission_no as "Admission no.", s.full_name as "Name", s.father_name as "Father", s.gender as "Gender", s.date_of_birth as "Date of birth", s.admission_date as "Admitted" from institutify.students s order by s.admission_no`],
    ['Class history', await tx`select s.admission_no as "Admission no.", s.full_name as "Student", b.name as "Branch", p.name as "Campus", k.name as "Class", x.name as "Section", x.academic_year as "Year", e.starts_on as "From", e.ends_on as "To", e.end_reason as "Why it ended" from institutify.enrollments e join institutify.students s on s.id = e.student_id join institutify.sections x on x.id = e.section_id join institutify.classes k on k.id = x.class_id join institutify.campuses p on p.id = x.campus_id join institutify.branches b on b.id = x.branch_id order by s.admission_no, e.starts_on`],
    ['Guardians', await tx`select s.admission_no as "Admission no.", s.full_name as "Student", g.full_name as "Guardian", sg.relation as "Relation", g.phone as "Phone" from institutify.student_guardians sg join institutify.students s on s.id = sg.student_id join institutify.guardians g on g.id = sg.guardian_id order by s.admission_no`],
    ['Attendance', await tx`select m.on_date as "Day", k.name || ' ' || x.name as "Class", s.admission_no as "Admission no.", s.full_name as "Student", m.status as "Mark" from institutify.attendance_marks m join institutify.students s on s.id = m.student_id join institutify.sections x on x.id = m.section_id join institutify.classes k on k.id = x.class_id order by m.on_date, 2, s.full_name`],
    ['Attendance corrections', await tx`select h.on_date as "Day", s.admission_no as "Admission no.", s.full_name as "Student", h.old_status as "Was", h.new_status as "Now", h.reason as "Reason", w.full_name as "By", h.changed_at as "At" from institutify.attendance_mark_changes h join institutify.students s on s.id = h.student_id join institutify.memberships w on w.id = h.changed_by order by h.id`],
    ['Staff', await tx`select l.full_name as "Name", l.email as "Email", l.phone as "Phone", l.status as "Status", (select string_agg(r->>'role', ', ') from jsonb_array_elements(l.roles) r) as "Roles" from institutify.staff_list(${c.school.id}) l`],
    ['Teachers of classes', await tx`select k.name || ' ' || x.name as "Class", m.full_name as "Teacher", t.subject as "Subject", case when t.is_class_teacher then 'yes' end as "Class teacher", t.starts_on as "From", t.ends_on as "To" from institutify.teaching_assignments t join institutify.sections x on x.id = t.section_id join institutify.classes k on k.id = x.class_id join institutify.memberships m on m.id = t.membership_id order by 1, t.starts_on`],
    ['Holidays', await tx`select name as "Name", from_date as "From", to_date as "To" from institutify.holidays order by from_date`],
  ] as [string, Rows][]
}
export async function GET(req: NextRequest, { params }: RouteContext<'/api/files/[what]'>) {
  const { what } = await params, c = await ctx(), q = req.nextUrl.searchParams.get('section'), section = isUuid(q) ? q : null
  const right = { contacts: 'contacts.read', class: 'students.read', everything: 'export.full' }[what]
  if (!right || !c.can(right)) return new NextResponse('Not allowed', { status: 403 })
  const sheets = await c.q(async (tx) => {
    const list = what === 'everything' ? await everything(tx, c) : [['Class list', await contacts(tx, section, what === 'contacts')] as [string, Rows]]
    // written before the file leaves, in the same transaction
    await tx`select institutify.log_export(${c.school.id}, ${what === 'everything' ? 'everything' : what === 'contacts' ? 'contact list' : 'class list'}, ${list.reduce((a, l) => a + l[1].length, 0)})`
    return list
  })
  const file = await writeExcelFile(sheets.map(([n, r]) => sheet(n, r)) as never).toBuffer()
  return new NextResponse(new Uint8Array(file), { headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="${c.school.slug}-${what}-${c.today}.xlsx"`, 'Cache-Control': 'private, no-store' } })
}
