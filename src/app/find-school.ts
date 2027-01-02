'use server'
import { redirect } from 'next/navigation'
import { db } from '@/lib/db'

export async function findSchool(form: FormData) {
  const slug = String(form.get('slug') ?? '').trim().toLowerCase()
  const [s] = await db()`select slug, status from institutify_core.school_by_slug(${slug})`
  if (!s || s.status === 'closed') redirect('/?miss=1')
  const root = process.env.ROOT_DOMAIN!
  redirect(`${/(^|\.)localhost(:\d+)?$/.test(root) ? 'http' : 'https'}://${s.slug}.${root}/sign-in`)
}
