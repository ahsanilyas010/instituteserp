// The promise the business rests on: school B sees nothing of school A, and can do nothing to it.
// Tables and functions are found from the database itself, so a new one fails here until it is covered.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { freshDb, openSchool, hire, addSection, admit, refused, uuid, linkHash, today } from './helpers.mjs'

let db, A, B, ids = {}, people, peopleB
const SHARED = ['permissions', 'role_templates', 'setting_definitions', 'schools']
const tables = async () => (await db.admin`select c.relname as t, exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'school_id' and a.attnotnull) as owned, c.relrowsecurity as rls
  from pg_class c where c.relnamespace = 'institutify'::regnamespace and c.relkind = 'r' order by 1`)

// A school with at least one row in every table
async function fill(s) {
  const run = (user, q, args) => db.one(user, q, args), I = 'select institutify.'
  const admin = await hire(db, s.owner, s, 'admin'), teacher = await hire(db, s.owner, s, 'teacher', { branch: s.branch })
  const parent = uuid(), T = await today(db, s)
  const section = await addSection(db, s.owner, s, s.campus, '5', 'A'), other = await addSection(db, s.owner, s, s.campus, '5', 'B')
  const student = await admit(db, admin.user, section, `Kid of ${s.slug}`, '2026-04-01', [{ name: 'Mother', phone: '0300 0000099', relation: 'mother' }])
  const guardian = await db.val('select id from institutify.guardians where school_id=$1', [s.id])
  await db.admin`update institutify.guardians set user_id = ${parent} where id = ${guardian}`
  const teaching = await run(admin.user, `${I}set_teaching($1,$2,null,true)`, [section, teacher.member])
  const session = await run(teacher.user, `${I}submit_attendance($1,$2,$3,now(),$4)`, [section, T, [{ student, status: 'absent' }], uuid()])
  await run(admin.user, `${I}correct_mark($1,$2,'late','came at nine')`, [session, student])
  const holiday = await run(s.owner, `${I}add_holiday($1,null,'2030-01-01',null,'Break')`, [s.id])
  await run(s.owner, `${I}change_setting($1,null,'school.academic_year',$2,$3,'first year')`, [s.id, '2026-27', T])
  const batch = await run(admin.user, `${I}start_import($1,'2026-27','x.xlsx',$2,'{}')`, [s.campus, [{ n: 2, name: 'Draft kid', admission_no: 'Z' }]])
  let support = await db.val(`select user_id from institutify_platform.staff where role='support'`)
  if (!support) { support = uuid(); await db.admin`insert into institutify_platform.staff values (${support}, 'Support', 'support')` }
  const grant = await run(s.owner, `${I}grant_support($1,$2,'to fill the table',1)`, [s.id, support])
  await run(s.owner, `${I}revoke_support($1)`, [grant])
  const acc = (kind, name, holder_id = null) => db.ins('ledger_accounts', { school_id: s.id, branch_id: s.branch, kind, name, holder_id })
  const cash = await acc('cash', 'cash', admin.member), bank = await acc('bank', 'bank'), chalk = await acc('expense', 'chalk')
  const head = await db.ins('fee_heads', { school_id: s.id, name: 'Tuition' })
  const cls = await db.val('select id from institutify.classes where school_id=$1', [s.id])
  await db.ins('fee_structures', { school_id: s.id, branch_id: s.branch, class_id: cls, fee_head_id: head, amount: 1000, effective_from: '2026-01-01' })
  await db.ins('student_fee_adjustments', { school_id: s.id, student_id: student, fee_head_id: head, kind: 'discount', method: 'percent', value: 5, effective_from: '2026-01-01', reason: 'sibling', requested_by: admin.member })
  await db.ins('approval_rules', { school_id: s.id, branch_id: s.branch, action: 'expense', above: 0 , approver_role: s.roles.owner })
  const challan = await run(admin.user, `${I}issue_monthly_challan($1,'2026-12-01',current_date+5)`, [student])
  await run(admin.user, `${I}record_cash_payment($1,$2,500,$3)`, [s.branch, student, uuid()])
  const expense = await run(admin.user, `${I}record_expense($1,$2,50,'chalk box',$3,$4)`, [chalk, cash, admin.member, uuid()])
  await admit(db, admin.user, await addSection(db, s.owner, s, s.campus, '9', 'A'), 'No price')
  await run(admin.user, `${I}run_monthly_challans($1,date_trunc('month',$2::date)::date,$2::date+5)`, [s.branch, T])   // the class without a price is skipped
  const change = await run(admin.user, `${I}request_adjustment($1,$2,'discount','percent',5,date_trunc('month',$3::date)::date,null,'sibling')`, [student, head, T])
  const credit = await run(admin.user, `${I}request_credit($1,'credit_note',10,'small waiver')`, [student])
  const paid = await run(admin.user, `${I}record_bank_payment($1,$2,20,'REF1',$3,$4)`, [bank, student, T, uuid()])
  const wrong = await run(admin.user, `${I}request_reversal((select id from institutify.payments where mode='cash' limit 1),'wrong child')`)
  const month = await db.ins('month_closings', { school_id: s.id, branch_id: s.branch, month: '2020-01-01', snapshot: {}, closed_by: admin.member })
  await db.admin`insert into institutify.ledger_accounts (school_id, branch_id, kind, name, holder_id) values (${s.id}, ${s.branch}, 'due_from_staff', 'due', ${admin.member})`
  const owed = await db.val(`select id from institutify.ledger_accounts where kind='due_from_staff' and school_id=$1`, [s.id])
  const handover = await db.ins('cash_handovers', { school_id: s.id, branch_id: s.branch, from_account: cash, to_account: bank, amount: 10, given_by: admin.member })
  await run(admin.user, `${I}close_cash_day($1,$2,450)`, [cash, T])
  const assignment = await db.val('select id from institutify.role_assignments where membership_id=$1', [teacher.member])
  return { school: s, admin, teacher, parent, T, section, other, student, guardian, teaching, session, holiday, batch, grant, support, cash, bank, chalk, cls, challan, expense, handover, assignment, head, change, credit, paid, wrong, month, owed }
}

