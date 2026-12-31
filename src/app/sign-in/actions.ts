'use server'
import { redirect } from 'next/navigation'
import { closeSession, currentSchool, fromHash, openSession } from '@/lib/auth'
import { db } from '@/lib/db'
import { checkPassword } from '@/lib/password'
import type { State } from '@/lib/act'

export async function signIn(prev: State, form: FormData): Promise<State> {
  const school = await currentSchool()
  if (!school) redirect('/')
  const who = String(form.get('who') ?? '').slice(0, 200), password = String(form.get('password') ?? '').slice(0, 200)
  const from = await fromHash(), n = (prev?.n ?? 0) + 1
  const [found] = await db()<{ user_id: string | null; password_hash: string | null; wait: boolean }[]>`select * from institutify_core.sign_in_lookup(${school.id}, ${who}, ${from})`
  if (found.wait) return { error: 'Too many wrong tries. Wait 15 minutes, or ask the office for a new sign-in link', values: { who }, n }
  const ok = await checkPassword(password, found.password_hash)
  await db()`select institutify_core.note_sign_in(${school.id}, ${found.user_id}, ${from}, ${ok})`
  if (!ok || !found.user_id) return { error: 'The email or phone and the password do not match. If you have no password yet, open the link the office sent you', values: { who }, n }
  await openSession(school, found.user_id)
  redirect('/')
}
export async function signOut() {
  await closeSession()
  redirect('/sign-in?bye=1')
}
