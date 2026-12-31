import type { Metadata } from 'next'
import Link from 'next/link'
import { need } from '@/lib/auth'
import { Empty, Page, Sheet } from '@/components/ui'
import { stamp } from '@/lib/format'
import { diffs, say, type Change } from '@/lib/history'

export const metadata: Metadata = { title: 'History' }
const KINDS: Record<string, [string, string[]]> = {
  rights: ['Rights and rules', ['role_permissions', 'role_assignments', 'school_settings', 'support_grants', 'sign_in_links', 'exports']],
  staff: ['Staff and classes', ['memberships', 'teaching_assignments', 'sections', 'classes', 'branches', 'campuses', 'holidays', 'schools']],
  students: ['Students', ['students', 'enrollments', 'guardians', 'student_guardians']],
}
export default async function History({ searchParams }: PageProps<'/history'>) {
  const c = await need('audit.read'), sp = await searchParams, kind = String(sp.kind ?? ''), before = Number(sp.before) || null
  const list = KINDS[kind]?.[1] ?? Object.values(KINDS).flatMap((k) => k[1])
  const rows = await c.q((tx) => tx<Change[]>`select a.*, m.full_name as who,
      case a.table_name when 'role_permissions' then (select label from institutify.permissions p where p.key = coalesce(a.new_row, a.old_row)->>'permission_key')
        when 'school_settings' then (select label from institutify.setting_definitions d where d.key = a.new_row->>'key')
        when 'role_assignments' then (select x.full_name || ', ' || r.name from institutify.memberships x, institutify.roles r where x.id = (coalesce(a.new_row, a.old_row)->>'membership_id')::uuid and r.id = (coalesce(a.new_row, a.old_row)->>'role_id')::uuid)
        when 'enrollments' then (select x.full_name from institutify.students x where x.id = (coalesce(a.new_row, a.old_row)->>'student_id')::uuid)
        when 'student_guardians' then (select x.full_name from institutify.students x where x.id = (coalesce(a.new_row, a.old_row)->>'student_id')::uuid)
        when 'teaching_assignments' then (select x.full_name from institutify.memberships x where x.id = (coalesce(a.new_row, a.old_row)->>'membership_id')::uuid) end as about
    from institutify.audit_log a left join institutify.memberships m on m.user_id = a.actor_user
    where a.table_name = any(${list}) ${before ? tx`and a.id < ${before}` : tx``} order by a.id desc limit 60`)
  return (
    <Page title="History" lead="Who changed what, and when. Nobody can edit or delete it, the owner included.">
      <nav aria-label="Kind of change" className="flex flex-wrap gap-2">{[['', 'Everything'], ...Object.entries(KINDS).map(([k, v]) => [k, v[0]])].map(([k, l]) => <Link key={k} href={k ? `/history?kind=${k}` : '/history'} aria-current={k === kind ? 'page' : undefined} className={`btn-small ${k === kind ? 'btn' : 'btn-quiet'}`}>{l}</Link>)}</nav>
      <Sheet flush>{rows.length === 0 ? <Empty>Nothing here{before ? ' before that' : ' yet'}.</Empty> : <ul>{rows.map((r) => (
        <li key={String(r.id)} className="grid gap-x-6 border-b border-rule px-4 py-3 last:border-b-0 sm:grid-cols-[13rem_1fr]"><p className="text-sm text-soft"><span className="block font-semibold text-ink">{r.who ?? 'The seller'}</span>{stamp(r.at, c.school.timezone)}</p>
          <div><p>{say(r)}</p>{diffs(r).map((x) => <p key={x.field} className="text-sm text-soft">{x.field}: {x.from} → {x.to}</p>)}{r.reason && <p className="text-sm text-soft">Reason: {r.reason}</p>}</div></li>))}</ul>}</Sheet>
      {rows.length === 60 && <Link className="link" href={`/history?${new URLSearchParams({ ...(kind && { kind }), before: String(rows.at(-1)!.id) })}`}>Older changes</Link>}
    </Page>
  )
}