before(async () => {
  db = await freshDb('isolation')
  A = await openSchool(db, 'alpha'); B = await openSchool(db, 'beta')
  ids = await fill(A); const b = await fill(B)
  people = { owner: A.owner, admin: ids.admin.user, teacher: ids.teacher.user }
  peopleB = { owner: B.owner, admin: b.admin.user, teacher: b.teacher.user, parent: b.parent, nobody: null, stranger: uuid() }
})
after(() => db.close())

test('every table belongs to a school or is on the short shared list, with row level security on', async () => {
  const all = await tables()
  assert.deepEqual(all.filter((t) => !t.owned).map((t) => t.t).sort(), ['audit_log', ...SHARED].sort())
  assert.deepEqual(all.filter((t) => !t.rls).map((t) => t.t), [])
})
test('nobody of school B sees a row of school A in any table, and the test really had rows to see', async () => {
  for (const { t } of await tables()) {
    if (['permissions', 'role_templates', 'setting_definitions'].includes(t)) continue
    const col = t === 'schools' ? 'id' : 'school_id'
    assert.ok(await db.val(`select count(*)::int from institutify.${t} where ${col} = $1`, [A.id]) > 0, `${t} is empty, so it proves nothing. Fill it in fill()`)
    if (t === 'document_counters') continue // nobody may read it at all; checked below
    for (const [who, user] of Object.entries(peopleB))
      assert.equal(await db.one(user, `select count(*)::int from institutify.${t} where ${col} = $1`, [A.id]), 0, `${who} of school B sees ${t}`)
  }
  for (const [who, user] of Object.entries(peopleB)) for (const v of ['student_balances', 'charge_status', 'student_dues'])
    assert.equal(await db.one(user, `select count(*)::int from institutify.${v} where school_id = $1`, [A.id]), 0, `${who} sees ${v}`)
})
test('people of school A do see their own school, so the zeros above mean something', async () => {
  const n = (u, t) => db.one(u, `select count(*)::int from institutify.${t}`)
  for (const t of ['students', 'guardians', 'attendance_marks', 'sections', 'payments', 'import_batches']) assert.ok(await n(people.admin, t) > 0, t)
  for (const t of ['students', 'attendance_marks', 'sections']) assert.ok(await n(people.teacher, t) > 0, t)
})
test('nobody of school B can call any function on school A', async () => {
  const x = ids, link = () => linkHash()
  const calls = {
    add_branch: [A.id, 'x', 'x'], add_campus: [A.branch, 'x', 'boys'], add_class: [A.id, 'x'], add_holiday: [A.id, null, '2030-02-01', null, 'x'],
    add_section: [A.campus, x.cls, '2026-27', 'Z', null], add_staff: [A.id, 'x', 'x@x.example', null, A.roles.teacher, null, null, link()],
    admit_student: [x.section, 'Q', 'Q', null, null, null, '2026-04-01', []], cancel_challan: [x.challan, 'no reason at all'],
    change_setting: [A.id, null, 'school.academic_year', 'x', '2031-01-01', 'no reason'], close_cash_day: [x.cash, x.T, 1, null],
    confirm_handover: [x.handover], correct_mark: [x.session, x.student, 'absent', 'no reason'], decide_expense: [x.expense, true, 'x'],
    discard_import: [x.batch], end_teaching: [x.teaching], give_role: [x.teacher.member, A.roles.admin, null, null],
    grant_support: [A.id, x.support, 'no reason', 1], import_make_sections: [x.batch], import_problems: [x.batch],
    issue_monthly_challan: [x.student, '2027-01-01', '2031-01-01'], log_export: [A.id, 'everything', 1], mark_left: [x.student, x.T, 'left', 'no reason'],
    move_class: [x.cls, true], move_student: [x.student, x.other, x.T, 'no reason'], my_child_fees: [x.student],
    new_sign_in_link: [x.teacher.member, link()], post_import: [x.batch], record_cash_payment: [A.branch, x.student, 5, uuid()],
    record_expense: [x.chalk, x.cash, 1, 'no reason', x.admin.member, uuid()], remove_holiday: [x.holiday], rename_place: [A.branch, 'x'],
    revoke_support: [x.grant], save_guardian: [x.student, 'x', '03000000077', 'x'], set_role_permission: [A.roles.teacher, 'contacts.read', true, 'no reason'],
    set_staff_status: [x.teacher.member, 'suspended', 'no reason'], set_teaching: [x.section, x.teacher.member, 'Art', false],
    start_import: [A.campus, 'x', 'x', [{ n: 1 }], {}], submit_attendance: [x.other, x.T, [], null, uuid()], take_role: [x.assignment, 'no reason'],
    unlink_guardian: [x.student, x.guardian, 'no reason'], update_guardian: [x.guardian, x.student, 'x', '03000000078', 'x'],
    update_school: [A.id, 'x', null, null, '#000000'], update_staff: [x.teacher.member, 'x', 'x@x.example', null],
    update_student: [x.student, 'x', 'x', null, null, null],
    add_fee_head: [A.id, 'x', true], set_price: [A.branch, null, x.cls, null, x.head, 1, '2031-01-01'], add_money_account: [A.branch, 'bank', 'x'], set_account_active: [x.bank, false],
    open_cash_account: [A.branch, x.admin.member], set_opening_balance: [x.bank, 5], import_opening_dues: [A.branch, [{ n: 1, no: '1', amount: '5' }], 5],
    set_approval_steps: [A.branch, ['expense'], [], 'no reason'], request_adjustment: [x.student, x.head, 'discount', 'percent', 5, '2031-01-01', null, 'no reason'],
    decide_adjustment: [x.change, true, 'x'], end_adjustment: [x.change, '2031-01-31', 'no reason'], run_monthly_challans: [A.branch, '2031-01-01', '2031-01-10'],
    issue_one_off_challan: [x.student, '2031-01-01', [{ head: x.head, amount: 5 }]], post_late_fines: [A.branch], record_bank_payment: [x.bank, x.student, 5, 'REF2', x.T, uuid()],
    verify_bank_payment: [x.paid, true, 'x'], request_reversal: [x.paid, 'no reason'], decide_reversal: [x.wrong, true, 'x'], request_credit: [x.student, 'credit_note', 5, 'no reason'],
    decide_credit: [x.credit, true, 'x'], record_staff_repayment: [x.owed, 1], create_handover: [A.branch, x.admin.member, null, 1, null], dispute_handover: [x.handover, 'no reason'],
    cancel_handover: [x.handover], student_fee: [x.student, ['2026-12-01']], month_report: [A.branch, x.T], month_blocks: [A.branch, x.T], close_month: [A.branch, '2026-11-01'], review_month: [x.month, 'x'],
  }
  const empty = { attendance_day: [A.id, x.T], staff_list: [A.id], my_rights: [A.id] } // these answer with nothing
  const all = (await db.admin`select proname from pg_proc where pronamespace = 'institutify'::regnamespace order by 1`).map((r) => r.proname)
  assert.deepEqual(all, [...Object.keys(calls), ...Object.keys(empty)].sort(), 'a new function must be added to this test')
  const before = await db.val('select count(*)::int from institutify.audit_log where school_id = $1', [A.id])
  for (const [who, user] of Object.entries(peopleB)) {
    const go = (f, args) => db.as(user, (tx) => tx.unsafe(`select * from institutify.${f}(${args.map((_, i) => `$${i + 1}`)})`, args))
    for (const [f, args] of Object.entries(calls))
      await assert.rejects(go(f, args), (e) => { assert.match(e.message, /not allowed|not your child|only the class teacher|cannot change this mark|rights that you do not have/, `${who} ${f}: ${e.message}`); return true }, `${who} of school B could call ${f}`)
    for (const [f, args] of Object.entries(empty)) assert.equal((await go(f, args)).length, 0, `${who} ${f}`)
  }
  assert.equal(await db.val('select count(*)::int from institutify.audit_log where school_id = $1', [A.id]), before, 'and nothing changed')
})
test('mixing the two schools inside one call is refused too', async () => {
  const b = peopleB.admin
  const bCampus = B.campus, bSection = await db.val('select id from institutify.sections where school_id=$1 limit 1', [B.id])
  const bMember = await db.val('select id from institutify.memberships where user_id=$1', [b])
  await refused(db.one(b, 'select institutify.add_section($1,$2,$3,$4)', [bCampus, ids.cls, '2026-27', 'C']), /foreign key/)
  await refused(db.one(b, 'select institutify.set_teaching($1,$2,$3,false)', [bSection, ids.teacher.member, 'Art']), /in this school/)
  await refused(db.one(B.owner, 'select institutify.give_role($1,$2,null,null)', [bMember, A.roles.owner]), /rights that you do not have/)
  await refused(db.one(B.owner, `select institutify.change_setting($1,$2,'attendance.accept_days','4','2031-01-01','no reason')`, [B.id, A.branch]), /foreign key/)
  const bStudent = await db.val('select id from institutify.students where school_id=$1', [B.id])
  await refused(db.one(b, 'select institutify.update_guardian($1,$2,$3,$4,$5)', [ids.guardian, bStudent, 'x', '03000000079', 'x']), /not on this student/)
})
test('the app can only read tables, and cannot reach sign-in secrets or the seller’s side', async () => {
  const w = await db.admin`select table_schema || '.' || table_name as t, privilege_type p, grantee from information_schema.role_table_grants
    where grantee in ('institutify_user', 'institutify_app') and not (grantee = 'institutify_user' and table_schema = 'institutify' and privilege_type = 'SELECT')`
  assert.deepEqual(w.map((r) => ({ ...r })), [])
  for (const q of ['select * from institutify_core.logins', 'select * from institutify_core.sessions', 'select * from institutify_platform.subscriptions', 'select * from institutify.document_counters',
    `select institutify_core.password_of('${A.owner}')`, `select institutify_core.start_session('${A.id}','${A.owner}','\\x00','x')`])
    await refused(db.as(people.owner, (tx) => tx.unsafe(q)), /permission denied/)
  await refused(db.app`select * from institutify.students`, /permission denied/)
})
test('Supabase’s own public roles get nothing at all', async () => {
  const [r] = await db.admin`select
    (select count(*)::int from pg_namespace n, unnest(array['anon','authenticated','service_role']) role where n.nspname like 'institutify%' and has_schema_privilege(role, n.oid, 'usage')) as schemas,
    (select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace, unnest(array['anon','authenticated','service_role']) role where n.nspname like 'institutify%' and c.relkind in ('r','v') and has_table_privilege(role, c.oid, 'select')) as tables,
    (select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace, unnest(array['anon','authenticated','service_role']) role where n.nspname like 'institutify%' and has_function_privilege(role, p.oid, 'execute')) as functions`
  assert.deepEqual({ ...r }, { schemas: 0, tables: 0, functions: 0 })
})
test('one school can be copied out and restored alone, with the same rows and the same money', async () => {
  const other = await freshDb('restored')
  try {
    await other.admin`insert into institutify_platform.staff select * from jsonb_populate_recordset(null::institutify_platform.staff, ${await db.val(`select jsonb_agg(s) from institutify_platform.staff s`)})`
    const names = ['institutify.schools', 'institutify_core.logins', ...(await tables()).filter((t) => t.t !== 'schools' && (t.owned || t.t === 'audit_log')).map((t) => 'institutify.' + t.t)]
    await other.admin.begin(async (tx) => {
      // foreign keys are checked at the end, by turning them on again
      const fks = await tx`select conrelid::regclass::text t, conname c, pg_get_constraintdef(oid) d from pg_constraint where contype='f' and connamespace in ('institutify'::regnamespace,'institutify_core'::regnamespace)`
      for (const f of fks) await tx.unsafe(`alter table ${f.t} drop constraint ${f.c}`)
      for (const t of names) {
        const rows = await db.val(`select coalesce(jsonb_agg(x),'[]') from ${t} x where ${t.endsWith('.schools') ? 'id' : 'school_id'} = $1`, [A.id])
        const [{ cols }] = await tx.unsafe(`select string_agg(quote_ident(attname), ',') cols from pg_attribute where attrelid = '${t}'::regclass and attnum > 0 and not attisdropped and attgenerated = ''`)
        await tx.unsafe(`alter table ${t} disable trigger user`)
        await tx.unsafe(`insert into ${t} (${cols}) overriding system value select ${cols} from jsonb_populate_recordset(null::${t}, $1)`, [rows])
        await tx.unsafe(`alter table ${t} enable trigger user`)
      }
      for (const f of fks) await tx.unsafe(`alter table ${f.t} add constraint ${f.c} ${f.d}`)
    })
    for (const t of names) {
      const n = (d) => d.val(`select count(*)::int from ${t} where ${t.endsWith('.schools') ? 'id' : 'school_id'} = $1`, [A.id])
      assert.equal(await n(other), await n(db), t)
    }
    const money = (d) => d.val('select sum(debit)::text from institutify.journal_lines where school_id = $1', [A.id])
    assert.equal(await money(other), await money(db))
    assert.equal(await other.val('select count(*)::int from institutify.schools'), 1)
    assert.equal(await other.one(people.admin, 'select count(*)::int from institutify.students'), 2, 'and it works after the restore')
  } finally { await other.close() }
})
