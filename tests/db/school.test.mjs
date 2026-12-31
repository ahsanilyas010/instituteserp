// Opening a school, staff and roles, students, import, attendance, sign-in.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { freshDb, openSchool, hire, addSection, admit, refused, uuid, linkHash, sha, today } from './helpers.mjs'

let db, A, B, admin, teacher, subject, principal, boys, girls, s5A, s5B, s5G, ali, sana, omar
const S = 'institutify.', C = 'institutify_core.'
const run = (user, q, args) => db.one(user, q.replaceAll('@', S), args)
const minus = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() - n); return x.toISOString().slice(0, 10) }
let T

before(async () => {
  db = await freshDb('school')
  A = await openSchool(db, 'alpha'); B = await openSchool(db, 'beta')
  T = await today(db, A)
  boys = await run(A.owner, 'select @add_campus($1,$2,$3)', [A.branch, 'Boys', 'boys'])
  girls = await run(A.owner, 'select @add_campus($1,$2,$3)', [A.branch, 'Girls', 'girls'])
  admin = await hire(db, A.owner, A, 'admin')
  s5A = await addSection(db, admin.user, A, boys, '5', 'A'); s5B = await addSection(db, admin.user, A, boys, '5', 'B')
  s5G = await addSection(db, admin.user, A, girls, '5', 'A')
  ;[ali, omar] = [await admit(db, admin.user, s5A, 'Ali'), await admit(db, admin.user, s5A, 'Omar')]
  sana = await admit(db, admin.user, s5G, 'Sana')
})
after(() => db.close())

test('opening: only the seller can, a web address is used once, and a new school is complete', async () => {
  const make = (who, slug) => db.admin.begin(async (tx) => {
    await tx`select set_config('institutify.uid', ${who}, true)`
    await tx`select institutify_platform.create_school('X', ${slug}, 'essential', 'O', 'o@x.example', null, 'Main', 30, ${linkHash()})`
  })
  await refused(make(A.owner, 'xx-1'), /seller staff only/)
  await refused(make(A.seller, 'alpha'), /duplicate key/)
  await refused(make(A.seller, 'admin'), /kept back/)
  await refused(run(A.owner, `select institutify_platform.set_school_status($1,'active','please')`, [A.id]), /permission denied/)
  const [r] = await db.admin`select (select count(*)::int from institutify.roles where school_id=${B.id}) roles, (select count(*)::int from institutify.campuses where school_id=${B.id}) campuses,
    (select count(*)::int from institutify.ledger_accounts where school_id=${B.id}) accounts, (select count(*)::int from institutify_platform.subscriptions where agreed_amount is not null) priced`
  assert.deepEqual({ ...r }, { roles: 6, campuses: 1, accounts: 8, priced: 0 })
})

