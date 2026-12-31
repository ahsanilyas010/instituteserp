'use client'
export default function Broken({ reset }: { reset: () => void }) {
  return (
    <main className="mx-auto max-w-xl px-6 py-20">
      <h1>This page did not load</h1>
      <p className="mt-3 text-soft">Nothing you saved is lost. Check your connection and try again.</p>
      <button className="btn mt-6" onClick={reset}>Try again</button>
    </main>
  )
}
