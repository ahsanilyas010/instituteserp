-- Institutify 003: fees, cash and expenses. The database side only; the screens are phase 2.
-- One journal for all money. Nobody types a balance.
set local search_path = institutify, extensions;

-- 1g. Challan and receipt numbers run per branch, with no gaps ----------------
create table document_counters (
  school_id uuid not null, branch_id uuid not null,
  kind text not null check (kind in ('challan','receipt')),
  prefix text not null default '', last_no bigint not null default 0,
  primary key (branch_id, kind),
  foreign key (school_id, branch_id) references branches (school_id, id)
);
create function institutify_core.next_no(p_branch uuid, p_kind text) returns text
language sql set search_path = '' as $$
  update institutify.document_counters set last_no = last_no + 1
  where branch_id = p_branch and kind = p_kind
  returning prefix || lpad(last_no::text, 6, '0')
$$;

-- 3. The one money journal ---------------------------------------------------
create table ledger_accounts (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null, branch_id uuid not null,
  kind text not null check (kind in (
    'fees_receivable','fee_income','fee_discount','fine_income','fee_write_off',
    'cash','bank','wallet','owner_account','expense','owner_drawings',
    'due_from_staff','cash_variance','opening_balance')),
  name text not null,
  holder_id uuid,                              -- the person holding this cash
  closed_through date,                         -- last business date that is locked
  unique (school_id, branch_id, id), unique (branch_id, name),
  check ((kind in ('cash','due_from_staff')) = (holder_id is not null)),
  foreign key (school_id, branch_id) references branches (school_id, id),
  foreign key (school_id, holder_id) references memberships (school_id, id)
);
create unique index one_cash_account_per_person
  on ledger_accounts (branch_id, holder_id) where kind = 'cash';
create unique index one_control_account_per_branch
  on ledger_accounts (branch_id, kind)
  where kind in ('fees_receivable','fee_income','fee_discount','fine_income',
                 'fee_write_off','owner_drawings','cash_variance','opening_balance');

create table journal_entries (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null, branch_id uuid not null,
  business_date date not null,
  source_type text not null check (source_type in (
    'opening','challan','late_fine','payment','credit_note','write_off',
    'handover','expense','expense_rejected','variance','reversal')),
  source_id uuid not null,
  reverses_id uuid unique references journal_entries,
  memo text,
  created_by uuid not null, created_at timestamptz not null default now(),
  seq bigint generated always as identity,
  unique (school_id, branch_id, id),
  unique (source_type, source_id),             -- the same event cannot post twice
  check ((source_type = 'reversal') = (reverses_id is not null)),
  foreign key (school_id, branch_id) references branches (school_id, id),
  foreign key (school_id, created_by) references memberships (school_id, id)
);
create table journal_lines (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null, branch_id uuid not null,
  entry_id uuid not null, account_id uuid not null,
  student_id uuid,
  debit numeric(12,2) not null default 0 check (debit >= 0),
  credit numeric(12,2) not null default 0 check (credit >= 0),
  check ((debit > 0) <> (credit > 0)),
  foreign key (school_id, branch_id, entry_id) references journal_entries (school_id, branch_id, id),
  foreign key (school_id, branch_id, account_id) references ledger_accounts (school_id, branch_id, id),
  foreign key (school_id, student_id) references students (school_id, id)
);
create index on journal_lines (entry_id);
create index on journal_lines (account_id);
create index on journal_lines (student_id) where student_id is not null;

create trigger no_change before update or delete on journal_entries
  for each row execute function institutify_core.block_change();
create trigger no_change before update or delete on journal_lines
  for each row execute function institutify_core.block_change();

create function institutify_core.check_line() returns trigger language plpgsql
set search_path = '' as $$
declare v_kind text; v_closed date; v_date date;
begin
  -- cash: FOR UPDATE, so a posting and a day close take turns. Others: a shared lock,
  -- so a long challan run never holds up the fee counter.
  select kind, closed_through into v_kind, v_closed
    from institutify.ledger_accounts where id = new.account_id and kind = 'cash' for update;
  if v_kind is null then
    select kind, closed_through into v_kind, v_closed
      from institutify.ledger_accounts where id = new.account_id for share;
  end if;
  select business_date into v_date from institutify.journal_entries where id = new.entry_id;
  if v_closed is not null and v_date <= v_closed then
    raise exception 'day % is closed for this account', v_date;
  end if;
  if (v_kind = 'fees_receivable') <> (new.student_id is not null) then
    raise exception 'student is required on fee lines and only on fee lines';
  end if;
  return new;
