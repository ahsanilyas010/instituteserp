import type { Metadata } from 'next'
import Link from 'next/link'
import { need } from '@/lib/auth'
import { More, Page, Sheet, Tag } from '@/components/ui'
import { Choice, Field, Form, Submit } from '@/components/form'
import { stamp } from '@/lib/format'
import { places, type Member } from './shared'
import { addStaff } from './actions'

export const metadata: Metadata = { title: 'Staff' }
export default async function Staff() {
  const c = await need('staff.read')
  const d = await c.q(async (tx) => ({
    staff: await tx<Member[]>`select * from institutify.staff_list(${c.school.id})`,
    roles: await tx`select id, name, key from institutify.roles order by array_position(array['owner','principal','admin','accountant','teacher','reviewer'], key), name`,
    places: await places(tx, c),
  }))
  return (
    <Page title="Staff" lead="Each person has their own sign-in. Two people who share a job get two.">
      <Sheet flush>
        <table className="register"><thead><tr><th>Name</th><th>Role</th><th>Signs in with</th><th>Last here</th></tr></thead>
          <tbody>{d.staff.map((m) => <tr key={m.membership_id} className={m.status === 'active' ? '' : 'text-soft'}><td><Link className="link" href={`/staff/${m.membership_id}`}>{m.full_name}</Link></td>
            <td>{m.roles.map((r) => <span key={r.id} className="block">{r.role}{r.branch && <span className="text-soft"> {[r.branch, r.campus].filter(Boolean).join(', ')}</span>}</span>)}</td><td>{m.email}{m.email && m.phone && <br />}{m.phone}</td>
            <td className="text-sm">{m.status !== 'active' ? <Tag>{m.status === 'left' ? 'Left' : 'Switched off'}</Tag> : m.last_seen_at ? stamp(m.last_seen_at, c.school.timezone) : m.has_password ? 'Signed out' : <Tag tone="warn">{m.link_waiting ? 'Link not opened yet' : 'Needs a new link'}</Tag>}</td></tr>)}</tbody></table>
        {c.can('staff.manage') && <More label="Add a person" open={d.staff.length < 2}>
          <Form action={addStaff} className="grid max-w-3xl gap-4 sm:grid-cols-2">
            <Field label="Full name" name="name" required className="sm:col-span-2" />
            <Field label="Phone" name="phone" type="tel" inputMode="tel" hint="Best for teachers." /><Field label="Email" name="email" type="email" inputMode="email" hint="One of the two is enough." />
            <Choice label="Role" name="role" required empty="Choose a role" options={d.roles.map((r) => ({ value: r.id, label: r.name }))} /><Choice label="Where" name="place" required defaultValue={d.places[0]?.value} options={d.places} />
            <div className="sm:col-span-2"><Submit>Add and make a sign-in link</Submit></div>
          </Form></More>}
      </Sheet>
    </Page>
  )
}
