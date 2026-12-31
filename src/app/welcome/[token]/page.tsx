import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { currentSchool } from '@/lib/auth'
import { db } from '@/lib/db'
import { hashToken } from '@/lib/password'
import { Field, Form, Submit } from '@/components/form'
import { Front } from '@/components/front'
import { choosePassword } from './actions'

export const metadata: Metadata = { title: 'Choose a password', referrer: 'no-referrer' }
export default async function Welcome({ params }: PageProps<'/welcome/[token]'>) {
  const school = await currentSchool()
  if (!school) redirect('/')
  const { token } = await params
  const [who] = await db()<{ full_name: string; sign_in_as: string; first_time: boolean }[]>`select * from institutify_core.read_link(${school.id}, ${hashToken(token)})`
  return (
    <Front school={school}>
      {who ? (
        <>
          <h1>{who.first_time ? `Welcome, ${who.full_name}` : 'Choose a new password'}</h1>
          <p className="mt-2 text-soft">From now on you sign in with <strong className="text-ink">{who.sign_in_as}</strong> and the password you choose here.</p>
          <Form action={choosePassword.bind(null, token)} className="mt-6 grid gap-4">
            <Field label="New password" name="password" type="password" required autoComplete="new-password" hint="At least 8 characters. Three unrelated words are easy to remember." />
            <Field label="The same password again" name="again" type="password" required autoComplete="new-password" />
            <Submit>Save and sign in</Submit>
          </Form>
        </>
      ) : (
        <>
          <h1>This link no longer works</h1>
          <p className="mt-2 text-soft">Each link works once and ends after 7 days. If you already chose a password, <a className="link" href="/sign-in">sign in</a>. If not, ask the school office for a new link.</p>
        </>
      )}
    </Front>
  )
}