test('staff: an admin can add a teacher but nobody with more rights than their own', async () => {
  teacher = await hire(db, admin.user, A, 'teacher', { branch: A.branch }); subject = await hire(db, admin.user, A, 'teacher', { name: 'Subject teacher' })
  await refused(hire(db, admin.user, A, 'owner', { name: 'Sneaky' }), /rights that you do not have/)
  await refused(hire(db, admin.user, A, 'principal', { name: 'Sneaky' }), /rights that you do not have/)
  principal = await hire(db, A.owner, A, 'principal', { branch: A.branch, campus: boys })
  await refused(hire(db, teacher.user, A, 'teacher', { name: 'Friend' }), /not allowed: staff.manage/)
  await refused(run(admin.user, 'select @new_sign_in_link($1,$2)', [A.ownerMember, linkHash()]), /rights that you do not have/)
  await refused(run(admin.user, `select @set_staff_status($1,'suspended','get out of here')`, [A.ownerMember]), /rights that you do not have/)
  await refused(run(admin.user, `select @update_staff($1,'X','mine@evil.example',null)`, [A.ownerMember]), /rights that you do not have/)
  await refused(run(admin.user, 'select @give_role($1,$2,null,null)', [admin.member, A.roles.teacher]), /your own rights/)
})
test('staff: an admin of one campus cannot act outside it', async () => {
  const small = await hire(db, A.owner, A, 'admin', { name: 'Girls admin', branch: A.branch, campus: girls })
  await refused(hire(db, small.user, A, 'teacher', { name: 'T1', branch: A.branch, campus: boys }), /not allowed/)
  await refused(run(small.user, 'select @new_sign_in_link($1,$2)', [admin.member, linkHash()]), /rights that you do not have/)
  await refused(admit(db, small.user, s5A, 'Wrong campus'), /not allowed/)
  await refused(run(small.user, `select @move_student($1,$2,$3,'swap campus')`, [sana, s5A, T]), /not allowed/)
  const names = await db.as(small.user, (tx) => tx`select full_name from institutify.students`)
  assert.deepEqual(names.map((r) => r.full_name), ['Sana'], 'and sees only that campus')
  const camp = await db.as(small.user, (tx) => tx`select name from institutify.campuses`)
  assert.deepEqual(camp.map((r) => r.name), ['Girls'])
})
test('staff: the school always keeps an owner', async () => {
  const ra = await db.val(`select id from institutify.role_assignments where membership_id=$1`, [A.ownerMember])
  const second = await hire(db, A.owner, A, 'owner', { name: 'Second owner' })
  await run(second.user, `select @set_staff_status($1,'suspended','for the test')`, [A.ownerMember])
  await refused(run(A.owner, `select @set_staff_status($1,'suspended','back at you')`, [second.member]), /not allowed/)
  await run(second.user, `select @set_staff_status($1,'active','for the test')`, [A.ownerMember])
  await run(A.owner, `select @set_staff_status($1,'left','for the test')`, [second.member])
  await refused(run(A.owner, 'select @take_role($1,$2)', [ra, 'bye bye now']), /your own rights/)
  await refused(db.admin`delete from institutify.role_assignments where id = ${ra}`, /at least one owner/)
})
test('settings: safe default, start date, branch before school, wrong values and the past refused', async () => {
  const set = (who, b, v, from, key = 'attendance.accept_days') => run(who, `select @change_setting($1,$2,$3,$4,$5,'school decided')`, [A.id, b, key, v, from])
  const F = await run(A.owner, 'select @add_branch($1,$2,$3)', [A.id, 'F Block', 'F'])
  const get = (s, b, d) => db.val(`select ${C}setting($1,$2,'attendance.accept_days',$3)`, [s, b, d])
  await set(A.owner, null, 5, '2030-02-01'); await set(A.owner, F, 9, '2030-02-01')
  assert.deepEqual([await get(A.id, A.branch, '2030-01-31'), await get(A.id, A.branch, '2030-02-01'), await get(A.id, F, '2030-02-01'), await get(B.id, B.branch, '2030-02-01')], [3, 5, 9, 3])
  await refused(set(A.owner, null, 99, '2030-03-01'), /wrong value/)
  await refused(set(A.owner, null, 4, minus(T, 1)), /cannot change the past/)
  await refused(set(principal.user, null, 4, '2030-03-01'), /not allowed/)
  await set(A.owner, null, 6, '2030-02-01'); assert.equal(await get(A.id, A.branch, '2030-02-01'), 6)
})
test('support: nothing without a grant, one school only, reading only, a day at most, stops when withdrawn', async () => {
  const sup = uuid(); await db.admin`insert into institutify_platform.staff values (${sup}, 'Support', 'support')`
  const see = () => run(sup, 'select count(*)::int from @students')
  const grant = (who, h) => run(who, 'select @grant_support($1,$2,$3,$4)', [A.id, sup, 'list looks wrong', h])
  assert.equal(await see(), 0)
  await refused(grant(sup, 2), /not allowed/); await refused(grant(A.owner, 48), /check constraint/)
  const g = await grant(A.owner, 2)
  assert.equal(await see(), 3)
  assert.equal(await run(sup, 'select count(*)::int from @schools'), 1)
  await refused(admit(db, sup, s5A, 'By support'), /not allowed/)
  await run(A.owner, 'select @revoke_support($1)', [g]); assert.equal(await see(), 0)
})

