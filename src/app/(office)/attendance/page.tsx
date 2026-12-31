import type { Metadata } from 'next'
import Link from 'next/link'
import { need } from '@/lib/auth'
import { Empty, Page, Sheet, Tag } from '@/components/ui'
import { addDays, day, isDate, time, weekday } from '@/lib/format'

export const metadata: Metadata = { title: 'Attendance' }
type Line = { section_id: string; branch: string; campus: string; class: string; section: string; class_teacher: string | null; students: number; school_day: boolean; session_id: string | null; submitted_at: Date | null; submitted_by: string | null; present: number; absent: number; late: number; on_leave: number }
export default async function Attendance({ searchParams }: PageProps<'/attendance'>) {
  const c = await need('attendance.read'), d = (await searchParams).d, date = isDate(d) && d <= c.today ? d : c.today
  const lines = await c.q((tx) => tx<Line[]>`select section_id, branch, campus, class, section, class_teacher, students::int, school_day, session_id, submitted_at, submitted_by, present::int, absent::int, late::int, on_leave::int from institutify.attendance_day(${c.school.id}, ${date})`)
  const places = [...new Set(lines.map((l) => `${l.branch}, ${l.campus}`))]
  return (
    <Page title="Attendance" lead={`${weekday(date)}, ${day(date)}`}
      actions={<><Link className="btn-quiet" href={`/attendance?d=${addDays(date, -1)}`}>Day before</Link>{date < c.today && <Link className="btn-quiet" href={`/attendance?d=${addDays(date, 1)}`}>Day after</Link>}
        <form className="flex gap-2"><input type="date" name="d" defaultValue={date} max={c.today} aria-label="Another day" className="input w-auto" /><button className="btn-quiet">Go</button></form></>}>
      {lines.length === 0 && <Sheet flush><Empty>No class had students on this day.</Empty></Sheet>}
      {places.map((p) => {
        const rows = lines.filter((l) => `${l.branch}, ${l.campus}` === p)
        return (
          <Sheet key={p} title={p} flush>
            <table className="register"><thead><tr><th>Class</th><th>Class teacher</th><th className="text-right">Students</th><th className="text-right">Present</th><th className="text-right">Absent</th><th className="text-right">Late</th><th className="text-right">Leave</th><th>Sent</th></tr></thead>
              <tbody>{rows.map((l) => (
                <tr key={l.section_id}><td className="whitespace-nowrap"><Link className="link" href={`/attendance/${l.section_id}?d=${date}`}>{l.class} {l.section}</Link></td><td>{l.class_teacher ?? <Tag tone="warn">None</Tag>}</td><td className="text-right">{l.students}</td>
                  {l.session_id ? <>{[l.present, l.absent, l.late, l.on_leave].map((n, i) => <td key={i} className={`text-right ${i === 1 && n ? 'font-bold text-absent' : ''}`}>{n}</td>)}<td className="text-sm text-soft">{l.submitted_by}, {time(l.submitted_at!, c.school.timezone)}</td></>
                    : <><td colSpan={4} /><td>{l.school_day ? <Tag tone="warn">Not sent</Tag> : <span className="text-sm text-soft">Day off</span>}</td></>}
                </tr>))}</tbody></table>
          </Sheet>)
      })}
    </Page>
  )
}
