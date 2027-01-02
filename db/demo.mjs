// Two made-up schools for demonstrations and tests. Every name and number here is invented.
//   DATABASE_ADMIN_URL=... node db/demo.mjs     (refuses if the database already has a school)
import { randomBytes, randomInt, randomUUID, scryptSync } from 'node:crypto'
import postgres from 'postgres'
import { openSchool, sellerId } from './open-school.mjs'

const sql = postgres(process.env.DATABASE_ADMIN_URL, { max: 1, prepare: false, onnotice: () => {} })
if ((await sql`select 1 from institutify.schools limit 1`).length) { console.error('This database already has a school. Nothing was changed.'); process.exit(1) }
// A password for the demo people only, new each time unless DEMO_PASSWORD is set. It is printed once below.
const password = process.env.DEMO_PASSWORD ?? randomBytes(9).toString('base64url')
const hash = () => { const salt = randomBytes(16); return `scrypt$32768$8$1$${salt.toString('base64')}$${scryptSync(password, salt, 32, { N: 32768, r: 8, p: 1, maxmem: 2 ** 26 }).toString('base64')}` }
const seller = await sellerId(sql, 'Demo seller')
const as = (user, fn) => sql.begin(async (tx) => { await tx`select set_config('institutify.uid', ${user}, true)`; return fn(tx) })
const userOf = async (m) => (await sql`select user_id from institutify.memberships where id = ${m}`)[0].user_id
let phone = 1000
const nextPhone = () => `0300 000${phone++}`
const girls = ['Areeba', 'Hoorain', 'Maryam', 'Zunaira', 'Eshal', 'Anaya', 'Minahil', 'Hania', 'Laiba', 'Rameen', 'Aleena', 'Nimra', 'Zoya', 'Iqra', 'Mahnoor'], boys = ['Ayaan', 'Zayan', 'Rayyan', 'Hamdan', 'Shahmeer', 'Azlan', 'Daniyal', 'Haris', 'Moiz', 'Rohaan', 'Taimoor', 'Saad', 'Zohan', 'Umar', 'Faris'], fathers = ['Naveed', 'Tariq', 'Kashif', 'Imran', 'Waqas', 'Shahid', 'Adnan', 'Jawad', 'Rizwan', 'Salman']
const surname = ['Qureshi', 'Malik', 'Siddiqui', 'Chaudhry', 'Abbasi', 'Mirza', 'Bhatti', 'Awan']
let seq = 0

