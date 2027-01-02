-- Institutify 007: fees, cash and expenses go live. Prices, discounts, challan runs, bank transfers,
-- corrections, handovers, month closing, and who may read them.
set local search_path = institutify, extensions;

-- 1. New rights ----------------------------------------------------------------
insert into permissions (key, module_key, works_read_only, sort_order, label) values
  ('fees.setup','fees',false,68,'Set fees, money accounts and opening dues'),
  ('fees.adjust','fees',false,69,'Ask for discounts, waivers and corrections'),
  ('fees.approve','fees',false,70,'Approve discounts, waivers and corrections'),
  ('payments.verify','fees',true,71,'Check bank transfers against the bank'),
  ('month.close','fees',true,72,'Close the month'),
  ('month.review','fees',true,73,'Sign the closed month as checked');
create temporary table new_rights on commit drop as
  select 'owner' as role_key, unnest(array['fees.setup','fees.adjust','fees.approve','payments.verify','month.close','month.review']) as permission_key union all
  select 'principal', unnest(array['fees.adjust','fees.approve']) union all
  select 'admin', unnest(array['fees.adjust','payments.verify','month.close']) union all
  select 'accountant', unnest(array['fees.adjust','payments.verify','month.close']) union all
  select 'reviewer', 'month.review';
insert into role_templates (role_key, role_name, own_classes, permission_key)
  select n.role_key, t.role_name, t.own_classes, n.permission_key from new_rights n
  join (select distinct role_key, role_name, own_classes from role_templates) t using (role_key);
insert into role_permissions (school_id, role_id, permission_key)       -- schools that are open already
  select r.school_id, r.id, n.permission_key from new_rights n join roles r on r.key = n.role_key;

update institutify_platform.modules set live = true where key = 'fees';
update setting_definitions set live = true, choices = '{none,flat}', help = 'Added once to a challan that is not paid by its last day, when the office presses the button.' where key = 'fees.late_fine_method';
update setting_definitions set live = true, help = 'Used only when the late fine is on.' where key = 'fees.late_fine_amount';
update setting_definitions set live = true, help = 'Filled in for you when challans are made. It can be changed each time.' where key = 'fees.due_day';

-- 2. Tables ----------------------------------------------------------------------
alter table ledger_accounts add column active boolean not null default true;
alter table payments add constraint payments_place unique (school_id, branch_id, id);
alter table payments add column paid_on date, add column check_note text;
do $$ declare c record; begin                        -- a wrong receipt can be reversed
  for c in select conname from pg_constraint where conrelid = 'institutify.payments'::regclass and contype = 'c'
             and (pg_get_constraintdef(oid) like '%pending_verification%rejected%' or pg_get_constraintdef(oid) like '%<> ''cash''%posted%') loop
    execute format('alter table institutify.payments drop constraint %I', c.conname);
  end loop;
end $$;
alter table payments add constraint payments_status_known check (status in ('pending_verification','posted','rejected','reversed')),
  add constraint payments_cash_posts_at_once check (mode <> 'cash' or status in ('posted','reversed'));
drop index one_use_per_bank_reference;
create unique index one_use_per_bank_reference on payments (account_id, bank_reference)
  where bank_reference is not null and status in ('pending_verification','posted');
create index on payments (branch_id, business_date);
create index on payments (student_id);
create index on challans (student_id);
create index on challans (branch_id, billing_month);
create index on journal_entries (branch_id, business_date);

alter table journal_entries drop constraint journal_entries_source_type_check;
alter table journal_entries add constraint journal_entries_source_type_check check (source_type in (
  'opening','challan','late_fine','payment','credit_note','write_off',
  'handover','expense','expense_rejected','staff_repayment','variance','reversal'));

create table challan_runs (                          -- one press of the button
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null, branch_id uuid not null,
  billing_month date not null check (billing_month = date_trunc('month', billing_month)::date),
  due_date date not null, issued int not null default 0, already int not null default 0, skipped int not null default 0,
  started_by uuid not null, started_at timestamptz not null default now(),
  unique (school_id, branch_id, id),
  foreign key (school_id, branch_id) references branches (school_id, id),
  foreign key (school_id, started_by) references memberships (school_id, id)
);
create table challan_run_skips (
  school_id uuid not null, branch_id uuid not null, run_id uuid not null, student_id uuid not null, reason text not null,
  primary key (run_id, student_id),
  foreign key (school_id, branch_id, run_id) references challan_runs (school_id, branch_id, id),
  foreign key (school_id, student_id) references students (school_id, id)
);
create table challan_lines (                         -- why the amount was what it was
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null, branch_id uuid not null, challan_id uuid not null, fee_head_id uuid not null,
  gross numeric(12,2) not null check (gross >= 0), discount numeric(12,2) not null default 0 check (discount between 0 and gross),
  foreign key (school_id, branch_id, challan_id) references challans (school_id, branch_id, id),
  foreign key (school_id, fee_head_id) references fee_heads (school_id, id)
);
create index on challan_lines (challan_id);
create trigger no_change before update or delete on challan_lines for each row execute function institutify_core.block_change();

alter table student_fee_adjustments drop constraint student_fee_adjustments_status_check;
alter table student_fee_adjustments add constraint student_fee_adjustments_status_check check (status in ('pending','approved','rejected','ended','cancelled'));
alter table student_fee_adjustments add column needs_role uuid, add column requested_at timestamptz not null default now(), add column decision_note text;
create table credit_notes (                          -- a waiver, or a due given up
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null, branch_id uuid not null, student_id uuid not null,
  kind text not null check (kind in ('credit_note','write_off')),
  amount numeric(12,2) not null check (amount > 0), reason text not null check (length(trim(reason)) >= 5),
  status text not null default 'pending' check (status in ('pending','approved','rejected')), needs_role uuid,
  requested_by uuid not null, requested_at timestamptz not null default now(),
  decided_by uuid, decided_at timestamptz, decision_note text,
  check ((status = 'pending') = (decided_by is null)), check (decided_by is null or decided_by <> requested_by),
  foreign key (school_id, branch_id) references branches (school_id, id),
  foreign key (school_id, student_id) references students (school_id, id),
  foreign key (school_id, requested_by) references memberships (school_id, id),
  foreign key (school_id, decided_by) references memberships (school_id, id)
);
create table payment_reversals (                     -- a receipt that was wrong, or money given back
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null, branch_id uuid not null, payment_id uuid not null,
  reason text not null check (length(trim(reason)) >= 5),
  status text not null default 'pending' check (status in ('pending','approved','rejected')), needs_role uuid,
  requested_by uuid not null, requested_at timestamptz not null default now(),
  decided_by uuid, decided_at timestamptz, decision_note text,
  check ((status = 'pending') = (decided_by is null)), check (decided_by is null or decided_by <> requested_by),
  foreign key (school_id, branch_id, payment_id) references payments (school_id, branch_id, id),
  foreign key (school_id, requested_by) references memberships (school_id, id),
  foreign key (school_id, decided_by) references memberships (school_id, id)
);
create unique index one_open_reversal on payment_reversals (payment_id) where status <> 'rejected';
create table month_closings (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null, branch_id uuid not null, month date not null check (month = date_trunc('month', month)::date),
  snapshot jsonb not null, closed_by uuid not null, closed_at timestamptz not null default now(),
  reviewed_by uuid, reviewed_at timestamptz, review_note text,
  unique (branch_id, month), check (reviewed_by is null or reviewed_by <> closed_by),
  foreign key (school_id, branch_id) references branches (school_id, id),
  foreign key (school_id, closed_by) references memberships (school_id, id),
  foreign key (school_id, reviewed_by) references memberships (school_id, id)
);

-- This check runs at the end of the transaction, as the person who is signed in. Without this line it could not see
-- the entry of someone who may take payments but not read the books, and refused their payment.
alter function institutify_core.check_balanced() security definer;

