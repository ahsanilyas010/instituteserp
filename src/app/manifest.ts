import type { MetadataRoute } from 'next'
import { currentSchool } from '@/lib/auth'
export default async function manifest(): Promise<MetadataRoute.Manifest> {
  const s = await currentSchool(), name = s?.name ?? 'Institutify', colour = s?.colour ?? '#1f4e79'
  return { name, short_name: name.length > 12 ? name.split(/\s+/)[0] : name, start_url: '/', display: 'standalone', background_color: '#ffffff', theme_color: colour,
    icons: [192, 512].map((n) => ({ src: `/app-icon/${n}`, sizes: `${n}x${n}`, type: 'image/png', purpose: 'any' as const })) }
}
