// One school from the seller's command to the first attendance, through the real pages. A second school watches.
// Needs a build first: npm run build
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import writeExcelFile from 'write-excel-file/node'
import readExcelFile from 'read-excel-file/node'
import { freshDb } from '../db/helpers.mjs'
import { openSchool, sellerId } from '../../db/open-school.mjs'
import { Visitor } from './client.mjs'

const PORT = 3117, ROOT = `localhost:${PORT}`, PW = 'three-quiet-lamps'
let db, server, log = '', A, B, today
const at = (slug) => new Visitor(PORT, `${slug}.${ROOT}`)
const says = (v, re) => assert.match(v.text, re, `on ${v.path}`)
const linkIn = (v) => { const m = v.html.match(/value="http:\/\/[^"/]+(\/welcome\/[\w-]+)"/); assert.ok(m, 'a sign-in link is shown\n' + v.text.slice(0, 800)); return m[1] }
async function welcome(slug, path, pw = PW) { const v = at(slug); await v.open(path); await v.send({ password: pw, again: pw }); return v }
let owner, admin, teacher, other

before(async () => {
  db = await freshDb('web')
  const seller = await sellerId(db.admin, 'Seller')
  A = await openSchool(db.admin, seller, { name: 'Alpha School', slug: 'alpha', owner: 'Owner A', email: 'owner@alpha.example' })
  B = await openSchool(db.admin, seller, { name: 'Beta School', slug: 'beta', owner: 'Owner B', email: 'owner@alpha.example' })
  today = await db.val('select institutify_core.today($1)::text', [A.id])
  server = spawn('node_modules/.bin/next', ['start', '-p', PORT], { env: { ...process.env, ROOT_DOMAIN: ROOT, DATABASE_URL: db.appUrl }, detached: true })
  server.stdout.on('data', (d) => (log += d)); server.stderr.on('data', (d) => (log += d))
  for (let i = 0; i < 60 && !/Ready/.test(log); i++) await wait(250)
})
after(async () => { try { process.kill(-server.pid) } catch {} await db.close(); if (/unexpected|⨯/.test(log)) console.log(log.slice(-3000)) })

test('addresses: each school has its own, an unknown one is a 404, and the product’s own page finds a school', async () => {
  const v = at('alpha'); await v.open('/'); assert.equal(v.path, '/sign-in'); says(v, /Alpha School/)
  assert.equal((await at('nobody').open('/')).status, 404)
  const p = new Visitor(PORT, ROOT); await p.open('/'); says(p, /Open your school/); assert.doesNotMatch(p.text, /Alpha/)
  await p.send({ slug: 'nobody' }); says(p, /No school uses that name/)
  await p.send({ slug: 'Alpha' }); assert.equal(p.left, `http://alpha.${ROOT}/sign-in`)
})
test('owner: the one-time link sets a password, once, and only at its own school', async () => {
  const wrong = at('beta'); await wrong.open(A.path); says(wrong, /This link no longer works/)
  const v = at('alpha'); await v.open(A.path); says(v, /Welcome, Owner A/)
  await v.send({ password: 'short', again: 'short' }); says(v, /at least 8 characters/)
  await v.send({ password: 'password123', again: 'password123' }); says(v, /too easy to guess/)
  await v.send({ password: PW, again: 'different-one' }); says(v, /not the same/)
  await v.send({ password: PW, again: PW }); assert.equal(v.path, '/today'); says(v, /Getting the school ready/)
  assert.match(v.lastCookie, /HttpOnly/i); assert.match(v.lastCookie, /SameSite=lax/i); assert.doesNotMatch(v.lastCookie, /Domain=/i)
  await at('alpha').open(A.path).then((x) => says(x, /This link no longer works/))
  owner = v; other = await welcome('beta', B.path, 'another-secret-word')
})
test('signing in: wrong password, another school’s password and a borrowed cookie all fail', async () => {
  const v = at('alpha'); await v.open('/sign-in')
  await v.send({ who: 'owner@alpha.example', password: 'not-this-one' }); says(v, /do not match/)
  assert.match(v.html, /value="owner@alpha.example"/, 'what was typed is kept')
  await v.send({ who: 'nobody@alpha.example', password: 'not-this-one' }); says(v, /do not match/)
  await v.send({ who: 'owner@alpha.example', password: 'another-secret-word' }); says(v, /do not match/)
  await v.send({ who: ' OWNER@alpha.example', password: PW }); assert.equal(v.path, '/today')
  const thief = at('beta'); thief.jar = { ...v.jar }; await thief.open('/today'); assert.equal(thief.path, '/sign-in')
})
test('owner sets the rules and adds an admin', async () => {
  await owner.open('/rules')
  const set = async (value, words) => { await owner.open('/rules'); await owner.send({ value, reason: 'first setup' }, { words }); says(owner, /Saved/) }
  const key = async (k, value) => { await owner.open('/rules'); const f = owner.forms.find((f) => f.fields.some((x) => x.name === 'key' && x.value === k)); await owner.send({ value, reason: 'first setup' }, { words: f.words }); says(owner, /Saved/) }
  await key('school.academic_year', '2026-27'); await key('school.days_off', 'none'); await key('school.reviewer', 'none')
  assert.equal(await db.val(`select institutify_core.setting($1, null, 'school.academic_year', $2)#>>'{}'`, [A.id, today]), '2026-27')
  await owner.open('/school'); await owner.send({ name: 'Alpha School', phone: '051 0000000', address: '1 Test Road', colour: '#7a2e3a' }); says(owner, /Saved/)
  assert.match(owner.html, /--school:#7a2e3a/)
  await owner.open('/staff'); await owner.send({ name: 'Admin One', phone: '0300 1112223', role: 'Admin', place: 'Whole school' }); says(owner, /Send this link to Admin One/)
  assert.match(owner.html, /wa\.me\/923001112223/)
  admin = await welcome('alpha', linkIn(owner)); assert.equal(admin.path, '/today')
  const again = at('alpha'); await again.open('/sign-in'); await again.send({ who: '+92-300-1112223', password: PW }); assert.equal(again.path, '/today')
})
test('admin sees no page or button beyond their rights', async () => {
  for (const p of ['/rules', '/history', '/school']) { await admin.open(p); assert.equal(admin.path, '/today', p) }
  const nav = admin.html.match(/<nav[\s\S]*?<\/nav>/)[0]; assert.match(nav, /Staff/); assert.doesNotMatch(nav, /History|Roles and rules|School details/)
  await admin.open('/staff'); const id = admin.html.match(/href="\/staff\/([\w-]{36})"[^>]*>Owner A/)[1]
  await admin.open(`/staff/${id}`); says(admin, /rights that you do not have/); assert.doesNotMatch(admin.text, /Make a new sign-in link/)
  assert.equal((await admin.request('GET', '/api/files/everything')).status, 403)
  await admin.open('/staff'); await admin.send({ name: 'Sneaky', email: 's@alpha.example', role: 'Owner', place: 'Whole school' }); says(admin, /cannot give a role with rights that you do not have/i)
})
test('import: an Excel list with its own headings, problems by row, then all saved at once', async () => {
  const H = ['GR No', 'Student Name', 'Father Name', 'Class', 'Date of Birth', 'Mobile', 'Gender'].map((value) => ({ value }))
  const line = (a, b, c, d, e, f, g) => [a, b, c, d, e, f, g].map((value) => (value instanceof Date ? { value, type: Date, format: 'dd/mm/yyyy' } : { value }))
  const make = async (rows) => ({ name: 'my list.xlsx', data: await writeExcelFile([[{ value: 'Alpha School students' }], H, ...rows]).toBuffer() })
  const good = [line('101', 'Ayaan Test', 'Naveed Test', '5-A', new Date(Date.UTC(2015, 4, 3)), '0300 0000001', 'M'), line('102', '=Zoya Test', 'Tariq Test', '5-A', '04/06/2015', 3000000002, 'F'), line('103', 'Haris Test', 'Naveed Test', '5-B', '05/06/2015', '0300 0000001', 'boy')]
  await admin.open('/students/import'); await admin.send({}, { files: { file: await make([...good, line('103', 'Double Test', '', '5-B', 'soon', '12', '')]) } })
  says(admin, /has 4 students/); await admin.send({ campus: 'Main branch, Main', year: '2026-27', admitted: '2026-04-01' })
  says(admin, /Some rows need fixing/); says(admin, /6\n?\s*Admission number 103 is in this file 2 times/); says(admin, /Date of birth is not a date: soon/); says(admin, /Phone number is not complete: 12/)
  assert.equal(await db.val('select count(*)::int from institutify.students'), 0)
  await admin.open('/students/import'); await admin.send({}, { files: { file: await make(good) } })
  await admin.send({ year: '2026-27', admitted: '2026-04-01' }); says(admin, /New classes in this file/); says(admin, /5 A, 5 B/)
  await admin.send({}, { words: 'Add these sections' }); says(admin, /The list is ready/)
  await admin.send({}, { words: 'Numbers are right' }); says(admin, /3 students were saved by Admin One/)
  const k = await db.admin`select s.full_name, s.date_of_birth, s.gender, g.phone from institutify.students s join institutify.student_guardians sg on sg.student_id = s.id join institutify.guardians g on g.id = sg.guardian_id order by admission_no`
  assert.deepEqual(k.map((r) => [r.full_name, r.date_of_birth.toISOString().slice(0, 10), r.gender, r.phone]), [['Ayaan Test', '2015-05-03', 'male', '+923000000001'], ['=Zoya Test', '2015-06-04', 'female', '+923000000002'], ['Haris Test', '2015-06-05', 'male', '+923000000001']])
})
test('students: find, admit, add a guardian, and an error keeps what was typed', async () => {
  await admin.open('/students?q=naveed'); says(admin, /2 students/)
  await admin.open('/students?q=0300 0000002'); says(admin, /=Zoya Test/); says(admin, /1 student\b/)
  await admin.open('/students/new'); const kid = { name: 'Rayyan Test', section: '5 A', no: '101', admitted: today, phone: '0300 0000003', father: 'Imran Test' }
  await admin.send(kid); says(admin, /admission number is already used/); assert.match(admin.html, /value="Rayyan Test"/)
  await admin.send({ ...kid, no: '104' }); assert.match(admin.path, /^\/students\/[\w-]{36}$/); says(admin, /Rayyan Test/); says(admin, /\+923000000003/)
  await admin.send({ gname: 'Hina Test', gphone: '0300 0000001', relation: 'Mother' }, { words: 'Add' }); says(admin, /already saved for Naveed Test/)
  await admin.send({ gname: 'Hina Test', gphone: '0300 0000004', relation: 'Mother' }, { words: 'Add' }); says(admin, /Guardian added/)
  await other.open(admin.path); assert.equal(other.status, 404, 'the other school cannot open this student')
})
test('teacher: sees only their class, sends attendance once, corrects a mark with a reason', async () => {
  await admin.open('/staff'); await admin.send({ name: 'Teacher Five', phone: '0300 1112224', role: 'Teacher', place: 'Whole school' })
  teacher = await welcome('alpha', linkIn(admin)); assert.equal(teacher.path, '/teach'); says(teacher, /No class has been given to you yet/)
  await admin.open('/classes'); await admin.send({ member: 'Teacher Five', as: 'main' }); says(admin, /Saved/)
  await teacher.open('/teach'); says(teacher, /5 A/); assert.doesNotMatch(teacher.text, /5 B/)
  for (const p of ['/today', '/students', '/staff', '/attendance']) { await teacher.open(p); assert.equal(teacher.path, '/teach', p) }
  assert.equal((await teacher.request('GET', '/api/files/contacts')).status, 403)
  const section = teacher.html.match(/\/teach\/([\w-]{36})/)[1]
  await teacher.open(`/teach/${section}?d=${today}`); says(teacher, /Ayaan Test/); assert.doesNotMatch(teacher.text, /Haris/); assert.doesNotMatch(teacher.html, /\+92/)
  const kids = await db.admin`select s.id, s.full_name from institutify.students s join institutify.enrollments e on e.student_id = s.id where e.section_id = ${section} order by 2`
  const body = (n, key) => JSON.stringify({ section, date: today, key, phone_time: new Date().toISOString(), marks: kids.slice(0, n).map((k, i) => ({ student: k.id, status: i ? 'present' : 'absent' })) })
  const post = async (v, b, headers = {}) => { const r = await v.request('POST', '/api/attendance', { body: b, headers: { 'Content-Type': 'application/json', ...headers } }); return [r.status, JSON.parse(r.buffer.toString() || '{}')] }
  const key = randomUUID()
  assert.equal((await post(at('alpha'), body(3, key)))[0], 401); assert.equal((await post(other, body(3, key)))[0], 422)
  assert.equal((await post(teacher, body(3, key), { Origin: `http://beta.${ROOT}` }))[0], 403, 'a page of another address cannot send for this teacher')
  assert.deepEqual(await post(teacher, body(2, key)), [422, { error: '1 student still has no mark' }])
  const [ok, sent] = await post(teacher, body(3, key)); assert.equal(ok, 200); assert.deepEqual(await post(teacher, body(3, key)), [200, sent])
  await teacher.open(`/teach/${section}?d=${today}`); says(teacher, /Sent by Teacher Five/)
  await teacher.send({ status: 'late', reason: 'came at nine' }); says(teacher, /Corrected|Sent by/)
  await admin.open(`/attendance/${section}?d=${today}`); says(admin, /Was absent\. Teacher Five: came at nine/)
  await admin.open('/today'); says(admin, /1 class has not sent attendance yet/)
})
test('files: contacts download is safe to open in Excel and leaves a line in the history', async () => {
  const r = await admin.request('GET', '/api/files/contacts'); assert.equal(r.status, 200)
  const [{ data }] = await readExcelFile(r.buffer); assert.deepEqual(data[0].slice(3, 6), ['Admission no.', 'Student', 'Father'])
  assert.ok(data.some((x) => x[4] === "'=Zoya Test"), 'a name that looks like a formula cannot run'); assert.ok(data.some((x) => x[8] === '+923000000001'))
  const all = await owner.request('GET', '/api/files/everything'); assert.equal(all.status, 200)
  const sheets = await readExcelFile(all.buffer); assert.equal(sheets.find((s) => s.sheet === 'Students').data.length, 5); assert.equal(sheets.find((s) => s.sheet === 'Attendance').data.length, 4)
  await owner.open('/history'); says(owner, /Downloaded everything/); says(owner, /Downloaded contact list/); says(owner, /Reason: first setup/)
})
test('the other school still has nothing, and its pages say so', async () => {
  await other.open('/students'); says(other, /There are no students yet/); await other.open('/history'); assert.doesNotMatch(other.text, /Test|Admin One/)
})
test('switching off a sign-in works at once; signing out ends the session', async () => {
  await admin.open('/staff'); const id = admin.html.match(/href="\/staff\/([\w-]{36})"[^>]*>Teacher Five/)[1]
  await admin.open(`/staff/${id}`); await admin.send({ status: 'left', reason: 'moved away' }); says(admin, /Switched off/)
  await teacher.open('/teach'); assert.equal(teacher.path, '/sign-in')
  const old = { ...admin.jar }; await admin.open('/today'); await admin.send({}, { words: 'Sign out' }); assert.match(admin.path, /^\/sign-in/)
  admin.jar = old; await admin.open('/today'); assert.equal(admin.path, '/sign-in', 'the old cookie is dead')
})
