import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { need } from '@/lib/auth'
import { Back, Empty, More, Page, Sheet, Tag } from '@/components/ui'
import { Choice, Field, Form, Reason, Submit } from '@/components/form'
import { isUuid } from '@/lib/format'
import { places, type Member } from '../shared'
import { editStaff, giveRole, newLink, setStatus, takeRole } from '../actions'

export const metadata: Metadata = { title: 'Staff member' }
export default async function Person({ params }: PageProps<'/staff/[id]'>) {
  const c = await need('staff.read'), { id } = await params
  if (!isUuid(id)) notFound()
  const d = await c.q(async (tx) => ({
    m: (await tx<Member[]>`select * from institutify.staff_list(${c.school.id}) where membership_id = ${id}`)[0],
    roles: await tx`select id, name from institutify.roles order by array_position(array['owner','principal','admin','accountant','teacher','reviewer'], key), name`, places: await places(tx, c),
    classes: await tx`select k.name || ' ' || s.name as name, p.name as campus, t.subject, t.is_class_teacher from institutify.teaching_assignments t join institutify.sections s on s.id = t.section_id join institutify.classes k on k.id = s.class_id join institutify.campuses p on p.id = s.campus_id where t.membership_id = ${id} and t.ends_on is null order by k.sort_order, s.name`,
  }))
  const m = d.m
  if (!m) notFound()
  const self = m.membership_id === c.me.membership_id, manage = m.i_can_manage && !self, key = <input type="hidden" name="id" value={id} />
  return (
    <><Back href="/staff">Staff</Back>
      <Page title={m.full_name} lead={<>Signs in with {[m.email, m.phone].filter(Boolean).join(' or ')}. {m.status !== 'active' && <Tag tone="warn">{m.status === 'left' ? 'Left' : 'Switched off'}</Tag>}</>}>
        {!manage && c.can('staff.manage') && <p className="text-soft">{self ? 'This is you. Someone else has to change your rights or make you a new link.' : 'This person has rights that you do not have, so only the owner can change this page.'}</p>}
        <div className="grid items-start gap-6 lg:grid-cols-2">
          <Sheet title="Roles" flush>{m.roles.length === 0 && <Empty>No role, so this person sees nothing.</Empty>}
            <ul>{m.roles.map((r) => <li key={r.id} className="border-b border-rule"><p className="px-4 py-3"><strong>{r.role}</strong> <span className="text-soft">{[r.branch, r.campus].filter(Boolean).join(', ') || 'Whole school'}</span></p>
              {manage && <More label="Take this role away"><Form action={takeRole} className="grid gap-3"><input type="hidden" name="assignment" value={r.id} /><Reason /><div><Submit small quiet danger>Take away</Submit></div></Form></More>}</li>)}</ul>
            {manage && <More label="Give another role"><Form action={giveRole} className="grid gap-3 sm:grid-cols-2">{key}<Choice label="Role" name="role" required empty="Choose a role" options={d.roles.map((r) => ({ value: r.id, label: r.name }))} /><Choice label="Where" name="place" required defaultValue={d.places[0]?.value} options={d.places} /><div><Submit small>Give</Submit></div></Form></More>}
          </Sheet>
          <Sheet title="Signing in" flush>
            {manage ? <>
              {m.status === 'active' && <div className="border-b border-rule p-4"><p className="text-soft">{m.has_password ? 'If they forgot the password, make a new link. The old password works until they use it.' : 'They have not chosen a password yet.'}</p><Form action={newLink} className="mt-3">{key}<Submit small>Make a new sign-in link</Submit></Form></div>}
              <More label="Change name, email or phone"><Form action={editStaff} className="grid gap-3 sm:grid-cols-2">{key}<Field label="Full name" name="name" required defaultValue={m.full_name} className="sm:col-span-2" /><Field label="Email" name="email" type="email" defaultValue={m.email} /><Field label="Phone" name="phone" type="tel" defaultValue={m.phone} /><div><Submit small>Save</Submit></div></Form></More>
              <More label={m.status === 'active' ? 'Switch off this sign-in' : 'Switch on again'}><Form action={setStatus} className="grid gap-3">{key}{m.status === 'active' ? <Choice label="Why" name="status" required defaultValue="left" options={[{ value: 'left', label: 'Left the school' }, { value: 'suspended', label: 'For now' }]} /> : <input type="hidden" name="status" value="active" />}<Reason hint="They are signed out everywhere at once. What they did stays under their name." /><div><Submit small quiet danger={m.status === 'active'}>{m.status === 'active' ? 'Switch off' : 'Switch on'}</Submit></div></Form></More></>
              : <p className="p-4 text-soft">{m.has_password ? 'Has a password.' : 'Has not chosen a password yet.'}</p>}
          </Sheet>
          {d.classes.length > 0 && <Sheet title="Classes" flush><ul>{d.classes.map((k, i) => <li key={i} className="border-b border-rule px-4 py-3 last:border-b-0">{k.name}, {k.campus} <span className="text-soft">{[k.is_class_teacher && 'class teacher', k.subject].filter(Boolean).join(', ')}</span></li>)}</ul></Sheet>}
        </div>
      </Page></>
  )
}
