// Each test file gets its own fresh database, made from the real migrations.
// TEST_ADMIN_URL points at any Postgres 16+ server and a role that may create databases and roles.
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import postgres from 'postgres'
import { migrate } from '../../db/migrate.mjs'

const ADMIN = process.env.TEST_ADMIN_URL ?? 'postgres://dev:dev@127.0.0.1:5432/postgres'
export const uuid = randomUUID
export const linkHash = () => randomBytes(32)
export const sha = (s) => createHash('sha256').update(s).digest()

const at = (url, db, user) => {
  const u = new URL(url)
  u.pathname = '/' + db
  if (user) [u.username, u.password] = user
  return u.href
}

export async function freshDb(name) {
  const root = postgres(ADMIN, { max: 1, onnotice: () => {} })
  const db = `inst_test_${name}`
  await root.unsafe(`drop database if exists ${db} with (force)`)
  await root.unsafe(`create database ${db}`)
  // Supabase has these roles and gives them everything in "public" by default
  for (const r of ['anon', 'authenticated', 'service_role'])
    await root.unsafe(`do $$ begin create role ${r} nologin; exception when duplicate_object then null; end $$`)
  await root.end()
  const adminUrl = at(ADMIN, db)
  await migrate(adminUrl, () => {})
  const admin = postgres(adminUrl, { max: 4, onnotice: () => {} })
  await admin.unsafe(`alter role institutify_app password 'test-only'`)
  const app = postgres(at(ADMIN, db, ['institutify_app', 'test-only']), { max: 6, prepare: false, onnotice: () => {} })

  /** Exactly what the web server does for a signed-in person. */
  const as = (user, fn) =>
    app.begin(async (tx) => {
      await tx`select set_config('institutify.uid', ${user ?? ''}, true)`
      await tx`set local role institutify_user`
      return fn(tx)
    })
  /** One value from one query, as a person. */
  const one = async (user, q, args = []) => {
    const rows = await as(user, (tx) => tx.unsafe(q, args))
    return rows[0] && Object.values(rows[0])[0]
  }
  const val = async (q, args = []) => {
    const rows = await admin.unsafe(q, args)
    return rows[0] && Object.values(rows[0])[0]
  }
  const ins = async (table, row) => (await admin`insert into ${admin('institutify.' + table)} ${admin(row)} returning *`)[0].id
  const close = async () => { await app.end(); await admin.end() }
  return { admin, app, as, one, val, ins, close, adminUrl, appUrl: at(ADMIN, db, ['institutify_app', 'test-only']) }
}

export const refused = (promise, pattern) => assert.rejects(promise, (e) => {
  assert.match(e.message, pattern)
  return true
})

/** The seller opens a school. Returns ids the tests need. */
export async function openSchool(db, slug, name = `School ${slug}`, pack = 'essential') {
  let seller = await db.val(`select user_id from institutify_platform.staff where role = 'owner'`)
  if (!seller) {
    seller = uuid()
    await db.admin`insert into institutify_platform.staff values (${seller}, 'Seller', 'owner')`
  }
  const id = await db.admin.begin(async (tx) => {
    await tx`select set_config('institutify.uid', ${seller}, true)`
    return (await tx`select institutify_platform.create_school(${name}, ${slug}, ${pack}, ${'Owner ' + slug}, ${`owner@${slug}.example`}, null, 'Main branch', 30, ${linkHash()}) as id`)[0].id
  })
  const [o] = await db.admin`select id, user_id from institutify.memberships where school_id = ${id}`
  const [branch] = await db.admin`select id from institutify.branches where school_id = ${id}`
  const [campus] = await db.admin`select id from institutify.campuses where school_id = ${id}`
  const roles = Object.fromEntries((await db.admin`select key, id from institutify.roles where school_id = ${id}`).map((r) => [r.key, r.id]))
  return { id, slug, seller, owner: o.user_id, ownerMember: o.id, branch: branch.id, campus: campus.id, roles }
}

/** Adds a person the way the office does. Returns { user, member }. */
export async function hire(db, by, school, role, { name = role, branch = null, campus = null } = {}) {
  const member = await db.one(by, 'select institutify.add_staff($1,$2,$3,null,$4,$5,$6,$7)',
    [school.id, name, `${name.toLowerCase().replaceAll(' ', '.')}@${school.slug}.example`, school.roles[role], branch, campus, linkHash()])
  return { member, user: await db.val('select user_id from institutify.memberships where id = $1', [member]) }
}

export async function addSection(db, by, school, campus, className, name, year = '2026-27') {
  const cls = await db.val('select id from institutify.classes where school_id = $1 and name = $2', [school.id, className])
    ?? await db.one(by, 'select institutify.add_class($1,$2)', [school.id, className])
  return db.one(by, 'select institutify.add_section($1,$2,$3,$4)', [campus, cls, year, name])
}
let n = 0
export const admit = (db, by, section, name, admitted = '2026-04-01', guardians = [], no = `A-${++n}`) =>
  db.one(by, 'select institutify.admit_student($1,$2,$3,null,null,null,$4,$5)', [section, no, name, admitted, guardians])
export const today = (db, school) => db.val('select institutify_core.today($1)::text', [school.id])
