import { ctx } from '@/lib/auth'
import { ClassList, type Row } from './class-list'

export default async function Teach() {
  const c = await ctx()
  const rows = await c.q((tx) => tx<Row[]>`
    select d.section_id as id, d.class || ' ' || d.section as name, d.campus, d.students::int, d.session_id is not null as sent, d.absent::int, d.late::int,
      exists (select 1 from institutify.teaching_assignments t where t.section_id = d.section_id and t.membership_id = ${c.me.membership_id} and t.is_class_teacher and t.ends_on is null) as mine,
      (select string_agg(t.subject, ', ') from institutify.teaching_assignments t where t.section_id = d.section_id and t.membership_id = ${c.me.membership_id} and t.ends_on is null) as subjects,
      d.school_day
    from institutify.attendance_day(${c.school.id}, ${c.today}) d
    where d.section_id in (select institutify_core.own_section_ids('attendance.take')) order by mine desc`)
  return <ClassList rows={[...rows]} date={c.today} user={c.me.user_id} />
}
