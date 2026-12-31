/** 2026-12-29 -> 29 Dec 2026. Dates are plain text, so no time zone can move them. */
const M = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const D = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
export const day = (d: string | null | undefined) => (d ? `${+d.slice(8, 10)} ${M[+d.slice(5, 7) - 1]} ${d.slice(0, 4)}` : '')
export const weekday = (d: string) => D[new Date(d + 'T00:00:00Z').getUTCDay()]
export const addDays = (d: string, n: number) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10) }
export const time = (t: Date | string, zone: string) => new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: 'numeric', minute: '2-digit' }).format(new Date(t))
export const stamp = (t: Date | string, zone: string) => {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(t))
  return `${day(p)}, ${time(t, zone)}`
}
export const isDate = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s))
export const isUuid = (s: unknown): s is string => typeof s === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(s)
export const count = (n: number, one: string, many = one + 's') => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`
/** Black or white, whichever can be read on the school's colour. */
export function onColour(hex: string) {
  const l = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2] > 0.179 ? '#111827' : '#ffffff'
}
export const STATUS = { present: ['P', 'Present'], absent: ['A', 'Absent'], late: ['L', 'Late'], leave: ['V', 'On leave'] } as const
export type Status = keyof typeof STATUS
/** Rupees without empty decimals. */
export const rs = (v: string | number | null | undefined) => { const n = Number(v ?? 0), t = Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 }); return `${n < 0 ? '−' : ''}Rs ${t}` }
const LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
/** 2026-12-01 -> December 2026 */
export const month = (d: string) => `${LONG[+d.slice(5, 7) - 1]} ${d.slice(0, 4)}`
export const monthOf = (d: string) => d.slice(0, 8) + '01'
export const addMonths = (d: string, n: number) => { const x = new Date(monthOf(d) + 'T00:00:00Z'); x.setUTCMonth(x.getUTCMonth() + n); return x.toISOString().slice(0, 10) }
export const monthEnd = (d: string) => addDays(addMonths(d, 1), -1)
export const monthChoices = (today: string, from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => addMonths(today, from + i)).map((value) => ({ value, label: month(value) }))