end $$;
create trigger check_line before insert on journal_lines
  for each row execute function institutify_core.check_line();

create function institutify_core.check_balanced() returns trigger language plpgsql
set search_path = '' as $$
declare v_id uuid; d numeric; c numeric;
begin
  if tg_table_name = 'journal_entries' then v_id := new.id; else v_id := new.entry_id; end if;
  select coalesce(sum(debit),0), coalesce(sum(credit),0) into d, c
    from institutify.journal_lines where entry_id = v_id;
  if d <> c or d = 0 then
    raise exception 'entry % does not balance: % against %', v_id, d, c;
  end if;
  return null;
end $$;
create constraint trigger balanced after insert on journal_entries
  deferrable initially deferred for each row execute function institutify_core.check_balanced();
create constraint trigger balanced after insert on journal_lines
  deferrable initially deferred for each row execute function institutify_core.check_balanced();

-- 4. Fees, challans, payments, cash and expenses ------------------------------
create table fee_heads (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools,
  name text not null, is_monthly boolean not null default true,
  unique (school_id, id), unique (school_id, name)
);
create table fee_structures (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null, branch_id uuid not null,
  campus_id uuid, class_id uuid not null, section_id uuid,  -- null = applies to all
  fee_head_id uuid not null,
  amount numeric(12,2) not null check (amount >= 0),
  effective_from date not null, effective_to date,
  check (section_id is null or campus_id is not null),
  foreign key (school_id, branch_id) references branches (school_id, id),
  foreign key (school_id, branch_id, campus_id) references campuses (school_id, branch_id, id),
  foreign key (school_id, branch_id, campus_id, section_id)
    references sections (school_id, branch_id, campus_id, id),
  foreign key (school_id, class_id) references classes (school_id, id),
  foreign key (school_id, fee_head_id) references fee_heads (school_id, id),
  -- two prices can never be live for the same head and scope on the same day
  exclude using gist (branch_id with =, class_id with =, fee_head_id with =,
    (coalesce(campus_id,  '00000000-0000-0000-0000-000000000000'::uuid)) with =,
    (coalesce(section_id, '00000000-0000-0000-0000-000000000000'::uuid)) with =,
    daterange(effective_from, effective_to, '[]') with &&)
);
create table student_fee_adjustments (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null, student_id uuid not null, fee_head_id uuid not null,
  kind text not null check (kind in ('discount','scholarship','increment','fixed_fee')),
  method text not null check (method in ('amount','percent')),
  value numeric(12,2) not null check (value >= 0),
  effective_from date not null, effective_to date,
  reason text not null check (length(trim(reason)) >= 5),
  status text not null default 'pending' check (status in ('pending','approved','rejected','ended')),
  requested_by uuid not null, decided_by uuid, decided_at timestamptz,
  check (method = 'amount' or (value <= 100 and kind in ('discount','scholarship'))),
  check ((status = 'pending') = (decided_by is null)),
  check (decided_by is null or decided_by <> requested_by),
  foreign key (school_id, student_id) references students (school_id, id),
  foreign key (school_id, fee_head_id) references fee_heads (school_id, id),
  foreign key (school_id, requested_by) references memberships (school_id, id),
  foreign key (school_id, decided_by) references memberships (school_id, id),
  exclude using gist (student_id with =, fee_head_id with =,
    daterange(effective_from, effective_to, '[]') with &&)
    where (kind = 'fixed_fee' and status = 'approved')
);
-- Each school sets its own steps, for example: above 0 nobody, above 1,000 the
-- principal, above 20,000 the owner. With no rows, everything needs the owner.
create table approval_rules (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null, branch_id uuid not null,
  action text not null check (action in ('expense','discount','scholarship','increment',
    'credit_note','write_off','refund','late_attendance','leave')),
  above numeric(12,2) not null default 0 check (above >= 0),
  approver_role uuid,                          -- null = no approval needed in this step
  unique (branch_id, action, above),
  foreign key (school_id, branch_id) references branches (school_id, id),
  foreign key (school_id, approver_role) references roles (school_id, id)
);

