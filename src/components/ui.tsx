import type { ReactNode } from 'react'
import Link from 'next/link'
import { STATUS, type Status } from '@/lib/format'

export const Page = ({ title, lead, actions, children }: { title: string; lead?: ReactNode; actions?: ReactNode; children: ReactNode }) => (
  <>
    <header className="mb-6 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
      <div>
        <h1>{title}</h1>
        {lead && <p className="mt-1 max-w-[65ch] text-soft">{lead}</p>}
      </div>
      {actions && <div className="no-print flex flex-wrap gap-2">{actions}</div>}
    </header>
    <div className="grid grid-cols-1 gap-6">{children}</div>
  </>
)
export const Sheet = ({ title, note, aside, children, flush }: { title?: string; note?: ReactNode; aside?: ReactNode; children: ReactNode; flush?: boolean }) => (
  <section className="sheet min-w-0">
    {title && (
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-rule px-4 py-3">
        <h2>{title}</h2>{aside}
        {note && <p className="basis-full text-sm text-soft">{note}</p>}
      </div>
    )}
    <div className={flush ? 'overflow-x-auto' : 'p-4'}>{children}</div>
  </section>
)
const bg: Record<Status, string> = { present: 'bg-present', absent: 'bg-absent', late: 'bg-late', leave: 'bg-leave' }
export const Mark = ({ status }: { status: Status }) => <span className={`mark ${bg[status]}`} title={STATUS[status][1]}>{STATUS[status][0]}<span className="sr-only"> {STATUS[status][1]}</span></span>
export const Empty = ({ children, action }: { children: ReactNode; action?: ReactNode }) => (
  <div className="px-4 py-10 text-center text-soft"><p className="mx-auto max-w-[52ch]">{children}</p>{action && <div className="mt-4">{action}</div>}</div>
)
/** Rarely used forms stay folded. Works without a script. */
export const More = ({ label, children, open }: { label: string; children: ReactNode; open?: boolean }) => (
  <details open={open} className="group border-t border-rule first:border-t-0">
    <summary className="flex min-h-12 items-center px-4 font-semibold marker:content-none hover:bg-ground"><span aria-hidden className="mr-2 inline-block w-4 text-soft group-open:rotate-90">›</span>{label}</summary>
    <div className="px-4 pt-1 pb-5">{children}</div>
  </details>
)
export const Back = ({ href, children }: { href: string; children: ReactNode }) => <Link href={href} className="link no-print mb-3 inline-block text-sm">{children}</Link>
export const Tag = ({ children, tone = 'soft' }: { children: ReactNode; tone?: 'soft' | 'warn' | 'good' }) => (
  <span className={`inline-block rounded border px-1.5 text-sm ${tone === 'warn' ? 'border-late/50 text-late' : tone === 'good' ? 'border-present/50 text-present' : 'border-rule text-soft'}`}>{children}</span>
)
