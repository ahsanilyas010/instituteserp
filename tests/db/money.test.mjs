// The fee, cash and approval rules, with two schools side by side.
// The rules are in the database before their screens exist, so they are tested here first.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { freshDb, openSchool, hire, refused, uuid } from './helpers.mjs'

let db, A, B, admin, principal, teacher, reviewer, admin2, F
let cB, cG, sB, st, st2, stX, head, exp, expB, cashA, cashP, cashB, bank
const iq = (q) => q.replaceAll('@', 'institutify.')
const run = (user, q, args) => db.one(user, iq(q), args)
const val = (q, args) => db.val(iq(q), args)
const month = '2026-11-01', next = '2026-12-01'
const challan = (who, s, m) => run(who, 'select @issue_monthly_challan($1,$2,current_date+10)', [s, m])
const pay = (who, b, s, amount, key = uuid()) => run(who, 'select @record_cash_payment($1,$2,$3,$4)', [b, s, amount, key])
const spend = (who, cat, from, amount, why, by) => run(who, 'select @record_expense($1,$2,$3,$4,$5,$6)', [cat, from, amount, why, by, uuid()])
const decide = (who, e, ok) => run(who, 'select @decide_expense($1,$2,$3)', [e, ok, 'looked at it'])
const balance = (acc) => val('select institutify_core.balance($1)::float', [acc])
const close = (who, acc, school, counted, why = null) => run(who, 'select @close_cash_day($1,institutify_core.today($2),$3,$4)', [acc, school, counted, why])
const state = async (school, s) => db.admin.begin(async (tx) => {
  await tx`select set_config('institutify.uid', ${A.seller}, true)`
  await tx`select institutify_platform.set_school_status(${school}, ${s}, 'invoice not paid')`
})

before(async () => {
  db = await freshDb('money')
  A = await openSchool(db, 'alpha'); B = await openSchool(db, 'beta')
  F = await run(A.owner, 'select @add_branch($1,$2,$3)', [A.id, 'F Block', 'F'])
  cB = await run(A.owner, 'select @add_campus($1,$2,$3)', [A.branch, 'Boys', 'boys'])
  cG = await run(A.owner, 'select @add_campus($1,$2,$3)', [A.branch, 'Girls', 'girls'])
  const at = { branch: A.branch }
  admin = await hire(db, A.owner, A, 'admin', at); principal = await hire(db, A.owner, A, 'principal', at)
  teacher = await hire(db, A.owner, A, 'teacher', { branch: A.branch, campus: cB }); reviewer = await hire(db, A.owner, A, 'reviewer')
  admin2 = await hire(db, B.owner, B, 'admin')
  const acc = (s, b, kind, name, holder_id = null) => db.ins('ledger_accounts', { school_id: s, branch_id: b, kind, name, holder_id })
  cashA = await acc(A.id, A.branch, 'cash', 'cash admin', admin.member); cashP = await acc(A.id, A.branch, 'cash', 'cash principal', principal.member)
  bank = await acc(A.id, A.branch, 'bank', 'school bank'); exp = await acc(A.id, A.branch, 'expense', 'stationery')
  cashB = await acc(B.id, B.branch, 'cash', 'cash admin2', admin2.member); expB = await acc(B.id, B.branch, 'expense', 'stationery')
  const cls = async (who, s) => run(who, 'select @add_class($1,$2)', [s, '5'])
  const sec = (who, c, k) => run(who, 'select @add_section($1,$2,$3,$4)', [c, k, '2026-27', 'A'])
  const kA = await cls(A.owner, A.id), kB = await cls(B.owner, B.id)
  sB = await sec(A.owner, cB, kA); const sG = await sec(A.owner, cG, kA), sX = await sec(B.owner, B.campus, kB)
  const adm = (who, s, no, nm) => run(who, `select @admit_student($1,$2,$3,null,null,null,'2026-04-01','[]')`, [s, no, nm])
  st = await adm(admin.user, sB, '1', 'Ali'); st2 = await adm(admin.user, sG, '2', 'Sana'); stX = await adm(admin2.user, sX, '1', 'Omar')
  await run(admin.user, 'select @set_teaching($1,$2,null,true)', [sB, teacher.member])
  head = await db.ins('fee_heads', { school_id: A.id, name: 'Tuition' }); const headB = await db.ins('fee_heads', { school_id: B.id, name: 'Tuition' })
  const price = (r) => db.ins('fee_structures', { fee_head_id: head, effective_from: '2026-01-01', ...r })
  await price({ school_id: A.id, branch_id: A.branch, class_id: kA, amount: 5000 })
  await price({ school_id: A.id, branch_id: A.branch, campus_id: cG, class_id: kA, amount: 4500 })
  await price({ school_id: B.id, branch_id: B.branch, class_id: kB, amount: 9000, fee_head_id: headB })
  await refused(price({ school_id: A.id, branch_id: A.branch, class_id: kA, amount: 1, effective_from: '2026-06-01' }), /exclusion/)
})
after(() => db.close())