create table challans (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null, branch_id uuid not null, campus_id uuid not null,
  student_id uuid not null, enrollment_id uuid not null,
  challan_no text not null,
  kind text not null check (kind in ('monthly','admission','one_off')),
  billing_month date check (billing_month = date_trunc('month', billing_month)::date),
  issue_date date not null, due_date date not null,
  gross numeric(12,2) not null check (gross > 0),
  discount numeric(12,2) not null default 0 check (discount >= 0),
  total numeric(12,2) generated always as (gross - discount) stored,
  arrears_shown numeric(12,2) not null default 0,  -- printed only, never billed again
  status text not null default 'issued' check (status in ('issued','cancelled')),
  check (discount <= gross), check (due_date >= issue_date),
  check ((kind = 'monthly') = (billing_month is not null)),
  unique (school_id, branch_id, id), unique (branch_id, challan_no),
  foreign key (school_id, student_id) references students (school_id, id),
  foreign key (school_id, enrollment_id) references enrollments (school_id, id),
  foreign key (school_id, branch_id, campus_id) references campuses (school_id, branch_id, id)
);
create unique index one_live_monthly_challan on challans (student_id, billing_month)
  where kind = 'monthly' and status = 'issued';

create table payments (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null, branch_id uuid not null, student_id uuid not null,
  receipt_no text not null,
  amount numeric(12,2) not null check (amount > 0),
  mode text not null check (mode in ('cash','bank','online')),
  bank_reference text,
  account_id uuid not null,                    -- where the money landed
  received_by uuid not null, received_at timestamptz not null default now(),
  business_date date not null,
  status text not null check (status in ('pending_verification','posted','rejected')),
  verified_by uuid, verified_at timestamptz,
  request_key uuid not null unique,            -- made on the phone, stops double taps
  unique (branch_id, receipt_no),
  check (mode = 'cash' or bank_reference is not null),
  check (mode <> 'cash' or status = 'posted'),
  check (mode = 'cash' or status = 'pending_verification' or verified_by is not null),
  check (verified_by is null or verified_by <> received_by),
  foreign key (school_id, student_id) references students (school_id, id),
  foreign key (school_id, branch_id, account_id) references ledger_accounts (school_id, branch_id, id),
  foreign key (school_id, received_by) references memberships (school_id, id),
  foreign key (school_id, verified_by) references memberships (school_id, id)
);
create unique index one_use_per_bank_reference on payments (account_id, bank_reference)
  where bank_reference is not null and status <> 'rejected';

