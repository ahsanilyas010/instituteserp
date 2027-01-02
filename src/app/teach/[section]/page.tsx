import { notFound } from 'next/navigation'
import { ctx } from '@/lib/auth'
import { isDate, isUuid, type Status } from '@/lib/format'
import { Register, type Kid } from './register'

export default async function Class({ params, searchParams }: PageProps<'/teach/[section]'>) {
  const c = await ctx()
  const { section } = await params, d = (await searchParams).d
  if (!isUuid(section)) notFound()
  const date = isDate(d) && d <= c.today ? d : c.today
  const [s, kids, marks, all] = await c.q(async (tx) => [
    (await tx<{ name: string; mine: boolean; session: string | null; submitted_at: Date | null; by: string | null }[]>`
      select k.name || ' ' || s.name as name, s.id in (select institutify_core.own_section_ids('attendance.take', true)) as mine, x.id as session, x.submitted_at, m.full_name as by
      from institutify.sections s join institutify.classes k on k.id = s.class_id
      left join institutify.attendance_sessions x on x.section_id = s.id and x.on_date = ${date} left join institutify.memberships m on m.id = x.submitted_by
      where s.id = ${section} and s.id in (select institutify_core.own_section_ids('attendance.take'))`)[0],
    await tx<Kid[]>`select st.id, st.full_name as name, st.admission_no as no from institutify.enrollments e join institutify.students st on st.id = e.student_id
      where e.section_id = ${section} and daterange(e.starts_on, e.ends_on, '[]') @> ${date}::date order by st.full_name, st.admission_no`,
    await tx<{ student_id: string; status: Status }[]>`select student_id, status from institutify.attendance_marks where section_id = ${section} and on_date = ${date}`,
    (await tx<{ v: boolean }[]>`select institutify_core.setting(${c.school.id}, null, 'attendance.mark_all', ${c.today}) = 'true' as v`)[0].v,
  ] as const)
  if (!s) notFound()
  return <Register section={section} name={s.name} date={date} today={c.today} user={c.me.user_id} kids={[...kids]} canMark={s.mine} session={s.session} by={s.by}
    sentAt={s.submitted_at?.toISOString() ?? null} zone={c.school.timezone} marks={Object.fromEntries(marks.map((m) => [m.student_id, m.status]))} allButton={all} />
}