// Made-up fees: prices, this month's challans, payments, and a few things that wait for a second person.
async function money({ id, boss, admin, branch, roles, T, places }) {
  const M = T.slice(0, 8) + '01', due = new Date(new Date(T).getTime() + 10 * 864e5).toISOString().slice(0, 10)
  const call = (who, name, args) => as(who, async (tx) => (await tx.unsafe(`select institutify.${name}(${args.map((_, i) => `$${i + 1}`)}) as x`, args))[0].x)
  const tuition = await call(boss, 'add_fee_head', [id, 'Tuition', true]), lab = await call(boss, 'add_fee_head', [id, 'Computer lab', true]); await call(boss, 'add_fee_head', [id, 'Admission', false]); await call(boss, 'add_fee_head', [id, 'Exam', false])
  const classes = await sql`select id from institutify.classes where school_id = ${id} order by sort_order, name`
  for (const [i, k] of classes.entries()) { await call(boss, 'set_price', [branch, null, k.id, null, tuition, 3500 + 500 * i, M]); await call(boss, 'set_price', [branch, null, k.id, null, lab, 400, M]) }
  if (places.length > 1) await call(boss, 'set_price', [branch, places[1][0], classes[0].id, null, tuition, 3200, M])
  const bank = await call(boss, 'add_money_account', [branch, 'bank', 'Example Bank']); const [paper, power] = [await call(boss, 'add_money_account', [branch, 'expense', 'Paper and printing']), await call(boss, 'add_money_account', [branch, 'expense', 'Electricity'])]
  await call(boss, 'set_approval_steps', [branch, ['expense'], [{ above: 0, role: null }, { above: 1000, role: roles.principal }, { above: 20000, role: roles.owner }], 'first setup'])
  await call(boss, 'set_approval_steps', [branch, ['discount', 'scholarship', 'increment'], [{ above: 0, role: roles.principal }, { above: 1000, role: roles.owner }], 'first setup'])
  const kids = await sql`select s.id, e.section_id from institutify.students s join institutify.enrollments e on e.student_id = s.id where s.school_id = ${id} order by s.admission_no`
  const [{ d: me }] = await sql`select id as d from institutify.memberships where user_id = ${admin}`
  for (const k of [3, 9]) await call(boss, 'decide_adjustment', [await call(admin, 'request_adjustment', [kids[k].id, tuition, 'discount', 'percent', 25, M, null, 'brother is here too']), true, null])
  await call(boss, 'import_opening_dues', [branch, (await sql`select admission_no from institutify.students where school_id = ${id} order by admission_no limit 4`).map((s, i) => ({ n: i + 1, no: s.admission_no, amount: String(1500 * (i + 1)) })), 15000])
  await call(admin, 'run_monthly_challans', [branch, M, due])
  const owed = Object.fromEntries((await sql`select student_id, due from institutify.student_balances where school_id = ${id}`).map((r) => [r.student_id, Number(r.due)]))
  for (const [i, k] of kids.entries()) if (i % 5 < 3) await call(admin, 'record_cash_payment', [branch, k.id, i % 5 === 2 ? 2000 : owed[k.id], randomUUID()])
  const cash = (await sql`select id from institutify.ledger_accounts where branch_id = ${branch} and kind = 'cash' and holder_id = ${me}`)[0].id
  await call(admin, 'record_expense', [paper, cash, 650, 'two boxes of printer paper', me, randomUUID()]); await call(admin, 'record_expense', [power, cash, 14800, 'electricity bill of last month', me, randomUUID()])
  await call(admin, 'create_handover', [branch, null, bank, 50000, 'deposit slip 118'])
  await call(admin, 'record_bank_payment', [bank, kids[4].id, owed[kids[4].id], 'TRX 48 2210', T, randomUUID()])
  await call(admin, 'request_adjustment', [kids[8].id, tuition, 'scholarship', 'percent', 50, M, null, 'first in class last year'])
  await call(admin, 'request_credit', [kids[3].id, 'credit_note', 500, 'charged twice for the lab'])
}
async function school({ name, slug, owner, colour, address, year, daysOff, campuses, classes, teachersSeePhones }) {
  const { id } = await openSchool(sql, seller, { name, slug, owner, email: `owner@${slug}.example` })
  const [{ user_id: boss }] = await sql`select user_id from institutify.memberships where school_id = ${id}`
  const roles = Object.fromEntries((await sql`select key, id from institutify.roles where school_id = ${id}`).map((r) => [r.key, r.id]))
  const [branch] = await sql`select id from institutify.branches where school_id = ${id}`, [main] = await sql`select id from institutify.campuses where school_id = ${id}`
  const [{ d: today }] = await sql`select institutify_core.today(${id}) as d`, T = new Date(today).toISOString().slice(0, 10)
  const back = (n) => { const x = new Date(T + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() - n); return x.toISOString().slice(0, 10) }
  await as(boss, async (tx) => {
    await tx`select institutify.update_school(${id}, ${name}, '051 0000000', ${address}, ${colour})`
    for (const [k, v] of [['school.academic_year', year], ['school.days_off', daysOff], ['school.reviewer', 'named']]) await tx`select institutify.change_setting(${id}, null, ${k}, ${tx.json(v)}, ${T}, 'first setup')`
    if (teachersSeePhones) await tx`select institutify.set_role_permission(${roles.teacher}, 'contacts.read', true, 'teachers call parents themselves here')`
  })
  const hire = async (by, full, role, b = null, c = null) => (await as(by, (tx) => tx`select institutify.add_staff(${id}, ${full}, ${full.toLowerCase().replace(/[^a-z]+/g, '.') + `@${slug}.example`}, null, ${roles[role]}, ${b}, ${c}, ${randomBytes(32)}) as id`))[0].id
  const admin = await userOf(await hire(boss, campuses.admin, 'admin'))
  await hire(boss, campuses.principal, 'principal', branch.id); await hire(boss, campuses.reviewer, 'reviewer')
  const places = []
  if (campuses.names) { await as(boss, (tx) => tx`select institutify.rename_place(${main.id}, ${campuses.names[0][0]})`); places.push([main.id, campuses.names[0][1]]); for (const [n, k] of campuses.names.slice(1)) places.push([(await as(boss, (tx) => tx`select institutify.add_campus(${branch.id}, ${n}, ${k}) as id`))[0].id, k]) }
  else places.push([main.id, 'mixed'])
  let t = 0
  for (const cls of classes) {
    const [{ id: k }] = await as(admin, (tx) => tx`select institutify.add_class(${id}, ${cls}) as id`)
    for (const [campus, kind] of places) for (const s of kind === 'mixed' ? ['A', 'B'] : ['A']) {
      const [{ id: section }] = await as(admin, (tx) => tx`select institutify.add_section(${campus}, ${k}, ${year}, ${s}) as id`)
      const teacher = await hire(admin, `${kind === 'boys' ? 'Mr' : 'Ms'} ${surname[t % 8]} ${cls}${s}${places.length > 1 ? kind[0].toUpperCase() : ''}`, 'teacher', branch.id); t++
      await as(admin, (tx) => tx`select institutify.set_teaching(${section}, ${teacher}, null, true)`)
      const kids = []
      for (let i = 0; i < 12; i++) {
        const g = kind === 'girls' || (kind === 'mixed' && i % 2) , last = surname[(seq * 5 + i) % 8], father = `${fathers[(seq + i) % 10]} ${last}`
        const [{ id: kid }] = await as(admin, (tx) => tx`select institutify.admit_student(${section}, ${`${slug[0].toUpperCase()}-${String(++seq).padStart(4, '0')}`}, ${`${(g ? girls : boys)[(seq * 7) % 15]} ${last}`}, ${father}, ${g ? 'female' : 'male'}, ${`${2026 - 5 - (Number(cls) || 0)}-0${1 + (i % 9)}-1${i % 9}`}, '2026-04-01', ${tx.json([{ name: father, phone: nextPhone(), relation: 'father' }])}) as id`)
        kids.push(kid)
      }
      const user = await userOf(teacher)
      for (let n = 3; n >= 0; n--) { // the last class has not sent today, so there is something to chase
        const date = back(n)
        if (n === 0 && (cls === classes.at(-1))) continue
        if (!(await sql`select institutify_core.is_school_day(${branch.id}, ${date}) as y`)[0].y) continue
        const marks = kids.map((student) => { const r = randomInt(100); return { student, status: r < 88 ? 'present' : r < 94 ? 'absent' : r < 98 ? 'late' : 'leave' } })
        await as(user, (tx) => tx`select institutify.submit_attendance(${section}, ${date}, ${tx.json(marks)}, now(), ${randomUUID()})`)
      }
    }
  }
  await money({ id, boss, admin, branch: branch.id, roles, T, places })
  await sql`update institutify_core.logins set password_hash = ${hash()} where school_id = ${id}`
  await sql`update institutify_core.sign_in_links set used_at = now() where school_id = ${id}`
}
await school({ name: 'Cedar Grove School', slug: 'cedar', owner: 'Farah Example', colour: '#1c5d4a', address: '12 Example Road, Islamabad', year: '2026-27', daysOff: 'saturday_sunday',
  campuses: { admin: 'Nadia Example', principal: 'Khalid Example', reviewer: 'Sarmad Example' }, classes: ['KG', '1', '2'] })
await school({ name: 'Riverbank Academy', slug: 'riverbank', owner: 'Omer Sample', colour: '#7a2e3a', address: '4 Sample Street, Lahore', year: '2026', daysOff: 'sunday', teachersSeePhones: true,
  campuses: { admin: 'Sidra Sample', principal: 'Bilal Sample', reviewer: 'Amna Sample', names: [['Boys campus', 'boys'], ['Girls campus', 'girls']] }, classes: ['5', '6'] })
console.log(`Two made-up schools are ready: cedar and riverbank. Everyone's password is ${password}\nTry owner@cedar.example, nadia.example@cedar.example (admin), ${(await sql`select email from institutify_core.logins where email like 'ms.%@cedar.example' order by email limit 1`)[0].email} (teacher), owner@riverbank.example`)
await sql.end()
