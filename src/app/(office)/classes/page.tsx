import type { Metadata } from 'next'
import { need } from '@/lib/auth'
import { Empty, More, Page, Sheet, Tag } from '@/components/ui'
import { Choice, Field, Form, Submit } from '@/components/form'
import { campusOptions, setting } from '@/lib/options'
import { count, day } from '@/lib/format'
import { addClass, addHoliday, addSection, endTeaching, moveClass, removeHoliday, setTeaching } from './actions'

export const metadata: Metadata = { title: 'Classes' }
export default async function Classes() {
  const c = await need('classes.manage')
  const d = await c.q(async (tx) => ({
    year: await setting<string>(tx, c.school.id, 'school.academic_year', c.today),
    campuses: await campusOptions(tx, 'classes.manage'),
    classes: await tx`select id, name from institutify.classes order by sort_order, name`,
    sections: await tx`select s.id, s.class_id, s.name, s.academic_year, s.group_label, b.name || ', ' || p.name as campus, (select count(*)::int from institutify.enrollments e where e.section_id = s.id and e.ends_on is null) as students,
      (select jsonb_agg(jsonb_build_object('id', t.id, 'name', m.full_name, 'subject', t.subject, 'main', t.is_class_teacher) order by t.is_class_teacher desc, m.full_name) from institutify.teaching_assignments t join institutify.memberships m on m.id = t.membership_id where t.section_id = s.id and t.ends_on is null) as teachers
      from institutify.sections s join institutify.campuses p on p.id = s.campus_id join institutify.branches b on b.id = s.branch_id where p.id in (select institutify_core.campus_ids('classes.manage')) order by s.academic_year desc, b.name, p.name, s.name`,
    teachers: (await tx<{ value: string; label: string }[]>`select distinct m.id as value, m.full_name as label from institutify.memberships m where m.status = 'active'
      and exists (select 1 from institutify.role_assignments ra join institutify.roles r on r.id = ra.role_id where ra.membership_id = m.id and r.own_classes) order by 2`).map((r) => ({ ...r })),
    holidays: await tx`select h.*, b.name as branch from institutify.holidays h left join institutify.branches b on b.id = h.branch_id where h.to_date >= ${c.today}::date - 30 order by h.from_date`,
  }))
  return (
    <Page title="Classes" lead="Classes, their sections, and who teaches each one.">
      <Sheet title="Classes and sections" flush aside={!d.year && <Tag tone="warn">Choose the academic year under Roles and rules</Tag>}>
        {d.classes.length === 0 && <Empty>No classes yet. Add them here, or bring in your student list and let it make them.</Empty>}
        {d.classes.map((k, i) => (
          <div key={k.id} className="border-b border-rule px-4 py-4">
            <div className="flex items-center gap-3"><h3 className="text-lg font-bold">{/^\d/.test(k.name) ? `Class ${k.name}` : k.name}</h3>
              {d.classes.length > 1 && <form action={moveClass} className="flex gap-1 text-sm"><input type="hidden" name="id" value={k.id} />{i > 0 && <button name="up" value="1" className="link px-1">Up</button>}{i < d.classes.length - 1 && <button name="up" value="" className="link px-1">Down</button>}</form>}</div>
            <ul className="mt-2 grid gap-3 lg:grid-cols-2">{d.sections.filter((s) => s.class_id === k.id).map((s) => {
              const teachers = (s.teachers ?? []) as { id: string; name: string; subject: string | null; main: boolean }[]
              return (
                <li key={s.id} className="rounded-md border border-rule">
                  <div className="px-4 py-3"><p className="flex flex-wrap items-baseline justify-between gap-2"><strong>{k.name} {s.name}</strong><span className="text-sm text-soft">{s.campus}, {s.academic_year}. {count(s.students, 'student')}</span></p>
                    {teachers.length === 0 ? <p className="mt-1 text-late">No teacher yet</p> : <ul className="mt-1">{teachers.map((t) => <li key={t.id} className="flex min-h-8 items-center justify-between gap-3"><span>{t.name} <span className="text-soft">{[t.main && 'class teacher', t.subject].filter(Boolean).join(', ')}</span></span><form action={endTeaching}><input type="hidden" name="id" value={t.id} /><button className="link text-sm">Remove<span className="sr-only"> {t.name}</span></button></form></li>)}</ul>}</div>
                  <More label="Give to a teacher"><Form action={setTeaching} className="grid gap-3 sm:grid-cols-2"><input type="hidden" name="section" value={s.id} /><Choice label="Teacher" name="member" required empty="Choose a person" options={d.teachers} hint={d.teachers.length ? undefined : 'Add teachers under Staff first.'} /><Choice label="As" name="as" required defaultValue={teachers.some((t) => t.main) ? 'subject' : 'main'} options={[{ value: 'main', label: 'Class teacher, marks attendance' }, { value: 'subject', label: 'Subject teacher, only looks' }]} /><Field label="Subject" name="subject" hint="Needed for a subject teacher." /><div className="self-end"><Submit small>Save</Submit></div></Form></More>
                </li>)
            })}</ul>
          </div>))}
        <More label="Add a class" open={d.classes.length === 0}><Form action={addClass} className="flex max-w-md flex-wrap items-end gap-3"><Field label="Name" name="name" required hint="For example 5, KG or Nursery" className="flex-1" /><Submit small>Add</Submit></Form></More>
        {d.classes.length > 0 && <More label="Add a section"><Form action={addSection} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"><Choice label="Class" name="class" required empty="Choose" options={d.classes.map((k) => ({ value: k.id, label: k.name }))} /><Field label="Section" name="name" required hint="For example A" /><Choice label="Campus" name="campus" required empty={d.campuses.length > 1 ? 'Choose' : undefined} defaultValue={d.campuses.length === 1 ? d.campuses[0].value : ''} options={d.campuses} /><Field label="Academic year" name="year" required defaultValue={d.year} /><div><Submit small>Add</Submit></div></Form></More>}
      </Sheet>
      <Sheet title="Holidays" note="No attendance is expected on these days. Weekly days off are under Roles and rules." flush>
        {d.holidays.length > 0 && <table className="register"><tbody>{d.holidays.map((h) => <tr key={h.id}><td>{h.name}</td><td>{day(h.from_date)}{h.to_date !== h.from_date && ` to ${day(h.to_date)}`}</td><td>{h.branch ?? 'Whole school'}</td><td className="text-right"><form action={removeHoliday}><input type="hidden" name="id" value={h.id} /><button className="link text-sm">Remove<span className="sr-only"> {h.name}</span></button></form></td></tr>)}</tbody></table>}
        <More label="Add a holiday"><Form action={addHoliday} className="grid gap-3 sm:grid-cols-3"><Field label="Name" name="name" required /><Field label="First day" name="from" type="date" required /><Field label="Last day" name="to" type="date" hint="Leave empty for one day." /><div><Submit small>Add</Submit></div></Form></More>
      </Sheet>
    </Page>
  )
}
