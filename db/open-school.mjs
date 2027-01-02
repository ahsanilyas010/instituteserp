// Opens a school, or changes its state. Run by the seller on their own computer.
//   DATABASE_ADMIN_URL=... ROOT_DOMAIN=... node db/open-school.mjs --name "..." --slug ... --owner "..." --email ... [--phone ...] [--package essential] [--branch "Main branch"] [--trial-days 30]
//   DATABASE_ADMIN_URL=... node db/open-school.mjs --slug ... --state active --reason "..."
// The first run asks for the seller's own name with --seller "...", and remembers it.
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import postgres from 'postgres'

export async function openSchool(sql, seller, o) {
  const token = randomBytes(32).toString('base64url')
  const id = await sql.begin(async (tx) => {
    await tx`select set_config('institutify.uid', ${seller}, true)`
    return (await tx`select institutify_platform.create_school(${o.name}, ${o.slug}, ${o.package ?? 'essential'}, ${o.owner}, ${o.email ?? null}, ${o.phone ?? null},
      ${o.branch ?? 'Main branch'}, ${Number(o['trial-days'] ?? 30)}, ${createHash('sha256').update(token).digest()}) as id`)[0].id
  })
  return { id, path: `/welcome/${token}` }
}
export async function sellerId(sql, name) {
  const [s] = await sql`select user_id from institutify_platform.staff where role = 'owner' and active order by full_name limit 1`
  if (s) return s.user_id
  if (!name) throw new Error('Nobody from the seller is known yet. Add --seller "Your name"')
  const id = randomUUID()
  await sql`insert into institutify_platform.staff (user_id, full_name, role) values (${id}, ${name}, 'owner')`
  return id
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const text = Object.fromEntries(['name', 'slug', 'owner', 'email', 'phone', 'package', 'branch', 'trial-days', 'state', 'reason', 'seller'].map((k) => [k, { type: 'string' }]))
  const { values: o } = parseArgs({ options: text })
  if (!o.slug || !(o.state || (o.name && o.owner && (o.email || o.phone))) || !process.env.DATABASE_ADMIN_URL || !process.env.ROOT_DOMAIN) {
    console.error(`Set DATABASE_ADMIN_URL and ROOT_DOMAIN first. Then, after "npm run school:open --":
  Open a school:   --name "Cedar Grove School" --slug cedar --owner "Owner's name" --email owner@school.example   (or --phone)
                   the first time also --seller "Your name"
  Change a school: --slug cedar --state trial|active|past_due|read_only|closed --reason "why"`)
    process.exit(1)
  }
  const sql = postgres(process.env.DATABASE_ADMIN_URL, { max: 1, prepare: false })
  try {
    const seller = await sellerId(sql, o.seller)
    if (o.state) {
      await sql.begin(async (tx) => {
        await tx`select set_config('institutify.uid', ${seller}, true)`
        await tx`select institutify_platform.set_school_status((select id from institutify.schools where slug = ${o.slug}), ${o.state}, ${o.reason ?? ''})`
      })
      console.log(`${o.slug} is now ${o.state}`)
    } else {
      const { path } = await openSchool(sql, seller, o)
      const root = process.env.ROOT_DOMAIN
      console.log(`Opened. Send this link to ${o.owner} only. It works once and ends after 7 days:\n${/localhost/.test(root) ? 'http' : 'https'}://${o.slug}.${root}${path}`)
    }
  } finally { await sql.end() }
}
