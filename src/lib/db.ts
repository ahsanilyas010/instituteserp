import 'server-only'
import postgres from 'postgres'

type Tx = postgres.TransactionSql
export type Sql = Tx

const g = globalThis as { _sql?: postgres.Sql }
/** Connects as institutify_app, which can only handle sign-in. Everything else goes through asUser. */
export const db = () =>
  (g._sql ??= postgres(process.env.DATABASE_URL!, {
    prepare: false, // Supabase's transaction pooler does not keep prepared statements
    max: 5,
    idle_timeout: 20,
    ssl: /127\.0\.0\.1|localhost/.test(process.env.DATABASE_URL ?? '') ? false : 'require',
    onnotice: () => {},
    types: { date: { to: 1082, from: [1082], serialize: (x: string) => x, parse: (x: string) => x } }, // a school day has no time zone
  }))

/** Runs as one signed-in person. Row level security and every function check that person's rights. */
export function asUser<T>(userId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return db().begin(async (tx) => {
    await tx`select set_config('institutify.uid', ${userId}, true)`
    await tx`set local role institutify_user`
    return fn(tx)
  }) as Promise<T>
}
