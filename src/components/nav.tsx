'use client'
import Link from 'next/link'
import { usePathname } from 'next/navigation'

export type Item = { href: string; label: string }
export function Nav({ school, me, items, signOut }: { school: string; me: string; items: Item[]; signOut: () => Promise<void> }) {
  const path = usePathname()
  const links = (
    <ul className="grid gap-0.5">
      {items.map((i) => {
        const here = path === i.href || path.startsWith(i.href + '/')
        return <li key={i.href}><Link href={i.href} aria-current={here ? 'page' : undefined} className={`flex min-h-10 items-center rounded-md px-3 no-underline ${here ? 'bg-sheet font-bold text-ink' : 'hover:bg-white/15'}`}>{i.label}</Link></li>
      })}
    </ul>
  )
  const foot = (
    <div className="text-sm"><p className="truncate font-semibold">{me}</p>
      <div className="mt-1 flex gap-4"><Link href="/account" className="underline underline-offset-4">Password</Link><form action={signOut}><button className="underline underline-offset-4">Sign out</button></form></div></div>
  )
  return (
    <header className="no-print bg-school text-on-school">
      <details key={path} className="lg:hidden">
        <summary className="flex min-h-14 items-center justify-between gap-4 px-4 marker:content-none"><span className="truncate font-bold">{school}</span><span className="underline underline-offset-4">Menu</span></summary>
        <nav aria-label="Main" className="px-3 pb-4">{links}<div className="mt-4 px-3">{foot}</div></nav>
      </details>
      <div className="sticky top-0 hidden h-dvh flex-col justify-between overflow-y-auto px-3 py-6 lg:flex">
        <div><p className="mb-6 px-3 text-lg leading-snug font-bold text-balance">{school}</p><nav aria-label="Main">{links}</nav></div>
        <div className="px-3 pt-6">{foot}</div>
      </div>
    </header>
  )
}
