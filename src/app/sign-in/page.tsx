import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { currentMe, currentSchool } from '@/lib/auth'
import { Field, Form, Submit } from '@/components/form'
import { Front } from '@/components/front'
import { ForgetPhone } from '@/components/offline'
import { signIn } from './actions'

export const metadata: Metadata = { title: 'Sign in' }
export default async function SignIn({ searchParams }: PageProps<'/sign-in'>) {
  const school = await currentSchool()
  if (!school) redirect('/')
  if (await currentMe()) redirect('/')
  return (
    <Front school={school}>
      <h1>Sign in</h1>
      <Form action={signIn} className="mt-6 grid gap-4">
        <Field label="Email or phone number" name="who" required autoComplete="username" />
        <Field label="Password" name="password" type="password" required autoComplete="current-password" />
        <Submit>Sign in</Submit>
      </Form>
      <p className="mt-6 text-soft">New here, or forgot your password? The school office can send you a sign-in link.{school.phone && <> Call <a className="link whitespace-nowrap" href={`tel:${school.phone}`}>{school.phone}</a>.</>}</p>
      {(await searchParams).bye && <ForgetPhone />}
    </Front>
  )
}
