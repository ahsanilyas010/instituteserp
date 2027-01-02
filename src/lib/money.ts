import 'server-only'
import { need, type Ctx } from './auth'
import type { Sql } from './db'
import { isUuid } from './format'

export type Branch = { id: string; name: string }
/** Money pages work on one branch at a time. The first one, or the one in the address. */
export async function moneyPage(searchParams: Promise<Record<string, string | string[] | undefined>>) {
  const c = await need('money.read'), sp = await searchParams
  const branches = await c.q(async (tx) => [...(await tx<Branch[]>`select id, name from institutify.branches where id in (select institutify_core.branch_ids('money.read')) order by name`)])
  const branch = branches.find((b) => b.id === (isUuid(sp.branch) ? sp.branch : '')) ?? branches[0]
  return { c, sp, branches, branch }
}
/** Rights that count for a whole branch, for showing buttons. The database checks again. */
export const mayIn = async (tx: Sql, branch: string, rights: string[]) =>
  new Set((await tx<{ r: string }[]>`select r from unnest(${rights}::text[]) r where ${branch} in (select institutify_core.branch_ids(r))`).map((x) => x.r))
/** A fault in what was typed, shown to the person as it stands. */
export class Say extends Error { code = 'P0001' }
/** "1,500" or "Rs 1500" -> 1500 */
export function amount(v: string | null, what = 'The amount') {
  const n = (v ?? '').replace(/^\s*rs\.?/i, '').replace(/[,\s]/g, '')
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(n)) throw new Say(`${what} is not a number`)
  return n
}
export const myCash = async (tx: Sql, c: Ctx, branch: string) =>
  (await tx<{ id: string; balance: string; closed_through: string | null }[]>`select id, institutify_core.balance(id) as balance, closed_through from institutify.ledger_accounts where branch_id = ${branch} and kind = 'cash' and holder_id = ${c.me.membership_id}`)[0] ?? null
export type Account = { id: string; name: string; kind: string; active: boolean; holder_id: string | null; balance: string; opened: boolean }
export const accounts = (tx: Sql, branch: string, kinds: string[]) => tx<Account[]>`select id, name, kind, active, holder_id, institutify_core.balance(id) as balance,
  exists (select 1 from institutify.journal_entries e where e.source_type = 'opening' and e.source_id = ledger_accounts.id) as opened from institutify.ledger_accounts where branch_id = ${branch} and kind = any(${kinds}) order by array_position(${kinds}, kind), name`

export type Waiting = { id: string; kind: 'expense' | 'change' | 'credit' | 'reversal' | 'transfer'; at: Date; asked_by: string; student_id: string | null; student: string | null; about: string; amount: string | null; percent: boolean; reason: string | null; mine: boolean; can: boolean; role: string }
/** Everything in this branch that waits for a second person. */
export const waiting = (tx: Sql, branch: string, me: string) => tx<Waiting[]>`
  select w.*, m.full_name as asked_by, coalesce(s.full_name, case when w.student_id is not null then 'A student' end) as student, w.asker = ${me} as mine, coalesce(r.name, 'Owner / CEO') as role from (
    select x.id, 'expense' as kind, j.created_at as at, x.entered_by as asker, null::uuid as student_id, a.name || case when x.spent_by <> x.entered_by then ', spent by ' || w.full_name else '' end as about, x.amount, false as percent, x.reason, x.needs_role,
      institutify_core.can_decide('expenses.approve', x.branch_id, x.needs_role, array[x.entered_by, x.spent_by]) as can
      from institutify.expenses x join institutify.ledger_accounts a on a.id = x.category_account join institutify.memberships w on w.id = x.spent_by join institutify.journal_entries j on j.source_type = 'expense' and j.source_id = x.id where x.branch_id = ${branch} and x.approval = 'pending'
    union all select f.id, 'change', f.requested_at, f.requested_by, f.student_id, case f.kind when 'discount' then 'Discount on ' when 'scholarship' then 'Scholarship on ' when 'increment' then 'Increase of ' else 'Fixed fee for ' end || h.name || ' from ' || to_char(f.effective_from, 'FMMonth YYYY') || coalesce(' to ' || to_char(f.effective_to, 'FMMonth YYYY'), ''), f.value, f.method = 'percent', f.reason, f.needs_role,
      institutify_core.can_decide('fees.approve', ${branch}, f.needs_role, array[f.requested_by])
      from institutify.student_fee_adjustments f join institutify.fee_heads h on h.id = f.fee_head_id
      where f.status = 'pending' and exists (select 1 from institutify.enrollments e where e.student_id = f.student_id and e.branch_id = ${branch})
    union all select n.id, 'credit', n.requested_at, n.requested_by, n.student_id, case n.kind when 'write_off' then 'Give up this due' else 'Waiver' end, n.amount, false, n.reason, n.needs_role,
      institutify_core.can_decide('fees.approve', n.branch_id, n.needs_role, array[n.requested_by]) from institutify.credit_notes n where n.branch_id = ${branch} and n.status = 'pending'
    union all select v.id, 'reversal', v.requested_at, v.requested_by, p.student_id, 'Take back receipt ' || p.receipt_no, p.amount, false, v.reason, v.needs_role,
      institutify_core.can_decide('fees.approve', v.branch_id, v.needs_role, array[v.requested_by]) from institutify.payment_reversals v join institutify.payments p on p.id = v.payment_id where v.branch_id = ${branch} and v.status = 'pending'
    union all select p.id, 'transfer', p.received_at, p.received_by, p.student_id, 'Find reference ' || p.bank_reference || ' in ' || a.name || ', paid on ' || to_char(p.paid_on, 'FMDD Mon'), p.amount, false, null, null,
      p.branch_id in (select institutify_core.branch_ids('payments.verify')) and p.received_by <> ${me} from institutify.payments p join institutify.ledger_accounts a on a.id = p.account_id where p.branch_id = ${branch} and p.status = 'pending_verification'
  ) w join institutify.memberships m on m.id = w.asker left join institutify.students s on s.id = w.student_id left join institutify.roles r on r.id = w.needs_role order by w.at`
