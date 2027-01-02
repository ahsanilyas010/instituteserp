// Reading a school's own student list, whatever its columns are called.
export const FIELDS = [
  { key: 'admission_no', label: 'Admission number', must: true, guess: /adm|reg|g\.?r\.?\b|roll|student\s*(no|id)|^id$/i },
  { key: 'name', label: 'Student’s name', must: true, guess: /^(student'?s?\s*)?(full\s*)?name$|student.*name|name.*student/i },
  { key: 'class', label: 'Class', must: true, guess: /class|grade/i },
  { key: 'section', label: 'Section', must: false, guess: /sec/i },
  { key: 'father', label: 'Father’s name', must: false, guess: /father.*name|^father$|s\/o|d\/o/i },
  { key: 'guardian', label: 'Guardian’s name', must: false, guess: /guardian(?!.*(phone|contact|mobile|no|relation))/i },
  { key: 'phone', label: 'Guardian’s phone', must: false, guess: /phone|mobile|contact|cell|whats/i },
  { key: 'relation', label: 'Relation', must: false, guess: /relation/i },
  { key: 'gender', label: 'Girl or boy', must: false, guess: /gender|^sex$/i },
  { key: 'born', label: 'Date of birth', must: false, guess: /birth|d\.?o\.?b/i },
  { key: 'admitted', label: 'Admission date', must: false, guess: /(adm|join).*date|date.*(adm|join)/i },
] as const
export type FieldKey = (typeof FIELDS)[number]['key']
export type Mapping = Partial<Record<FieldKey, string>>

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [[]]
  let cell = '', quoted = false
  const t = text.replace(/^\uFEFF/, ''), sep = (t.split('\n')[0].match(/;/g)?.length ?? 0) > (t.split('\n')[0].match(/,/g)?.length ?? 0) ? ';' : ','
  for (let i = 0; i < t.length; i++) {
    const ch = t[i]
    if (quoted) { if (ch === '"') { if (t[i + 1] === '"') { cell += '"'; i++ } else quoted = false } else cell += ch }
    else if (ch === '"' && cell === '') quoted = true
    else if (ch === sep) { rows.at(-1)!.push(cell); cell = '' }
    else if (ch === '\n') { rows.at(-1)!.push(cell.replace(/\r$/, '')); cell = ''; rows.push([]) }
    else cell += ch
  }
  rows.at(-1)!.push(cell.replace(/\r$/, ''))
  return rows
}
/** Cells as text. Excel dates become 2026-04-01. */
export const cell = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : v === null || v === undefined ? '' : String(v).trim().replace(/\s+/g, ' '))
/** The heading row is the first of the first ten rows with at least three filled cells. */
export function split(rows: string[][]): { headers: string[]; body: { n: number; cells: string[] }[] } | null {
  const at = rows.slice(0, 10).findIndex((r) => r.filter(Boolean).length >= 3)
  if (at < 0) return null
  const seen = new Map<string, number>()
  const headers = rows[at].map((h, i) => { const name = h || `Column ${i + 1}`, k = (seen.get(name) ?? 0) + 1; seen.set(name, k); return k > 1 ? `${name} (${k})` : name })
  return { headers, body: rows.slice(at + 1).map((cells, i) => ({ n: at + 2 + i, cells })).filter((r) => r.cells.some(Boolean)) }
}
export function guess(headers: string[], saved: Mapping | null): Mapping {
  const out: Mapping = {}, used = new Set<string>()
  // longer rules first: "Father's phone" must not be taken as the father's name
  const order: FieldKey[] = ['phone', 'born', 'admitted', 'gender', 'relation', 'father', 'guardian', 'section', 'class', 'admission_no', 'name']
  for (const key of order) {
    const h = saved?.[key] && headers.includes(saved[key]!) ? saved[key] : headers.find((x) => !used.has(x) && FIELDS.find((f) => f.key === key)!.guess.test(x))
    if (h) { out[key] = h; used.add(h) }
  }
  return out
}
/** "1/4/2026", "01-04-26", "1 Apr 2026" and 2026-04-01 all become 2026-04-01. What cannot be read is left as it is, so the check can show it. */
export function toDate(v: string, dayFirst: boolean): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v
  const iso = (y: number, m: number, d: number) => {
    const year = y < 100 ? (y > 40 ? 1900 : 2000) + y : y, x = new Date(Date.UTC(year, m - 1, d))
    return x.getUTCMonth() === m - 1 && x.getUTCDate() === d ? x.toISOString().slice(0, 10) : v
  }
  let m = v.match(/^(\d{1,2})[\/.\-\s](\d{1,2})[\/.\-\s](\d{2}|\d{4})$/)
  if (m) return dayFirst ? iso(+m[3], +m[2], +m[1]) : iso(+m[3], +m[1], +m[2])
  m = v.match(/^(\d{1,2})[\s\-\/.]([A-Za-z]{3})[a-z]*[\s\-\/.,]+(\d{2}|\d{4})$/)
  if (m) { const i = 'janfebmaraprmayjunjulaugsepoctnovdec'.indexOf(m[2].toLowerCase()); if (i >= 0 && i % 3 === 0) return iso(+m[3], i / 3 + 1, +m[1]) }
  return v
}
export const toGender = (v: string) => (/^(m|male|boy|b)$/i.test(v) ? 'male' : /^(f|female|girl|g)$/i.test(v) ? 'female' : v)
/** "5-A", "5 A", "Class 5 (A)" and "5A" -> class and section. */
export function splitClass(v: string): [string, string] {
  const m = v.match(/^(.+?)[\s\-\/_]*\(?\s*([A-Za-z]|[A-Z][a-z]{3,})\)?$/)
  return m && /\d$|\s|[-(/_]/.test(v.slice(0, v.length - m[2].length).replace(/\($/, '(')) ? [m[1].replace(/[\s\-\/_(]+$/, ''), m[2]] : [v, '']
}
export type Row = { n: number } & Record<FieldKey, string>
export function toRows(headers: string[], body: { n: number; cells: string[] }[], map: Mapping, opt: { dayFirst: boolean; admitted: string }): Row[] {
  const at = Object.fromEntries(FIELDS.map((f) => [f.key, map[f.key] ? headers.indexOf(map[f.key]!) : -1])) as Record<FieldKey, number>
  return body.map(({ n, cells }) => {
    const g = (k: FieldKey) => (at[k] >= 0 ? cells[at[k]] ?? '' : '')
    const [cls, sec] = map.section ? [g('class'), g('section')] : splitClass(g('class'))
    return { n, admission_no: g('admission_no'), name: g('name'), class: cls, section: sec, father: g('father'), guardian: g('guardian'), phone: g('phone'), relation: g('relation'),
      gender: toGender(g('gender')), born: toDate(g('born'), opt.dayFirst), admitted: toDate(g('admitted'), opt.dayFirst) || opt.admitted }
  })
}
/** A cell that starts with = + - @ would run as a formula when the file is opened. */
export const safeCell = (v: unknown) => { const s = v === null || v === undefined ? '' : String(v); return /^[=+\-@\t\r]/.test(s) && !/^\+\d+$/.test(s) ? `'${s}` : s }
