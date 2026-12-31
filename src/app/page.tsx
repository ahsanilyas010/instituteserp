import { redirect } from 'next/navigation'
import { ctx, currentMe, currentSchool, isTeacherOnly } from '@/lib/auth'
import { findSchool } from './find-school'

export default async function Home({ searchParams }: PageProps<'/'>) {
  if (await currentSchool()) {
    if (!(await currentMe())) redirect('/sign-in')
    redirect(isTeacherOnly(await ctx()) ? '/teach' : '/today')
  }
  const miss = (await searchParams).miss
  return (
    <main className="mx-auto max-w-xl px-6 py-20">
      <p className="text-lg font-bold">Institutify</p>
      <h1 className="mt-6">Open your school</h1>
      <p className="mt-2 text-soft">Every school has its own address. Type the short name that your school gave you.</p>
      <form action={findSchool} className="mt-6 flex gap-2">
        <input name="slug" required aria-label="Your school’s short name" autoCapitalize="none" autoCorrect="off" className="input" placeholder="your-school" />
        <button className="btn">Open</button>
      </form>
      {miss && <p role="alert" className="mt-3 text-absent">No school uses that name. Check the spelling with the office.</p>}
    </main>
  )
}
