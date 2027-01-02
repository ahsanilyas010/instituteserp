import type { Metadata } from 'next'
import { need } from '@/lib/auth'
import { Empty, Page, Sheet } from '@/components/ui'
import { PrintButton } from '@/components/print'
import { count, isUuid } from '@/lib/format'
import { sectionOptions } from '@/lib/options'

export const metadata: Metadata = { title: 'Class lists' }
export default async function Lists({ searchParams }: PageProps<'/lists'>) {
  const c = await need('students.read'), sp = await searchParams, phones = c.can('contacts.read')
  const d = await c.q(async (tx) => {
    const sections = await sectionOptions(tx, 'students.read'), pick = isUuid(sp.section) ? sp.section : sections[0]?.value
    return { sections, pick, kids: pick ? await tx`select s.id, s.full_name, s.admission_no, s.father_name,
      (select jsonb_agg(jsonb_build_object('name', g.full_name, 'phone', g.phone, 'relation', sg.relation) order by g.full_name) from institutify.student_guardians sg join institutify.guardians g on g.id = sg.guardian_id where sg.student_id = s.id) as guardians
      from institutify.enrollments e join institutify.students s on s.id = e.student_id where e.section_id = ${pick} and e.ends_on is null order by s.full_name` : [] }
  })
  const now = d.sections.find((s) => s.value === d.pick)
  return (
    <Page title={now ? `${now.label} class list` : 'Class lists'} lead={now?.group}
      actions={now && <><PrintButton /><a className="btn-quiet" href={`/api/files/${phones ? 'contacts' : 'class'}?section=${d.pick}`} download>Download this class</a>{phones && <a className="btn-quiet" href="/api/files/contacts" download>Download all contacts</a>}</>}>
      {!now ? <Sheet flush><Empty>There are no sections yet. They are added under Classes, or by the student import.</Empty></Sheet> : <>
        <form className="no-print flex max-w-md items-end gap-3"><div className="flex-1"><label htmlFor="section" className="mb-1 block font-semibold">Class</label><select id="section" name="section" defaultValue={d.pick} className="input">{d.sections.map((s) => <option key={s.value} value={s.value}>{s.label}, {s.group}</option>)}</select></div><button className="btn-quiet">Show</button></form>
        <Sheet title={count(d.kids.length, 'student')} flush>{d.kids.length === 0 ? <Empty>Nobody is in this section now.</Empty> :
          <table className="register"><thead><tr><th></th><th>Student</th><th>Admission no.</th><th>Father</th>{phones && <><th>Guardian</th><th>Phone</th></>}</tr></thead>
            <tbody>{d.kids.map((k, i) => { const g = (k.guardians ?? []) as { name: string; phone: string; relation: string }[]; return <tr key={k.id}><td className="text-soft">{i + 1}</td><td>{k.full_name}</td><td>{k.admission_no}</td><td>{k.father_name}</td>{phones && <><td>{g.map((x) => <span key={x.phone} className="block">{x.name} <span className="text-soft">{x.relation}</span></span>)}</td><td className="whitespace-nowrap">{g.map((x) => <a key={x.phone} className="link block" href={`tel:${x.phone}`}>{x.phone}</a>)}</td></>}</tr> })}</tbody></table>}</Sheet></>}
    </Page>
  )
}
