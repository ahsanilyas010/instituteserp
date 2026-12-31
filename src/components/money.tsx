import type { ReactNode } from 'react'
import Link from 'next/link'
import type { Branch } from '@/lib/money'
import { rs } from '@/lib/format'

/** Shown only when the person can see more than one branch. */
export const Branches = ({ list, now, path }: { list: Branch[]; now: string; path: string }) => list.length < 2 ? null : (
  <nav aria-label="Branch" className="no-print flex flex-wrap gap-2">{list.map((b) => <Link key={b.id} href={`${path}${path.includes('?') ? '&' : '?'}branch=${b.id}`} aria-current={b.id === now ? 'page' : undefined} className={`btn-small ${b.id === now ? 'btn' : 'btn-quiet'}`}>{b.name}</Link>)}</nav>
)
const TABS = [['/fees', 'Students'], ['/fees/challans', 'Challans'], ['/fees/payments', 'Payments'], ['/fees/setup', 'Set up']]
export const FeeTabs = ({ now, branch, setup }: { now: string; branch: string; setup: boolean }) => (
  <nav aria-label="Fees" className="no-print -mt-2 flex gap-6 overflow-x-auto border-b border-rule">{TABS.filter((t) => setup || t[0] !== '/fees/setup').map(([href, label]) => (
    <Link key={href} href={`${href}?branch=${branch}`} aria-current={href === now ? 'page' : undefined} className={`flex min-h-11 shrink-0 items-center border-b-3 font-semibold no-underline ${href === now ? 'border-school' : 'border-transparent text-soft hover:text-ink'}`}>{label}</Link>))}</nav>
)
export const Figures = ({ items }: { items: [string, ReactNode, ReactNode?][] }) => (
  <dl className="grid grid-cols-2 lg:grid-cols-4">{items.map(([k, v, n], i) => <div key={k} className={`border-rule px-4 py-4 ${i ? 'lg:border-l' : ''}`}><dt className="text-sm text-soft">{k}</dt><dd className="text-2xl font-bold tabular-nums">{v}{n && <span className="block text-sm font-normal text-soft">{n}</span>}</dd></div>)}</dl>
)
export const Due = ({ v }: { v: string | number }) => { const n = Number(v); return n < 0 ? <span className="text-present">{rs(-n)} ahead</span> : n > 0 ? <span>{rs(n)}</span> : <span className="text-soft">Nothing</span> }
export const NoBranch = () => <p className="text-soft">Your role is limited to one campus. Fees and cash are kept per branch, so ask the owner for a role in the whole branch.</p>
