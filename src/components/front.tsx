import type { ReactNode } from 'react'
import type { School } from '@/lib/auth'

/** The page a person sees before signing in: the school's name first, in the school's colour. */
export const Front = ({ school, children }: { school: School; children: ReactNode }) => (
  <div className="flex min-h-dvh flex-col sm:flex-row">
    <div className="flex flex-col justify-end bg-school px-6 py-8 text-on-school sm:w-2/5 sm:px-10 sm:py-14">
      <p className="text-3xl leading-tight font-bold text-balance sm:text-4xl">{school.name}</p>
    </div>
    <main className="flex-1 bg-sheet px-6 py-10 sm:px-14 sm:py-20"><div className="max-w-sm">{children}</div></main>
  </div>
)
