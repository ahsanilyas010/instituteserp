'use server'
import { act, type State } from '@/lib/act'

export async function addClass(prev: State, form: FormData): Promise<State> { return act(prev, form, async (tx, c, t) => { await tx`select institutify.add_class(${c.school.id}, ${t('name')})`; return 'Class added' }) }
export async function addSection(prev: State, form: FormData): Promise<State> { return act(prev, form, async (tx, _c, t) => { await tx`select institutify.add_section(${t('campus')}, ${t('class')}, ${t('year')}, ${t('name')})`; return 'Section added' }) }
export async function setTeaching(prev: State, form: FormData): Promise<State> {
  return act(prev, form, async (tx, _c, t) => {
    const main = t('as') === 'main'
    if (!main && !t('subject')) throw Object.assign(new Error('Say which subject this teacher has'), { code: 'P0001' })
    await tx`select institutify.set_teaching(${t('section')}, ${t('member')}, ${t('subject')}, ${main})`
  })
}
export async function moveClass(form: FormData) { await act(null, form, async (tx, _c, t) => { await tx`select institutify.move_class(${t('id')}, ${t('up') === '1'})` }) }
export async function endTeaching(form: FormData) { await act(null, form, async (tx, _c, t) => { await tx`select institutify.end_teaching(${t('id')})` }) }
export async function addHoliday(prev: State, form: FormData): Promise<State> { return act(prev, form, async (tx, c, t) => { await tx`select institutify.add_holiday(${c.school.id}, null, ${t('from')}, ${t('to')}, ${t('name')})`; return 'Holiday added' }) }
export async function removeHoliday(form: FormData) { await act(null, form, async (tx, _c, t) => { await tx`select institutify.remove_holiday(${t('id')})` }) }
