// Prices, discounts, challan runs, bank transfers, corrections, handovers and month closing.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { freshDb, openSchool, hire, addSection, admit, refused, uuid, today } from './helpers.mjs'

let db, A, B, owner, admin, principal, accountant, reviewer, teacher, S5A, S5B, cls, kids, tuition, exam, bank, paper, T, M, N, L, due
const iq = (q) => q.replaceAll('@', 'institutify.')
const run = (user, q, args) => db.one(user, iq(q), args)
const val = (q, args) => db.val(iq(q), args)
const owes = (s) => val('select coalesce(sum(due),0)::float from @student_balances where student_id=$1', [s])
const net = (s, m) => val('select sum(net)::float from institutify_core.fee_quote($1,$2)', [s, m])
const cashOf = (m) => val(`select id from @ledger_accounts where kind='cash' and holder_id=$1`, [m])
const inHand = async (m) => val('select institutify_core.balance($1)::float', [await cashOf(m)])
const price = (who, amount, from, { campus = null, section = null, head = tuition } = {}) => run(who, 'select @set_price($1,$2,$3,$4,$5,$6,$7)', [A.branch, campus, cls, section, head, amount, from])
const adjust = (who, s, kind, method, value, from = M, to = null) => run(who, 'select @request_adjustment($1,$2,$3,$4,$5,$6,$7,$8)', [s, tuition, kind, method, value, from, to, 'reason given'])
const decide = (who, f, id, ok = true) => run(who, `select @${f}($1,$2,'looked at it')`, [id, ok])
const cash = (who, s, amount) => run(who, 'select @record_cash_payment($1,$2,$3,$4)', [A.branch, s, amount, uuid()])
const transfer = (who, s, amount, ref, key = uuid(), acc = bank, on = T) => run(who, 'select @record_bank_payment($1,$2,$3,$4,$5,$6)', [acc, s, amount, ref, on, key])
const shift = (m, n) => { const d = new Date(m + 'T00:00:00Z'); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 10) }
const end = (m) => { const d = new Date(shift(m, 1) + 'T00:00:00Z'); d.setUTCDate(0); return d.toISOString().slice(0, 10) }

before(async () => {
  db = await freshDb('fees'); A = await openSchool(db, 'alpha'); B = await openSchool(db, 'beta'); owner = A.owner
  admin = await hire(db, owner, A, 'admin'); principal = await hire(db, owner, A, 'principal'); accountant = await hire(db, owner, A, 'accountant')
  reviewer = await hire(db, owner, A, 'reviewer'); teacher = await hire(db, owner, A, 'teacher')
  T = await today(db, A); M = T.slice(0, 8) + '01'; N = shift(M, 1); L = shift(M, -1); due = end(N)
  S5A = await addSection(db, owner, A, A.campus, '5', 'A'); S5B = await addSection(db, owner, A, A.campus, '5', 'B')
  cls = await db.val('select id from institutify.classes where school_id=$1', [A.id])
  kids = []; for (let i = 1; i <= 5; i++) kids.push(await admit(db, admin.user, i < 5 ? S5A : S5B, `Kid ${i}`, '2026-04-01', [], String(100 + i)))
  tuition = await run(owner, 'select @add_fee_head($1,$2,true)', [A.id, 'Tuition']); exam = await run(owner, 'select @add_fee_head($1,$2,false)', [A.id, 'Exam'])
  bank = await run(owner, `select @add_money_account($1,'bank','Bank one')`, [A.branch]); paper = await run(owner, `select @add_money_account($1,'expense','Paper')`, [A.branch])
})
after(() => db.close())

