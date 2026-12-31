import { NextResponse, type NextRequest } from 'next/server'
import { currentMe, currentSchool, host } from '@/lib/auth'
import { asUser } from '@/lib/db'
import { friendly } from '@/lib/errors'
import { isDate, isUuid } from '@/lib/format'

export async function POST(req: NextRequest) {
  const origin = req.headers.get('origin')
  if (origin && new URL(origin).host !== (await host())) return NextResponse.json({ error: 'Wrong address' }, { status: 403 })
  if (!(await currentSchool())) return NextResponse.json({ error: 'Wrong address' }, { status: 404 })
  const me = await currentMe()
  if (!me) return NextResponse.json({ error: 'Sign in again' }, { status: 401 })
  const b = await req.json().catch(() => null)
  if (!b || !isUuid(b.section) || !isUuid(b.key) || !isDate(b.date) || !Array.isArray(b.marks) || b.marks.length > 500 || !b.marks.every((m: { student: unknown }) => isUuid(m?.student)))
    return NextResponse.json({ error: 'The marks could not be read' }, { status: 400 })
  const pressed = typeof b.phone_time === 'string' && !Number.isNaN(Date.parse(b.phone_time)) ? new Date(b.phone_time) : null
  try {
    const id = await asUser(me.user_id, async (tx) => (await tx`select institutify.submit_attendance(${b.section}, ${b.date}, ${tx.json(b.marks)}, ${pressed}, ${b.key}) as id`)[0].id)
    return NextResponse.json({ id })
  } catch (e) {
    const known = ['P0001', '42501', '23514'].includes((e as { code?: string }).code ?? '')
    return NextResponse.json({ error: friendly(e) }, { status: known ? 422 : 500 })
  }
}
