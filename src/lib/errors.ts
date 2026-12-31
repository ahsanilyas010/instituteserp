/** Turns a database error into words for the person at the screen. Unknown errors stay in the log. */
const byConstraint: [RegExp, string][] = [
  [/logins_school_id_email/, 'Someone in this school already signs in with that email'],
  [/logins_school_id_phone/, 'Someone in this school already signs in with that phone number'],
  [/logins_email_check/, 'That email address is not complete'],
  [/students_school_id_admission_no/, 'That admission number is already used'],
  [/one_class_name/, 'There is already a class with that name'],
  [/one_section_name/, 'That section already exists for this class and year'],
  [/branches_school_id_name/, 'There is already a branch with that name'],
  [/campuses_branch_id_name/, 'There is already a campus with that name in this branch'],
  [/guardians_school_id_phone/, 'That phone number is already saved for another guardian'],
  [/one_row_per_subject/, 'This teacher already has that subject in this section'],
  [/holidays_check|holidays_to_date/, 'The last day must be on or after the first day, and at most 120 days later'],
  [/enrollments_.*excl/, 'The student is already in a class on that day'],
  [/one_use_per_bank_reference/, 'That bank reference is already used for another payment to this account'],
  [/one_open_reversal/, 'Someone has already asked to take this receipt back'],
  [/fee_heads_school_id_name/, 'There is already a fee with that name'],
  [/ledger_accounts_branch_id_name/, 'There is already an account with that name'],
  [/cash_day_closings_check$/, 'The count is different from the books. Count again, or write the reason'],
  [/cash_handovers_check1/, 'Someone else has to confirm this'],
  [/student_fee_adjustments_check$/, 'A percentage goes up to 100, and only for a discount or a scholarship'],
  [/student_fee_adjustments_.*excl/, 'This student already has a fixed fee in those months'],
  [/request_key_key/, 'This form was already used. Open the page again'],
  [/amount_check|counted_check|above_check|value_check/, 'The amount must be more than zero'],
  [/approval_rules_branch_id_action_above/, 'Each step needs a different amount'],
  [/_reason_check/, 'Write a reason of at least 5 letters'],
  [/_name_check|full_name_check|admission_no_check/, 'Fill in the name'],
]
export function friendly(e: unknown): string {
  const x = e as { code?: string; message?: string; constraint_name?: string }
  const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
  if (x.code === '42501') return /^not allowed|permission denied/.test(x.message ?? '') ? 'You do not have the right to do this. Ask the school’s owner' : cap(x.message!)
  if (x.code === 'P0001') {
    const m = x.message ?? ''
    if (/this school account is/.test(m)) return 'This school’s account is read only for now. Nothing new can be saved'
    if (/^wrong value for/.test(m)) return 'That value is not allowed here'
    return cap(m)
  }
  if (x.constraint_name) for (const [re, text] of byConstraint) if (re.test(x.constraint_name)) return text
  if (x.code === '22000' && /range/.test(x.message ?? '')) return 'The last month is before the first one'
  if (x.code === '22007' || x.code === '22008') return 'That date is not right'
  console.error('unexpected', x.code, x.constraint_name ?? '', x.message?.slice(0, 200))
  return 'Something went wrong and nothing was saved. Try again, or tell the office'
}
