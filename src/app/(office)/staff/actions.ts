'use server'
import { act, type State } from '@/lib/act'
import { host } from '@/lib/auth'
import { hashToken, newToken } from '@/lib/password'
import { readPlace } from './shared'

const linkFor = async (token: string) => { const h = (await host())!; return `${/(^|\.)localhost(:\d+)?$/.test(h) ? 'http' : 'https'}://${h}/welcome/${token}` }

export async function addStaff(prev: State, form: FormData): Promise<State> {
  return act(prev, form, async (tx, c, t) => {
    const token = newToken(), [branch, campus] = readPlace(t('place'))
    const [{ id }] = await tx`select institutify.add_staff(${c.school.id}, ${t('name')}, ${t('email')}, ${t('phone')}, ${t('role')}, ${branch}, ${campus}, ${hashToken(token)}) as id`
    const [m] = await tx`select phone from institutify.staff_list(${c.school.id}) where membership_id = ${id}`
    return { ok: `${t('name')} is added`, link: await linkFor(token), to: t('name')!, phone: m?.phone ?? null }
  })
}
export async function newLink(prev: State, form: FormData): Promise<State> {
  return act(prev, form, async (tx, c, t) => {
    const token = newToken()
    await tx`select institutify.new_sign_in_link(${t('id')}, ${hashToken(token)})`
    const [m] = await tx`select full_name, phone from institutify.staff_list(${c.school.id}) where membership_id = ${t('id')}`
    return { ok: 'A new link is ready. Any older link has stopped working', link: await linkFor(token), to: m.full_name, phone: m.phone }
  })
}
export async function editStaff(prev: State, form: FormData): Promise<State> { return act(prev, form, async (tx, _c, t) => { await tx`select institutify.update_staff(${t('id')}, ${t('name')}, ${t('email')}, ${t('phone')})` }) }
export async function giveRole(prev: State, form: FormData): Promise<State> { return act(prev, form, async (tx, _c, t) => { const [b, p] = readPlace(t('place')); await tx`select institutify.give_role(${t('id')}, ${t('role')}, ${b}, ${p})`; return 'Role given' }) }
export async function takeRole(prev: State, form: FormData): Promise<State> { return act(prev, form, async (tx, _c, t) => { await tx`select institutify.take_role(${t('assignment')}, ${t('reason')})`; return 'Role taken away' }) }
export async function setStatus(prev: State, form: FormData): Promise<State> { return act(prev, form, async (tx, _c, t) => { await tx`select institutify.set_staff_status(${t('id')}, ${t('status')}, ${t('reason')})`; return t('status') === 'active' ? 'Switched on again' : 'Switched off. They are signed out everywhere' }) }
