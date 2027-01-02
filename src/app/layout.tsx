import type { Metadata, Viewport } from 'next'
import type { CSSProperties } from 'react'
import './globals.css'
import { currentSchool } from '@/lib/auth'
import { onColour } from '@/lib/format'

export async function generateMetadata(): Promise<Metadata> {
  const s = await currentSchool()
  const name = s?.name ?? 'Institutify'
  return { title: { default: name, template: `%s · ${name}` }, robots: s ? { index: false, follow: false } : undefined, appleWebApp: { capable: true, title: name } }
}
export async function generateViewport(): Promise<Viewport> {
  return { width: 'device-width', initialScale: 1, themeColor: (await currentSchool())?.colour ?? '#1f4e79' }
}
export default async function Root({ children }: { children: React.ReactNode }) {
  const colour = (await currentSchool())?.colour ?? '#1f4e79'
  return (
    <html lang="en" style={{ '--school': colour, '--on-school': onColour(colour) } as CSSProperties}>
      <body>{children}</body>
    </html>
  )
}
