'use server'
import { redirect } from 'next/navigation'
import { act, type State } from '@/lib/act'
import { amount, Say } from '@/lib/money'
import { isDate, monthEnd } from '@/lib/format'

const date = (v: string | null, what: string) => { if (!isDate(v)) throw new Say(`Choose ${what}`); return v }
export async function runMonth(prev: State, form: FormData): Promise<State> {
  return act(prev, form, async (tx, _c, t) => {
    await tx`set local statement_timeout = '60s'` // a branch with thousands of students takes longer than a page
    const id = (await tx`select institutify.run_monthly_challans(${t('branch')}, ${date(t('month'), 'a month')}, ${date(t('due'), 'the last day to pay')}) as id`)[0].id
    const [r] = await tx`select issued, already, skipped from institutify.challan_runs where id = ${id}`
    return [`${r.issued} challan${r.issued === 1 ? '' : 's'} made`, r.already && `${r.already} were there already`, r.skipped && `${r.skipped} left out, see the list below`].filter(Boolean).join('. ')
  })
}
export async function fines(prev: State, form: FormData): Promise<State> {
  return act(prev, form, async (tx, _c, t) => { const n = (await tx`select institutify.post_late_fines(${t('branch')}) as n`)[0].n; return n ? `${n} late fine${n === 1 ? '' : 's'} added` : 'No challan needs a late fine' })
}
export async function takeCash(prev: State, form: FormData): Promise<State> {
  let id = ''
  const out = await act(prev, form, async (tx, _c, t) => { id = (await tx`select institutify.record_cash_payment(${t('branch')}, ${t('student')}, ${amount(t('amount'))}, ${t('key')}) as id`)[0].id })
  if (out?.error) return out
  redirect(`/fees/receipt/${id}`)
}
export async function takeTransfer(prev: State, form: FormData): Promise<State> {
  let id = ''
  const out = await act(prev, form, async (tx, _c, t) => { id = (await tx`select institutify.record_bank_payment(${t('account')}, ${t('student')}, ${amount(t('amount'))}, ${t('reference')}, ${date(t('paid_on'), 'the day of the transfer')}, ${t('key')}) as id`)[0].id })
  if (out?.error) return out
  redirect(`/fees/receipt/${id}`)
}
export async function chargeOnce(prev: State, form: FormData): Promise<State> {
  return act(prev, form, async (tx, _c, t) => {
    const lines = [1, 2, 3].filter((i) => t(`head${i}`) || t(`amount${i}`)).map((i) => { if (!t(`head${i}`)) throw new Say('Choose which fee each amount is for'); return { head: t(`head${i}`), amount: amount(t(`amount${i}`)) } })
    await tx`select institutify.issue_one_off_challan(${t('student')}, ${date(t('due'), 'the last day to pay')}, ${tx.json(lines)})`
    return 'Challan made'
  })
}
export async function chargeMonth(prev: State, form: FormData): Promise<State> {
  return act(prev, form, async (tx, _c, t) => { await tx`select institutify.issue_monthly_challan(${t('student')}, ${date(t('month'), 'a month')}, ${date(t('due'), 'the last day to pay')})`; return 'Challan made' })
}
export async function cancelChallan(prev: State, form: FormData): Promise<State> {
  return act(prev, form, async (tx, _c, t) => { await tx`select institutify.cancel_challan(${t('challan')}, ${t('reason')})`; return 'Cancelled. What was paid stays with the student' })
}
export async function askChange(prev: State, form: FormData): Promise<State> {
  return act(prev, form, async (tx, _c, t) => {
    const last = t('to')
    await tx`select institutify.request_adjustment(${t('student')}, ${t('head')}, ${t('kind')}, ${t('method')}, ${amount(t('value'), 'The value')}, ${date(t('from'), 'the first month')}, ${last ? monthEnd(last) : null}, ${t('reason')})`
    return 'Sent for approval. The fee changes only when it is approved'
  })
}
export async function endChange(prev: State, form: FormData): Promise<State> {
  return act(prev, form, async (tx, _c, t) => { await tx`select institutify.end_adjustment(${t('id')}, ${monthEnd(date(t('last'), 'the last month')!)}, ${t('reason')})`; return 'Saved' })
}
export async function askCredit(prev: State, form: FormData): Promise<State> {
  return act(prev, form, async (tx, _c, t) => { await tx`select institutify.request_credit(${t('student')}, ${t('kind')}, ${amount(t('amount'))}, ${t('reason')})`; return 'Sent for approval' })
}
export async function askReversal(prev: State, form: FormData): Promise<State> {
  return act(prev, form, async (tx, _c, t) => { await tx`select institutify.request_reversal(${t('payment')}, ${t('reason')})`; return 'Sent for approval. The receipt counts until then' })
}
export async function addHead(prev: State, form: FormData): Promise<State> {
  return act(prev, form, async (tx, c, t) => { await tx`select institutify.add_fee_head(${c.school.id}, ${t('name')}, ${t('monthly') === 'yes'})`; return 'Added' })
}
export async function savePrice(prev: State, form: FormData): Promise<State> {
  return act(prev, form, async (tx, _c, t) => {
    const [kind, campus, section] = (t('place') ?? 'all').split(':'), stop = t('amount') === null
    if (stop && t('stop') !== 'yes') throw new Say('Type an amount, or tick the box to stop this price')
    const all = form.getAll('class').map(String).filter(Boolean)
    if (kind !== 's' && !all.length) throw new Say('Choose at least one class')
    const classes = kind === 's' ? [(await tx`select class_id from institutify.sections where id = ${section}`)[0]?.class_id as string] : all
    for (const k of classes) await tx`select institutify.set_price(${t('branch')}, ${kind === 'all' ? null : campus}, ${k}, ${kind === 's' ? section : null}, ${t('head')}, ${stop ? null : amount(t('amount'))}, ${date(t('from'), 'the first month')})`
    return stop ? 'Stopped' : `Saved for ${classes.length} class${classes.length === 1 ? '' : 'es'}`
  })
}
export async function addAccount(prev: State, form: FormData): Promise<State> {
  return act(prev, form, async (tx, _c, t) => { await tx`select institutify.add_money_account(${t('branch')}, ${t('kind')}, ${t('name')})`; return 'Added' })
}
export async function switchAccount(prev: State, form: FormData): Promise<State> {
  return act(prev, form, async (tx, _c, t) => { await tx`select institutify.set_account_active(${t('account')}, ${t('on') === 'yes'})` })
}
export async function opening(prev: State, form: FormData): Promise<State> {
  return act(prev, form, async (tx, _c, t) => {
    const who = t('account')!, id = who.startsWith('m:') ? (await tx`select institutify.open_cash_account(${t('branch')}, ${who.slice(2)}) as id`)[0].id : who
    await tx`select institutify.set_opening_balance(${id}, ${amount(t('amount'))})`
  })
}
/** Two columns copied from Excel: admission number, and what is owed. */
export async function oldDues(prev: State, form: FormData): Promise<State> {
  return act(prev, form, async (tx, _c, t) => {
    const lines = (t('rows') ?? '').split(/\r?\n/).map((l, i) => ({ n: i + 1, l })).filter((x) => x.l.trim())
    const rows = lines.map(({ n, l }) => { const at = l.includes('\t') ? l.indexOf('\t') : l.search(/[,;\s](?=[^,;\s]*(,\d{3})*(\.\d+)?\s*$)/); return at < 0 ? { n, no: l.trim(), amount: '' } : { n, no: l.slice(0, at).trim(), amount: l.slice(at + 1).replace(/rs\.?/i, '').trim() } })
    if (rows[0] && !/\d/.test(rows[0].amount)) rows.shift() // the headings
    if (!rows.length) throw new Say('Paste the two columns first')
    const n = (await tx`select institutify.import_opening_dues(${t('branch')}, ${tx.json(rows)}, ${amount(t('total'), 'The total')}) as n`)[0].n
    return `Old dues of ${n} student${n === 1 ? '' : 's'} saved`
  })
}
export async function saveSteps(prev: State, form: FormData): Promise<State> {
  return act(prev, form, async (tx, _c, t) => {
    const steps: { above: string; role: string | null }[] = []
    for (const i of [1, 2, 3]) {
      const role = t(`role${i}`); if (!role) continue
      steps.push({ above: i === 1 ? '0' : amount(t(`above${i}`), `The amount in step ${i}`), role: role === 'nobody' ? null : role })
    }
    await tx`select institutify.set_approval_steps(${t('branch')}, ${t('actions')!.split(',')}, ${tx.json(steps)}, ${t('reason')})`
  })
}
