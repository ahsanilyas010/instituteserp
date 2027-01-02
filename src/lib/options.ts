import type { Sql } from './db'
export const GENDER = [{ value: 'female', label: 'Girl' }, { value: 'male', label: 'Boy' }]
export const RELATION = ['Father', 'Mother', 'Guardian', 'Brother', 'Sister', 'Uncle', 'Aunt', 'Grandparent'].map((r) => ({ value: r.toLowerCase(), label: r }))
/** Sections where the person holds a right, grouped by campus. */
export const sectionOptions = async (tx: Sql, permission: string) =>
  (await tx<{ value: string; label: string; group: string }[]>`select x.id as value, k.name || ' ' || x.name as label, b.name || ', ' || p.name || ', ' || x.academic_year as "group"
    from institutify.sections x join institutify.classes k on k.id = x.class_id join institutify.campuses p on p.id = x.campus_id join institutify.branches b on b.id = x.branch_id
    where p.id in (select institutify_core.campus_ids(${permission})) order by x.academic_year desc, b.name, p.name, k.sort_order, k.name, x.name`).map((r) => ({ ...r }))
export const campusOptions = async (tx: Sql, permission: string) =>
  (await tx<{ value: string; label: string }[]>`select p.id as value, b.name || ', ' || p.name as label from institutify.campuses p join institutify.branches b on b.id = p.branch_id
    where p.id in (select institutify_core.campus_ids(${permission})) order by b.name, p.name`).map((r) => ({ ...r }))
export const setting = async <T,>(tx: Sql, school: string, key: string, on: string) => (await tx<{ v: T | null }[]>`select institutify_core.setting(${school}, null, ${key}, ${on}) as v`)[0].v
