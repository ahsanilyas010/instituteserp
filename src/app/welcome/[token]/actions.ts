'use server'
import { redirect } from 'next/navigation'
import { currentSchool, openSession } from '@/lib/auth'
import { db } from '@/lib/db'
import { friendly } from '@/lib/errors'
import { hashPassword, hashToken, passwordProblem } from '@/lib/password'
import type { State } from '@/lib/act'

export async function choosePassword(token: string, prev: State, form: FormData): Promise<State> {
  const school = await currentSchool()
  if (!school) redirect('/')
  const n = (prev?.n ?? 0) + 1, pw = String(form.get('password') ?? '')
  const [who] = await db()<{ full_name: string; sign_in_as: string }[]>`select * from institutify_core.read_link(${school.id}, ${hashToken(token)})`
  if (!who) return { error: 'This link has been used or has ended. Ask the office for a new one', n }
  const bad = passwordProblem(pw, [who.full_name, who.sign_in_as.split('@')[0], school.slug])
  if (bad) return { error: bad, n }
  if (pw !== String(form.get('again') ?? '')) return { error: 'The two passwords are not the same', n }
  try {
    const [{ use_link }] = await db()`select institutify_core.use_link(${school.id}, ${hashToken(token)}, ${await hashPassword(pw)})`
    await openSession(school, use_link)
  } catch (e) {
    return { error: friendly(e), n }
  }
  redirect('/')
}
