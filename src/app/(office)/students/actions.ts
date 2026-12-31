'use server'
import { redirect } from 'next/navigation'
import { act, type State } from '@/lib/act'

export async function admit(prev: State, form: FormData): Promise<State> {
  let id = ''
  const out = await act(prev, form, async (tx, _c, t) => {
    const guardians = t('phone') || t('guardian') ? [{ name: t('guardian') ?? t('father'), phone: t('phone'), relation: t('relation') }] : []
    id = (await tx`select institutify.admit_student(${t('section')}, ${t('no')}, ${t('name')}, ${t('father')}, ${t('gender')}, ${t('born')}, ${t("admitted")}, ${tx.json(guardians)}) as id`)[0].id
  })
  if (out?.error) return out
  redirect(`/students/${id}`)
}
export async function edit(prev: State, form: FormData): Promise<State> {
  return act(prev, form, async (tx, _c, t) => { await tx`select institutify.update_student(${t('id')}, ${t('no')}, ${t('name')}, ${t('father')}, ${t('gender')}, ${t('born')})` })
}
export async function move(prev: State, form: FormData): Promise<State> {
  return act(prev, form, async (tx, _c, t) => { await tx`select institutify.move_student(${t('id')}, ${t('section')}, ${t('on')}, ${t('reason')})`; return 'Moved' })
}
export async function leave(prev: State, form: FormData): Promise<State> {
  return act(prev, form, async (tx, _c, t) => { await tx`select institutify.mark_left(${t('id')}, ${t('last')}, ${t('kind')}, ${t('reason')})`; return 'Marked as left' })
}
export async function addGuardian(prev: State, form: FormData): Promise<State> {
  return act(prev, form, async (tx, _c, t) => { await tx`select institutify.save_guardian(${t('id')}, ${t('gname')}, ${t('gphone')}, ${t('relation')})`; return 'Guardian added' })
}
export async function editGuardian(prev: State, form: FormData): Promise<State> {
  return act(prev, form, async (tx, _c, t) => { await tx`select institutify.update_guardian(${t('guardian')}, ${t('id')}, ${t('gname')}, ${t('gphone')}, ${t('relation')})` })
}
export async function removeGuardian(prev: State, form: FormData): Promise<State> {
  return act(prev, form, async (tx, _c, t) => { await tx`select institutify.unlink_guardian(${t('id')}, ${t('guardian')}, ${t('reason')})`; return 'Removed from this student' })
}
