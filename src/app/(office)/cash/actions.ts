'use server'
import { act, type State } from '@/lib/act'
import { amount, Say } from '@/lib/money'

export async function handOver(prev: State, form: FormData): Promise<State> {
  return act(prev, form, async (tx, _c, t) => {
    const to = t('to') ?? ''
    if (!to) throw new Say('Choose who gets the money')
    await tx`select institutify.create_handover(${t('branch')}, ${to.startsWith('m:') ? to.slice(2) : null}, ${to.startsWith('m:') ? null : to}, ${amount(t('amount'))}, ${t('note')})`
    return 'Written down. It stays in your name until the other person confirms it'
  })
}
export async function confirm(prev: State, form: FormData): Promise<State> {
  return act(prev, form, async (tx, _c, t) => { await tx`select institutify.confirm_handover(${t('id')})`; return 'Confirmed' })
}
export async function dispute(prev: State, form: FormData): Promise<State> {
  return act(prev, form, async (tx, _c, t) => { await tx`select institutify.dispute_handover(${t('id')}, ${t('reason')})`; return 'Sent back to the giver' })
}
export async function takeBack(prev: State, form: FormData): Promise<State> {
  return act(prev, form, async (tx, _c, t) => { await tx`select institutify.cancel_handover(${t('id')})`; return 'Taken back' })
}
export async function closeDay(prev: State, form: FormData): Promise<State> {
  return act(prev, form, async (tx, _c, t) => {
    const v = (await tx`select c.variance from (select institutify.close_cash_day(${t('account')}, ${t('day')}, ${t('counted')?.trim() === '0' ? '0' : amount(t('counted'), 'The count')}, ${t('reason')}) as id) x left join institutify.cash_day_closings c on c.id = x.id`)[0]?.variance
    return Number(v ?? 0) === 0 ? 'Day closed' : 'Day closed with a difference'
  })
}
export async function repaid(prev: State, form: FormData): Promise<State> {
  return act(prev, form, async (tx, _c, t) => { await tx`select institutify.record_staff_repayment(${t('account')}, ${amount(t('amount'))})`; return 'Received into your cash' })
}
export async function spend(prev: State, form: FormData): Promise<State> {
  return act(prev, form, async (tx, c, t) => {
    const id = (await tx`select institutify.record_expense(${t('category')}, ${t('from')}, ${amount(t('amount'))}, ${t('reason')}, ${t('by') ?? c.me.membership_id}, ${t('key')}) as id`)[0].id
    return (await tx`select approval from institutify.expenses where id = ${id}`)[0]?.approval === 'pending' ? 'Saved. It waits for approval' : 'Saved'
  })
}
const DECIDE: Record<string, string> = { expense: 'decide_expense', change: 'decide_adjustment', credit: 'decide_credit', reversal: 'decide_reversal', transfer: 'verify_bank_payment' }
export async function decide(prev: State, form: FormData): Promise<State> {
  return act(prev, form, async (tx, _c, t) => {
    const f = DECIDE[t('kind') ?? ''], yes = t('say') === 'yes'
    if (!f) throw new Say('Nothing to decide')
    if (!yes && !t('note')) throw new Say('Write a few words on why not')
    await tx`select ${tx(`institutify.${f}`)}(${t('id')}, ${yes}, ${t('note')})`
    return yes ? 'Approved' : 'Refused'
  })
}
export async function closeMonth(prev: State, form: FormData): Promise<State> {
  return act(prev, form, async (tx, _c, t) => { await tx`select institutify.close_month(${t('branch')}, ${t('month')})`; return 'Month closed' })
}
export async function reviewMonth(prev: State, form: FormData): Promise<State> {
  return act(prev, form, async (tx, _c, t) => { await tx`select institutify.review_month(${t('id')}, ${t('note')})`; return 'Signed as checked' })
}
