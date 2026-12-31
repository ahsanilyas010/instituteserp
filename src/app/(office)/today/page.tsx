import type { Metadata } from 'next'
import Link from 'next/link'
import { ctx } from '@/lib/auth'
import { Page, Sheet, Empty } from '@/components/ui'
import { count, day, stamp, time, weekday } from '@/lib/format'
import { say, type Change } from '@/lib/history'

export const metadata: Metadata = { title: 'Today' }
type Line = { section_id: string; name: string; campus: string; class_teacher: string | null; students: number; school_day: boolean; session_id: string | null; submitted_at: Date | null; present: number; absent: number; late: number; on_leave: number }

export default async function Today() {
  const c = await ctx()
  const setup = c.can('settings.manage')
  const { lines, steps, changes } = await c.q(async (tx) => ({
    lines: c.can('attendance.read') ? await tx<Line[]>`select section_id, class || ' ' || section as name, branch || ', ' || campus as campus, class_teacher, students::int, school_day, session_id, submitted_at,
      present::int, absent::int, late::int, on_leave::int from institutify.attendance_day(${c.school.id}, ${c.today})` : [],
    steps: setup ? (await tx`select
      phone is not null and address is not null as details,
      institutify_core.setting(id, null, 'school.academic_year', ${c.today}) is not null and institutify_core.setting(id, null, 'school.days_off', ${c.today}) is not null as rules,
      (select count(*) from institutify.staff_list(id)) > 1 as staff,
      exists (select 1 from institutify.sections) as sections,
      exists (select 1 from institutify.students) as students,
      exists (select 1 from institutify.teaching_assignments where is_class_teacher and ends_on is null) as teachers,
      exists (select 1 from institutify.attendance_sessions) as attendance,
      coalesce(institutify_core.setting(id, null, 'school.reviewer', ${c.today}) = '"none"', false) or exists (select 1 from institutify.role_assignments ra join institutify.roles r on r.id = ra.role_id and r.key = 'reviewer') as reviewer
      from institutify.schools where id = ${c.school.id}`)[0] : null,
    changes: c.can('audit.read') ? await tx<Change[]>`select a.*, m.full_name as who from institutify.audit_log a left join institutify.memberships m on m.user_id = a.actor_user
      where a.table_name in ('role_permissions','school_settings','role_assignments','support_grants','approval_rules') and a.at > now() - interval '7 days' order by a.id desc limit 6` : [],
  }))
  const todo = steps ? ([
    [steps.details, 'Add the school’s phone and address', '/school'],
    [steps.rules, 'Choose the academic year and the weekly days off', '/rules'],
    [steps.staff, 'Add your admin and principal', '/staff'],
    [steps.reviewer, 'Name an independent reviewer, or choose to have none', '/rules'],
    [steps.sections, 'Add classes and sections, or let the student import make them', '/classes'],
    [steps.students, 'Bring in the students from your Excel file', '/students/import'],
    [steps.teachers, 'Give each section its class teacher', '/classes'],
    [steps.attendance, 'Receive the first attendance', '/attendance'],
  ] as [boolean, string, string][]) : []
  const left = todo.filter((t) => !t[0])
  const due = lines.filter((l) => l.school_day), waiting = due.filter((l) => !l.session_id)
  const sum = (k: 'students' | 'present' | 'absent' | 'late' | 'on_leave') => lines.filter((l) => l.session_id).reduce((a, l) => a + l[k], 0)
  const here = sum('present') + sum('late')
  return (
    <Page title={`${weekday(c.today)}, ${day(c.today)}`} lead={lines.length > 0 && due.length === 0 ? 'The school is closed today. No attendance is expected.' : undefined}>
      {left.length > 0 && (
        <Sheet title="Getting the school ready" aside={<span className="text-sm text-soft">{todo.length - left.length} of {todo.length} done</span>} flush>
          <ol>{todo.map(([done, label, href], i) => (
            <li key={label} className="flex min-h-12 items-center gap-3 border-b border-rule px-4 py-2 last:border-b-0">
              <span className={`grid size-6 shrink-0 place-items-center rounded-full border text-sm ${done ? 'border-present bg-present text-white' : 'border-[#aab4c0]'}`}>{done ? '✓' : i + 1}</span>
              {done ? <span className="text-soft">{label}<span className="sr-only"> (done)</span></span> : <Link href={href} className="link">{label}</Link>}
            </li>))}
          </ol>
        </Sheet>
      )}
      {lines.length > 0 && (
        <Sheet title="Attendance" aside={<Link href="/attendance" className="link text-sm">See every class</Link>} flush>
          <dl className="grid grid-cols-2 sm:grid-cols-4">
            {[['In school', `${here}`, `of ${sum('students')} marked`], ['Absent', `${sum('absent')}`, ''], ['Late', `${sum('late')}`, ''], ['On leave', `${sum('on_leave')}`, '']].map(([k, v, n], i) => (
              <div key={k} className={`border-rule px-4 py-4 ${i ? 'sm:border-l' : ''}`}><dt className="text-sm text-soft">{k}</dt><dd className="text-3xl font-bold tabular-nums">{v}{n && <span className="ml-2 text-sm font-normal text-soft">{n}</span>}</dd></div>
            ))}
          </dl>
          <div className="border-t border-rule px-4 py-3">
            {waiting.length === 0 ? <p className="text-present">{due.length ? 'Every class has sent attendance.' : 'Nothing is expected today.'}</p> : (
              <><h3 className="font-bold text-late">{count(waiting.length, 'class has', 'classes have')} not sent attendance yet</h3>
                <ul className="mt-2 grid gap-x-8 sm:grid-cols-2">{waiting.map((l) => <li key={l.section_id} className="flex min-h-10 items-baseline justify-between gap-3 border-b border-rule py-2"><Link className="link" href={`/attendance/${l.section_id}?d=${c.today}`}>{l.name}</Link><span className="text-right text-sm text-soft">{l.class_teacher ?? 'No class teacher'}</span></li>)}</ul></>
            )}
          </div>
          {lines.some((l) => l.session_id) && <p className="border-t border-rule px-4 py-3 text-sm text-soft">Last sent: {(() => { const l = lines.filter((x) => x.submitted_at).sort((a, b) => +b.submitted_at! - +a.submitted_at!)[0]; return `${l.name} at ${time(l.submitted_at!, c.school.timezone)}` })()}</p>}
        </Sheet>
      )}
      {lines.length === 0 && c.can('attendance.read') && left.length === 0 && <Sheet flush><Empty>There are no classes with students yet.</Empty></Sheet>}
      {c.can('audit.read') && (
        <Sheet title="Changes to rights and rules this week" aside={<Link href="/history" className="link text-sm">Full history</Link>} flush>
          {changes.length ? <ul>{changes.map((a) => <li key={String(a.id)} className="border-b border-rule px-4 py-3 last:border-b-0"><p>{say(a)}</p><p className="text-sm text-soft">{a.who ?? 'The seller'}, {stamp(a.at, c.school.timezone)}{a.reason && `. Reason: ${a.reason}`}</p></li>)}</ul> : <Empty>No rights or rules were changed in the last 7 days.</Empty>}
        </Sheet>
      )}
    </Page>
  )
}
