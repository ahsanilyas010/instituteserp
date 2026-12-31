import type { Metadata } from 'next'
import { ctx } from '@/lib/auth'
import { Back } from '@/components/ui'
import { Field, Form, Submit } from '@/components/form'
import { changePassword } from './actions'

export const metadata: Metadata = { title: 'Your password' }
export default async function Account() {
  const c = await ctx()
  return (
    <main className="mx-auto max-w-md px-6 py-10"><Back href="/">{c.school.name}</Back><h1>Change your password</h1><p className="mt-2 text-soft">{c.me.full_name}, you stay signed in here and are signed out on your other devices.</p>
      <Form action={changePassword} className="mt-6 grid gap-4"><Field label="Present password" name="old_password" type="password" required autoComplete="current-password" /><Field label="New password" name="password" type="password" required autoComplete="new-password" hint="At least 8 characters. Three unrelated words are easy to remember." /><Field label="The same password again" name="again_password" type="password" required autoComplete="new-password" /><Submit>Change password</Submit></Form></main>
  )
}
