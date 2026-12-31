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
  await sql`update institutify_core.logins set password_hash = ${hash()} where school_id = ${id}`
  await sql`update institutify_core.sign_in_links set used_at = now() where school_id = ${id}`
}
await school({ name: 'Cedar Grove School', slug: 'cedar', owner: 'Farah Example', colour: '#1c5d4a', address: '12 Example Road, Islamabad', year: '2026-27', daysOff: 'saturday_sunday',
  campuses: { admin: 'Nadia Example', principal: 'Khalid Example', reviewer: 'Sarmad Example' }, classes: ['KG', '1', '2'] })
await school({ name: 'Riverbank Academy', slug: 'riverbank', owner: 'Omer Sample', colour: '#7a2e3a', address: '4 Sample Street, Lahore', year: '2026', daysOff: 'sunday', teachersSeePhones: true,
  campuses: { admin: 'Sidra Sample', principal: 'Bilal Sample', reviewer: 'Amna Sample', names: [['Boys campus', 'boys'], ['Girls campus', 'girls']] }, classes: ['5', '6'] })
console.log(`Two made-up schools are ready: cedar and riverbank. Everyone's password is ${password}\nTry owner@cedar.example, nadia.example@cedar.example (admin), ${(await sql`select email from institutify_core.logins where email like 'ms.%@cedar.example' order by email limit 1`)[0].email} (teacher), owner@riverbank.example`)
await sql.end()
