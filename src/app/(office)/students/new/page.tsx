import type { Metadata } from 'next'
import Link from 'next/link'
import { need } from '@/lib/auth'
import { Back, Empty, Page, Sheet } from '@/components/ui'
import { Choice, Field, Form, Submit } from '@/components/form'
import { GENDER, RELATION, sectionOptions } from '@/lib/options'
import { admit } from '../actions'

export const metadata: Metadata = { title: 'Admit a student' }
export default async function New() {
  const c = await need('students.manage')
  const sections = await c.q((tx) => sectionOptions(tx, 'students.manage'))
  return (
    <><Back href="/students">Students</Back>
      <Page title="Admit a student">
        <Sheet>{sections.length === 0 ? <Empty action={<Link className="btn" href="/classes">Add classes</Link>}>There is no section to put a student in yet.</Empty> : (
          <Form action={admit} className="grid max-w-3xl gap-5 sm:grid-cols-2">
            <Field label="Student’s full name" name="name" required className="sm:col-span-2" />
            <Field label="Admission number" name="no" required />
            <Choice label="Class" name="section" required empty="Choose a class" options={sections} />
            <Field label="Admission date" name="admitted" type="date" required defaultValue={c.today} />
            <Field label="Date of birth" name="born" type="date" />
            <Choice label="Girl or boy" name="gender" empty="Not given" options={GENDER} />
            <Field label="Father’s name" name="father" />
            <Field label="Guardian’s phone" name="phone" type="tel" inputMode="tel" hint="Parents will sign in with this number later, so check every digit." />
            <Field label="Guardian’s name" name="guardian" hint="Leave empty if it is the father." />
            <Choice label="Relation" name="relation" defaultValue="father" options={RELATION} required />
            <div className="sm:col-span-2"><Submit>Admit</Submit></div>
          </Form>)}
        </Sheet>
      </Page></>
  )
}
