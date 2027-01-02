import 'server-only'
import { cache } from 'react'
import { cookies, headers } from 'next/headers'
import { notFound, redirect } from 'next/navigation'
import { db, asUser, type Sql } from './db'
import { slugFromHost } from './host'
import { hashToken, newToken } from './password'

// __Host- ties the cookie to one exact address: no other school, and no other site on the domain, can read or set it.
const secure = () => !/(^|\.)localhost(:\d+)?$/.test(process.env.ROOT_DOMAIN ?? '')
const cookieName = () => (secure() ? '__Host-institutify' : 'institutify')

export type School = { id: string; name: string; slug: string; status: string; colour: string; phone: string | null; timezone: string }
export type Me = { user_id: string; membership_id: string; full_name: string }
export type Rights = Map<string, { everywhere: boolean; own_classes: boolean }>

export const host = cache(async () => (await headers()).get('host'))
/** The school at this web address, or null on the product's own address. An unknown school is a 404. */
export const currentSchool = cache(async (): Promise<School | null> => {
  const slug = slugFromHost(await host())
  if (!slug) return null
  const [s] = await db()<School[]>`select * from institutify_core.school_by_slug(${slug})`
  if (!s || s.status === 'closed') notFound()
  return s
})
export const currentMe = cache(async (): Promise<Me | null> => {
  const school = await currentSchool()
  const token = (await cookies()).get(cookieName())?.value
  if (!school || !token) return null
  const [me] = await db()<Me[]>`select * from institutify_core.read_session(${school.id}, ${hashToken(token)})`
  return me ?? null
})

export type Ctx = { school: School; me: Me; rights: Rights; today: string; q: <T>(fn: (tx: Sql) => Promise<T>) => Promise<T>; can: (p: string) => boolean }
/** Every signed-in page and action starts here. */
export const ctx = cache(async (): Promise<Ctx> => {
  const school = await currentSchool()
  if (!school) redirect('/')
  const me = await currentMe()
  if (!me) redirect('/sign-in')
  const q = <T,>(fn: (tx: Sql) => Promise<T>) => asUser(me.user_id, fn)
  const [rows, day] = await q(async (tx) => [
    await tx<{ permission: string; everywhere: boolean; own_classes: boolean }[]>`select * from institutify.my_rights(${school.id})`,
    (await tx<{ d: string }[]>`select institutify_core.today(${school.id}) as d`)[0].d,
  ] as const)
  const rights: Rights = new Map(rows.map((r) => [r.permission, r]))
  return { school, me, rights, today: day, q, can: (p) => rights.has(p) && !rights.get(p)!.own_classes }
})
/** For a page that needs one right. People without it are sent to their own start page. */
export async function need(permission: string) {
  const c = await ctx()
  if (!c.can(permission)) redirect('/')
  return c
}
export const isTeacherOnly = (c: Ctx) => !c.can('students.read') && !!c.rights.get('attendance.take')?.own_classes

export async function openSession(school: School, userId: string) {
  const token = newToken()
  const device = (await headers()).get('user-agent') ?? ''
  await db()`select institutify_core.start_session(${school.id}, ${userId}, ${hashToken(token)}, ${device})`
  ;(await cookies()).set(cookieName(), token, { httpOnly: true, secure: secure(), sameSite: 'lax', path: '/', maxAge: 30 * 24 * 3600 })
}
export async function closeSession() {
  const jar = await cookies()
  const token = jar.get(cookieName())?.value
  if (token) await db()`select institutify_core.end_session(${hashToken(token)})`
  jar.set(cookieName(), '', { httpOnly: true, secure: secure(), sameSite: 'lax', path: '/', maxAge: 0 })
}
export async function sessionHash() {
  const token = (await cookies()).get(cookieName())?.value
  return token ? hashToken(token) : null
}
/** A one-way mark for where a request came from, for slowing down password guessing. */
export async function fromHash() {
  const h = await headers()
  return hashToken('from:' + (h.get('x-real-ip') ?? h.get('x-forwarded-for')?.split(',')[0].trim() ?? 'unknown'))
}
