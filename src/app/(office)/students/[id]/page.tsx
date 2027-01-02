import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { need } from '@/lib/auth'
import { Back, Mark, More, Page, Sheet, Tag, Empty } from '@/components/ui'
import { Choice, Field, Form, Reason, Submit } from '@/components/form'
import { count, day, isUuid, weekday, type Status } from '@/lib/format'
import { GENDER, RELATION, sectionOptions } from '@/lib/options'
import { addGuardian, edit, editGuardian, leave, move, removeGuardian } from '../actions'

export const metadata: Metadata = { title: 'Student' }
const ended: Record<string, string> = { promoted: 'Promoted', section_change: 'Moved', transferred: 'Went to another school', left: 'Left' }
export default async function Student({ params }: PageProps<'/students/[id]'>) {
  const c = await need('students.read'), { id } = await params
  if (!isUuid(id)) notFound()
  const d = await c.q(async (tx) => ({
    s: (await tx`select * from institutify.students where id = ${id}`)[0],
    rows: await tx`select e.*, k.name || ' ' || x.name as class, x.academic_year, p.name as campus, p.id in (select institutify_core.campus_ids('students.manage')) as mine
      from institutify.enrollments e join institutify.sections x on x.id = e.section_id join institutify.classes k on k.id = x.class_id join institutify.campuses p on p.id = x.campus_id where e.student_id = ${id} order by e.starts_on desc`,
    guardians: await tx`select g.id, g.full_name, g.phone, sg.relation, (select count(*)::int - 1 from institutify.student_guardians o where o.guardian_id = g.id) as others
      from institutify.student_guardians sg join institutify.guardians g on g.id = sg.guardian_id where sg.student_id = ${id} order by g.full_name`,
    marks: await tx<{ on_date: string; status: Status; changes: { old: Status; who: string; reason: string }[] | null }[]>`select m.on_date, m.status,
      (select jsonb_agg(jsonb_build_object('old', h.old_status, 'who', w.full_name, 'reason', h.reason) order by h.id) from institutify.attendance_mark_changes h join institutify.memberships w on w.id = h.changed_by where h.session_id = m.session_id and h.student_id = m.student_id) as changes
      from institutify.attendance_marks m where m.student_id = ${id} order by m.on_date desc limit 60`,
    totals: (await tx`select count(*)::int as n, count(*) filter (where status in ('present','late'))::int as here, count(*) filter (where status = 'absent')::int as absent, count(*) filter (where status = 'late')::int as late from institutify.attendance_marks where student_id = ${id}`)[0],
    sections: await sectionOptions(tx, 'students.manage'),
  }))
  if (!d.s) notFound()
  const now = d.rows[0], gone = !!now?.ends_on, manage = c.can('students.manage') && now?.mine, key = <input type="hidden" name="id" value={id} />
  return (
    <><Back href="/students">Students</Back>
      <Page title={d.s.full_name} lead={<>{now.class}, {now.campus}. Admission number {d.s.admission_no}. {gone && <Tag tone="warn">Left on {day(now.ends_on)}</Tag>}</>}>
        <div className="grid items-start gap-6 lg:grid-cols-2">
          <Sheet title="Guardians" flush>
            {!c.can('contacts.read') ? <Empty>Your role does not show phone numbers.</Empty> : <>
              {d.guardians.length === 0 && <Empty>No guardian yet. Without a phone number the parents cannot be called, or sign in later.</Empty>}
              <ul>{d.guardians.map((g) => (
                <li key={g.id} className="border-b border-rule">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-4 px-4 py-3"><p><strong>{g.full_name}</strong> <span className="text-soft">{g.relation}</span>{g.others > 0 && <span className="block text-sm text-soft">Also for {count(g.others, 'other student')}</span>}</p><a className="link" href={`tel:${g.phone}`}>{g.phone}</a></div>
                  {manage && <More label="Change or remove">
                    <Form action={editGuardian} className="grid gap-3 sm:grid-cols-2">{key}<input type="hidden" name="guardian" value={g.id} /><Field label="Name" name="gname" required defaultValue={g.full_name} /><Field label="Phone" name="gphone" type="tel" inputMode="tel" required defaultValue={g.phone} hint={g.others > 0 ? 'This changes it for the brothers and sisters too.' : undefined} /><Choice label="Relation" name="relation" required defaultValue={g.relation} options={RELATION} /><div className="self-end"><Submit small>Save</Submit></div></Form>
                    <Form action={removeGuardian} className="mt-5 grid gap-3 border-t border-rule pt-4">{key}<input type="hidden" name="guardian" value={g.id} /><Reason /><div><Submit small quiet danger>Remove from this student</Submit></div></Form>
                  </More>}
                </li>))}</ul>
              {manage && <More label="Add a guardian" open={d.guardians.length === 0}><Form action={addGuardian} className="grid gap-3 sm:grid-cols-2">{key}<Field label="Name" name="gname" required /><Field label="Phone" name="gphone" type="tel" inputMode="tel" required /><Choice label="Relation" name="relation" required defaultValue="mother" options={RELATION} /><div className="self-end"><Submit small>Add</Submit></div></Form></More>}
            </>}
          </Sheet>
          <Sheet title="Student" flush>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-3 p-4">{[['Father', d.s.father_name], ['Date of birth', day(d.s.date_of_birth)], ['Girl or boy', d.s.gender && (d.s.gender === 'male' ? 'Boy' : 'Girl')], ['Admitted', day(d.s.admission_date)]].map(([k, v]) => <div key={k}><dt className="text-sm text-soft">{k}</dt><dd>{v || 'Not given'}</dd></div>)}</dl>
            {manage && <><More label="Edit details"><Form action={edit} className="grid gap-3 sm:grid-cols-2">{key}<Field label="Full name" name="name" required defaultValue={d.s.full_name} /><Field label="Admission number" name="no" required defaultValue={d.s.admission_no} /><Field label="Father’s name" name="father" defaultValue={d.s.father_name} /><Field label="Date of birth" name="born" type="date" defaultValue={d.s.date_of_birth} /><Choice label="Girl or boy" name="gender" empty="Not given" defaultValue={d.s.gender} options={GENDER} /><div className="self-end"><Submit small>Save</Submit></div></Form></More>
              <More label={gone ? 'Bring back to school' : 'Move to another class'}><Form action={move} className="grid gap-3 sm:grid-cols-2">{key}<Choice label="New class" name="section" required empty="Choose a class" options={d.sections.filter((s) => gone || s.value !== now.section_id)} /><Field label="First day there" name="on" type="date" required defaultValue={c.today} /><Reason /><div className="self-end"><Submit small>{gone ? 'Bring back' : 'Move'}</Submit></div></Form></More>
              {!gone && <More label="Mark as left"><Form action={leave} className="grid gap-3 sm:grid-cols-2">{key}<Choice label="What happened" name="kind" required defaultValue="left" options={[{ value: 'left', label: 'Left the school' }, { value: 'transferred', label: 'Went to another school' }]} /><Field label="Last day" name="last" type="date" required defaultValue={c.today} /><Reason /><div className="self-end"><Submit small quiet danger>Mark as left</Submit></div></Form></More>}</>}
          </Sheet>
        </div>
        <Sheet title="Attendance" flush note={d.totals.n > 0 ? `In school ${d.totals.here} of ${d.totals.n} days (${Math.round((100 * d.totals.here) / d.totals.n)}%). Absent ${d.totals.absent}, late ${d.totals.late}.` : undefined}>
          {d.marks.length === 0 ? <Empty>No attendance has been sent for this student yet.</Empty> : (
            <table className="register"><thead><tr><th>Day</th><th>Mark</th><th>Changed</th></tr></thead><tbody>{d.marks.map((m) => <tr key={m.on_date}><td className="whitespace-nowrap">{weekday(m.on_date)}, {day(m.on_date)}</td><td><Mark status={m.status} /></td><td className="text-sm text-soft">{m.changes?.map((h) => `Was ${h.old}. ${h.who}: ${h.reason}`).join('. ')}</td></tr>)}</tbody></table>)}
        </Sheet>
        <Sheet title="Class history" flush><table className="register"><thead><tr><th>Class</th><th>Year</th><th>From</th><th>To</th><th></th></tr></thead><tbody>{d.rows.map((e) => <tr key={e.id}><td>{e.class}, {e.campus}</td><td>{e.academic_year}</td><td>{day(e.starts_on)}</td><td>{e.ends_on ? day(e.ends_on) : 'now'}</td><td className="text-soft">{e.end_reason && ended[e.end_reason]}</td></tr>)}</tbody></table></Sheet>
      </Page></>
  )
}
