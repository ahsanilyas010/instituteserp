'use server'
import { act, type State } from '@/lib/act'

export async function correctMark(prev: State, form: FormData): Promise<State> {
  return act(prev, form, async (tx, _c, t) => {
    await tx`select institutify.correct_mark(${t('session')}, ${t('student')}, ${t('status')}, ${t('reason')})`
    return 'Corrected. The old mark is kept in the history'
  })
}