create table cash_handovers (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null, branch_id uuid not null,
  from_account uuid not null, to_account uuid not null check (to_account <> from_account),
  amount numeric(12,2) not null check (amount > 0),
  given_by uuid not null, given_at timestamptz not null default now(),
  status text not null default 'pending' check (status in ('pending','confirmed','disputed','cancelled')),
  confirmed_by uuid, confirmed_at timestamptz, note text,
  check (confirmed_by is null or confirmed_by <> given_by),
  check ((status = 'confirmed') = (confirmed_by is not null)),
  foreign key (school_id, branch_id, from_account) references ledger_accounts (school_id, branch_id, id),
  foreign key (school_id, branch_id, to_account) references ledger_accounts (school_id, branch_id, id),
  foreign key (school_id, given_by) references memberships (school_id, id),
  foreign key (school_id, confirmed_by) references memberships (school_id, id)
);
create table expenses (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null, branch_id uuid not null,
  category_account uuid not null, paid_from uuid not null,
  amount numeric(12,2) not null check (amount > 0),
  spent_on date not null, reason text not null check (length(trim(reason)) >= 5),
  spent_by uuid not null, entered_by uuid not null,
  approval text not null check (approval in ('not_needed','pending','approved','rejected')),
  needs_role uuid,                             -- who must decide; null = the owner
  decided_by uuid, decided_at timestamptz, decision_note text,
  request_key uuid not null unique,
  check ((approval in ('approved','rejected')) = (decided_by is not null)),
  check (decided_by is null or decided_by not in (spent_by, entered_by)),
  foreign key (school_id, branch_id, category_account) references ledger_accounts (school_id, branch_id, id),
  foreign key (school_id, branch_id, paid_from) references ledger_accounts (school_id, branch_id, id),
  foreign key (school_id, spent_by) references memberships (school_id, id),
  foreign key (school_id, entered_by) references memberships (school_id, id),
  foreign key (school_id, decided_by) references memberships (school_id, id)
);
create table cash_day_closings (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null, branch_id uuid not null, account_id uuid not null,
  business_date date not null,
  opening numeric(12,2) not null, collected numeric(12,2) not null,
  other_in numeric(12,2) not null, spent numeric(12,2) not null,
  other_out numeric(12,2) not null,
  expected numeric(12,2) generated always as (opening + collected + other_in - spent - other_out) stored,
  counted numeric(12,2) not null check (counted >= 0),
  variance numeric(12,2) generated always as (counted - (opening + collected + other_in - spent - other_out)) stored,
  variance_reason text, closed_by uuid not null, reviewed_by uuid,
  unique (account_id, business_date),
  check (counted = opening + collected + other_in - spent - other_out or variance_reason is not null),
  check (reviewed_by is null or reviewed_by <> closed_by),
  foreign key (school_id, branch_id, account_id) references ledger_accounts (school_id, branch_id, id),
  foreign key (school_id, closed_by) references memberships (school_id, id),
  foreign key (school_id, reviewed_by) references memberships (school_id, id)
);

-- 5. The only code that may write money --------------------------------------
create function institutify_core.account(p_branch uuid, p_kind text) returns uuid
language sql stable set search_path = ''
as $$ select id from institutify.ledger_accounts where branch_id = p_branch and kind = p_kind $$;

create function institutify_core.balance(p_account uuid) returns numeric language sql stable set search_path = ''
as $$ select coalesce(sum(debit - credit), 0) from institutify.journal_lines where account_id = p_account $$;

-- p_lines: [{"account":uuid,"student":uuid|null,"debit":n,"credit":n}, ...]
create function institutify_core.post(p_school uuid, p_branch uuid, p_date date, p_type text, p_source uuid,
                         p_by uuid, p_memo text, p_lines jsonb, p_reverses uuid default null)
returns uuid language plpgsql set search_path = '' as $$
declare v_id uuid;
begin
  -- lock cash accounts in one fixed order, so two postings do not deadlock
  perform 1 from institutify.ledger_accounts
    where kind = 'cash' and id in (select (l->>'account')::uuid from jsonb_array_elements(p_lines) l)
    order by id for update;
  insert into institutify.journal_entries
    (school_id, branch_id, business_date, source_type, source_id, reverses_id, memo, created_by)
  values (p_school, p_branch, p_date, p_type, p_source, p_reverses, p_memo, p_by) returning id into v_id;
  insert into institutify.journal_lines (school_id, branch_id, entry_id, account_id, student_id, debit, credit)
  select p_school, p_branch, v_id, (l->>'account')::uuid, (l->>'student')::uuid,
         coalesce((l->>'debit')::numeric, 0), coalesce((l->>'credit')::numeric, 0)
  from jsonb_array_elements(p_lines) l
  where coalesce((l->>'debit')::numeric, 0) + coalesce((l->>'credit')::numeric, 0) > 0;
  return v_id;
end $$;

