import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { ctx } from '@/lib/auth'
import { More, Page, Sheet } from '@/components/ui'
import { Choice, Field, Form, Submit } from '@/components/form'
import { addBranch, addCampus, renamePlace, saveSchool } from './actions'

export const metadata: Metadata = { title: 'School details' }
const KIND = [{ value: 'mixed', label: 'Girls and boys' }, { value: 'girls', label: 'Girls' }, { value: 'boys', label: 'Boys' }]
export default async function SchoolPage() {
  const c = await ctx()
  if (!c.can('settings.manage') && !c.can('structure.manage')) redirect('/')
  const d = await c.q(async (tx) => ({ s: (await tx`select * from institutify.schools where id = ${c.school.id}`)[0], places: await tx`select b.id as branch_id, b.name as branch, p.id, p.name, p.kind from institutify.branches b join institutify.campuses p on p.branch_id = b.id order by b.name, p.name` }))
  const branches = [...new Map(d.places.map((p) => [p.branch_id, p.branch as string])).entries()]
  const rename = (id: string, name: string, label: string) => <Form action={renamePlace} className="flex max-w-md flex-wrap items-end gap-3"><input type="hidden" name="id" value={id} /><Field label={label} name="name" required defaultValue={name} className="flex-1" /><Submit small quiet>Save</Submit></Form>
  return (
    <Page title="School details">
      {c.can('settings.manage') && <Sheet title="Name and contact" note="Shown on the sign-in page, and later on challans and report cards."><Form action={saveSchool} className="grid max-w-3xl gap-4 sm:grid-cols-2">
        <Field label="School name" name="name" required defaultValue={d.s.name} className="sm:col-span-2" /><Field label="Office phone" name="phone" type="tel" defaultValue={d.s.phone} hint="People who cannot sign in will call this." />
        <Field label="Colour" name="colour" type="color" required defaultValue={d.s.colour} hint="Used for the menu and buttons. Dark colours are easiest to read." /><Field label="Address" name="address" defaultValue={d.s.address} className="sm:col-span-2" /><div><Submit>Save</Submit></div></Form></Sheet>}
      {c.can('structure.manage') && <Sheet title="Branches and campuses" note="Every branch has at least one campus. A school with separate buildings for girls and boys has two." flush>
        {branches.map(([id, name]) => { const list = d.places.filter((p) => p.branch_id === id); return (
          <div key={id} className="border-b border-rule"><div className="px-4 pt-4 pb-2"><h3 className="font-bold">{name}</h3><p className="text-soft">{list.map((p) => `${p.name} (${KIND.find((k) => k.value === p.kind)!.label.toLowerCase()})`).join(', ')}</p></div>
            <More label="Change names or add a campus"><div className="grid gap-4">{rename(id, name, 'Branch name')}{list.map((p) => <div key={p.id}>{rename(p.id, p.name, 'Campus name')}</div>)}
              <Form action={addCampus} className="grid gap-3 border-t border-rule pt-4 sm:grid-cols-3"><input type="hidden" name="branch" value={id} /><Field label="New campus" name="name" required /><Choice label="For" name="kind" required defaultValue="mixed" options={KIND} /><div className="self-end"><Submit small>Add campus</Submit></div></Form></div></More></div>) })}
        <More label="Add a branch"><Form action={addBranch} className="grid gap-3 sm:grid-cols-3"><Field label="Branch name" name="name" required /><Field label="Letters for its receipt numbers" name="prefix" hint="For example F. Its first receipt will be FR-000001." /><div className="self-center"><Submit small>Add branch</Submit></div></Form></More>
      </Sheet>}
      {c.can('export.full') && <Sheet title="Download everything"><p className="max-w-[65ch] text-soft">One Excel file with every student, guardian, class, attendance mark and staff member. The data is the school’s own, so this works even when the account is read only. Each download is written in the history.</p><a className="btn-quiet mt-4" href="/api/files/everything" download>Download everything</a></Sheet>}
    </Page>
  )
}