-- 3. Helpers ---------------------------------------------------------------------
-- A person's own cash. Made the first time it is needed, for someone whose role handles cash.
create function institutify_core.cash_of(p_branch uuid, p_member uuid) returns uuid
language plpgsql set search_path = '' as $$
declare v_id uuid; m institutify.memberships;
begin
  select id into v_id from institutify.ledger_accounts where branch_id = p_branch and kind = 'cash' and holder_id = p_member;
  if v_id is not null then return v_id; end if;
  select * into m from institutify.memberships where id = p_member and status = 'active';
  if m.id is null or not exists (
    select 1 from institutify.role_assignments ra join institutify.role_permissions rp on rp.role_id = ra.role_id
    where ra.membership_id = p_member and ra.campus_id is null and (ra.branch_id is null or ra.branch_id = p_branch)
      and rp.permission_key in ('payments.receive','cash.confirm')) then
    raise exception 'this person''s role does not handle cash in this branch';
  end if;
  insert into institutify.ledger_accounts (school_id, branch_id, kind, name, holder_id)
  values (m.school_id, p_branch, 'cash', 'Cash with ' || m.full_name || case when exists (
      select 1 from institutify.ledger_accounts where branch_id = p_branch and name = 'Cash with ' || m.full_name) then ' ' || left(m.id::text, 4) else '' end, p_member)
  on conflict do nothing returning id into v_id;
  if v_id is null then select id into v_id from institutify.ledger_accounts where branch_id = p_branch and kind = 'cash' and holder_id = p_member; end if;
  return v_id;
end $$;

-- Who has to approve an amount. No row for this amount means the owner.
create function institutify_core.approver(p_branch uuid, p_action text, p_amount numeric) returns uuid
language sql stable set search_path = '' as $$
  select approver_role from institutify.approval_rules
  where branch_id = p_branch and action = p_action and above < p_amount order by above desc limit 1
$$;
create function institutify_core.can_decide(p_permission text, p_branch uuid, p_needs_role uuid, p_not uuid[]) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from institutify_core.branch_ids(p_permission) b where b = p_branch)
    and exists (select 1 from institutify.memberships m join institutify.branches b on b.id = p_branch and b.school_id = m.school_id
                join institutify.role_assignments ra on ra.membership_id = m.id and (ra.branch_id is null or ra.branch_id = p_branch)
                join institutify.roles r on r.id = ra.role_id and (r.key = 'owner' or r.id = p_needs_role)
                where m.user_id = institutify_core.uid() and m.status = 'active' and not m.id = any (p_not))
$$;
-- Returns the member who decides. Asker and approver are never the same person.
create function institutify_core.need_decider(p_permission text, p_branch uuid, p_needs_role uuid, p_asker uuid) returns uuid
language plpgsql set search_path = '' as $$
declare v_me uuid;
begin
  perform institutify_core.need(p_permission, p_branch);
  v_me := institutify_core.member_id((select school_id from institutify.branches where id = p_branch));
  if v_me = p_asker then raise exception 'you cannot decide what you asked for yourself'; end if;
  if not institutify_core.can_decide(p_permission, p_branch, p_needs_role, '{}') then raise exception 'this needs a higher approver'; end if;
  return v_me;
end $$;
-- The branch where a student is, or was last.
create function institutify_core.branch_of(p_student uuid) returns uuid
language sql stable set search_path = '' as $$
  select branch_id from institutify.enrollments where student_id = p_student order by starts_on desc limit 1
$$;

create function institutify_core.money_student_ids() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select e.student_id from institutify.enrollments e where e.branch_id in (select institutify_core.branch_ids('money.read'))
$$;

-- 4. Setting up ------------------------------------------------------------------
create function add_fee_head(p_school uuid, p_name text, p_monthly boolean) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  perform institutify_core.need_somewhere('fees.setup', p_school);
  if length(trim(coalesce(p_name, ''))) = 0 then raise exception 'give the fee a name'; end if;
  insert into institutify.fee_heads (school_id, name, is_monthly) values (p_school, trim(p_name), p_monthly) returning id into v_id;
  return v_id;
end $$;
-- One price from one month on. The price before it ends the day before. No amount means this price stops.
create function set_price(p_branch uuid, p_campus uuid, p_class uuid, p_section uuid, p_head uuid, p_amount numeric, p_from date) returns void
language plpgsql security definer set search_path = '' as $$
declare v_school uuid; v_next date; r institutify.fee_structures;
begin
  perform institutify_core.need('fees.setup', p_branch);
  select school_id into v_school from institutify.branches where id = p_branch;
  if p_from <> date_trunc('month', p_from)::date then raise exception 'a price starts on the first day of a month'; end if;
  if p_from < date_trunc('month', institutify_core.today(v_school))::date then raise exception 'a price cannot change a month that has passed'; end if;
  perform 1 from institutify.fee_heads where id = p_head for update;           -- two changes at once take turns
  select min(effective_from) into v_next from institutify.fee_structures
    where branch_id = p_branch and class_id = p_class and fee_head_id = p_head and campus_id is not distinct from p_campus
      and section_id is not distinct from p_section and effective_from > p_from;
  select * into r from institutify.fee_structures
    where branch_id = p_branch and class_id = p_class and fee_head_id = p_head and campus_id is not distinct from p_campus
      and section_id is not distinct from p_section and daterange(effective_from, effective_to, '[]') @> p_from;
  if r.id is not null and r.effective_from = p_from then
    delete from institutify.fee_structures where id = r.id;
  elsif r.id is not null then
    update institutify.fee_structures set effective_to = p_from - 1 where id = r.id;
  end if;
  if p_amount is not null then
    insert into institutify.fee_structures (school_id, branch_id, campus_id, class_id, section_id, fee_head_id, amount, effective_from, effective_to)
    values (v_school, p_branch, p_campus, p_class, p_section, p_head, p_amount, p_from, v_next - 1);
  end if;