test('fees: campus price beats class price', async () => {
  assert.equal(await val('select net::float from institutify_core.fee_quote($1,$2)', [st2, month]), 4500)
})
test('fees: nobody approves their own discount, and a discount counts only from its date', async () => {
  const adj = (by) => db.ins('student_fee_adjustments', { school_id: A.id, student_id: st, fee_head_id: head, kind: 'discount', method: 'percent', value: 10,
    effective_from: next, reason: 'sibling', status: 'approved', requested_by: admin.member, decided_by: by })
  await refused(adj(admin.member), /check constraint/)
  await adj(A.ownerMember)
  const fee = (m) => val('select net::float from institutify_core.fee_quote($1,$2)', [st, m])
  assert.deepEqual([await fee(month), await fee(next)], [5000, 4500])
})
test('challans: running twice makes one, arrears are printed and not billed again', async () => {
  const c1 = await challan(admin.user, st, month)
  assert.equal(await challan(admin.user, st, month), c1)
  const c2 = await challan(admin.user, st, next)
  const [r] = await db.admin`select arrears_shown::float, total::float from institutify.challans where id = ${c2}`
  assert.deepEqual({ ...r }, { arrears_shown: 5000, total: 4500 })
  assert.equal(await val('select due::float from @student_balances where student_id=$1', [st]), 9500)
})
test('challans: a teacher cannot issue, and each school starts its own numbers', async () => {
  await refused(challan(teacher.user, st, '2027-01-01'), /not allowed/)
  await challan(admin2.user, stX, next)
  assert.equal(await val(`select string_agg(challan_no, ',' order by challan_no) from @challans`), 'C-000001,C-000001,C-000002')
})
test('roles: the principal takes fees only after the owner switches it on, in this school only', async () => {
  const give = (who, role, on = true) => run(who, 'select @set_role_permission($1,$2,$3,$4)', [role, 'payments.receive', on, 'school decided this'])
  await refused(pay(principal.user, A.branch, st, 6000), /not allowed: payments.receive/)
  await refused(give(principal.user, A.roles.principal), /not allowed: roles.manage/)
  await refused(give(A.owner, A.roles.owner), /cannot be changed/)
  await give(A.owner, A.roles.principal)
  const has = (r) => val(`select count(*)::int from @role_permissions where role_id=$1 and permission_key='payments.receive'`, [r])
  assert.deepEqual([await has(A.roles.principal), await has(B.roles.principal)], [1, 0])
  await refused(give(A.owner, B.roles.principal), /not allowed/)
  assert.equal(await val(`select reason from @audit_log where table_name='role_permissions' and reason is not null`), 'school decided this')
})
test('payments: a double tap counts once, the oldest challan is paid first, cash sits with whoever took it', async () => {
  const key = uuid(), p = await pay(principal.user, A.branch, st, 6000, key)
  assert.equal(await pay(principal.user, A.branch, st, 6000, key), p)
  const rows = await db.admin`select paid::float, status from institutify.charge_status where student_id = ${st} order by business_date, charged desc`
  assert.deepEqual(rows.map((r) => ({ ...r })), [{ paid: 5000, status: 'paid' }, { paid: 1000, status: 'part_paid' }])
  assert.deepEqual([await balance(cashP), await balance(cashA)], [6000, 0])
  await refused(pay(principal.user, F, st, 10), /not allowed/)
  await refused(pay(principal.user, A.branch, st, -5), /check constraint/)
  await pay(principal.user, A.branch, st, 100)
  assert.equal(await val(`select string_agg(receipt_no, ',' order by receipt_no) from @payments where branch_id=$1`, [A.branch]), 'R-000001,R-000002')
})
test('approvals: safe default, three steps, never your own, a refused expense is owed back', async () => {
  const e0 = await spend(principal.user, exp, cashP, 50, 'safe default', principal.member)
  assert.equal(await val('select approval from @expenses where id=$1', [e0]), 'pending')
  for (const [above, approver_role] of [[0, null], [400, A.roles.principal], [1800, A.roles.owner]])
    await db.ins('approval_rules', { school_id: A.id, branch_id: A.branch, action: 'expense', above, approver_role })
  const e1 = await spend(principal.user, exp, cashP, 300, 'printer paper', principal.member)
  const e2 = await spend(principal.user, exp, cashP, 1500, 'desk repair', admin.member)
  const e3 = await spend(principal.user, exp, cashP, 2000, 'new chairs', admin.member)
  const role = (e) => val('select coalesce(r.key, e.approval) from @expenses e left join @roles r on r.id=e.needs_role where e.id=$1', [e])
  assert.deepEqual([await role(e1), await role(e2), await role(e3)], ['not_needed', 'principal', 'owner'])
  await pay(admin2.user, B.branch, stX, 500)
  const eB = await spend(admin2.user, expB, cashB, 300, 'chalk box', admin2.member)
  assert.equal(await val('select approval from @expenses where id=$1', [eB]), 'pending', 'the other school keeps its own rule')
  await refused(decide(principal.user, e3, true), /higher approver/)
  await refused(decide(principal.user, e2, true), /your own expense/)
  await refused(db.admin`update institutify.expenses set approval='approved', decided_by=spent_by where id=${e3}`, /check constraint/)
  assert.equal(await balance(cashP), 2250, 'cash falls while approval is pending')
  await decide(A.owner, e3, false)
  assert.equal(await val(`select sum(l.debit-l.credit)::float from @journal_lines l join @ledger_accounts a on a.id=l.account_id where a.kind='due_from_staff' and a.holder_id=$1`, [admin.member]), 2000)
  await refused(spend(principal.user, exp, cashP, 9999, 'big thing', principal.member), /in hand/)
})
test('handover: nothing moves until the receiver confirms', async () => {
  const h = await db.ins('cash_handovers', { school_id: A.id, branch_id: A.branch, from_account: cashP, to_account: cashA, amount: 1000, given_by: principal.member })
  assert.equal(await balance(cashP), 2250)
  await refused(run(principal.user, 'select @confirm_handover($1)', [h]), /only the receiver/)
  await run(admin.user, 'select @confirm_handover($1)', [h])
  assert.deepEqual([await balance(cashP), await balance(cashA)], [1250, 1000])
})
test('packages: a module outside the package cannot be used, its old records can still be read', async () => {
  await db.admin`insert into institutify_platform.module_overrides values (${B.id}, 'fees', false, 'moved to a smaller package')`
  await refused(pay(admin2.user, B.branch, stX, 10), /not in this package/)
  assert.equal(await run(admin2.user, 'select count(*)::int from @payments'), 1)
  await db.admin`delete from institutify_platform.module_overrides`
})
test('account states: past due changes nothing, read only stops new entries and keeps reading and cash closing', async () => {
  await state(B.id, 'past_due'); await pay(admin2.user, B.branch, stX, 100)
  await state(B.id, 'read_only')
  await refused(pay(admin2.user, B.branch, stX, 10), /read_only/)
  await refused(challan(admin2.user, stX, '2027-01-01'), /read_only/)
  assert.equal(await run(admin2.user, 'select (select count(*) from @students)+(select count(*) from @payments)::int'), '3')
  assert.ok(await close(admin2.user, cashB, B.id, 300))
  await challan(admin.user, st2, next)          // the other school is not affected
  await state(B.id, 'active')
})
test('closing: a short count needs a reason, only the holder closes, a closed day is locked', async () => {
  await refused(close(principal.user, cashP, A.id, 1150), /check constraint/)
  await refused(close(admin.user, cashP, A.id, 1250), /only the holder/)
  await close(principal.user, cashP, A.id, 1150, 'short by 100')
  const [c] = await db.admin`select opening::float, collected::float, spent::float, other_out::float, expected::float, counted::float, variance::float from institutify.cash_day_closings where school_id=${A.id}`
  assert.deepEqual({ ...c }, { opening: 0, collected: 6100, spent: 3850, other_out: 1000, expected: 1250, counted: 1150, variance: -100 })
  await refused(pay(principal.user, A.branch, st, 10), /is closed/)
})
test('journal: no edits, no deletes, nothing unbalanced', async () => {
  await refused(db.admin`update institutify.journal_lines set debit = 1`, /append-only/)
  await refused(db.admin`delete from institutify.journal_entries`, /append-only/)
  await refused(db.admin`select institutify_core.post(${A.id}, ${A.branch}, institutify_core.today(${A.id}), 'opening', gen_random_uuid(), ${admin.member}, null, ${[{ account: bank, debit: 5 }]})`, /does not balance/)
  assert.equal(await val('select sum(debit)=sum(credit) from @journal_lines'), true)
})
test('cancel and reissue uses the money already paid', async () => {
  const c = await val(`select id from @challans where student_id=$1 and billing_month=$2 and status='issued'`, [st, next])
  await run(admin.user, 'select @cancel_challan($1,$2)', [c, 'issued on old fee'])
  assert.equal(await val('select due::float from @student_balances where student_id=$1', [st]), -1100)
  await challan(admin.user, st, next)
  assert.equal(await val('select due::float from @student_balances where student_id=$1', [st]), 3400)
  const [a] = await db.admin`select old_row->>'status' o, new_row->>'status' n, reason from institutify.audit_log where table_name='challans' and action='update'`
  assert.deepEqual({ ...a }, { o: 'issued', n: 'cancelled', reason: 'issued on old fee' })
})
test('access to money: by role only, and never written directly', async () => {
  assert.equal(await run(teacher.user, 'select count(*)::int from @journal_lines'), 0)
  assert.equal(await run(principal.user, 'select due::float from @student_balances where student_id=$1', [st]), 3400)
  await refused(run(admin.user, 'insert into @payments(school_id) values($1)', [A.id]), /permission denied/)
  await refused(run(admin.user, `select institutify_core.post($1,$2,current_date,'opening',gen_random_uuid(),$3,null,'[]')`, [A.id, A.branch, admin.member]), /permission denied/)
  const g = await run(admin.user, 'select @save_guardian($1,$2,$3,$4)', [st, 'Parent One', '0300 0000001', 'mother'])
  const parent = uuid()
  await db.admin`update institutify.guardians set user_id=${parent} where id=${g}`
  assert.equal(await run(parent, 'select sum(charged-paid)::float from @my_child_fees($1)', [st]), 3400)
  await refused(run(parent, 'select * from @my_child_fees($1)', [st2]), /not your child/)
  assert.equal(await run(parent, 'select count(*)::int from @payments'), 0)
})
test('two people spending the same cash at once: one is refused', async () => {
  const amount = (await balance(cashA)) * 0.8
  const go = () => db.as(admin.user, async (tx) => {
    await tx`select institutify.record_expense(${exp}, ${cashA}, ${amount}, 'race test', ${admin.member}, ${uuid()})`
    await tx`select pg_sleep(0.3)`
  })
  const done = await Promise.allSettled([go(), go()])
  assert.deepEqual(done.map((d) => d.status).sort(), ['fulfilled', 'rejected'])
  assert.match(done.find((d) => d.reason).reason.message, /in hand/)
})
