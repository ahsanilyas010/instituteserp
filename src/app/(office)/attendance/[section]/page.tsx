import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { need } from '@/lib/auth'
import { Back, Empty, Mark, Page, Sheet } from '@/components/ui'
import { Choice, Field, Form, Submit } from '@/components/form'
import { correctMark } from '@/app/attendance-actions'
import { day, isDate, isUuid, STATUS, stamp, weekday, type Status } from '@/lib/format'
import { TakeForClass } from './take'

export const metadata: Metadata = { title: 'Attendance of a class' }
export default async function One({ params, searchParams }: PageProps<'/attendance/[section]'>) {
  const c = await need('attendance.read'), { section } = await params, q = (await searchParams).d
  if (!isUuid(section)) notFound()
  const date = isDate(q) && q <= c.today ? q : c.today
  const d = await c.q(async (tx) => ({
    s: (await tx`select k.name || ' ' || s.name as name, p.name as campus, x.id as session, x.submitted_at, x.phone_time, m.full_name as by,
      p.id in (select institutify_core.campus_ids('attendance.correct')) as fix, p.id in (select institutify_core.campus_ids('attendance.take')) as take
      from institutify.sections s join institutify.classes k on k.id = s.class_id join institutify.campuses p on p.id = s.campus_id
      left join institutify.attendance_sessions x on x.section_id = s.id and x.on_date = ${date} left join institutify.memberships m on m.id = x.submitted_by where s.id = ${section}`)[0],
    kids: await tx<{ id: string; name: string; no: string; status: Status | null; changes: { old: Status; who: string; reason: string }[] | null }[]>`select st.id, st.full_name as name, st.admission_no as no, m.status,
      (select jsonb_agg(jsonb_build_object('old', h.old_status, 'who', w.full_name, 'reason', h.reason) order by h.id) from institutify.attendance_mark_changes h join institutify.memberships w on w.id = h.changed_by where h.session_id = m.session_id and h.student_id = st.id) as changes
      from institutify.enrollments e join institutify.students st on st.id = e.student_id left join institutify.attendance_marks m on m.student_id = st.id and m.on_date = ${date} and m.section_id = ${section}
      where e.section_id = ${section} and daterange(e.starts_on, e.ends_on, '[]') @> ${date}::date order by st.full_name`,
  }))
  if (!d.s) notFound()
  const { s, kids } = d
  return (
    <><Back href={`/attendance?d=${date}`}>All classes</Back>
      <Page title={s.name} lead={`${s.campus}. ${weekday(date)}, ${day(date)}. ${s.session ? `Sent by ${s.by}, ${stamp(s.submitted_at, c.school.timezone)}.` : 'Attendance has not been sent.'}`}>
        <Sheet flush>
          {kids.length === 0 ? <Empty>This class had no students on that day.</Empty> : s.session ? (
            <table className="register"><thead><tr><th>Mark</th><th>Student</th><th>Admission no.</th><th>Changed</th>{s.fix && <th className="no-print">Correct</th>}</tr></thead>
              <tbody>{kids.map((k) => <tr key={k.id}><td>{k.status && <Mark status={k.status} />}</td><td><Link className="link" href={`/students/${k.id}`}>{k.name}</Link></td><td>{k.no}</td><td className="text-sm text-soft">{k.changes?.map((h) => `Was ${h.old}. ${h.who}: ${h.reason}`).join('. ')}</td>
                {s.fix && <td className="no-print"><details><summary className="link text-sm marker:content-none">Correct</summary><Form action={correctMark} className="mt-2 grid min-w-60 gap-3 pb-2"><input type="hidden" name="session" value={s.session} /><input type="hidden" name="student" value={k.id} />
                  <Choice label="Should be" name="status" required empty="Choose" options={(Object.keys(STATUS) as Status[]).filter((x) => x !== k.status).map((x) => ({ value: x, label: STATUS[x][1] }))} /><Field label="Reason" name="reason" required /><div><Submit small>Save</Submit></div></Form></details></td>}</tr>)}</tbody></table>
          ) : s.take ? <TakeForClass section={section} date={date} kids={kids.map(({ id, name, no }) => ({ id, name, no }))} /> : <Empty>When the class teacher sends it, the marks appear here.</Empty>}
        </Sheet>
      </Page></>
  )
}
