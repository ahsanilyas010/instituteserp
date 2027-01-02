import type { Ctx } from '@/lib/auth'
import type { Sql } from '@/lib/db'
export type Member = { membership_id: string; full_name: string; status: 'active' | 'suspended' | 'left'; email: string | null; phone: string | null; has_password: boolean; last_seen_at: Date | null; link_waiting: boolean; i_can_manage: boolean; roles: { id: string; role: string; key: string; branch: string | null; campus: string | null }[] }
/** Where a role can be given: the whole school, a branch, or a campus. */
export async function places(tx: Sql, c: Ctx) {
  const rows = await tx<{ branch: string; branch_id: string; campus: string; campus_id: string; whole: boolean }[]>`select b.name as branch, b.id as branch_id, p.name as campus, p.id as campus_id, b.id in (select institutify_core.branch_ids('staff.manage')) as whole
    from institutify.campuses p join institutify.branches b on b.id = p.branch_id where p.id in (select institutify_core.campus_ids('staff.manage')) order by b.name, p.name`
  const out = c.rights.get('staff.manage')?.everywhere ? [{ value: 'school', label: 'Whole school' }] : []
  for (const b of new Map(rows.map((r) => [r.branch_id, r])).values()) {
    const camps = rows.filter((r) => r.branch_id === b.branch_id)
    if (b.whole) out.push({ value: `b:${b.branch_id}`, label: b.branch })
    if (camps.length > 1 || !b.whole) for (const p of camps) out.push({ value: `c:${p.branch_id}:${p.campus_id}`, label: `${b.branch}, only ${p.campus}` })
  }
  return out
}
export const readPlace = (v: string | null): [string | null, string | null] => { const [k, b, c] = (v ?? 'school').split(':'); return k === 'school' ? [null, null] : [b, c ?? null] }
