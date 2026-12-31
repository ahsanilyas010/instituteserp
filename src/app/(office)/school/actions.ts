'use server'
import { act, type State } from '@/lib/act'
export async function saveSchool(prev: State, form: FormData): Promise<State> { return act(prev, form, async (tx, c, t) => { await tx`select institutify.update_school(${c.school.id}, ${t('name')}, ${t('phone')}, ${t('address')}, ${t('colour')})` }) }
export async function addBranch(prev: State, form: FormData): Promise<State> { return act(prev, form, async (tx, c, t) => { await tx`select institutify.add_branch(${c.school.id}, ${t('name')}, ${(t('prefix') ?? '').toUpperCase()})`; return 'Branch added, with one campus called Main' }) }
export async function addCampus(prev: State, form: FormData): Promise<State> { return act(prev, form, async (tx, _c, t) => { await tx`select institutify.add_campus(${t('branch')}, ${t('name')}, ${t('kind')})`; return 'Campus added' }) }
export async function renamePlace(prev: State, form: FormData): Promise<State> { return act(prev, form, async (tx, _c, t) => { await tx`select institutify.rename_place(${t('id')}, ${t('name')})` }) }