test('students: class history is kept, no overlap, no other school', async () => {
  const kid = await admit(db, admin.user, s5A, 'Mover')
  await run(admin.user, 'select @move_student($1,$2,$3,$4)', [kid, s5B, minus(T, 2), 'parents asked'])
  const h = await db.admin`select section_id, starts_on::text, ends_on::text, end_reason from institutify.enrollments where student_id=${kid} order by starts_on`
  assert.deepEqual(h.map((r) => ({ ...r })), [
    { section_id: s5A, starts_on: '2026-04-01', ends_on: minus(T, 3), end_reason: 'section_change' },
    { section_id: s5B, starts_on: minus(T, 2), ends_on: null, end_reason: null }])
  await run(admin.user, `select @mark_left($1,$2,'left','moved to Lahore')`, [kid, minus(T, 1)])
  await refused(run(admin.user, `select @mark_left($1,$2,'left','moved to Lahore')`, [kid, T]), /already left/)
  await run(admin.user, 'select @move_student($1,$2,$3,$4)', [kid, s5B, T, 'came back again'])
  assert.equal(await db.val(`select count(*)::int from institutify.enrollments where student_id=$1`, [kid]), 3)
  await run(admin.user, `select @mark_left($1,$2,'transferred','other school')`, [kid, T])
  const bSec = await addSection(db, B.owner, B, B.campus, '5', 'A')
  await refused(run(admin.user, 'select @move_student($1,$2,$3,$4)', [ali, bSec, T, 'wrong school']), /not allowed/)
  await refused(db.admin`insert into institutify.enrollments (school_id, student_id, branch_id, campus_id, section_id, starts_on, ends_on, end_reason) values (${B.id}, ${ali}, ${B.branch}, ${B.campus}, ${bSec}, '2025-01-01', '2025-02-01', 'left')`, /foreign key/)
  await refused(db.admin`insert into institutify.enrollments (school_id, student_id, branch_id, campus_id, section_id, starts_on) values (${A.id}, ${ali}, ${A.branch}, ${boys}, ${s5B}, '2026-05-01')`, /exclusion/)
})
test('students: a wrong section on the first day is corrected, not added to the history', async () => {
  const kid = await admit(db, admin.user, s5A, 'Typo', T)
  await run(admin.user, 'select @move_student($1,$2,$3,$4)', [kid, s5B, T, 'picked the wrong one'])
  assert.equal(await db.val('select string_agg(section_id::text, $2) from institutify.enrollments where student_id=$1', [kid, ',']), s5B)
  await run(admin.user, `select @mark_left($1,$2,'left','test is over')`, [kid, T])
})
test('guardians: one row per phone however it is typed, and a wrong digit is caught', async () => {
  const add = (kid, name, phone) => run(admin.user, `select @save_guardian($1,$2,$3,'mother')`, [kid, name, phone])
  const g = await add(ali, 'Hina', '0300-0000011')
  assert.equal(await add(omar, 'hina', '+92 300 0000011'), g); assert.equal(await add(omar, 'Hina', '923000000011'), g)
  await refused(add(sana, 'Somebody else', '03000000011'), /already saved for Hina/)
  await refused(add(sana, 'Rabia', '12'), /not complete/)
  assert.equal(await run(teacher.user, 'select count(*)::int from @guardians'), 0, 'teachers do not see phone numbers by default')
})
test('import: problems by row, nothing saved until all rows are right, then all at once', async () => {
  const row = (n, o) => ({ n, admission_no: `I-${n}`, name: `Kid ${n}`, class: '6', section: 'A', admitted: '2026-04-01', ...o })
  const start = (rows) => run(admin.user, 'select @start_import($1,$2,$3,$4,$5)', [boys, '2026-27', 'list.xlsx', rows, { name: 'Student' }])
  const problems = async (b) => (await db.as(admin.user, (tx) => tx`select * from institutify.import_problems(${b})`)).map((r) => `${r.row_no}${r.blocks ? '!' : ''} ${r.problem}`)
  const before = await db.val('select count(*)::int from institutify.students')
  const bad = await start([row(2, { name: '' }), row(3, { admission_no: 'I-4' }), row(4), row(5, { admitted: '2026-13-01' }), row(6, { phone: '12', guardian: 'X' }), row(7, { admission_no: 'A-1' }), row(8, { gender: 'boy' })])
  const list = await problems(bad)
  for (const want of [/^2! No name/, /^3! Admission number I-4 is in this file 2 times/, /^5! Admission date is not a date/, /^6! Phone number/, /^7! Admission number A-1 already belongs to/, /^8! Gender/, /^2! Class 6 A does not exist/])
    assert.ok(list.some((l) => want.test(l)), `${want} in ${list.join(' / ')}`)
  await refused(run(admin.user, 'select @post_import($1)', [bad]), /Nothing was saved/)
  assert.equal(await db.val('select count(*)::int from institutify.students'), before)
  const good = await start([row(12, { guardian: 'Adeel', phone: '0300 0000022' }), row(13, { guardian: 'Adil', phone: '03000000022', class: '6', section: 'a' })])
  assert.equal(await run(admin.user, 'select @import_make_sections($1)', [good]), 1)
  assert.deepEqual(await problems(good), ['13 Phone +923000000022 is also given for Adeel. They will be saved as one guardian'])
  await refused(run(teacher.user, 'select @post_import($1)', [good]), /not allowed/)
  await refused(run(B.owner, 'select @post_import($1)', [good]), /not allowed/)
  assert.equal(await run(admin.user, 'select @post_import($1)', [good]), 2)
  await refused(run(admin.user, 'select @post_import($1)', [good]), /already finished/)
  assert.equal(await db.val('select rows::text from institutify.import_batches where id=$1', [good]), '[]', 'the draft no longer holds children’s details')
  const old = await db.admin`select e.id from institutify.enrollments e join institutify.students s on s.id=e.student_id where s.full_name like 'Kid %'`
  assert.equal(old.length, 2)
})

