'use server'
import { act, type State } from '@/lib/act'

export async function changeSetting(prev: State, form: FormData): Promise<State> {
  return act(prev, form, async (tx, c, t) => {
    const v = t('value'), kind = t('kind'), value = kind === 'number' ? Number(v) : kind === 'boolean' ? v === 'true' : v
    // The driver turns the value into JSON itself, so "2026-27" stays text and 3 stays a number
    await tx`select institutify.change_setting(${c.school.id}, null, ${t('key')}, ${tx.json(value as string)}, ${t('from')}, ${t('reason')})`
  })
}
export async function changeRight(prev: State, form: FormData): Promise<State> {
  return act(prev, form, async (tx, _c, t) => {
    const want = new Set(form.getAll('right').map(String)), role = t('role')
    const now = new Set((await tx`select permission_key from institutify.role_permissions where role_id = ${role}`).map((r) => r.permission_key as string))
    const shown = (await tx`select key from institutify.permissions where module_key in ('core', 'student_attendance', 'fees') and key <> 'support.grant'`).map((r) => r.key as string)
    const changed = shown.filter((k) => want.has(k) !== now.has(k))
    if (!changed.length) return 'Nothing was changed'
    for (const k of changed) await tx`select institutify.set_role_permission(${role}, ${k}, ${want.has(k)}, ${t('reason')})`
    return `${changed.length} right${changed.length === 1 ? '' : 's'} changed`
  })
}
