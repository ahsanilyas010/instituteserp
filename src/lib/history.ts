import type { Sql } from './db'
import { day } from './format'
/** History rows with the person who did it, and what each row is about. Add "where ..." after it. */
export const changes = (tx: Sql) => tx`with a as (select x.*, coalesce(new_row, old_row) as r from institutify.audit_log x)
  select a.id, a.at, a.table_name, a.action, a.old_row, a.new_row, a.reason, m.full_name as who,
    case a.table_name when 'role_permissions' then (select p.label || '” for ' || o.name from institutify.permissions p, institutify.roles o where p.key = a.r->>'permission_key' and o.id = (a.r->>'role_id')::uuid)
      when 'school_settings' then (select label from institutify.setting_definitions d where d.key = a.r->>'key')
      when 'role_assignments' then (select x.full_name || ', ' || o.name from institutify.memberships x, institutify.roles o where x.id = (a.r->>'membership_id')::uuid and o.id = (a.r->>'role_id')::uuid)
      when 'enrollments' then (select x.full_name from institutify.students x where x.id = (a.r->>'student_id')::uuid)
      when 'student_guardians' then (select x.full_name from institutify.students x where x.id = (a.r->>'student_id')::uuid)
      when 'teaching_assignments' then (select x.full_name from institutify.memberships x where x.id = (a.r->>'membership_id')::uuid) end as about
  from a left join institutify.memberships m on m.user_id = a.actor_user`
export type Change = { id: number | string; at: Date; table_name: string; action: string; old_row: Record<string, unknown> | null; new_row: Record<string, unknown> | null; reason: string | null; who: string | null; about?: string | null }
const what: Record<string, string> = {
  schools: 'school details', branches: 'a branch', campuses: 'a campus', classes: 'a class', sections: 'a section', memberships: 'a staff member', roles: 'a role',
  role_permissions: 'what a role may do', role_assignments: 'a role for', school_settings: 'a rule', students: 'a student', enrollments: 'a student’s class',
  teaching_assignments: 'a teacher’s class', holidays: 'a holiday', guardians: 'a guardian', student_guardians: 'a guardian of a student', support_grants: 'support access',
}
const verb: Record<string, string> = { insert: 'Added', update: 'Changed', delete: 'Removed' }
const skip = new Set(['id', 'school_id', 'user_id', 'sort_order'])
const show = (v: unknown) => (v === null || v === undefined || v === '' ? 'empty' : /^\d{4}-\d\d-\d\d$/.test(String(v)) ? day(String(v)) : typeof v === 'object' ? JSON.stringify(v) : String(v))
/** One plain sentence for a line of the history. */
export function say(c: Change): string {
  const n = c.new_row ?? {}, o = c.old_row ?? {}, r = { ...o, ...n }
  if (c.table_name === 'sign_in_links') return `Made a new sign-in link for ${n.for}`
  if (c.table_name === 'exports') return `Downloaded ${n.what} (${n.rows} rows)`
  if (c.table_name === 'role_permissions') return `${c.action === 'insert' ? 'Switched on' : 'Switched off'} “${c.about ?? `${r.permission_key}”`}`
  if (c.table_name === 'school_settings') return `Set “${c.about ?? r.key}” to ${show(r.value).replace(/^"|"$/g, '').replaceAll('_', ' ')} from ${day(String(r.effective_from))}`
  if (c.table_name === 'support_grants') return c.action === 'insert' ? 'Let the support team look at this school' : 'Ended the support team’s access'
  const name = (r.full_name ?? r.name ?? c.about) as string | undefined
  return `${verb[c.action]} ${what[c.table_name] ?? c.table_name.replaceAll('_', ' ')}${name ? (c.table_name === 'role_assignments' ? ` ${name}` : `: ${name}`) : ''}`
}
/** The fields that changed, old and new. */
export function diffs(c: Change): { field: string; from: string; to: string }[] {
  if (c.action !== 'update' || !c.old_row || !c.new_row) return []
  return Object.keys(c.new_row).filter((k) => !skip.has(k) && !k.endsWith('_id') && JSON.stringify(c.old_row![k]) !== JSON.stringify(c.new_row![k]))
    .map((k) => ({ field: k.replaceAll('_', ' '), from: show(c.old_row![k]), to: show(c.new_row![k]) }))
}