test('attendance: class teacher only, every student marked, once per day', async () => {
  await run(admin.user, 'select @set_teaching($1,$2,null,true)', [s5A, teacher.member])
  await run(admin.user, `select @set_teaching($1,$2,'Maths',false)`, [s5A, subject.member])
  const key = uuid(), marks = (a, o) => [{ student: ali, status: a }, { student: omar, status: o }].filter((m) => m.status)
  const send = (who, m, k = key, day = T, sec = s5A) => run(who, 'select @submit_attendance($1,$2,$3,now(),$4)', [sec, day, m, k])
  await refused(send(subject.user, marks('present', 'absent')), /only the class teacher or the office/)
  await refused(send(teacher.user, marks('present', 'absent'), key, T, s5B), /only the class teacher or the office/)
  await refused(send(teacher.user, marks('present')), /1 student still has no mark/)
  await refused(send(teacher.user, marks('present', 'asleep')), /check constraint/)
  await refused(send(teacher.user, marks('present', 'absent'), key, minus(T, -1)), /not come/)
  await refused(send(teacher.user, marks('present', 'absent'), key, minus(T, 9)), /up to 3 days late/)
  const id = await send(teacher.user, [...marks('present', 'absent'), { student: sana, status: 'present' }])
  assert.equal(await send(teacher.user, marks('present', 'absent')), id, 'the same send twice counts once')
  assert.equal(await db.val('select count(*)::int from institutify.attendance_marks where session_id=$1', [id]), 2, 'a child of another class is skipped')
  await refused(send(teacher.user, marks('late', 'late'), uuid()), /already sent by teacher/)
  assert.equal(await run(subject.user, 'select count(*)::int from @attendance_marks'), 2, 'the subject teacher sees the marks')
})
test('attendance: a correction needs a reason and keeps the old mark; an old day is for the office', async () => {
  const id = await db.val('select id from institutify.attendance_sessions where section_id=$1', [s5A])
  const fix = (who, s, why = 'came at 9') => run(who, 'select @correct_mark($1,$2,$3,$4)', [id, omar, s, why])
  await refused(fix(teacher.user, 'late', 'x'), /reason is required/)
  await refused(fix(subject.user, 'late'), /cannot change this mark/)
  await fix(teacher.user, 'late')
  const [c] = await db.admin`select old_status, new_status, reason, changed_by from institutify.attendance_mark_changes`
  assert.deepEqual({ ...c }, { old_status: 'absent', new_status: 'late', reason: 'came at 9', changed_by: teacher.member })
  const old = await run(teacher.user, 'select @submit_attendance($1,$2,$3,now(),$4)', [s5A, minus(T, 1), [{ student: ali, status: 'present' }, { student: omar, status: 'present' }], uuid()])
  await refused(run(teacher.user, `select @correct_mark($1,$2,'absent','was not here')`, [old, ali]), /cannot change this mark/)
  await run(principal.user, `select @correct_mark($1,$2,'absent','was not here')`, [old, ali])
  await refused(db.admin`delete from institutify.attendance_mark_changes`, /append-only/)
})
test('attendance: the office sees who has not sent, and holidays and days off are not expected', async () => {
  const day = (who, d = T) => db.as(who, (tx) => tx`select class, section, campus, students::int, session_id is not null as sent, school_day from institutify.attendance_day(${A.id}, ${d})`)
  assert.deepEqual((await day(principal.user)).map((r) => `${r.campus} ${r.class}-${r.section} ${r.students} ${r.sent}`), ['Boys 5-A 2 true', 'Boys 5-B 2 false', 'Boys 6-A 2 false'], 'the last day still counts')
  assert.equal((await day(admin.user)).length, 4)
  assert.equal((await day(teacher.user)).length, 1)
  assert.equal((await day(B.owner)).length, 0)
  await run(admin.user, `select @add_holiday($1,null,$2,null,'Winter break')`, [A.id, '2030-01-01'])
  assert.deepEqual([...new Set((await day(admin.user, '2030-01-01')).map((r) => r.school_day))], [false])
  assert.equal(await db.val(`select ${C}is_school_day($1,'2030-01-02')`, [A.branch]), true)
})
test('attendance: a new class teacher sees the class, the old one no longer does', async () => {
  await run(admin.user, 'select @set_teaching($1,$2,null,true)', [s5A, subject.member])
  assert.equal(await run(teacher.user, 'select count(*)::int from @students'), 0)
  assert.deepEqual((await db.as(subject.user, (tx) => tx`select full_name from institutify.students s join institutify.enrollments e on e.student_id = s.id where e.ends_on is null order by 1`)).map((r) => r.full_name), ['Ali', 'Omar'])
})
test('read only school: no attendance, no students, reading and export still work', async () => {
  const st = (s) => db.admin.begin(async (tx) => { await tx`select set_config('institutify.uid', ${A.seller}, true)`; await tx`select institutify_platform.set_school_status(${A.id}, ${s}, 'invoice not paid')` })
  await st('read_only')
  await refused(admit(db, admin.user, s5A, 'Late'), /read_only/)
  await refused(run(subject.user, 'select @submit_attendance($1,$2,$3,now(),$4)', [s5A, minus(T, 2), [], uuid()]), /read_only/)
  await run(A.owner, `select @log_export($1,'everything',10)`, [A.id])
  assert.ok(await run(admin.user, 'select count(*)::int from @students') > 0)
  await st('closed'); assert.equal(await run(admin.user, 'select count(*)::int from @students'), 0)
  await st('active')
})

