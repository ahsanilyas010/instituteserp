'use client'
import { createContext, useActionState, useContext, useId, type ReactNode } from 'react'
import { useFormStatus } from 'react-dom'
import type { State } from '@/lib/act'
import { LinkBox } from './link-box'

const Typed = createContext<State>(null)
type Action = (prev: State, form: FormData) => Promise<State>

/** A form that keeps what was typed when something is wrong, and works before the page's script has loaded. */
export function Form({ action, children, className, id }: { action: Action; children: ReactNode; className?: string; id?: string }) {
  const [state, go] = useActionState(action, null)
  return (
    <Typed.Provider value={state}>
      <form action={go} className={className} id={id}>
        {children}
        <Said state={state} />
      </form>
      {state?.link && <LinkBox link={state.link} to={state.to ?? ''} phone={state.phone ?? null} />}
    </Typed.Provider>
  )
}
export function Said({ state }: { state: State }) {
  if (state?.error) return <p role="alert" className="mt-3 rounded-md border border-absent/40 bg-absent/5 px-3 py-2 text-absent">{state.error}.</p>
  if (state?.ok) return <p role="status" className="mt-3 text-present">{state.ok}.</p>
  return null
}
export function Submit({ children, quiet, small, danger, name, value }: { children: ReactNode; quiet?: boolean; small?: boolean; danger?: boolean; name?: string; value?: string }) {
  const { pending } = useFormStatus()
  return (
    <button type="submit" name={name} value={value} disabled={pending} className={`${quiet ? 'btn-quiet' : 'btn'} ${small ? 'btn-small' : ''} ${danger ? 'btn-danger' : ''}`}>
      {pending ? 'Saving…' : children}
    </button>
  )
}
type Common = { label: string; name: string; hint?: string; required?: boolean; defaultValue?: string | null; className?: string }
const Label = ({ label, id, hint, required, className, children }: Omit<Common, 'name'> & { id: string; children: ReactNode }) => (
  <div className={className}>
    <label htmlFor={id} className="mb-1 block font-semibold">{label}{!required && <span className="font-normal text-soft"> (optional)</span>}</label>
    {children}
    {hint && <p id={`${id}-hint`} className="mt-1 text-sm text-soft">{hint}</p>}
  </div>
)
export function Field({ type = 'text', autoComplete, inputMode, ...p }: Common & { type?: string; autoComplete?: string; inputMode?: 'tel' | 'email' | 'numeric' }) {
  const kept = useContext(Typed), id = useId()
  return (
    <Label {...p} id={id}>
      <input id={id} name={p.name} type={type} required={p.required} autoComplete={autoComplete ?? 'off'} inputMode={inputMode}
        aria-describedby={p.hint ? `${id}-hint` : undefined}
        defaultValue={kept?.values?.[p.name] ?? p.defaultValue ?? ''} className="input" />
    </Label>
  )
}
export function Choice({ options, empty, ...p }: Common & { options: { value: string; label: string; group?: string }[]; empty?: string }) {
  const kept = useContext(Typed), id = useId()
  const value = kept?.values?.[p.name] ?? p.defaultValue ?? ''
  const groups = [...new Set(options.map((o) => o.group ?? ''))]
  return (
    <Label {...p} id={id}>
      <select key={value} id={id} name={p.name} required={p.required} defaultValue={value} className="input" aria-describedby={p.hint ? `${id}-hint` : undefined}>
        {empty !== undefined && <option value="">{empty}</option>}
        {groups.map((g) => {
          const list = options.filter((o) => (o.group ?? '') === g).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)
          return g ? <optgroup key={g} label={g}>{list}</optgroup> : list
        })}
      </select>
    </Label>
  )
}
export function Area({ rows = 6, placeholder, ...p }: Common & { rows?: number; placeholder?: string }) {
  const kept = useContext(Typed), id = useId()
  return <Label {...p} id={id}><textarea id={id} name={p.name} rows={rows} required={p.required} placeholder={placeholder} aria-describedby={p.hint ? `${id}-hint` : undefined} defaultValue={kept?.values?.[p.name] ?? p.defaultValue ?? ''} className="input font-mono text-sm" /></Label>
}
export function Ticks({ label, name, options, className }: { label: string; name: string; options: { value: string; label: string }[]; className?: string }) {
  const kept = useContext(Typed), on = new Set((kept?.values?.[name] ?? '').split('\n'))
  return <fieldset className={className}><legend className="mb-1 font-semibold">{label}</legend><div className="flex flex-wrap gap-x-5">{options.map((o) => <label key={o.value} className="flex min-h-10 items-center gap-2"><input type="checkbox" name={name} value={o.value} defaultChecked={on.has(o.value)} className="size-5 accent-school" />{o.label}</label>)}</div></fieldset>
}
export const Reason = ({ hint = 'It is kept in the history.' }: { hint?: string }) => <Field label="Reason" name="reason" required hint={hint} />
