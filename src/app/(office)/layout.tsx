import { redirect } from 'next/navigation'
import { ctx, isTeacherOnly } from '@/lib/auth'
import { Nav, type Item } from '@/components/nav'
import { signOut } from '../sign-in/actions'

export default async function Office({ children }: { children: React.ReactNode }) {
  const c = await ctx()
  if (isTeacherOnly(c)) redirect('/teach')
  const items = ([
    ['/today', 'Today', true],
    ['/students', 'Students', c.can('students.read')],
    ['/attendance', 'Attendance', c.can('attendance.read')],
    ['/lists', 'Class lists', c.can('students.read')],
    ['/fees', 'Fees', c.can('money.read')],
    ['/cash', 'Cash', c.can('money.read')],
    ['/expenses', 'Expenses', c.can('money.read')],
    ['/approvals', 'Approvals', c.can('money.read')],
    ['/month', 'Month report', c.can('money.read')],
    ['/classes', 'Classes', c.can('classes.manage')],
    ['/staff', 'Staff', c.can('staff.read')],
    ['/rules', 'Roles and rules', c.can('roles.manage') || c.can('settings.manage')],
    ['/school', 'School details', c.can('settings.manage') || c.can('structure.manage')],
    ['/history', 'History', c.can('audit.read')],
    ['/teach', 'My own classes', !!c.rights.get('attendance.take')?.own_classes],
  ] as [string, string, boolean][]).filter((i) => i[2]).map(([href, label]) => ({ href, label }) satisfies Item)
  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[15rem_minmax(0,1fr)]">
      <Nav school={c.school.name} me={c.me.full_name} items={items} signOut={signOut} />
      <div className="min-w-0">
        {c.school.status === 'read_only' && <p className="bg-ink px-4 py-2 text-center text-sm text-white">This school’s account is read only. You can read and download everything. Nothing new can be saved.</p>}
        {c.school.status === 'past_due' && c.can('settings.manage') && <p className="bg-ink px-4 py-2 text-center text-sm text-white">An invoice for Institutify is waiting. Everything still works.</p>}
        <main className="mx-auto max-w-6xl px-4 py-6 lg:px-10 lg:py-9">{children}</main>
      </div>
    </div>
  )
}