test('signing in: link works once, only at its own school, and a suspended person is out at once', async () => {
  const token = 'secret-link', h = sha(token), cookie = sha('cookie')
  await run(admin.user, 'select @new_sign_in_link($1,$2)', [teacher.member, h])
  const app = db.app
  assert.equal((await app`select * from institutify_core.read_link(${B.id}, ${h})`).length, 0)
  assert.equal((await app`select * from institutify_core.read_link(${A.id}, ${h})`)[0].full_name, 'teacher')
  await refused(app`select institutify_core.use_link(${B.id}, ${h}, 'x')`, /has been used or has ended/)
  await app`select institutify_core.use_link(${A.id}, ${h}, 'scrypt-hash')`
  await refused(app`select institutify_core.use_link(${A.id}, ${h}, 'other')`, /has been used or has ended/)
  const look = async (school, who) => (await app`select * from institutify_core.sign_in_lookup(${school}, ${who}, ${sha('ip')})`)[0]
  assert.equal((await look(A.id, ' Teacher@Alpha.example ')).password_hash, 'scrypt-hash')
  assert.equal((await look(B.id, 'teacher@alpha.example')).user_id, null)
  await app`select institutify_core.start_session(${A.id}, ${teacher.user}, ${cookie}, 'phone')`
  await refused(app`select institutify_core.start_session(${B.id}, ${teacher.user}, ${sha('c2')}, 'phone')`, /switched off/)
  const who = async (s) => (await app`select * from institutify_core.read_session(${s}, ${cookie})`).length
  assert.deepEqual([await who(A.id), await who(B.id)], [1, 0])
  await run(admin.user, `select @set_staff_status($1,'suspended','under review')`, [teacher.member])
  assert.equal(await who(A.id), 0)
  assert.equal((await look(A.id, 'teacher@alpha.example')).user_id, null)
})
test('signing in: eight wrong passwords mean waiting, a success clears it', async () => {
  const look = async () => (await db.app`select "wait" from institutify_core.sign_in_lookup(${A.id}, 'admin@alpha.example', ${sha('ip2')})`)[0].wait
  const note = (ok) => db.app`select institutify_core.note_sign_in(${A.id}, ${admin.user}, ${sha('ip2')}, ${ok})`
  for (let i = 0; i < 7; i++) await note(false)
  assert.equal(await look(), false); await note(false); assert.equal(await look(), true)
  await note(true); assert.equal(await look(), false)
})
test('one email can work at two schools, with two separate passwords', async () => {
  const link = linkHash()
  await run(B.owner, 'select @add_staff($1,$2,$3,null,$4,null,null,$5)', [B.id, 'Admin elsewhere', 'admin@alpha.example', B.roles.admin, link])
  await db.app`select institutify_core.use_link(${B.id}, ${link}, 'hash-b')`
  const pw = async (s) => (await db.app`select password_hash from institutify_core.sign_in_lookup(${s}, 'admin@alpha.example', ${sha('ip3')})`)[0].password_hash
  assert.deepEqual([await pw(A.id), await pw(B.id)], [null, 'hash-b'])
})
test('history: the reviewer reads rule changes and not children’s details', async () => {
  const r = await hire(db, A.owner, A, 'reviewer')
  const tables = (await db.as(r.user, (tx) => tx`select distinct table_name from institutify.audit_log`)).map((x) => x.table_name)
  assert.ok(tables.includes('school_settings') && !tables.includes('students') && !tables.includes('guardians'))
  assert.equal(await run(r.user, 'select count(*)::int from @students'), 0)
  assert.equal(await run(admin.user, 'select count(*)::int from @audit_log'), 0)
})
