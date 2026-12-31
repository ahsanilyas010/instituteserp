import { ImageResponse } from 'next/og'
import { currentSchool } from '@/lib/auth'
import { onColour } from '@/lib/format'
/** The school's initials on its colour, until logos can be uploaded. */
export async function GET(_: Request, { params }: RouteContext<'/app-icon/[size]'>) {
  const n = (await params).size === '512' ? 512 : 192, s = await currentSchool(), c = s?.colour ?? '#1f4e79'
  const letters = (s?.name ?? 'Institutify').split(/\s+/).filter((w) => /^[\p{L}]/u.test(w)).slice(0, 2).map((w) => w[0].toUpperCase()).join('')
  return new ImageResponse(<div style={{ display: 'flex', width: '100%', height: '100%', alignItems: 'center', justifyContent: 'center', background: c, color: onColour(c), fontSize: n * 0.42, fontWeight: 700 }}>{letters}</div>, { width: n, height: n, headers: { 'Cache-Control': 'public, max-age=3600' } })
}
