'use server'
import { ctx, fromHash, sessionHash } from '@/lib/auth'
import { db } from '@/lib/db'
import { checkPassword, hashPassword, passwordProblem } from '@/lib/password'
import type { State } from '@/lib/act'

export async function changePassword(prev: State, form: FormData): Promise<State> {
  const c = await ctx(), n = (prev?.n ?? 0) + 1, g = (k: string) => String(form.get(k) ?? '').slice(0, 200)
  const [{ hash }] = await db()`select institutify_core.password_of(${c.me.user_id}) as hash`
  if (!(await checkPassword(g('old_password'), hash))) {
    await db()`select institutify_core.note_sign_in(${c.school.id}, ${c.me.user_id}, ${await fromHash()}, false)`
    return { error: 'The present password is not right', n }
  }
  const bad = passwordProblem(g('password'), [c.me.full_name, c.school.slug]) ?? (g('password') !== g('again_password') ? 'The two new passwords are not the same' : null)
  if (bad) return { error: bad, n }
  await db()`select institutify_core.change_password(${c.me.user_id}, ${await hashPassword(g('password'))}, ${await sessionHash()})`
  return { ok: 'Your password is changed', n }
}