-- The one place a monthly fee is worked out. Admin, principal, accountant, parent
-- and the challan all call this, so they cannot see different amounts.
create function institutify_core.fee_quote(p_student uuid, p_month date)
returns table (fee_head_id uuid, gross numeric, discount numeric, net numeric)
language sql stable security definer set search_path = '' as $$
  with enr as (
    select e.*, s.class_id from institutify.enrollments e
    join institutify.sections s on s.id = e.section_id
    where e.student_id = p_student
      and daterange(e.starts_on, e.ends_on, '[]')
          && daterange(p_month, (p_month + interval '1 month')::date, '[)')
    order by e.starts_on desc limit 1
  ), base as (
    select distinct on (f.fee_head_id) f.fee_head_id, f.amount
    from institutify.fee_structures f
    join institutify.fee_heads h on h.id = f.fee_head_id and h.is_monthly
    join enr on f.branch_id = enr.branch_id and f.class_id = enr.class_id
            and (f.campus_id is null or f.campus_id = enr.campus_id)
            and (f.section_id is null or f.section_id = enr.section_id)
    where daterange(f.effective_from, f.effective_to, '[]') @> p_month
    order by f.fee_head_id, (f.section_id is not null) desc, (f.campus_id is not null) desc
  ), adj as (
    select a.fee_head_id,
           max(a.value) filter (where a.kind = 'fixed_fee') as fixed,
           coalesce(sum(a.value) filter (where a.kind = 'increment'), 0) as inc,
           coalesce(sum(a.value) filter (where a.kind in ('discount','scholarship') and a.method = 'percent'), 0) as pct,
           coalesce(sum(a.value) filter (where a.kind in ('discount','scholarship') and a.method = 'amount'), 0) as amt
    from institutify.student_fee_adjustments a
    where a.student_id = p_student and a.status in ('approved','ended')
      and daterange(a.effective_from, a.effective_to, '[]') @> p_month
    group by 1
  ), g as (
    select b.fee_head_id, coalesce(a.fixed, b.amount) + coalesce(a.inc, 0) as gross,
           coalesce(a.pct, 0) as pct, coalesce(a.amt, 0) as amt
    from base b left join adj a using (fee_head_id)
  ), d as (
    select g.*, least(g.gross, round(g.gross * least(g.pct, 100) / 100, 0) + g.amt) as disc from g
  )
  select d.fee_head_id, d.gross, d.disc, d.gross - d.disc from d
$$;

create function institutify.issue_monthly_challan(p_student uuid, p_month date, p_due date)
returns uuid language plpgsql security definer set search_path = '' as $$
declare e institutify.enrollments; v_id uuid; v_me uuid; g numeric; d numeric; v_due numeric;
begin
  select * into e from institutify.enrollments where student_id = p_student
    and daterange(starts_on, ends_on, '[]') && daterange(p_month, (p_month + interval '1 month')::date, '[)')
    order by starts_on desc limit 1 for update;  -- one run at a time per student
  if e.id is null then raise exception 'student is not enrolled in this month'; end if;
  perform institutify_core.need('challans.issue', e.branch_id);
  v_me := institutify_core.member_id(e.school_id);
  select id into v_id from institutify.challans     -- running it twice changes nothing
    where student_id = p_student and billing_month = p_month and kind = 'monthly' and status = 'issued';
  if v_id is not null then return v_id; end if;
  select sum(q.gross), sum(q.discount) into g, d from institutify_core.fee_quote(p_student, p_month) q;
  if coalesce(g, 0) = 0 then raise exception 'no fee is set for this class'; end if;
  select coalesce(sum(due), 0) into v_due from institutify.student_balances
    where student_id = p_student and branch_id = e.branch_id;
  insert into institutify.challans (school_id, branch_id, campus_id, student_id, enrollment_id, challan_no, kind,
         billing_month, issue_date, due_date, gross, discount, arrears_shown)
  values (e.school_id, e.branch_id, e.campus_id, p_student, e.id, institutify_core.next_no(e.branch_id, 'challan'), 'monthly',
          p_month, institutify_core.today(e.school_id), p_due, g, d, v_due)
  returning id into v_id;
  perform institutify_core.post(e.school_id, e.branch_id, institutify_core.today(e.school_id), 'challan', v_id, v_me, null,
    jsonb_build_array(
      jsonb_build_object('account', institutify_core.account(e.branch_id, 'fees_receivable'), 'student', p_student, 'debit', g - d),
      jsonb_build_object('account', institutify_core.account(e.branch_id, 'fee_discount'), 'debit', d),
      jsonb_build_object('account', institutify_core.account(e.branch_id, 'fee_income'), 'credit', g)));
  return v_id;
end $$;

