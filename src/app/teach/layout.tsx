import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { ctx } from '@/lib/auth'
import { Sender } from '@/components/offline'
import { signOut } from '../sign-in/actions'

export const metadata: Metadata = { title: 'My classes' }
export default async function TeachLayout({ children }: { children: React.ReactNode }) {
  const c = await ctx()
  if (!c.rights.has('attendance.take')) redirect('/')
  const mine = await c.q((tx) => tx<{ id: string }[]>`select institutify_core.own_section_ids('attendance.take') as id`)
  return (
    <div className="mx-auto flex min-h-dvh max-w-2xl flex-col bg-sheet">
      <header className="flex items-center justify-between gap-3 bg-school px-4 py-3 text-on-school">
        <a href="/teach" className="min-w-0"><span className="block truncate font-bold">{c.school.name}</span><span className="block truncate text-sm opacity-85">{c.me.full_name}</span></a>
        <div className="flex shrink-0 items-center gap-4 text-sm whitespace-nowrap">
          {c.can('students.read') && <a href="/today" className="underline underline-offset-4">Office</a>}
          <a href="/account" className="underline underline-offset-4">Password</a>
          <form action={signOut} className="shrink-0"><button className="min-h-11 underline underline-offset-4">Sign out</button></form>
        </div>
      </header>
      <Sender user={c.me.user_id} today={c.today} keep={mine.map((m) => `/teach/${m.id}`)} />
      <main className="flex-1">{children}</main>
    </div>
  )
}
