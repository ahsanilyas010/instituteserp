// Applies db/migrations/*.sql in order, once each. Usage: DATABASE_ADMIN_URL=... node db/migrate.mjs
// A migration that has been applied is never edited. Add a new file instead.
import { readdirSync, readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import postgres from 'postgres'

const dir = fileURLToPath(new URL('./migrations/', import.meta.url))

export async function migrate(url, log = console.log) {
  const sql = postgres(url, { max: 1, prepare: false, onnotice: () => {} })
  try {
    await sql`create schema if not exists institutify_platform`
    await sql`create table if not exists institutify_platform.migrations (
      name text primary key, sha256 text not null, applied_at timestamptz not null default now())`
    for (const name of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
      const text = readFileSync(dir + name, 'utf8')
      const sha256 = createHash('sha256').update(text).digest('hex')
      await sql.begin(async (tx) => {
        await tx`select pg_advisory_xact_lock(7420261)`
        const [done] = await tx`select sha256 from institutify_platform.migrations where name = ${name}`
        if (done) {
          if (done.sha256 !== sha256) throw new Error(`${name} was changed after it was applied. Put the change in a new file.`)
          return
        }
        await tx.unsafe(`set local lock_timeout = '5s'`)
        await tx.unsafe(text)
        await tx`insert into institutify_platform.migrations (name, sha256) values (${name}, ${sha256})`
        log(`applied ${name}`)
      })
    }
  } finally {
    await sql.end()
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (!process.env.DATABASE_ADMIN_URL) throw new Error('Set DATABASE_ADMIN_URL')
  await migrate(process.env.DATABASE_ADMIN_URL)
}