create function institutify.cancel_challan(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare c institutify.challans; v_entry uuid; v_lines jsonb;
begin
  select * into c from institutify.challans where id = p_id for update;
  if c.id is null or c.status <> 'issued' then raise exception 'no live challan to cancel'; end if;
  perform institutify_core.need('challans.cancel', c.branch_id);
  if length(trim(coalesce(p_reason, ''))) < 5 then raise exception 'a reason is required'; end if;
  perform set_config('institutify.reason', p_reason, true);
  update institutify.challans set status = 'cancelled' where id = p_id;
  select id into v_entry from institutify.journal_entries where source_type = 'challan' and source_id = p_id;
  select jsonb_agg(jsonb_build_object('account', account_id, 'student', student_id,
                                      'debit', credit, 'credit', debit))
    into v_lines from institutify.journal_lines where entry_id = v_entry;
  perform institutify_core.post(c.school_id, c.branch_id, institutify_core.today(c.school_id), 'reversal', p_id,
                   institutify_core.member_id(c.school_id), p_reason, v_lines, v_entry);
end $$;

create function institutify.record_cash_payment(p_branch uuid, p_student uuid, p_amount numeric, p_key uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_school uuid; v_me uuid; v_acc uuid; v_id uuid;
begin
  perform institutify_core.need('payments.receive', p_branch);
  select school_id into v_school from institutify.branches where id = p_branch;
  v_me := institutify_core.member_id(v_school);
  select id into v_acc from institutify.ledger_accounts
    where branch_id = p_branch and kind = 'cash' and holder_id = v_me for update;  -- one tap at a time
  if v_acc is null then raise exception 'you are not set up to hold cash in this branch'; end if;
  if not exists (select 1 from institutify.enrollments where student_id = p_student and branch_id = p_branch) then
    raise exception 'this student has never been enrolled in this branch';
  end if;
  select id into v_id from institutify.payments     -- the same tap sent twice
    where request_key = p_key and received_by = v_me and student_id = p_student and amount = p_amount;
  if v_id is not null then return v_id; end if;
  insert into institutify.payments (school_id, branch_id, student_id, receipt_no, amount, mode, account_id,
                               received_by, business_date, status, request_key)
  values (v_school, p_branch, p_student, institutify_core.next_no(p_branch, 'receipt'), p_amount, 'cash', v_acc,
          v_me, institutify_core.today(v_school), 'posted', p_key)
  returning id into v_id;
  perform institutify_core.post(v_school, p_branch, institutify_core.today(v_school), 'payment', v_id, v_me, null,
    jsonb_build_array(
      jsonb_build_object('account', v_acc, 'debit', p_amount),
      jsonb_build_object('account', institutify_core.account(p_branch, 'fees_receivable'),
                         'student', p_student, 'credit', p_amount)));
  return v_id;
end $$;

create function institutify.record_expense(p_category uuid, p_paid_from uuid, p_amount numeric,
                                      p_reason text, p_spent_by uuid, p_key uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare a institutify.ledger_accounts; v_me uuid; v_id uuid; r record; v_needed boolean := true;
begin
  select * into a from institutify.ledger_accounts where id = p_paid_from for update;
  perform institutify_core.need('expenses.enter', a.branch_id);
  v_me := institutify_core.member_id(a.school_id);
  if a.kind = 'cash' and institutify_core.balance(a.id) < p_amount then
    raise exception 'only % is in hand. Record the missing collection or handover first.', institutify_core.balance(a.id);
  end if;
  -- the limit comes from this school's rules, never from the screen
  select approver_role into r from institutify.approval_rules
    where branch_id = a.branch_id and action = 'expense' and above < p_amount
    order by above desc limit 1;
  if found then v_needed := r.approver_role is not null; end if;
  insert into institutify.expenses (school_id, branch_id, category_account, paid_from, amount, spent_on,
                               reason, spent_by, entered_by, approval, needs_role, request_key)
  values (a.school_id, a.branch_id, p_category, p_paid_from, p_amount, institutify_core.today(a.school_id),
          p_reason, p_spent_by, v_me, case when v_needed then 'pending' else 'not_needed' end,
          case when found then r.approver_role end, p_key)
  returning id into v_id;
  -- the money has left, so the books say so now. Approval is a separate question.
  perform institutify_core.post(a.school_id, a.branch_id, institutify_core.today(a.school_id), 'expense', v_id, v_me, p_reason,
    jsonb_build_array(jsonb_build_object('account', p_category, 'debit', p_amount),
                      jsonb_build_object('account', p_paid_from, 'credit', p_amount)));
  return v_id;
end $$;

create function institutify.decide_expense(p_id uuid, p_approve boolean, p_note text) returns void
language plpgsql security definer set search_path = '' as $$
declare x institutify.expenses; v_me uuid; v_due uuid;
begin
  select * into x from institutify.expenses where id = p_id for update;
  if x.id is null or x.approval <> 'pending' then raise exception 'nothing to decide'; end if;
  perform institutify_core.need('expenses.approve', x.branch_id);
  v_me := institutify_core.member_id(x.school_id);
  if not exists (select 1 from institutify.role_assignments ra join institutify.roles ro on ro.id = ra.role_id
                 where ra.membership_id = v_me and (ro.key = 'owner' or ro.id = x.needs_role)
                   and (ra.branch_id is null or ra.branch_id = x.branch_id)) then
    raise exception 'this amount needs a higher approver';
  end if;
  if v_me in (x.spent_by, x.entered_by) then raise exception 'you cannot decide your own expense'; end if;
  update institutify.expenses set approval = case when p_approve then 'approved' else 'rejected' end,
    decided_by = v_me, decided_at = now(), decision_note = p_note where id = p_id;
  if not p_approve then                        -- the money is gone, so the spender owes it back
    select id into v_due from institutify.ledger_accounts
      where branch_id = x.branch_id and kind = 'due_from_staff' and holder_id = x.spent_by;
    if v_due is null then
      insert into institutify.ledger_accounts (school_id, branch_id, kind, name, holder_id)
      select x.school_id, x.branch_id, 'due_from_staff', 'Due from ' || full_name || ' ' || left(id::text, 8), id
      from institutify.memberships where id = x.spent_by returning id into v_due;
    end if;
    perform institutify_core.post(x.school_id, x.branch_id, institutify_core.today(x.school_id), 'expense_rejected', p_id, v_me, p_note,
      jsonb_build_array(jsonb_build_object('account', v_due, 'debit', x.amount),
                        jsonb_build_object('account', x.category_account, 'credit', x.amount)));
  end if;
end $$;

create function institutify.confirm_handover(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare h institutify.cash_handovers; t institutify.ledger_accounts; v_me uuid;
begin
  select * into h from institutify.cash_handovers where id = p_id for update;
  if h.id is null then raise exception 'handover not found'; end if;
  perform institutify_core.need('cash.confirm', h.branch_id);
  v_me := institutify_core.member_id(h.school_id);
  if h.status <> 'pending' then raise exception 'handover is already %', h.status; end if;
  perform 1 from institutify.ledger_accounts where id in (h.from_account, h.to_account) order by id for update;
  select * into t from institutify.ledger_accounts where id = h.to_account;
  if t.kind = 'cash' and t.holder_id <> v_me then raise exception 'only the receiver can confirm'; end if;
  if institutify_core.balance(h.from_account) < h.amount then raise exception 'giver does not hold this much'; end if;
  update institutify.cash_handovers set status = 'confirmed', confirmed_by = v_me, confirmed_at = now() where id = p_id;
  perform institutify_core.post(h.school_id, h.branch_id, institutify_core.today(h.school_id), 'handover', p_id, v_me, null,
    jsonb_build_array(jsonb_build_object('account', h.to_account, 'debit', h.amount),
                      jsonb_build_object('account', h.from_account, 'credit', h.amount)));
end $$;

create function institutify.close_cash_day(p_account uuid, p_date date, p_counted numeric, p_reason text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare a institutify.ledger_accounts; v_me uuid; v_id uuid; r record; v_open numeric; v_var numeric;
begin
  select * into a from institutify.ledger_accounts where id = p_account and kind = 'cash' for update;
  if a.id is null then raise exception 'not a cash account'; end if;
  perform institutify_core.need('cash.close', a.branch_id);
  v_me := institutify_core.member_id(a.school_id);
  if v_me <> a.holder_id then raise exception 'only the holder can close this cash'; end if;
  if p_date > institutify_core.today(a.school_id) then raise exception 'cannot close a future day'; end if;
  if a.closed_through is not null and p_date <= a.closed_through then raise exception 'already closed'; end if;
  if exists (select 1 from institutify.journal_lines l join institutify.journal_entries e on e.id = l.entry_id
             where l.account_id = p_account and e.business_date < p_date
               and e.business_date > coalesce(a.closed_through, '-infinity')) then
    raise exception 'close the earlier open day first';
  end if;
  select coalesce(sum(l.debit - l.credit), 0) into v_open
    from institutify.journal_lines l join institutify.journal_entries e on e.id = l.entry_id
    where l.account_id = p_account and e.business_date < p_date;
  select coalesce(sum(l.debit)  filter (where e.source_type = 'payment'), 0) as collected,
         coalesce(sum(l.debit)  filter (where e.source_type <> 'payment'), 0) as other_in,
         coalesce(sum(l.credit) filter (where e.source_type = 'expense'), 0) as spent,
         coalesce(sum(l.credit) filter (where e.source_type <> 'expense'), 0) as other_out
    into r from institutify.journal_lines l join institutify.journal_entries e on e.id = l.entry_id
    where l.account_id = p_account and e.business_date = p_date;
  insert into institutify.cash_day_closings (school_id, branch_id, account_id, business_date, opening,
         collected, other_in, spent, other_out, counted, variance_reason, closed_by)
  values (a.school_id, a.branch_id, p_account, p_date, v_open, r.collected, r.other_in,
          r.spent, r.other_out, p_counted, p_reason, v_me)
  returning id, variance into v_id, v_var;
  if v_var <> 0 then                           -- books now match the cash that is really there
    perform institutify_core.post(a.school_id, a.branch_id, p_date, 'variance', v_id, v_me, p_reason,
      jsonb_build_array(
        jsonb_build_object('account', p_account, 'debit', greatest(v_var, 0), 'credit', greatest(-v_var, 0)),
        jsonb_build_object('account', institutify_core.account(a.branch_id, 'cash_variance'),
                           'debit', greatest(-v_var, 0), 'credit', greatest(v_var, 0))));
  end if;
  update institutify.ledger_accounts set closed_through = p_date where id = p_account;
  return v_id;
end $$;

-- 6. Every screen reads these. Nobody stores a balance. ----------------------
create view student_balances with (security_invoker = true) as
select l.school_id, l.branch_id, l.student_id, sum(l.debit - l.credit) as due
from journal_lines l join ledger_accounts a on a.id = l.account_id and a.kind = 'fees_receivable'
group by 1, 2, 3;

-- Money pays the oldest charge first, so a challan's status is worked out, never typed.
create view charge_status with (security_invoker = true) as
with live as (
  select l.*, e.source_type, e.source_id, e.business_date, e.seq
  from journal_lines l
  join journal_entries e on e.id = l.entry_id
  join ledger_accounts a on a.id = l.account_id and a.kind = 'fees_receivable'
  where e.reverses_id is null
    and not exists (select 1 from journal_entries r where r.reverses_id = e.id)
), paid as (
  select branch_id, student_id, sum(credit) as total from live group by 1, 2
), charges as (
  select live.*, sum(debit) over (partition by branch_id, student_id
                                  order by business_date, seq) - debit as before
  from live where debit > 0
)
select c.school_id, c.branch_id, c.student_id, c.source_type, c.source_id, c.business_date,
       c.debit as charged,
       least(greatest(p.total - c.before, 0), c.debit) as paid,
       case when p.total - c.before >= c.debit then 'paid'
            when p.total - c.before > 0 then 'part_paid' else 'unpaid' end as status
from charges c join paid p using (branch_id, student_id);

-- Parents never read the money tables. They call this, and it checks the family link.
create function institutify.my_child_fees(p_student uuid)
returns table (charge text, charged_on date, charged numeric, paid numeric, status text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from institutify.student_guardians sg
                 join institutify.guardians g on g.id = sg.guardian_id
                 join institutify.schools s on s.id = sg.school_id and s.status <> 'closed'
                 where sg.student_id = p_student and sg.portal_access and g.user_id = institutify_core.uid()) then
    raise exception 'not your child' using errcode = '42501';
  end if;
  return query select c.source_type, c.business_date, c.charged, c.paid, c.status
    from institutify.charge_status c where c.student_id = p_student order by c.business_date;
end $$;
