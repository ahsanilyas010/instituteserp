/** cedar.institutify.example -> "cedar". Anything else -> null. No tool or page may guess a school another way. */
export function slugFromHost(host: string | null, env: Record<string, string | undefined> = process.env): string | null {
  if (!host) return null
  const h = host.toLowerCase()
  if (env.PREVIEW_HOST && h === env.PREVIEW_HOST.toLowerCase()) return env.PREVIEW_SCHOOL || null
  const root = '.' + (env.ROOT_DOMAIN ?? '').toLowerCase()
  if (root === '.' || !h.endsWith(root)) return null
  const slug = h.slice(0, -root.length)
  return /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/.test(slug) ? slug : null
}
