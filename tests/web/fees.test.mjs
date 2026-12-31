// The office's money work through the real pages: set-up, challans, receipts, approvals, cash and the month. A second school watches.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { setTimeout as wait } from 'node:timers/promises'
import readExcelFile from 'read-excel-file/node'
import { freshDb, admit, addSection, hire, openSchool, today } from '../db/helpers.mjs'
import { hashPassword } from '../../src/lib/password.ts'
import { Visitor } from './client.mjs'

const PORT = 3119, ROOT = `localhost:${PORT}`, PW = 'three-quiet-lamps'
let db, server, log = '', A, T, kids, owner, admin, accountant, reviewer, other
const says = (v, re) => assert.match(v.text, re, `on ${v.path}`)
const enter = async (slug, who) => { const v = new Visitor(PORT, `${slug}.${ROOT}`); await v.open('/sign-in'); await v.send({ who, password: PW }); assert.notEqual(v.path, '/sign-in', v.text); return v }
const owes = (s) => db.val('select coalesce(sum(due),0)::float from institutify.student_balances where student_id=$1', [s])

before(async () => {
  db = await freshDb('webfees'); A = await openSchool(db, 'alpha', 'Alpha School'); const B = await openSchool(db, 'beta', 'Beta School'); T = await today(db, A)
  const a = await hire(db, A.owner, A, 'admin', { name: 'Admin One' }); await hire(db, A.owner, A, 'accountant', { name: 'Accountant One' }); await hire(db, A.owner, A, 'reviewer', { name: 'Reviewer One' })
  const s = await addSection(db, A.owner, A, A.campus, '5', 'A'), z = await addSection(db, A.owner, A, A.campus, '6', 'A')
  kids = [await admit(db, a.user, s, 'Ayaan Test', '2026-04-01', [{ name: 'Naveed Test', phone: '0300 0000001', relation: 'father' }], '101'), await admit(db, a.user, s, 'Zoya Test', '2026-04-01', [{ name: 'Naveed Test', phone: '0300 0000001', relation: 'father' }], '102'), await admit(db, a.user, z, 'Haris Test', '2026-04-01', [], '103')]
  await db.admin`update institutify_core.logins set password_hash = ${await hashPassword(PW)}`; void B
  server = spawn('node_modules/.bin/next', ['start', '-p', PORT], { env: { ...process.env, ROOT_DOMAIN: ROOT, DATABASE_URL: db.appUrl }, detached: true })
  server.stdout.on('data', (d) => (log += d)); server.stderr.on('data', (d) => (log += d))
  for (let i = 0; i < 60 && !/Ready/.test(log); i++) await wait(250)
  owner = await enter('alpha', 'owner@alpha.example'); admin = await enter('alpha', 'admin.one@alpha.example'); accountant = await enter('alpha', 'accountant.one@alpha.example'); reviewer = await enter('alpha', 'reviewer.one@alpha.example'); other = await enter('beta', 'owner@beta.example')
})
after(async () => { try { process.kill(-server.pid) } catch {} await db.close(); if (/unexpected|⨯/.test(log)) console.log(log.slice(-3000)) })

