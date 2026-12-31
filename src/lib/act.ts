import 'server-only'
import { refresh } from 'next/cache'
import { ctx, type Ctx } from './auth'
import type { Sql } from './db'
import { friendly } from './errors'

export type State = { error?: string; ok?: string; link?: string; to?: string; phone?: string | null; values?: Record<string, string>; n: number } | null

/** Trimmed text from a form. Empty becomes null. */
export const text = (f: FormData, k: string) => { const v = String(f.get(k) ?? '').trim(); return v === '' ? null : v }
const values = (f: FormData) => { // a name that comes more than once, such as ticked classes, is kept as one line each
  const out: Record<string, string> = {}
  for (const [k, v] of f.entries()) if (typeof v === 'string' && !k.startsWith('$') && !/password/i.test(k)) out[k] = k in out ? `${out[k]}\n${v}` : v
  return out
}

/** Every change goes through here: signed in, one transaction, errors in plain words, what was typed is kept. */
export async function act(prev: State, form: FormData, fn: (tx: Sql, c: Ctx, t: (k: string) => string | null) => Promise<Omit<NonNullable<State>, 'n'> | string | void>): Promise<State> {
  const c = await ctx()
  const n = (prev?.n ?? 0) + 1
  try {
    const out = await c.q((tx) => fn(tx, c, (k) => text(form, k)))
    refresh()
    return typeof out === 'string' ? { ok: out, n } : { ok: 'Saved', ...out, n }
  } catch (e) {
    return { error: friendly(e), values: values(form), n }
  }
}
