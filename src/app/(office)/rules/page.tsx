import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { ctx } from '@/lib/auth'
import { More, Page, Sheet, Tag } from '@/components/ui'
import { Choice, Field, Form, Reason, Submit } from '@/components/form'
import { count, day } from '@/lib/format'
import { changeRight, changeSetting } from './actions'

export const metadata: Metadata = { title: 'Roles and rules' }
type Def = { key: string; kind: string; label: string; help: string | null; choices: string[] | null; min_value: string | null; max_value: string | null; default_value: unknown; now: unknown; own: boolean; next: { value: unknown; from: string } | null }
const word = (v: unknown) => (v === null || v === undefined ? null : v === true ? 'On' : v === false ? 'Off' : String(v).split('_').map((w) => w.replace(/^./, (x) => x.toUpperCase())).join(' and '))
export default async function Rules() {
  const c = await ctx()
  if (!c.can('roles.manage') && !c.can('settings.manage')) redirect('/')
  const d = await c.q(async (tx) => ({
    defs: c.can('settings.manage') ? await tx<Def[]>`select d.key, d.kind, d.label, d.help, d.choices, d.min_value, d.max_value, d.default_value, institutify_core.setting(${c.school.id}, null, d.key, ${c.today}) as now,
      exists (select 1 from institutify.school_settings s where s.key = d.key and s.branch_id is null and s.effective_from <= ${c.today}) as own,
      (select jsonb_build_object('value', s.value, 'from', s.effective_from) from institutify.school_settings s where s.key = d.key and s.branch_id is null and s.effective_from > ${c.today} order by s.effective_from limit 1) as next
      from institutify.setting_definitions d where d.live order by d.sort_order` : [],
    roles: c.can('roles.manage') ? await tx`select r.id, r.key, r.name, r.own_classes, (select count(*)::int from institutify.role_assignments ra where ra.role_id = r.id) as people,
      exists (select 1 from institutify.role_assignments ra where ra.role_id = r.id and ra.membership_id = ${c.me.membership_id}) as mine,
      array(select permission_key from institutify.role_permissions where role_id = r.id) as rights from institutify.roles r order by array_position(array['owner','principal','admin','accountant','teacher','reviewer'], r.key), r.name` : [],
    rights: await tx`select key, label from institutify.permissions where module_key in ('core', 'student_attendance', 'fees') and key <> 'support.grant' order by sort_order`,
  }))
  return (
    <Page title="Roles and rules" lead="These belong to your school only. Every change needs a reason and is kept in the history.">
      {d.defs.length > 0 && <Sheet title="Rules" flush><ul>{d.defs.map((s) => (
        <li key={s.key} className="border-b border-rule last:border-b-0">
          <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 px-4 pt-3 pb-1"><span className="font-semibold">{s.label}</span><span>{word(s.now) ?? <Tag tone="warn">Not chosen yet</Tag>}{!s.own && s.now !== null && <span className="text-soft"> (standard)</span>}</span>
            {s.help && <p className="basis-full text-sm text-soft">{s.help}</p>}{s.next && <p className="basis-full text-sm text-late">Changes to {word(s.next.value)} on {day(s.next.from)}</p>}</div>
          <More label="Change"><Form action={changeSetting} className="grid gap-3 sm:grid-cols-3"><input type="hidden" name="key" value={s.key} /><input type="hidden" name="kind" value={s.kind} />
            {s.kind === 'choice' || s.kind === 'boolean' ? <Choice label="New value" name="value" required empty="Choose" defaultValue={s.now === null ? '' : String(s.now)} options={(s.kind === 'boolean' ? ['true', 'false'] : s.choices!).map((v) => ({ value: v, label: s.kind === 'boolean' ? (v === 'true' ? 'On' : 'Off') : word(v)! }))} />
              : <Field label="New value" name="value" required type={s.kind === 'number' ? 'number' : 'text'} defaultValue={s.now === null ? '' : String(s.now)} hint={s.kind === 'number' && s.max_value ? `From ${s.min_value} to ${s.max_value}` : undefined} />}
            <Field label="From" name="from" type="date" required defaultValue={c.today} /><Reason /><div><Submit small>Save</Submit></div></Form></More>
        </li>))}</ul></Sheet>}
      {d.roles.length > 0 && <Sheet title="What each role may do" note="The owner’s rights cannot be changed. Rights for messages and other later parts appear here when those parts are ready." flush>
        {d.roles.map((r) => { const fixed = r.key === 'owner' || r.mine, has = new Set(r.rights as string[]); return (
          <More key={r.id} label={`${r.name}: ${d.rights.filter((x) => has.has(x.key)).length} of ${d.rights.length} rights, ${count(r.people, 'person', 'people')}`}>
            {r.own_classes && <p className="mb-3 text-soft">These rights count only for the classes this person teaches.</p>}
            {fixed ? <ul className="grid gap-1 sm:grid-cols-2">{d.rights.filter((x) => has.has(x.key)).map((x) => <li key={x.key}>{x.label}</li>)}</ul> : (
              <Form action={changeRight} className="grid gap-3"><input type="hidden" name="role" value={r.id} />
                <fieldset className="grid gap-x-6 sm:grid-cols-2"><legend className="sr-only">Rights of {r.name}</legend>{d.rights.map((x) => <label key={x.key} className="flex min-h-10 items-center gap-3"><input type="checkbox" name="right" value={x.key} defaultChecked={has.has(x.key)} className="size-5 accent-school" />{x.label}</label>)}</fieldset>
                <div className="grid max-w-md gap-3"><Reason hint="Everyone with this role gets the change at once." /><div><Submit small>Save rights of {r.name}</Submit></div></div></Form>)}
          </More>) })}
      </Sheet>}
    </Page>
  )
}