end $$;
create function add_money_account(p_branch uuid, p_kind text, p_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  perform institutify_core.need('fees.setup', p_branch);
  if p_kind not in ('bank','wallet','owner_account','expense') then raise exception 'this kind of account cannot be added by hand'; end if;
  if length(trim(coalesce(p_name, ''))) = 0 then raise exception 'give it a name'; end if;
  insert into institutify.ledger_accounts (school_id, branch_id, kind, name)
  select school_id, id, p_kind, trim(p_name) from institutify.branches where id = p_branch returning id into v_id;
  return v_id;
end $$;
create function set_account_active(p_account uuid, p_on boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare a institutify.ledger_accounts;
begin
  select * into a from institutify.ledger_accounts where id = p_account;
  perform institutify_core.need('fees.setup', a.branch_id);
  if a.kind not in ('bank','wallet','owner_account','expense') then raise exception 'this account always stays open'; end if;
  update institutify.ledger_accounts set active = p_on where id = p_account;
end $$;
create function open_cash_account(p_branch uuid, p_member uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
begin
  perform institutify_core.need('fees.setup', p_branch);
  if not exists (select 1 from institutify.memberships m join institutify.branches b on b.school_id = m.school_id where b.id = p_branch and m.id = p_member) then
    raise exception 'choose a member of this school';
  end if;
  return institutify_core.cash_of(p_branch, p_member);
end $$;
-- What was already in the bank or in someone's hands on the first day.
create function set_opening_balance(p_account uuid, p_amount numeric) returns void
language plpgsql security definer set search_path = '' as $$
declare a institutify.ledger_accounts;
begin
  select * into a from institutify.ledger_accounts where id = p_account;
  perform institutify_core.need('fees.setup', a.branch_id);
  if a.kind not in ('cash','bank','wallet','owner_account') then raise exception 'only cash and bank accounts have an opening amount'; end if;
  if coalesce(p_amount, 0) <= 0 then raise exception 'the amount must be more than zero'; end if;
  if exists (select 1 from institutify.journal_entries where source_type = 'opening' and source_id = p_account) then raise exception 'the opening amount of this account is already saved'; end if;
  perform institutify_core.post(a.school_id, a.branch_id, institutify_core.today(a.school_id), 'opening', p_account, institutify_core.member_id(a.school_id), 'opening amount',
    jsonb_build_array(jsonb_build_object('account', p_account, 'debit', p_amount),
                      jsonb_build_object('account', institutify_core.account(a.branch_id, 'opening_balance'), 'credit', p_amount)));
end $$;
-- Old dues, once per student. The total must be the one the school expects, or nothing is saved.
-- p_rows: [{"n":2,"no":"101","amount":"1500"}, ...]. A minus amount is money paid ahead.
create function import_opening_dues(p_branch uuid, p_rows jsonb, p_total numeric) returns int
language plpgsql security definer set search_path = '' as $$
declare v_school uuid; v_me uuid; v_bad text; v_sum numeric; r record; v_n int := 0;
begin
  perform institutify_core.need('fees.setup', p_branch);
  select school_id into v_school from institutify.branches where id = p_branch;
  v_me := institutify_core.member_id(v_school);
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) not between 1 and 5000 then raise exception 'paste between 1 and 5,000 rows'; end if;
  with d as (
    select (x->>'n')::int as n, trim(x->>'no') as no, replace(trim(x->>'amount'), ',', '') as amount from jsonb_array_elements(p_rows) x
  ), f as (
    select d.*, st.id as student, count(*) over (partition by st.id) as times from d left join institutify.students st on st.school_id = v_school and st.admission_no = d.no
      and exists (select 1 from institutify.enrollments e where e.student_id = st.id and e.branch_id = p_branch)
  ), t as (
    select n, 'Row ' || n || ': ' || case
      when student is null then 'no student has admission number ' || coalesce(nullif(no, ''), '(empty)')
      when coalesce(amount, '') !~ '^-?\d{1,9}(\.\d{1,2})?$' then 'the amount is not a number: ' || coalesce(nullif(amount, ''), '(empty)')
      when times > 1 then 'admission number ' || no || ' is there twice'
      when exists (select 1 from institutify.journal_entries e where e.source_type = 'opening' and e.source_id = student) then 'old dues of ' || no || ' are already saved' end as m from f
  ) select string_agg(m, '. ' order by n) into v_bad from t where m is not null;
  if v_bad is not null then raise exception '%', left(v_bad, 1500); end if;
  select sum(replace(trim(x->>'amount'), ',', '')::numeric) into v_sum from jsonb_array_elements(p_rows) x;
  if v_sum <> p_total then raise exception 'the rows add up to %, not %', to_char(v_sum, 'FM999,999,990.##'), to_char(p_total, 'FM999,999,990.##'); end if;
  for r in select st.id as student, replace(trim(x->>'amount'), ',', '')::numeric as a from jsonb_array_elements(p_rows) x
           join institutify.students st on st.school_id = v_school and st.admission_no = trim(x->>'no') where replace(trim(x->>'amount'), ',', '')::numeric <> 0 loop
    perform institutify_core.post(v_school, p_branch, institutify_core.today(v_school), 'opening', r.student, v_me, 'old dues',
      jsonb_build_array(jsonb_build_object('account', institutify_core.account(p_branch, 'fees_receivable'), 'student', r.student, 'debit', greatest(r.a, 0), 'credit', greatest(-r.a, 0)),
                        jsonb_build_object('account', institutify_core.account(p_branch, 'opening_balance'), 'debit', greatest(-r.a, 0), 'credit', greatest(r.a, 0))));
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;
-- p_steps: [{"above":0,"role":null},{"above":1000,"role":uuid}]. Only a small expense may go without an approver.
create function set_approval_steps(p_branch uuid, p_actions text[], p_steps jsonb, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_school uuid; v_action text;
begin
  select school_id into v_school from institutify.branches where id = p_branch;
  perform institutify_core.need_school('roles.manage', v_school);
  perform institutify_core.need_reason(p_reason);
  foreach v_action in array p_actions loop
    if v_action not in ('expense','discount','scholarship','increment','credit_note','write_off','refund') then raise exception 'unknown step'; end if;
    if v_action <> 'expense' and exists (select 1 from jsonb_array_elements(p_steps) s where s->>'role' is null) then
      raise exception 'someone has to approve this. Only small expenses can go without';
    end if;
    delete from institutify.approval_rules where branch_id = p_branch and action = v_action;
    insert into institutify.approval_rules (school_id, branch_id, action, above, approver_role)
    select v_school, p_branch, v_action, (s->>'above')::numeric, (s->>'role')::uuid from jsonb_array_elements(p_steps) s;
  end loop;
end $$;

-- 5. Discounts and other changes to one student's fee ------------------------------
create function request_adjustment(p_student uuid, p_head uuid, p_kind text, p_method text, p_value numeric, p_from date, p_to date, p_reason text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_branch uuid := institutify_core.branch_of(p_student); v_school uuid; v_id uuid; v_base numeric; v_size numeric;
begin
  perform institutify_core.need('fees.adjust', v_branch);
  select school_id into v_school from institutify.branches where id = v_branch;
  if p_from <> date_trunc('month', p_from)::date then raise exception 'a fee change starts on the first day of a month'; end if;
  if p_from < date_trunc('month', institutify_core.today(v_school))::date then raise exception 'a fee change cannot start in a month that has passed. Ask for a waiver instead'; end if;
  if not exists (select 1 from institutify.fee_heads where id = p_head and school_id = v_school and is_monthly) then raise exception 'choose a monthly fee'; end if;
  select gross into v_base from institutify_core.fee_quote(p_student, p_from) where fee_head_id = p_head;
  -- how much a month it changes decides who approves. Without a price to compare, the highest step
  v_size := case when p_kind = 'fixed_fee' then abs(v_base - p_value) when p_method = 'percent' then v_base * p_value / 100 else p_value end;
  insert into institutify.student_fee_adjustments (school_id, student_id, fee_head_id, kind, method, value, effective_from, effective_to, reason, requested_by, needs_role)
  values (v_school, p_student, p_head, p_kind, p_method, p_value, p_from, p_to, p_reason, institutify_core.member_id(v_school),
          institutify_core.approver(v_branch, case p_kind when 'fixed_fee' then 'discount' else p_kind end, greatest(coalesce(v_size, 999999999), 0.01)))
  returning id into v_id;
  return v_id;
end $$;
create function decide_adjustment(p_id uuid, p_approve boolean, p_note text) returns void
language plpgsql security definer set search_path = '' as $$
declare x institutify.student_fee_adjustments; v_me uuid;
begin
  select * into x from institutify.student_fee_adjustments where id = p_id for update;
  v_me := institutify_core.need_decider('fees.approve', institutify_core.branch_of(x.student_id), x.needs_role, x.requested_by);
  if x.status <> 'pending' then raise exception 'this is already decided'; end if;
  update institutify.student_fee_adjustments set status = case when p_approve then 'approved' else 'rejected' end,
    decided_by = v_me, decided_at = now(), decision_note = p_note where id = p_id;
end $$;
-- Ending a discount makes the fee go up again, so anyone who may ask for one may end it. The rest needs an approver.
create function end_adjustment(p_id uuid, p_last date, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare x institutify.student_fee_adjustments; v_branch uuid; v_school uuid;
begin
  select * into x from institutify.student_fee_adjustments where id = p_id for update;
  v_branch := institutify_core.branch_of(x.student_id);
  perform institutify_core.need(case when x.kind in ('discount','scholarship') then 'fees.adjust' else 'fees.approve' end, v_branch);
  perform institutify_core.need_reason(p_reason);
  if x.status <> 'approved' then raise exception 'only an approved fee change can be ended'; end if;
  if p_last <> (date_trunc('month', p_last) + interval '1 month - 1 day')::date then raise exception 'it ends on the last day of a month'; end if;
  if p_last < (date_trunc('month', institutify_core.today(x.school_id)) - interval '1 day')::date then raise exception 'a month that has passed cannot be changed'; end if;
  if x.effective_to is not null and p_last > x.effective_to then raise exception 'it already ends before that. Ask for a new one'; end if;
  if p_last < x.effective_from then                    -- it never began
    update institutify.student_fee_adjustments set status = 'cancelled' where id = p_id;
  else
    update institutify.student_fee_adjustments set status = 'ended', effective_to = p_last where id = p_id;
  end if;
end $$;

-- What the next challans of one student will be.
create function student_fee(p_student uuid, p_months date[]) returns table (month date, fee_head_id uuid, gross numeric, discount numeric, net numeric)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform institutify_core.need('money.read', institutify_core.branch_of(p_student));
  return query select m, q.fee_head_id, q.gross, q.discount, q.net from unnest(p_months) m, institutify_core.fee_quote(p_student, m) q;
end $$;

-- 6. Challans ----------------------------------------------------------------------
-- Makes one challan. Whoever calls it has checked the right to do so.
create function institutify_core.make_monthly_challan(p_student uuid, p_month date, p_due date, p_by uuid) returns uuid
language plpgsql set search_path = '' as $$
declare e institutify.enrollments; v_id uuid; g numeric; d numeric; v_due numeric; q jsonb;
begin
  select * into e from institutify.enrollments where student_id = p_student
    and daterange(starts_on, ends_on, '[]') && daterange(p_month, (p_month + interval '1 month')::date, '[)')
    order by starts_on desc limit 1 for update;     -- one run at a time per student
  select id into v_id from institutify.challans     -- running it twice changes nothing
    where student_id = p_student and billing_month = p_month and kind = 'monthly' and status = 'issued';
  if v_id is not null then return v_id; end if;
  select sum(f.gross), sum(f.discount), jsonb_agg(f) filter (where f.gross > 0) into g, d, q from institutify_core.fee_quote(p_student, p_month) f;
  if coalesce(g, 0) = 0 then raise exception 'no fee is set for this class'; end if;
  select coalesce(sum(due), 0) into v_due from institutify.student_balances
    where student_id = p_student and branch_id = e.branch_id;
  insert into institutify.challans (school_id, branch_id, campus_id, student_id, enrollment_id, challan_no, kind,
         billing_month, issue_date, due_date, gross, discount, arrears_shown)
  values (e.school_id, e.branch_id, e.campus_id, p_student, e.id, institutify_core.next_no(e.branch_id, 'challan'), 'monthly',
          p_month, institutify_core.today(e.school_id), p_due, g, d, v_due)
  returning id into v_id;
  insert into institutify.challan_lines (school_id, branch_id, challan_id, fee_head_id, gross, discount)
  select e.school_id, e.branch_id, v_id, (x->>'fee_head_id')::uuid, (x->>'gross')::numeric, (x->>'discount')::numeric from jsonb_array_elements(q) x;
  perform institutify_core.post(e.school_id, e.branch_id, institutify_core.today(e.school_id), 'challan', v_id, p_by, null,
    jsonb_build_array(
      jsonb_build_object('account', institutify_core.account(e.branch_id, 'fees_receivable'), 'student', p_student, 'debit', g - d),
      jsonb_build_object('account', institutify_core.account(e.branch_id, 'fee_discount'), 'debit', d),
      jsonb_build_object('account', institutify_core.account(e.branch_id, 'fee_income'), 'credit', g)));
  return v_id;
end $$;
create or replace function issue_monthly_challan(p_student uuid, p_month date, p_due date) returns uuid
language plpgsql security definer set search_path = '' as $$
declare e institutify.enrollments;
begin
  select * into e from institutify.enrollments where student_id = p_student
    and daterange(starts_on, ends_on, '[]') && daterange(p_month, (p_month + interval '1 month')::date, '[)')
    order by starts_on desc limit 1;
  perform institutify_core.need('challans.issue', coalesce(e.branch_id, institutify_core.branch_of(p_student)));
  if e.id is null then raise exception 'student is not enrolled in this month'; end if;
  return institutify_core.make_monthly_challan(p_student, p_month, p_due, institutify_core.member_id(e.school_id));
end $$;
-- The monthly button. Safe to press again: it makes only what is missing, and says who was left out and why.
create function run_monthly_challans(p_branch uuid, p_month date, p_due date) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_school uuid; v_run uuid; v_me uuid; v_today date; r record; v_new int := 0; v_old int := 0; v_skip int := 0;
begin
  perform institutify_core.need('challans.issue', p_branch);
  select school_id into v_school from institutify.branches where id = p_branch;
  v_today := institutify_core.today(v_school);
  v_me := institutify_core.member_id(v_school);
  if p_month <> date_trunc('month', p_month)::date then raise exception 'choose a month'; end if;
  if p_month not between (date_trunc('month', v_today) - interval '1 month')::date and (date_trunc('month', v_today) + interval '1 month')::date then
    raise exception 'challans can be made for last month, this month and next month';
  end if;
  if p_due is null or p_due < v_today then raise exception 'the last day to pay cannot be in the past'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_branch::text, 7));            -- one run at a time per branch
  insert into institutify.challan_runs (school_id, branch_id, billing_month, due_date, started_by)
  values (v_school, p_branch, p_month, p_due, v_me) returning id into v_run;
  for r in select o.* from (select distinct on (e.student_id) e.student_id, e.ends_on, e.section_id,
             exists (select 1 from institutify.challans c where c.student_id = e.student_id and c.billing_month = p_month and c.kind = 'monthly' and c.status = 'issued') as done
           from institutify.enrollments e where e.branch_id = p_branch
             and daterange(e.starts_on, e.ends_on, '[]') && daterange(p_month, (p_month + interval '1 month')::date, '[)')
           order by e.student_id, e.starts_on desc) o
           join institutify.sections x on x.id = o.section_id join institutify.classes k on k.id = x.class_id join institutify.students s on s.id = o.student_id
           order by k.sort_order, k.name, x.name, s.full_name loop                     -- numbers follow the class lists
    if r.done then v_old := v_old + 1; continue; end if;
    begin
      if r.ends_on < v_today then raise exception 'left on %. If the fee is still due, make it from the student''s page', to_char(r.ends_on, 'FMDD Mon'); end if;
      perform institutify_core.make_monthly_challan(r.student_id, p_month, p_due, v_me);
      v_new := v_new + 1;
    exception when raise_exception then
      v_skip := v_skip + 1;
      insert into institutify.challan_run_skips values (v_school, p_branch, v_run, r.student_id, sqlerrm);
    end;
  end loop;
  update institutify.challan_runs set issued = v_new, already = v_old, skipped = v_skip where id = v_run;
  return v_run;
end $$;
-- Admission, exam and other single charges. p_lines: [{"head":uuid,"amount":n}]
create function issue_one_off_challan(p_student uuid, p_due date, p_lines jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare e institutify.enrollments; v_id uuid; g numeric; v_due numeric; v_receivable uuid;
begin
  select * into e from institutify.enrollments where student_id = p_student order by starts_on desc limit 1;
  perform institutify_core.need('challans.issue', e.branch_id);
  if p_due is null or p_due < institutify_core.today(e.school_id) then raise exception 'the last day to pay cannot be in the past'; end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then raise exception 'add at least one fee with an amount'; end if;
  if exists (select 1 from jsonb_array_elements(p_lines) l where coalesce((l->>'amount')::numeric, 0) <= 0) then raise exception 'every fee needs an amount above zero'; end if;
  select sum((l->>'amount')::numeric) into g from jsonb_array_elements(p_lines) l;
  select coalesce(sum(due), 0) into v_due from institutify.student_balances where student_id = p_student and branch_id = e.branch_id;
  insert into institutify.challans (school_id, branch_id, campus_id, student_id, enrollment_id, challan_no, kind, issue_date, due_date, gross, arrears_shown)
  values (e.school_id, e.branch_id, e.campus_id, p_student, e.id, institutify_core.next_no(e.branch_id, 'challan'), 'one_off',
          institutify_core.today(e.school_id), p_due, g, v_due) returning id into v_id;
  insert into institutify.challan_lines (school_id, branch_id, challan_id, fee_head_id, gross)
  select e.school_id, e.branch_id, v_id, (l->>'head')::uuid, (l->>'amount')::numeric from jsonb_array_elements(p_lines) l;
  perform institutify_core.post(e.school_id, e.branch_id, institutify_core.today(e.school_id), 'challan', v_id, institutify_core.member_id(e.school_id), null,
    jsonb_build_array(jsonb_build_object('account', institutify_core.account(e.branch_id, 'fees_receivable'), 'student', p_student, 'debit', g),
                      jsonb_build_object('account', institutify_core.account(e.branch_id, 'fee_income'), 'credit', g)));
  return v_id;
end $$;
-- One fine per challan, ever. Off unless the school turned it on.
create function post_late_fines(p_branch uuid) returns int
language plpgsql security definer set search_path = '' as $$
declare v_school uuid; v_today date; v_fine numeric; r record; n int := 0;
begin
  perform institutify_core.need('challans.issue', p_branch);
  select school_id into v_school from institutify.branches where id = p_branch;
  v_today := institutify_core.today(v_school);
  if institutify_core.setting(v_school, p_branch, 'fees.late_fine_method', v_today) #>> '{}' <> 'flat' then raise exception 'late fines are switched off in this school'; end if;
  v_fine := (institutify_core.setting(v_school, p_branch, 'fees.late_fine_amount', v_today))::numeric;
  if v_fine <= 0 then raise exception 'the late fine has no amount yet. Set it under Roles and rules'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_branch::text, 7));
  for r in select c.id, c.student_id from institutify.challans c join institutify.charge_status s on s.source_type = 'challan' and s.source_id = c.id
           where c.branch_id = p_branch and c.status = 'issued' and c.due_date < v_today and s.status <> 'paid'
             and not exists (select 1 from institutify.journal_entries e where e.source_type = 'late_fine' and e.source_id = c.id) loop
    perform institutify_core.post(v_school, p_branch, v_today, 'late_fine', r.id, institutify_core.member_id(v_school), null,
      jsonb_build_array(jsonb_build_object('account', institutify_core.account(p_branch, 'fees_receivable'), 'student', r.student_id, 'debit', v_fine),
                        jsonb_build_object('account', institutify_core.account(p_branch, 'fine_income'), 'credit', v_fine)));
    n := n + 1;
  end loop;
  return n;
end $$;

-- 7. Payments ------------------------------------------------------------------------
create or replace function record_cash_payment(p_branch uuid, p_student uuid, p_amount numeric, p_key uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_school uuid; v_me uuid; v_acc uuid; v_id uuid;
begin
  perform institutify_core.need('payments.receive', p_branch);
  select school_id into v_school from institutify.branches where id = p_branch;
  v_me := institutify_core.member_id(v_school);
  v_acc := institutify_core.cash_of(p_branch, v_me);
  perform 1 from institutify.ledger_accounts where id = v_acc for update;  -- one tap at a time
  if not exists (select 1 from institutify.enrollments where student_id = p_student and branch_id = p_branch) then
    raise exception 'this student has never been enrolled in this branch';
  end if;
  select id into v_id from institutify.payments     -- the same tap sent twice
    where request_key = p_key and received_by = v_me and student_id = p_student and amount = p_amount;
  if v_id is not null then return v_id; end if;
  insert into institutify.payments (school_id, branch_id, student_id, receipt_no, amount, mode, account_id,
                               received_by, business_date, paid_on, status, request_key)
  values (v_school, p_branch, p_student, institutify_core.next_no(p_branch, 'receipt'), p_amount, 'cash', v_acc,
          v_me, institutify_core.today(v_school), institutify_core.today(v_school), 'posted', p_key)
  returning id into v_id;
  perform institutify_core.post(v_school, p_branch, institutify_core.today(v_school), 'payment', v_id, v_me, null,
    jsonb_build_array(
      jsonb_build_object('account', v_acc, 'debit', p_amount),
      jsonb_build_object('account', institutify_core.account(p_branch, 'fees_receivable'), 'student', p_student, 'credit', p_amount)));
  return v_id;
end $$;
-- A transfer the parent says was made. It counts only after someone else finds it in the bank.
create function record_bank_payment(p_account uuid, p_student uuid, p_amount numeric, p_reference text, p_paid_on date, p_key uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare a institutify.ledger_accounts; v_me uuid; v_id uuid; v_ref text := upper(regexp_replace(coalesce(p_reference, ''), '\s', '', 'g'));
begin
  select * into a from institutify.ledger_accounts where id = p_account;
  perform institutify_core.need('payments.receive', a.branch_id);
  if a.kind not in ('bank','wallet','owner_account') or not a.active then raise exception 'choose an open bank account'; end if;
  if length(v_ref) < 3 then raise exception 'the bank''s reference number is needed'; end if;
  if p_paid_on is null or p_paid_on > institutify_core.today(a.school_id) then raise exception 'the day of the transfer cannot be in the future'; end if;
  if not exists (select 1 from institutify.enrollments where student_id = p_student and branch_id = a.branch_id) then raise exception 'this student has never been enrolled in this branch'; end if;
  v_me := institutify_core.member_id(a.school_id);
  select id into v_id from institutify.payments where request_key = p_key and received_by = v_me and student_id = p_student and amount = p_amount;
  if v_id is not null then return v_id; end if;
  insert into institutify.payments (school_id, branch_id, student_id, receipt_no, amount, mode, bank_reference, account_id, received_by, business_date, paid_on, status, request_key)
  values (a.school_id, a.branch_id, p_student, institutify_core.next_no(a.branch_id, 'receipt'), p_amount, 'bank', v_ref, p_account, v_me,
          institutify_core.today(a.school_id), p_paid_on, 'pending_verification', p_key) returning id into v_id;
  return v_id;
end $$;
create function verify_bank_payment(p_payment uuid, p_found boolean, p_note text) returns void
language plpgsql security definer set search_path = '' as $$
declare p institutify.payments; v_me uuid; v_today date;
begin
  select * into p from institutify.payments where id = p_payment for update;
  perform institutify_core.need('payments.verify', p.branch_id);
  v_me := institutify_core.member_id(p.school_id);
  if p.status <> 'pending_verification' then raise exception 'this transfer is already checked'; end if;
  if v_me = p.received_by then raise exception 'someone else has to check a transfer that you entered'; end if;
  if not p_found then perform institutify_core.need_reason(p_note); end if;
  v_today := institutify_core.today(p.school_id);
  update institutify.payments set status = case when p_found then 'posted' else 'rejected' end, verified_by = v_me, verified_at = now(),
    check_note = p_note, business_date = v_today where id = p_payment;
  if p_found then
    perform institutify_core.post(p.school_id, p.branch_id, v_today, 'payment', p.id, v_me, null,
      jsonb_build_array(jsonb_build_object('account', p.account_id, 'debit', p.amount),
                        jsonb_build_object('account', institutify_core.account(p.branch_id, 'fees_receivable'), 'student', p.student_id, 'credit', p.amount)));
  end if;
end $$;
create function request_reversal(p_payment uuid, p_reason text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare p institutify.payments; v_id uuid;
begin
  select * into p from institutify.payments where id = p_payment for update;
  perform institutify_core.need('fees.adjust', p.branch_id);
  if p.status <> 'posted' then raise exception 'only a receipt that counts can be corrected'; end if;
  insert into institutify.payment_reversals (school_id, branch_id, payment_id, reason, requested_by, needs_role)
  values (p.school_id, p.branch_id, p.id, p_reason, institutify_core.member_id(p.school_id), institutify_core.approver(p.branch_id, 'refund', p.amount)) returning id into v_id;
  return v_id;
end $$;
create function decide_reversal(p_id uuid, p_approve boolean, p_note text) returns void
language plpgsql security definer set search_path = '' as $$
declare x institutify.payment_reversals; p institutify.payments; a institutify.ledger_accounts; v_me uuid; v_entry uuid; v_lines jsonb;
begin
  select * into x from institutify.payment_reversals where id = p_id for update;
  v_me := institutify_core.need_decider('fees.approve', x.branch_id, x.needs_role, x.requested_by);
  if x.status <> 'pending' then raise exception 'this is already decided'; end if;
  if p_approve then
    select * into p from institutify.payments where id = x.payment_id for update;
    select * into a from institutify.ledger_accounts where id = p.account_id for update;
    if a.kind = 'cash' and institutify_core.balance(a.id) < p.amount then
      raise exception '% no longer holds this much. The cash has to come back to them first', a.name;
    end if;
    select id into v_entry from institutify.journal_entries where source_type = 'payment' and source_id = p.id;
    select jsonb_agg(jsonb_build_object('account', account_id, 'student', student_id, 'debit', credit, 'credit', debit)) into v_lines
      from institutify.journal_lines where entry_id = v_entry;
    perform institutify_core.post(x.school_id, x.branch_id, institutify_core.today(x.school_id), 'reversal', p_id, v_me, x.reason, v_lines, v_entry);
    update institutify.payments set status = 'reversed' where id = p.id;
  end if;
  update institutify.payment_reversals set status = case when p_approve then 'approved' else 'rejected' end,
    decided_by = v_me, decided_at = now(), decision_note = p_note where id = p_id;
end $$;
create function request_credit(p_student uuid, p_kind text, p_amount numeric, p_reason text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_branch uuid := institutify_core.branch_of(p_student); v_school uuid; v_id uuid; v_due numeric;
begin
  perform institutify_core.need('fees.adjust', v_branch);
  select school_id into v_school from institutify.branches where id = v_branch;
  select coalesce(sum(due), 0) into v_due from institutify.student_balances where student_id = p_student and branch_id = v_branch;
  if p_amount > v_due then raise exception 'this student owes only %', to_char(greatest(v_due, 0), 'FM999,999,990.##'); end if;
  insert into institutify.credit_notes (school_id, branch_id, student_id, kind, amount, reason, requested_by, needs_role)
  values (v_school, v_branch, p_student, p_kind, p_amount, p_reason, institutify_core.member_id(v_school), institutify_core.approver(v_branch, p_kind, p_amount)) returning id into v_id;
  return v_id;
end $$;
create function decide_credit(p_id uuid, p_approve boolean, p_note text) returns void
language plpgsql security definer set search_path = '' as $$
declare x institutify.credit_notes; v_me uuid;
begin
  select * into x from institutify.credit_notes where id = p_id for update;
  v_me := institutify_core.need_decider('fees.approve', x.branch_id, x.needs_role, x.requested_by);
  if x.status <> 'pending' then raise exception 'this is already decided'; end if;
  if p_approve then
    if x.amount > coalesce((select due from institutify.student_balances where student_id = x.student_id and branch_id = x.branch_id), 0) then
      raise exception 'this student no longer owes that much';
    end if;
    perform institutify_core.post(x.school_id, x.branch_id, institutify_core.today(x.school_id), x.kind, x.id, v_me, x.reason,
      jsonb_build_array(jsonb_build_object('account', institutify_core.account(x.branch_id, case x.kind when 'write_off' then 'fee_write_off' else 'fee_discount' end), 'debit', x.amount),
                        jsonb_build_object('account', institutify_core.account(x.branch_id, 'fees_receivable'), 'student', x.student_id, 'credit', x.amount)));
  end if;
  update institutify.credit_notes set status = case when p_approve then 'approved' else 'rejected' end,
    decided_by = v_me, decided_at = now(), decision_note = p_note where id = p_id;
end $$;

-- 8. Expenses and cash -----------------------------------------------------------------
-- Same as before, and stricter: only into an expense account, only from your own cash or the school's bank, and a double tap counts once.
create or replace function record_expense(p_category uuid, p_paid_from uuid, p_amount numeric, p_reason text, p_spent_by uuid, p_key uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare a institutify.ledger_accounts; v_me uuid; v_id uuid; r record; v_needed boolean := true;
begin
  select * into a from institutify.ledger_accounts where id = p_paid_from for update;
  perform institutify_core.need('expenses.enter', a.branch_id);
  v_me := institutify_core.member_id(a.school_id);
  if a.kind not in ('cash','bank','wallet','owner_account') or not a.active then raise exception 'choose where the money came from'; end if;
  if a.kind = 'cash' and a.holder_id <> v_me then raise exception 'cash can only be spent by the person who holds it. Ask them to enter this'; end if;
  if not exists (select 1 from institutify.ledger_accounts where id = p_category and branch_id = a.branch_id and kind in ('expense','owner_drawings') and active) then
    raise exception 'choose what the money was spent on';
  end if;
  select id into v_id from institutify.expenses where request_key = p_key and entered_by = v_me and amount = p_amount;
  if v_id is not null then return v_id; end if;
  if a.kind = 'cash' and institutify_core.balance(a.id) < p_amount then
    raise exception 'only % is in hand. Record the missing collection or handover first', to_char(institutify_core.balance(a.id), 'FM999,999,990.##');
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
  perform institutify_core.post(a.school_id, a.branch_id, institutify_core.today(a.school_id), 'expense', v_id, v_me, p_reason,
    jsonb_build_array(jsonb_build_object('account', p_category, 'debit', p_amount),
                      jsonb_build_object('account', p_paid_from, 'credit', p_amount)));
  return v_id;
end $$;
-- A refused expense stays in the spender's name until they bring the money back to someone else.
create function record_staff_repayment(p_due_account uuid, p_amount numeric) returns void
language plpgsql security definer set search_path = '' as $$
declare d institutify.ledger_accounts; v_me uuid; v_cash uuid;
begin
  select * into d from institutify.ledger_accounts where id = p_due_account for update;
  perform institutify_core.need('payments.receive', d.branch_id);
  v_me := institutify_core.member_id(d.school_id);
  if d.kind <> 'due_from_staff' then raise exception 'nothing is owed on this account'; end if;
  if d.holder_id = v_me then raise exception 'someone else has to take your money back'; end if;
  if coalesce(p_amount, 0) <= 0 or p_amount > institutify_core.balance(d.id) then raise exception 'they owe %', to_char(institutify_core.balance(d.id), 'FM999,999,990.##'); end if;
  v_cash := institutify_core.cash_of(d.branch_id, v_me);
  perform institutify_core.post(d.school_id, d.branch_id, institutify_core.today(d.school_id), 'staff_repayment', gen_random_uuid(), v_me, d.name,
    jsonb_build_array(jsonb_build_object('account', v_cash, 'debit', p_amount), jsonb_build_object('account', d.id, 'credit', p_amount)));
end $$;
-- Out of your own cash only. p_to_member or p_to_account (a bank). Nothing moves until it is confirmed.
create function create_handover(p_branch uuid, p_to_member uuid, p_to_account uuid, p_amount numeric, p_note text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_school uuid; v_me uuid; v_from uuid; v_to uuid; v_id uuid; v_free numeric;
begin
  perform institutify_core.need('cash.close', p_branch);
  select school_id into v_school from institutify.branches where id = p_branch;
  v_me := institutify_core.member_id(v_school);
  select id into v_from from institutify.ledger_accounts where branch_id = p_branch and kind = 'cash' and holder_id = v_me for update;
  if v_from is null then raise exception 'you hold no cash in this branch'; end if;
  if p_to_member is not null then
    if p_to_member = v_me then raise exception 'choose someone else'; end if;
    if not exists (select 1 from institutify.memberships where id = p_to_member and school_id = v_school) then raise exception 'choose a member of this school'; end if;
    v_to := institutify_core.cash_of(p_branch, p_to_member);
  else
    select id into v_to from institutify.ledger_accounts where id = p_to_account and branch_id = p_branch and kind in ('bank','wallet','owner_account') and active;
    if v_to is null then raise exception 'choose who gets the money'; end if;
  end if;
  v_free := institutify_core.balance(v_from) - coalesce((select sum(amount) from institutify.cash_handovers where from_account = v_from and status = 'pending'), 0);
  if p_amount > v_free then raise exception 'you hold only % that is not already handed over', to_char(v_free, 'FM999,999,990.##'); end if;
  insert into institutify.cash_handovers (school_id, branch_id, from_account, to_account, amount, given_by, note)
  values (v_school, p_branch, v_from, v_to, p_amount, v_me, nullif(trim(p_note), '')) returning id into v_id;
  return v_id;
end $$;
create function dispute_handover(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare h institutify.cash_handovers; t institutify.ledger_accounts; v_me uuid;
begin
  select * into h from institutify.cash_handovers where id = p_id for update;
  perform institutify_core.need('cash.confirm', h.branch_id);
  perform institutify_core.need_reason(p_reason);
  v_me := institutify_core.member_id(h.school_id);
  select * into t from institutify.ledger_accounts where id = h.to_account;
  if h.status <> 'pending' then raise exception 'handover is already %', h.status; end if;
  if v_me = h.given_by or (t.kind = 'cash' and t.holder_id <> v_me) then raise exception 'only the receiver can say this'; end if;
  update institutify.cash_handovers set status = 'disputed', note = concat_ws('. ', note, trim(p_reason)) where id = p_id;
end $$;
create function cancel_handover(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare h institutify.cash_handovers;
begin
  select * into h from institutify.cash_handovers where id = p_id for update;
  perform institutify_core.need('cash.close', h.branch_id);
  if h.given_by <> institutify_core.member_id(h.school_id) then raise exception 'only the giver can take this back'; end if;
  if h.status not in ('pending','disputed') then raise exception 'handover is already %', h.status; end if;
  update institutify.cash_handovers set status = 'cancelled' where id = p_id;
end $$;
-- The numbers of one cash day, for the screen. close_cash_day works them out again itself.
create function institutify_core.cash_day(p_account uuid, p_date date)
returns table (opening numeric, collected numeric, other_in numeric, spent numeric, other_out numeric, expected numeric)
language sql stable set search_path = '' as $$
  select x.*, x.o + x.c + x.i - x.s - x.t from (
    select coalesce(sum(l.debit - l.credit) filter (where e.business_date < p_date), 0) as o,
      coalesce(sum(l.debit) filter (where e.business_date = p_date and e.source_type = 'payment'), 0) as c,
      coalesce(sum(l.debit) filter (where e.business_date = p_date and e.source_type <> 'payment'), 0) as i,
      coalesce(sum(l.credit) filter (where e.business_date = p_date and e.source_type = 'expense'), 0) as s,
      coalesce(sum(l.credit) filter (where e.business_date = p_date and e.source_type <> 'expense'), 0) as t
    from institutify.journal_lines l join institutify.journal_entries e on e.id = l.entry_id where l.account_id = p_account) x
$$;

-- 9. The month ---------------------------------------------------------------------------
-- Two views side by side, because they are easily mixed up: money that came and went, and fees billed against fees collected.
create function month_report(p_branch uuid, p_month date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_from date := date_trunc('month', p_month)::date; v_to date := (date_trunc('month', p_month) + interval '1 month')::date; v jsonb;
begin
  perform institutify_core.need('money.read', p_branch);
  with l as (
    select l.debit, l.credit, a.kind, a.name, a.id as account_id, e.business_date,
      case when e.source_type = 'reversal' then o.source_type else e.source_type end as type, e.source_type = 'reversal' as undone
    from institutify.journal_lines l join institutify.journal_entries e on e.id = l.entry_id
    join institutify.ledger_accounts a on a.id = l.account_id left join institutify.journal_entries o on o.id = e.reverses_id
    where l.branch_id = p_branch and e.business_date < v_to
  ), m as (select * from l where business_date >= v_from)
  select jsonb_build_object(
    'money_in', coalesce((select jsonb_agg(jsonb_build_object('name', name, 'kind', kind, 'amount', x) order by kind, name) from (
        select name, kind, sum(debit - credit) as x from m where type = 'payment' and kind in ('cash','bank','wallet','owner_account') group by 1, 2 having sum(debit - credit) <> 0) q), '[]'),
    'money_out', coalesce((select jsonb_agg(jsonb_build_object('name', name, 'kind', kind, 'amount', x) order by kind, name) from (
        select name, kind, sum(debit - credit) as x from m where kind in ('expense','owner_drawings') group by 1, 2 having sum(debit - credit) <> 0) q), '[]'),
    'billed', (select coalesce(sum(credit - debit), 0) from m where kind = 'fee_income'),
    'fines', (select coalesce(sum(credit - debit), 0) from m where kind = 'fine_income'),
    'discounts', (select coalesce(sum(debit - credit), 0) from m where kind = 'fee_discount' and type = 'challan'),
    'waivers', (select coalesce(sum(debit - credit), 0) from m where kind = 'fee_discount' and type = 'credit_note'),
    'write_offs', (select coalesce(sum(debit - credit), 0) from m where kind = 'fee_write_off'),
    'collected', (select coalesce(sum(credit - debit), 0) from m where kind = 'fees_receivable' and type = 'payment'),
    'old_dues_added', (select coalesce(sum(debit - credit), 0) from m where kind = 'fees_receivable' and type = 'opening'),
    'dues_before', (select coalesce(sum(debit - credit), 0) from l where kind = 'fees_receivable' and business_date < v_from),
    'dues_after', (select coalesce(sum(debit - credit), 0) from l where kind = 'fees_receivable'),
    'held', coalesce((select jsonb_agg(jsonb_build_object('name', name, 'kind', kind, 'amount', x) order by kind, name) from (
        select name, kind, sum(debit - credit) as x from l where kind in ('cash','bank','wallet','owner_account','due_from_staff') group by 1, 2 having sum(debit - credit) <> 0) q), '[]'),
    'cancelled_challans', (select count(*) from institutify.journal_entries e join institutify.journal_entries o on o.id = e.reverses_id and o.source_type = 'challan'
        where e.branch_id = p_branch and e.business_date >= v_from and e.business_date < v_to),
    'reversed_receipts', (select count(*) from institutify.journal_entries e join institutify.journal_entries o on o.id = e.reverses_id and o.source_type = 'payment'
        where e.branch_id = p_branch and e.business_date >= v_from and e.business_date < v_to),
    'cash_differences', coalesce((select jsonb_agg(jsonb_build_object('name', a.name, 'day', c.business_date, 'amount', c.variance, 'reason', c.variance_reason) order by c.business_date)
        from institutify.cash_day_closings c join institutify.ledger_accounts a on a.id = c.account_id where c.branch_id = p_branch and c.variance <> 0 and c.business_date >= v_from and c.business_date < v_to), '[]'),
    'not_checked', coalesce((select jsonb_agg(jsonb_build_object('reason', x.reason, 'amount', x.amount, 'by', w.full_name, 'day', x.spent_on) order by x.spent_on)
        from institutify.expenses x join institutify.memberships w on w.id = x.spent_by where x.branch_id = p_branch and x.approval = 'pending' and x.spent_on >= v_from and x.spent_on < v_to), '[]')
  ) into v;
  return v;
end $$;
-- What still stands in the way of closing. Empty means it can be closed.
create function month_blocks(p_branch uuid, p_month date) returns table (what text)
language plpgsql stable security definer set search_path = '' as $$
declare v_from date := date_trunc('month', p_month)::date; v_to date := (date_trunc('month', p_month) + interval '1 month')::date; v_school uuid;
begin
  perform institutify_core.need('money.read', p_branch);
  select school_id into v_school from institutify.branches where id = p_branch;
  if institutify_core.today(v_school) < v_to then return query select 'The month is not over yet'; end if;
  return query select 'Close ' || to_char(q.m, 'FMMonth YYYY') || ' first' from (
    select min(date_trunc('month', e.business_date))::date as m from institutify.journal_entries e where e.branch_id = p_branch and e.business_date < v_from
      and not exists (select 1 from institutify.month_closings c where c.branch_id = p_branch and c.month = date_trunc('month', e.business_date)::date)) q where q.m is not null;
  return query select a.name || ': ' || count(distinct e.business_date) || ' day' || case when count(distinct e.business_date) = 1 then '' else 's' end || ' not closed'
    from institutify.ledger_accounts a join institutify.journal_lines l on l.account_id = a.id join institutify.journal_entries e on e.id = l.entry_id
    where a.branch_id = p_branch and a.kind = 'cash' and e.business_date < v_to and e.business_date > coalesce(a.closed_through, '-infinity') group by a.id, a.name order by a.name;
  return query select 'A handover of ' || to_char(h.amount, 'FM999,999,990.##') || ' from ' || f.name || ' is ' || case h.status when 'pending' then 'not confirmed' else 'disputed' end
    from institutify.cash_handovers h join institutify.ledger_accounts f on f.id = h.from_account
    where h.branch_id = p_branch and h.status in ('pending','disputed') and (h.given_at at time zone (select timezone from institutify.schools where id = v_school))::date < v_to order by h.given_at;
  return query select 'A bank transfer of ' || to_char(p.amount, 'FM999,999,990.##') || ' (' || p.receipt_no || ') is not checked'
    from institutify.payments p where p.branch_id = p_branch and p.status = 'pending_verification' and p.business_date < v_to order by p.receipt_no;
  -- an expense that nobody else could approve does not block. The report names it instead
  return query select 'An expense of ' || to_char(x.amount, 'FM999,999,990.##') || ' waits for approval: ' || x.reason
    from institutify.expenses x where x.branch_id = p_branch and x.approval = 'pending' and x.spent_on < v_to
      and exists (select 1 from institutify.role_assignments ra join institutify.roles r on r.id = ra.role_id and (r.key = 'owner' or r.id = x.needs_role)
                  join institutify.role_permissions rp on rp.role_id = r.id and rp.permission_key = 'expenses.approve'
                  join institutify.memberships m on m.id = ra.membership_id and m.status = 'active'
                  where ra.school_id = v_school and ra.campus_id is null and (ra.branch_id is null or ra.branch_id = p_branch) and m.id not in (x.spent_by, x.entered_by)) order by x.spent_on;
end $$;
create function close_month(p_branch uuid, p_month date) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_school uuid; v_bad text; v_id uuid; v_last date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
begin
  perform institutify_core.need('month.close', p_branch);
  select school_id into v_school from institutify.branches where id = p_branch;
  perform 1 from institutify.ledger_accounts where branch_id = p_branch order by id for update;
  if exists (select 1 from institutify.month_closings where branch_id = p_branch and month = date_trunc('month', p_month)::date) then raise exception 'this month is already closed'; end if;
  select string_agg(what, '. ') into v_bad from institutify.month_blocks(p_branch, p_month);
  if v_bad is not null then raise exception '%', left(v_bad, 1000); end if;
  insert into institutify.month_closings (school_id, branch_id, month, snapshot, closed_by)
  values (v_school, p_branch, date_trunc('month', p_month)::date, institutify.month_report(p_branch, p_month), institutify_core.member_id(v_school)) returning id into v_id;
  update institutify.ledger_accounts set closed_through = greatest(closed_through, v_last) where branch_id = p_branch;
  return v_id;
end $$;
create function review_month(p_id uuid, p_note text) returns void
language plpgsql security definer set search_path = '' as $$
declare c institutify.month_closings; v_me uuid;
begin
  select * into c from institutify.month_closings where id = p_id for update;
  perform institutify_core.need('month.review', c.branch_id);
  v_me := institutify_core.member_id(c.school_id);
  if v_me = c.closed_by then raise exception 'someone else has to check a month that you closed'; end if;
  if c.reviewed_by is not null then raise exception 'this month is already checked'; end if;
  update institutify.month_closings set reviewed_by = v_me, reviewed_at = now(), review_note = nullif(trim(p_note), '') where id = p_id;
end $$;

-- The same answer as before without joining the list to itself, which was slow for a whole branch.
create or replace view charge_status with (security_invoker = true) as
with live as (
  select l.*, e.source_type, e.source_id, e.business_date,
    sum(l.credit) over (partition by l.branch_id, l.student_id) as total,
    sum(l.debit) over (partition by l.branch_id, l.student_id order by e.business_date, e.seq rows unbounded preceding) - l.debit as before
  from journal_lines l
  join journal_entries e on e.id = l.entry_id
  join ledger_accounts a on a.id = l.account_id and a.kind = 'fees_receivable'
  where e.reverses_id is null
    and not exists (select 1 from journal_entries r where r.reverses_id = e.id)
)
select school_id, branch_id, student_id, source_type, source_id, business_date, debit as charged,
       least(greatest(total - before, 0), debit) as paid,
       case when total - before >= debit then 'paid' when total - before > 0 then 'part_paid' else 'unpaid' end as status
from live where debit > 0;

-- 10. Who owes, and what is late ------------------------------------------------------------
create view student_dues with (security_invoker = true) as
select s.school_id, s.branch_id, s.student_id, sum(s.charged - s.paid) as unpaid,
  coalesce(sum(s.charged - s.paid) filter (where c.id is null or c.due_date < t.today), 0) as overdue,
  min(coalesce(c.due_date, s.business_date)) filter (where s.status <> 'paid' and (c.id is null or c.due_date < t.today)) as late_since
from charge_status s join (select id, (now() at time zone timezone)::date as today from schools) t on t.id = s.school_id
left join challans c on s.source_type = 'challan' and c.id = s.source_id
group by 1, 2, 3;

create or replace function log_export(p_school uuid, p_what text, p_count int) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from institutify_core.held(case p_what when 'everything' then 'export.full' when 'contact list' then 'contacts.read'
                   when 'list of dues' then 'money.read' when 'payments list' then 'money.read' else 'students.read' end) h where h.school_id = p_school) then
    raise exception 'not allowed: export' using errcode = '42501';
  end if;
  insert into institutify.audit_log (school_id, actor_user, table_name, action, new_row)
  values (p_school, institutify_core.uid(), 'exports', 'insert', jsonb_build_object('what', p_what, 'rows', p_count));
end $$;

-- 11. Reading, history and the read-only state ---------------------------------------------------
do $$ declare t text; begin
  foreach t in array array['challan_runs','credit_notes','payment_reversals','month_closings'] loop
    execute format('create trigger audit after insert or update or delete on %I for each row execute function institutify_core.audit()', t);
  end loop;
  foreach t in array array['challan_runs','challan_run_skips','challan_lines','credit_notes','payment_reversals','month_closings'] loop
    execute format('alter table %I enable row level security', t);
    execute format('grant select on %I to institutify_user', t);
  end loop;
  foreach t in array array['fee_structures','approval_rules','challans','cash_handovers','expenses','cash_day_closings',
      'challan_runs','challan_run_skips','challan_lines','credit_notes','payment_reversals','month_closings'] loop
    execute format('create policy read on %I for select to institutify_user using (branch_id in (select institutify_core.branch_ids(''money.read'')))', t);
  end loop;
end $$;
create policy read on fee_heads for select to institutify_user using (school_id in (select h.school_id from institutify_core.held('money.read') h));
create policy read on student_fee_adjustments for select to institutify_user using (student_id in (select institutify_core.money_student_ids()));
grant select on student_dues to institutify_user;
revoke execute on all functions in schema institutify, institutify_core from public;
grant execute on all functions in schema institutify to institutify_user;
grant execute on function institutify_core.can_decide(text, uuid, uuid, uuid[]), institutify_core.cash_day(uuid, date), institutify_core.balance(uuid), institutify_core.money_student_ids() to institutify_user;