test('owner sets fees, prices, accounts and who approves. The office cannot', async () => {
  await admin.open('/fees/setup'); assert.equal(admin.path, '/fees'); says(admin, /The owner sets the fee of each class first/)
  await owner.open('/fees/setup'); await owner.send({ name: 'Tuition', monthly: 'Every month' }); says(owner, /Added/); await owner.send({ name: 'Exam', monthly: 'Single' }); await owner.send({ name: 'Exam', monthly: 'Single' }); says(owner, /already a fee with that name/)
  const cls = owner.forms.find((f) => f.fields.some((x) => x.name === 'class')).fields.filter((x) => x.name === 'class').map((x) => x.value)
  await owner.send({ class: cls[0], amount: 'lots', head: 'Tuition' }); says(owner, /The amount is not a number/); assert.match(owner.html, new RegExp(`name="class"[^>]*checked=""[^>]*value="${cls[0]}"|name="class"[^>]*value="${cls[0]}"[^>]*checked=""|checked=""[^>]*name="class"[^>]*value="${cls[0]}"`), 'the tick is kept')
  await owner.send({ class: cls[0], amount: 'Rs 5,000', head: 'Tuition' }); says(owner, /Saved for 1 class/); says(owner, /Rs 5,000/)
  await owner.send({ kind: 'Expense', name: 'Electricity' }); await owner.send({ kind: 'Bank', name: 'Bank One' }); says(owner, /Bank One/)
  await owner.send({ role1: 'Principal', above2: '1000', role2: 'Owner', reason: 'first setup' }, { words: 'From the first rupee' }); says(owner, /Saved/)
})
test('old dues are pasted from Excel, and nothing is saved unless the total fits', async () => {
  const paste = 'Adm No\tDues\n101\t1,500\n102\t-200\n'
  await owner.send({ rows: paste, total: '1500' }); says(owner, /rows add up to 1,300\.?, not 1,500/); assert.match(owner.html, /101\s+1,500/, 'what was pasted is kept')
  await owner.send({ rows: paste, total: '1300' }); says(owner, /Old dues of 2 students saved/); assert.deepEqual([await owes(kids[0]), await owes(kids[1])], [1500, -200])
})
test('admin makes the monthly challans once, sees who was left out, and prints them', async () => {
  await admin.open('/fees/challans'); await admin.send({ month: undefined, due: `${T.slice(0, 4)}-01-01` }, { words: 'Make challans' }).catch(() => {}); assert.equal(await db.val('select count(*)::int from institutify.challans'), 0)
  await admin.open('/fees/challans'); await admin.send({}, { words: 'Make challans' }); says(admin, /2 challans made\. 1 left out/); says(admin, /Haris Test/); says(admin, /no fee is set for this class/)
  await admin.open('/fees/challans'); await admin.send({}, { words: 'Make challans' }); says(admin, /0 challans made\. 2 were there already/)
  const id = admin.html.match(/challan=([\w-]{36})/)[1], all = admin.html.match(/href="(\/fees\/print\?branch=[^"]+)"/)[1].replaceAll('&amp;', '&')
  await admin.open(all); assert.equal(admin.text.match(/Parent’s copy/g).length, 2); says(admin, /Still owed from before\s+Rs 1,500/); says(admin, /Rs 6,500/); says(admin, /Paid ahead/); says(admin, /Alpha School/)
  await other.open(`/fees/print?challan=${id}`); assert.equal(other.status, 404)
})
test('a cash payment gives a receipt, and the same form sent twice counts once', async () => {
  await admin.open('/fees?q=ayaan'); says(admin, /1 student\b/); says(admin, /Rs 6,500/)
  await admin.open(`/fees/${kids[0]}`); says(admin, /Zoya Test/); const again = new Visitor(PORT, admin.host); Object.assign(again, { jar: admin.jar, path: admin.path, html: admin.html })
  await admin.send({ amount: '4,000' }, { words: 'Cash received' }); assert.match(admin.path, /^\/fees\/receipt\//); says(admin, /R-000001/); says(admin, /Rs 4,000/); says(admin, /Still owed: Rs 2,500/); assert.match(admin.html, /wa\.me\/923000000001\?text=Alpha%20School/)
  await again.send({ amount: '4,000' }, { words: 'Cash received' }); assert.equal(again.path, admin.path); assert.equal(await owes(kids[0]), 2500)
  await admin.open(`/fees/${kids[0]}`); await admin.send({ amount: '-5' }, { words: 'Cash received' }); says(admin, /not a number/); await other.open(`/fees/${kids[0]}`); assert.equal(other.status, 404)
})
test('a bank transfer waits for someone else to find it', async () => {
  await admin.open(`/fees/${kids[1]}`); await admin.send({ amount: '1000', reference: 'TRX 9', account: 'Bank One' }); says(admin, /Transfer being checked/); assert.equal(await owes(kids[1]), 4800)
  await admin.open('/approvals'); says(admin, /Nothing waits for you/); says(admin, /Someone else has to find it in the bank/)
  await accountant.open('/today'); says(accountant, /1 thing waits for you to decide/); await accountant.open('/approvals'); await accountant.send({}, { words: 'It is in the bank' }); says(accountant, /Nothing waits for you/); assert.equal(await owes(kids[1]), 3800)
})
test('a discount is asked by the office and approved by the owner, and the next challan uses it', async () => {
  await admin.open(`/fees/${kids[1]}`); await admin.send({ kind: 'Discount', value: '30', reason: 'sister of Ayaan' }); says(admin, /Sent for approval/); says(admin, /Waits for approval/)
  await owner.open('/approvals'); says(owner, /Fee change, 30%\s+for Zoya Test/); await owner.send({}, { words: 'Approve' }); await admin.open(`/fees/${kids[1]}`); says(admin, /Approved/); says(admin, /Rs 3,500/)
})
test('expenses leave the holder’s cash, a refused one is owed back, and the day is closed with a reason for a difference', async () => {
  await admin.open('/expenses'); await admin.send({ amount: '9000', category: 'Electricity', reason: 'november bill' }); says(admin, /Only 4,000\.? is in hand/)
  await admin.send({ amount: '700', category: 'Electricity', reason: 'november bill' }); says(admin, /Saved\. It waits for approval/)
  await owner.open('/approvals'); await owner.send({ note: 'no bill attached' }, { words: 'Refuse' }); await admin.open('/cash'); says(admin, /Due from Admin One refused expense\s+Rs 700/); says(admin, /Rs 3,300/)
  await accountant.open('/cash'); await accountant.send({ amount: '700' }, { words: 'Receive into my cash' }); says(accountant, /Rs 700/)
  await admin.open('/cash'); await admin.send({ to: 'Bank One', amount: '3000', note: 'slip 12' }); says(admin, /Not confirmed/); says(admin, /Rs 3,300/)
  await accountant.open('/cash'); says(accountant, /Rs 3,000 was put into Bank One/); await accountant.send({}, { words: 'It is in the bank' })
  await admin.open('/cash'); await admin.send({ counted: '250' }); says(admin, /Count again, or write the reason/); await admin.send({ counted: '250', reason: 'fifty short, no idea' }); says(admin, /Every day with cash is closed/); says(admin, /−Rs 50/)
  await admin.open(`/fees/${kids[0]}`); await admin.send({ amount: '10' }, { words: 'Cash received' }); says(admin, /is closed/i)
})
test('a wrong receipt is asked for and taken back, and stays visible', async () => {
  await accountant.open(`/fees/${kids[0]}`); await accountant.send({ amount: '100' }, { words: 'Cash received' }); await accountant.open(`/fees/${kids[0]}`); await accountant.send({ reason: 'typed the wrong child' }, { words: 'Ask to take it back' }); says(accountant, /It waits for approval/)
  await owner.open('/approvals'); says(owner, /Take back receipt R-00000\d/); await owner.send({}, { words: 'Approve' }); await accountant.open(`/fees/${kids[0]}`); says(accountant, /Taken back/); assert.equal(await owes(kids[0]), 2500)
})
test('the month report adds up on every screen, and names what is unusual', async () => {
  for (const v of [owner, admin, reviewer]) { await v.open('/month'); says(v, /Received\s+Rs 5,000/); says(v, /Owed at the end\s+Rs 6,300/); says(v, /short by Rs 50/); says(v, /1 receipt was taken back/) }
  await admin.open('/month'); says(admin, /The month is not over yet/); await admin.open('/fees'); says(admin, /Rs 6,300/); await reviewer.open('/month'); assert.doesNotMatch(reviewer.text, /These come first/)
})
test('the reviewer sees amounts, no names and no buttons; the other school sees nothing', async () => {
  await reviewer.open('/fees'); says(reviewer, /not the names of students/); await reviewer.open('/fees/payments'); says(reviewer, /Name hidden/); assert.doesNotMatch(reviewer.text, /Ayaan|Zoya/); await reviewer.open(`/fees/${kids[0]}`); assert.equal(reviewer.status, 404)
  for (const p of ['/cash', '/expenses', '/approvals', '/fees/challans']) { await reviewer.open(p); assert.equal(reviewer.status, 200, p); assert.doesNotMatch(reviewer.text, /Ayaan|Zoya/, p); assert.equal(reviewer.forms.filter((f) => f.inner.includes('$ACTION') && !/Sign out/.test(f.words)).length, 0, `no button on ${p}`) }
  for (const p of ['/fees', '/fees/payments', '/cash', '/expenses', '/month', '/approvals', '/fees/setup', '/fees/challans']) { await other.open(p); assert.equal(other.status, 200, p); assert.doesNotMatch(other.text, /Test|Admin One|Bank One|Rs [1-9]/, p) }
})
test('files and history', async () => {
  const r = await admin.request('GET', '/api/files/dues'); const [{ data }] = await readExcelFile(r.buffer); assert.deepEqual(data.slice(1).map((x) => [x[2], x[4]]), [['Ayaan Test', 2500], ['Zoya Test', 3800]])
  const all = await owner.request('GET', '/api/files/everything'), sheets = await readExcelFile(all.buffer), journal = sheets.find((s) => s.sheet === 'Money journal').data.slice(1); assert.equal(journal.reduce((a, x) => a + (x[5] || 0) - (x[6] || 0), 0), 0)
  await owner.open('/history?kind=money'); says(owner, /Added a receipt: R-000001, Rs 4,000/); says(owner, /Added a price: Rs 5,000/); assert.equal((await other.request('GET', '/api/files/payments')).status, 200)
})
