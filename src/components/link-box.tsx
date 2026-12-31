'use client'
import { useState } from 'react'

/** A one-time sign-in link. It is shown once, because only its hash is kept. */
export function LinkBox({ link, to, phone }: { link: string; to: string; phone: string | null }) {
  const [copied, setCopied] = useState(false)
  const words = `Your sign-in link: ${link}\nIt works once and ends after 7 days. Do not forward it.`
  return (
    <div role="status" className="mt-4 rounded-md border-2 border-school bg-sheet p-4">
      <p className="font-bold">Send this link to {to}</p>
      <p className="mt-1 text-sm text-soft">It works once and ends after 7 days. It is shown only now. If it is lost, make a new one.</p>
      <input readOnly value={link} aria-label="Sign-in link" onFocus={(e) => e.currentTarget.select()} className="input mt-3 font-mono text-sm" />
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className="btn btn-small" onClick={async () => { await navigator.clipboard.writeText(link); setCopied(true) }}>{copied ? 'Copied' : 'Copy link'}</button>
        {phone && <a className="btn-quiet btn-small" target="_blank" rel="noreferrer" href={`https://wa.me/${phone.replace('+', '')}?text=${encodeURIComponent(words)}`}>Open in WhatsApp</a>}
      </div>
    </div>
  )
}