test('prices: only from a month on, never into the past, and the old price ends by itself', async () => {
  await refused(price(admin.user, 5000, M), /not allowed: fees.setup/); await refused(price(owner, 5000, L), /has passed/); await refused(price(owner, 5000, M.slice(0, 8) + '15'), /first day/)
  await price(owner, 5000, M); await price(owner, 6000, shift(M, 3)); await price(owner, 5500, N)
  assert.deepEqual([await net(kids[0], M), await net(kids[0], N), await net(kids[0], shift(M, 2)), await net(kids[0], shift(M, 3))], [5000, 5500, 5500, 6000])
  await price(owner, 4000, M, { campus: A.campus, section: S5B }); assert.deepEqual([await net(kids[4], M), await net(kids[0], M)], [4000, 5000])
  await price(owner, 5100, M); assert.equal(await net(kids[0], M), 5100, 'the same month again replaces the price'); await price(owner, 5000, M)
  await price(owner, null, shift(M, 3)); assert.equal(await net(kids[0], shift(M, 3)), null, 'stopped')
})
test('discounts: asked by one, approved by another who is high enough, and they start with a month', async () => {
  await refused(adjust(teacher.user, kids[1], 'discount', 'percent', 10), /not allowed/); await refused(adjust(admin.user, kids[1], 'discount', 'percent', 10, L), /has passed/)
  const a = await adjust(admin.user, kids[1], 'discount', 'percent', 10)
  assert.equal(await net(kids[1], M), 5000, 'nothing changes while it waits')
  await refused(decide(admin.user, 'decide_adjustment', a), /not allowed/); await refused(decide(principal.user, 'decide_adjustment', a), /higher approver/)
  await decide(owner, 'decide_adjustment', a); assert.equal(await net(kids[1], M), 4500); await refused(decide(owner, 'decide_adjustment', a), /already decided/)
  const steps = (s, acts = ['discount', 'scholarship']) => run(owner, 'select @set_approval_steps($1,$2,$3,$4)', [A.branch, acts, s, 'our own steps'])
  await refused(steps([{ above: 0, role: null }]), /someone has to approve/); await refused(run(principal.user, 'select @set_approval_steps($1,$2,$3,$4)', [A.branch, ['expense'], [], 'let me decide']), /not allowed/)
  await steps([{ above: 0, role: A.roles.principal }, { above: 1000, role: A.roles.owner }])
  const small = await adjust(admin.user, kids[2], 'scholarship', 'percent', 20), big = await adjust(admin.user, kids[3], 'fixed_fee', 'amount', 2000)
  await refused(decide(principal.user, 'decide_adjustment', big), /higher approver/); await decide(principal.user, 'decide_adjustment', small)
  const own = await adjust(principal.user, kids[0], 'discount', 'amount', 100); await refused(decide(principal.user, 'decide_adjustment', own), /asked for yourself/)
  await decide(owner, 'decide_adjustment', own, false); await decide(owner, 'decide_adjustment', big, false)
  assert.deepEqual([await net(kids[0], M), await net(kids[2], M), await net(kids[3], M)], [5000, 4000, 5000])
})
test('ending a discount: the fee goes back up, a passed month is not touched, one that never began disappears', async () => {
  const x = await val(`select id from @student_fee_adjustments where student_id=$1`, [kids[1]]), stop = (who, id, last) => run(who, `select @end_adjustment($1,$2,'brother left')`, [id, last])
  await refused(stop(admin.user, x, M.slice(0, 8) + '15'), /last day/); await refused(stop(admin.user, x, end(shift(M, -3))), /passed/)
  await stop(admin.user, x, end(M)); assert.deepEqual([await net(kids[1], M), await net(kids[1], N)], [4500, 5500])
  const y = await adjust(admin.user, kids[4], 'discount', 'percent', 50, N); await decide(owner, 'decide_adjustment', y); assert.equal(await net(kids[4], N), 2000)
  await stop(admin.user, y, end(M)); assert.equal(await net(kids[4], N), 4000)
  const up = await adjust(admin.user, kids[4], 'increment', 'amount', 300); await decide(owner, 'decide_adjustment', up); assert.equal(await net(kids[4], M), 4300)
  await refused(stop(admin.user, up, end(M)), /not allowed: fees.approve/)
})
test('the monthly run: once per student, with lines that add up, and says who was left out and why', async () => {
  const go = (who, m = M, d = due) => run(who, 'select @run_monthly_challans($1,$2,$3)', [A.branch, m, d])
  await refused(go(principal.user), /not allowed/); await refused(go(admin.user, shift(M, 4)), /last month, this month and next month/); await refused(go(admin.user, M, '2026-01-01'), /in the past/)
  await admit(db, admin.user, await addSection(db, owner, A, A.campus, '9', 'A'), 'No Price', '2026-04-01', [], '900')
  const counts = async (id) => { const [r] = await db.admin`select issued, already, skipped from institutify.challan_runs where id=${id}`; return { ...r } }
  const r1 = await go(admin.user); assert.deepEqual(await counts(r1), { issued: 5, already: 0, skipped: 1 })
  assert.equal(await val('select reason from @challan_run_skips where run_id=$1', [r1]), 'no fee is set for this class')
  assert.deepEqual(await counts(await go(accountant.user)), { issued: 0, already: 5, skipped: 1 })
  assert.equal(await val('select bool_and(c.gross = l.g and c.discount = l.d) from @challans c join (select challan_id, sum(gross) g, sum(discount) d from @challan_lines group by 1) l on l.challan_id=c.id'), true)
  assert.deepEqual([await owes(kids[0]), await owes(kids[1]), await owes(kids[2])], [5000, 4500, 4000])
  await refused(db.admin`update institutify.challan_lines set gross = 1`, /append-only/)
})
test('single charges are added to what the student owes', async () => {
  const one = (lines, d = due) => run(admin.user, 'select @issue_one_off_challan($1,$2,$3)', [kids[0], d, lines])
  await refused(one([]), /at least one/); await refused(one([{ head: exam, amount: 0 }]), /above zero/)
  const c = await one([{ head: exam, amount: 700 }]); assert.equal(await owes(kids[0]), 5700)
  assert.equal(await val('select arrears_shown::float from @challans where id=$1', [c]), 5000)
})
test('old dues: all rows right and the total as expected, or nothing is saved', async () => {
  const old = (rows, total, who = owner) => run(who, 'select @import_opening_dues($1,$2,$3)', [A.branch, rows.map(([no, amount], i) => ({ n: i + 1, no, amount })), total])
  await refused(old([['101', '100']], 100, admin.user), /not allowed/)
  await refused(old([['101', '1,500'], ['77', '5'], ['102', 'lots'], ['103', '1'], ['103', '2']], 1), /Row 2: no student has admission number 77\. Row 3: the amount is not a number: lots\. Row 4: admission number 103 is there twice/)
  await refused(old([['101', '1,500'], ['102', '-200']], 1500), /add up to 1,300\.?, not 1,500/)
  assert.equal(await owes(kids[1]), 4500)
  assert.equal(await old([['101', '1,500'], ['102', '-200'], ['103', '0']], 1300), 2)
  assert.deepEqual([await owes(kids[0]), await owes(kids[1])], [7200, 4300]); await refused(old([['101', '5']], 5), /already saved/)
})
test('bank transfers: count only after someone else finds them, and one reference once', async () => {
  await refused(transfer(admin.user, kids[2], 1000, ' '), /reference number/)
  const key = uuid(), p = await transfer(admin.user, kids[2], 1000, 'ab 12 3', key); assert.equal(await transfer(admin.user, kids[2], 1000, 'AB123', key), p)
  assert.equal(await owes(kids[2]), 4000); await refused(transfer(admin.user, kids[3], 1000, 'AB123'), /one_use_per_bank_reference/)
  const check = (who, id, ok, note = 'not in the bank') => run(who, 'select @verify_bank_payment($1,$2,$3)', [id, ok, note])
  await refused(check(admin.user, p, true), /someone else/); await refused(check(principal.user, p, true), /not allowed/)
  await check(accountant.user, p, true); assert.equal(await owes(kids[2]), 3000); await refused(check(owner, p, true), /already checked/)
  const q = await transfer(admin.user, kids[2], 500, 'ZZ9'); await check(accountant.user, q, false); assert.equal(await owes(kids[2]), 3000)
  await transfer(admin.user, kids[3], 500, 'ZZ9').then((id) => check(accountant.user, id, false), assert.fail) // a refused reference may be used again
})
test('a wrong receipt: asked, approved by another, taken back from the same cash, and never deleted', async () => {
  const p = await cash(admin.user, kids[3], 800); assert.deepEqual([await owes(kids[3]), await inHand(admin.member)], [4200, 800])
  const r = await run(admin.user, `select @request_reversal($1,'wrong student')`, [p]); await refused(run(admin.user, `select @request_reversal($1,'again, twice')`, [p]), /one_open_reversal/)
  await refused(decide(admin.user, 'decide_reversal', r), /not allowed/); await decide(owner, 'decide_reversal', r)
  assert.deepEqual([await owes(kids[3]), await inHand(admin.member), await val('select status from @payments where id=$1', [p])], [5000, 0, 'reversed'])
  assert.equal(await val(`select status from @charge_status where student_id=$1`, [kids[3]]), 'unpaid')
})
test('waivers: never more than is owed, and only when approved', async () => {
  const ask = (n, kind = 'credit_note') => run(admin.user, `select @request_credit($1,$2,$3,'father lost his job')`, [kids[3], kind, n])
  await refused(ask(9000), /owes only 5,000/); const a = await ask(3000), b = await ask(3000, 'write_off')
  await refused(decide(principal.user, 'decide_credit', a), /higher approver/); await decide(owner, 'decide_credit', a); assert.equal(await owes(kids[3]), 2000)
  await refused(decide(owner, 'decide_credit', b), /no longer owes/); await decide(owner, 'decide_credit', b, false); assert.equal(await owes(kids[3]), 2000)
})
test('expenses: only your own cash, only into an expense, and a double tap counts once', async () => {
  await cash(admin.user, kids[0], 3000)
  const from = await cashOf(admin.member), spend = (who, cat, acc, n, key = uuid(), by = admin.member) => run(who, `select @record_expense($1,$2,$3,'printer paper',$4,$5)`, [cat, acc, n, by, key])
  await refused(spend(principal.user, paper, from, 10), /person who holds it/); await refused(spend(admin.user, bank, from, 10), /what the money was spent on/)
  await refused(spend(admin.user, await val(`select id from @ledger_accounts where kind='fee_income' and branch_id=$1`, [A.branch]), from, 10), /what the money was spent on/)
  const key = uuid(), e = await spend(admin.user, paper, from, 400, key); assert.equal(await spend(admin.user, paper, from, 400, key), e); assert.equal(await inHand(admin.member), 2600)
  await run(owner, `select @decide_expense($1,false,'no bill')`, [e])
  const owed = await val(`select id from @ledger_accounts where kind='due_from_staff'`), back = (who, n) => run(who, 'select @record_staff_repayment($1,$2)', [owed, n])
  await refused(back(admin.user, 400), /someone else/); await refused(back(accountant.user, 500), /they owe 400/); await back(accountant.user, 400)
  assert.deepEqual([await val('select institutify_core.balance($1)::float', [owed]), await inHand(accountant.member)], [0, 400])
})
test('handovers: only what is really there, disputed or taken back, and into the bank', async () => {
  const give = (who, to, n, acc = null) => run(who, 'select @create_handover($1,$2,$3,$4,null)', [A.branch, to, acc, n]), sure = (who, h) => run(who, 'select @confirm_handover($1)', [h])
  await refused(give(admin.user, admin.member, 10), /someone else/); await refused(give(admin.user, teacher.member, 10), /does not handle cash/)
  const h = await give(admin.user, accountant.member, 2000); await refused(give(admin.user, accountant.member, 700), /only 600/)
  await refused(run(principal.user, `select @dispute_handover($1,'only 1900 here')`, [h]), /only the receiver/); await run(accountant.user, `select @dispute_handover($1,'only 1900 here')`, [h])
  await refused(sure(accountant.user, h), /already disputed/); await refused(run(accountant.user, 'select @cancel_handover($1)', [h]), /only the giver/); await run(admin.user, 'select @cancel_handover($1)', [h])
  assert.equal(await inHand(admin.member), 2600); await sure(accountant.user, await give(admin.user, accountant.member, 1900)); assert.deepEqual([await inHand(admin.member), await inHand(accountant.member)], [700, 2300])
  const d = await give(accountant.user, null, 2000, bank); await refused(sure(accountant.user, d), /confirmed_by|check constraint/); await sure(owner, d)
  assert.equal(await val('select institutify_core.balance($1)::float', [bank]), 3000)
})
test('late fines: off unless the school turns them on, and once per challan', async () => {
  const fine = () => run(admin.user, 'select @post_late_fines($1)', [A.branch]); await refused(fine(), /switched off/)
  const set = (k, v) => run(owner, 'select @change_setting($1,null,$2,$3,$4,$5)', [A.id, k, v, T, 'as agreed'])
  await set('fees.late_fine_method', 'flat'); await refused(fine(), /no amount yet/); await set('fees.late_fine_amount', 200)
  await refused(set('fees.late_fine_method', 'per_day'), /wrong value/)
  await db.admin`update institutify.challans set issue_date = ${T}::date - 20, due_date = ${T}::date - 5 where student_id = any(${[kids[0], kids[4]]}) and kind = 'monthly'`
  assert.deepEqual([await fine(), await fine()], [2, 0]); assert.equal(await owes(kids[4]), 4500)
  const d = await db.as(admin.user, (tx) => tx`select unpaid::float, overdue::float from institutify.student_dues where student_id = ${kids[4]}`); assert.deepEqual({ ...d[0] }, { unpaid: 4500, overdue: 4500 })
  const w = await db.as(admin.user, (tx) => tx`select overdue::float from institutify.student_dues where student_id = ${kids[1]}`); assert.equal(w[0].overdue, 0, 'not late before the last day')
})
test('month: the report adds up, open ends block the closing, the last day locks, and another person signs', async () => {
  const r = await run(accountant.user, 'select @month_report($1,$2)', [A.branch, T]), n = Number
  assert.equal(n(r.dues_before) + n(r.old_dues_added) + n(r.billed) + n(r.fines) - n(r.discounts) - n(r.waivers) - n(r.write_offs) - n(r.collected), n(r.dues_after))
  assert.equal(n(r.dues_after), await val('select sum(due)::float from @student_balances where branch_id=$1', [A.branch])); assert.equal(n(r.collected), r.money_in.reduce((a, x) => a + n(x.amount), 0)); assert.equal(r.reversed_receipts, 1)
  await refused(run(teacher.user, 'select @month_report($1,$2)', [A.branch, T]), /not allowed/)
  const close = (m) => run(accountant.user, 'select @close_month($1,$2)', [A.branch, m]); await refused(close(M), /not over yet/)
  // a small past month, written straight into the journal
  const acc = await cashOf(admin.member), rec = await val(`select id from @ledger_accounts where kind='fees_receivable' and branch_id=$1`, [A.branch]), old = end(L), before = shift(L, -1)
  const post = (d, amount) => db.admin`select institutify_core.post(${A.id}, ${A.branch}, ${d}, 'payment', gen_random_uuid(), ${admin.member}, null, ${[{ account: acc, debit: amount }, { account: rec, student: kids[4], credit: amount }]})`
  await post(before, 50); await post(old, 100)
  await refused(close(L), new RegExp(`Close .* first.*Cash with admin: 2 days not closed`))
  await db.admin`update institutify.ledger_accounts set closed_through = ${old} where id = ${acc}`
  const e = await db.ins('expenses', { school_id: A.id, branch_id: A.branch, category_account: paper, paid_from: bank, amount: 9000, spent_on: old, reason: 'owner bought chairs', spent_by: A.ownerMember, entered_by: A.ownerMember, approval: 'pending', request_key: uuid() })
  await close(before)
  const c = await close(L), snap = await val('select snapshot from @month_closings where id=$1', [c])
  assert.deepEqual(snap.not_checked.map((x) => x.reason), ['owner bought chairs'], 'a single owner’s own expense is named, and does not block'); assert.equal(n(snap.collected), 100)
  await refused(close(L), /already closed/); await refused(post(old, 5), /is closed/)
  await refused(run(accountant.user, `select @review_month($1,'')`, [c]), /not allowed/); await run(reviewer.user, `select @review_month($1,'matches the bank')`, [c])
  assert.ok(e)
})
test('someone who may take payments but not read the books can still take one', async () => {
  const helper = await hire(db, owner, A, 'teacher', { name: 'Front desk' })
  await db.admin`insert into institutify.roles (school_id, key, name) values (${A.id}, 'desk', 'Front desk')`
  const role = await val(`select id from @roles where key = 'desk'`); await run(owner, `select @set_role_permission($1,'payments.receive',true,'new front desk')`, [role]); await run(owner, 'select @give_role($1,$2,null,null)', [helper.member, role])
  const before = await owes(kids[1]); await cash(helper.user, kids[1], 25); assert.equal(await owes(kids[1]), before - 25); assert.equal(await run(helper.user, 'select count(*)::int from @payments'), 0)
})
test('reading: office and reviewer see money, a teacher sees none, and a reviewer sees no names', async () => {
  const n = (u, t) => run(u, `select count(*)::int from @${t}`)
  for (const t of ['challans', 'fee_structures', 'student_fee_adjustments', 'expenses', 'credit_notes', 'payment_reversals', 'month_closings', 'cash_handovers']) {
    assert.ok(await n(admin.user, t) > 0, t); assert.ok(await n(reviewer.user, t) > 0, t); assert.equal(await n(teacher.user, t), 0, t)
  }
  assert.equal(await n(reviewer.user, 'students'), 0)
  for (const t of ['challans', 'fee_heads']) await refused(run(owner, `update @${t} set school_id = school_id`), /permission denied/)
  assert.equal(await val('select sum(debit)=sum(credit) from @journal_lines'), true)
})
