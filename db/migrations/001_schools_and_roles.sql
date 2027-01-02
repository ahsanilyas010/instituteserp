-- Institutify 001: schools, people who sign in, roles, settings, audit.
-- Three schemas, none of them "public":
--   institutify           what a school's own people may read (through row level security) and call
--   institutify_core      helpers and sign-in secrets
--   institutify_platform  the seller's side: packages, subscriptions, staff
-- Tables are read-only for the app. Every change goes through a function that checks
-- the caller's permission itself.

-- Two database roles. The web server connects as institutify_app, which can only handle
-- sign-in. For each signed-in request it switches to institutify_user, which row level
-- security applies to. Its password is set by hand and is never in this repository.
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'institutify_user') then
    create role institutify_user nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'institutify_app') then
    create role institutify_app login noinherit;
  end if;
end $$;
grant institutify_user to institutify_app with inherit false, set true;
alter role institutify_app set statement_timeout = '15s';

create schema institutify;
create schema institutify_core;
create schema if not exists institutify_platform;   -- made by the migration runner
create schema if not exists extensions;             -- where Supabase keeps extensions
create extension if not exists btree_gist with schema extensions;
set local search_path = institutify, extensions;

-- Who is asking. The web server sets it for one transaction, after checking the cookie.
create function institutify_core.uid() returns uuid language sql stable
as $$ select nullif(current_setting('institutify.uid', true), '')::uuid $$;

-- 1a. What the seller sells. This schema is never open to schools.
create table institutify_platform.staff (
  user_id uuid primary key, full_name text not null,
  role text not null check (role in ('owner','support','billing')),
  active boolean not null default true
);
create table institutify_platform.modules (
  key text primary key, name text not null,
  live boolean not null default false          -- its screens exist. Nothing else is shown to schools.
);
create table institutify_platform.packages (key text primary key, name text not null, on_sale boolean not null default false);
create table institutify_platform.package_modules (
  package_key text not null references institutify_platform.packages,
  module_key text not null references institutify_platform.modules,
  primary key (package_key, module_key)
);
create function institutify_core.is_platform(variadic p_roles text[]) returns boolean
language sql stable security definer set search_path = ''
as $$ select exists (select 1 from institutify_platform.staff
      where user_id = institutify_core.uid() and active and role = any (p_roles)) $$;

-- 1b. A school is one customer. Its state decides what may still be written.
create table schools (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$'),  -- its web address
  status text not null default 'trial'
    check (status in ('trial','active','past_due','read_only','closed')),
  trial_ends_on date,
  timezone text not null default 'Asia/Karachi',
  currency char(3) not null default 'PKR',
  dial_code text not null default '92' check (dial_code ~ '^[1-9][0-9]{0,3}$'),
  phone text, address text,
  colour text not null default '#1f4e79' check (colour ~ '^#[0-9a-f]{6}$')
);
create table institutify_platform.school_status_history (
  id bigint generated always as identity primary key,
  school_id uuid not null references schools,
  old_status text, new_status text not null, reason text not null,
  changed_by uuid not null, changed_at timestamptz not null default now()
);
create table institutify_platform.subscriptions (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools,
  package_key text not null references institutify_platform.packages,
  starts_on date not null, ends_on date,
  agreed_amount numeric(12,2),                 -- empty until the seller sets a price
  billing_period text check (billing_period in ('monthly','termly','yearly')),
  exclude using gist (school_id with =, daterange(starts_on, ends_on, '[]') with &&)
);
create table institutify_platform.module_overrides (        -- an add-on, or a module switched off
  school_id uuid not null references schools,
  module_key text not null references institutify_platform.modules,
  enabled boolean not null, reason text not null,
  primary key (school_id, module_key)
);
create function institutify_core.has_module(p_school uuid, p_module text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select enabled from institutify_platform.module_overrides where school_id = p_school and module_key = p_module),
    exists (select 1 from institutify_platform.subscriptions s
            join institutify_platform.package_modules pm on pm.package_key = s.package_key
            where s.school_id = p_school and pm.module_key = p_module
              and daterange(s.starts_on, s.ends_on, '[]') @> current_date))
$$;

-- 1c. Structure --------------------------------------------------------------
create table branches (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools,
  name text not null,
  unique (school_id, id), unique (school_id, name)
);
create table campuses (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null, branch_id uuid not null,
  name text not null,
  kind text not null check (kind in ('boys','girls','mixed')),
  unique (school_id, branch_id, id), unique (school_id, id), unique (branch_id, name),
  foreign key (school_id, branch_id) references branches (school_id, id)
);
-- 1d. Signing in. These tables hold secrets, so they live in the core schema and no
-- school user can read them. A login belongs to ONE school: whoever resets a password
-- in one school can never open another school with it.
create table institutify_core.logins (
  user_id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools,
  email text check (email = lower(email) and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  phone text check (phone ~ '^\+[1-9][0-9]{7,14}$'),
  password_hash text,                          -- scrypt, made by the web server
  check (email is not null or phone is not null),
  unique (school_id, user_id), unique (school_id, email), unique (school_id, phone)
);
create table institutify_core.sessions (       -- only the hash of the cookie is kept
  token_hash bytea primary key,
  school_id uuid not null, user_id uuid not null,
  created_at timestamptz not null default now(), last_seen_at timestamptz not null default now(),
  expires_at timestamptz not null, device text,
  foreign key (school_id, user_id) references institutify_core.logins (school_id, user_id)
);
create index on institutify_core.sessions (user_id);
create table institutify_core.sign_in_links (  -- first password, or a forgotten one
  token_hash bytea primary key,
  school_id uuid not null, user_id uuid not null,
  created_by uuid, created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days', used_at timestamptz,
  foreign key (school_id, user_id) references institutify_core.logins (school_id, user_id)
);
create index on institutify_core.sign_in_links (user_id);
create table institutify_core.sign_in_attempts (
  id bigint generated always as identity primary key,
  school_id uuid not null references schools, user_id uuid, from_hash bytea not null,
  ok boolean not null, at timestamptz not null default now()
);
create index on institutify_core.sign_in_attempts (user_id, at);
create index on institutify_core.sign_in_attempts (from_hash, at);

create table memberships (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools,
  user_id uuid not null,
  full_name text not null,
  status text not null default 'active' check (status in ('active','suspended','left')),
  unique (school_id, id), unique (school_id, user_id),
  foreign key (school_id, user_id) references institutify_core.logins (school_id, user_id)
);

-- 1e. Roles belong to each school. New schools start with a copy of the templates.
create table permissions (                      -- the same list for every school
  key text primary key,
  module_key text not null references institutify_platform.modules,
  works_read_only boolean not null default false, -- still allowed when the school is read only
  label text not null, sort_order int not null default 0
);
create table role_templates (
  role_key text not null, role_name text not null,
  own_classes boolean not null default false,   -- see roles.own_classes
  permission_key text not null references permissions,
  primary key (role_key, permission_key)
);
create table roles (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools,
  key text not null, name text not null,
  own_classes boolean not null default false,   -- true = only the sections this person teaches
  unique (school_id, id), unique (school_id, key)
);
create table role_permissions (
  school_id uuid not null, role_id uuid not null,
  permission_key text not null references permissions,
  primary key (role_id, permission_key),
  foreign key (school_id, role_id) references roles (school_id, id)
);
create table role_assignments (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null, membership_id uuid not null, role_id uuid not null,
  branch_id uuid, campus_id uuid,              -- both null = whole school
  check (campus_id is null or branch_id is not null),
  foreign key (school_id, membership_id) references memberships (school_id, id),
  foreign key (school_id, role_id) references roles (school_id, id),
  foreign key (school_id, branch_id) references branches (school_id, id),
  foreign key (school_id, branch_id, campus_id) references campuses (school_id, branch_id, id)
);
create index on role_assignments (membership_id);

-- 1f. Support staff of the seller see a school only through a grant from that school.
create table support_grants (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null, staff_user uuid not null references institutify_platform.staff,
  reason text not null check (length(trim(reason)) >= 5),
  granted_by uuid not null, starts_at timestamptz not null default now(),
  ends_at timestamptz not null, revoked_at timestamptz,
  check (ends_at > starts_at and ends_at <= starts_at + interval '24 hours'),
  foreign key (school_id, granted_by) references memberships (school_id, id)
);

-- Every policy asks one question: where may this user use this permission?
-- The set is worked out once per query, not per row.
-- own_classes = the permission counts only for sections the person teaches.
create function institutify_core.held(p_permission text)
returns table (school_id uuid, branch_id uuid, campus_id uuid, own_classes boolean, membership_id uuid)
language sql stable security definer set search_path = '' as $$
  select ra.school_id, ra.branch_id, ra.campus_id, r.own_classes, m.id
  from institutify.memberships m
  join institutify.schools s on s.id = m.school_id and s.status <> 'closed'
  join institutify.role_assignments ra on ra.membership_id = m.id
  join institutify.roles r on r.id = ra.role_id
  join institutify.role_permissions rp on rp.role_id = ra.role_id and rp.permission_key = p_permission
  where m.user_id = institutify_core.uid() and m.status = 'active'
  union all
  select g.school_id, null, null, false, null from institutify.support_grants g   -- support: read only, ever
  join institutify.schools s on s.id = g.school_id and s.status <> 'closed'
  where g.staff_user = institutify_core.uid() and p_permission like '%.read'
    and institutify_core.is_platform('owner', 'support')
    and g.revoked_at is null and now() between g.starts_at and g.ends_at
$$;
create function institutify_core.school_ids(p_permission text) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select h.school_id from institutify_core.held(p_permission) h where h.branch_id is null and not h.own_classes
$$;
create function institutify_core.branch_ids(p_permission text) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select b.id from institutify_core.held(p_permission) h
  join institutify.branches b on b.school_id = h.school_id and (h.branch_id is null or h.branch_id = b.id)
  where h.campus_id is null and not h.own_classes
$$;
create function institutify_core.campus_ids(p_permission text) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select c.id from institutify_core.held(p_permission) h
  join institutify.campuses c on c.school_id = h.school_id
    and (h.branch_id is null or h.branch_id = c.branch_id)
    and (h.campus_id is null or h.campus_id = c.id)
  where not h.own_classes
$$;
create function institutify_core.member_id(p_school uuid) returns uuid
language sql stable security definer set search_path = ''
as $$ select id from institutify.memberships
      where user_id = institutify_core.uid() and school_id = p_school and status = 'active' $$;

-- Names of places and colleagues are shown to everyone who belongs there.
create function institutify_core.my_school_ids() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select m.school_id from institutify.memberships m
  join institutify.schools s on s.id = m.school_id and s.status <> 'closed'
  where m.user_id = institutify_core.uid() and m.status = 'active'
  union select h.school_id from institutify_core.held('branch.read') h
$$;
create function institutify_core.my_campus_ids() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select c.id from institutify.memberships m
  join institutify.schools s on s.id = m.school_id and s.status <> 'closed'
  join institutify.role_assignments ra on ra.membership_id = m.id
  join institutify.campuses c on c.school_id = ra.school_id
    and (ra.branch_id is null or ra.branch_id = c.branch_id)
    and (ra.campus_id is null or ra.campus_id = c.id)
  where m.user_id = institutify_core.uid() and m.status = 'active'
  union select institutify_core.campus_ids('branch.read')
$$;

create function institutify_core.today(p_school uuid) returns date language sql stable set search_path = ''
as $$ select (now() at time zone timezone)::date from institutify.schools where id = p_school $$;

-- Package and account state are checked here, once, for every write function.
-- Reading is never blocked by the package, so a school can always see and export its data.
create function institutify_core.need_open(p_permission text, p_school uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
declare p institutify.permissions; v_status text;
begin
  select * into p from institutify.permissions where key = p_permission;
  select status into v_status from institutify.schools where id = p_school;
  if v_status = 'closed' or (v_status = 'read_only' and not p.works_read_only) then
    raise exception 'this school account is %', v_status using errcode = 'P0001';
  end if;
  if not institutify_core.has_module(p_school, p.module_key) and not p.works_read_only then
    raise exception 'module % is not in this package', p.module_key using errcode = 'P0001';
  end if;
end $$;
create function institutify_core.need(p_permission text, p_branch uuid) returns void
language plpgsql stable set search_path = '' as $$
begin
  if not exists (select 1 from institutify_core.branch_ids(p_permission) x where x = p_branch) then
    raise exception 'not allowed: %', p_permission using errcode = '42501';
  end if;
  perform institutify_core.need_open(p_permission, (select school_id from institutify.branches where id = p_branch));
end $$;
create function institutify_core.need_campus(p_permission text, p_campus uuid) returns void
language plpgsql stable set search_path = '' as $$
begin
  if not exists (select 1 from institutify_core.campus_ids(p_permission) x where x = p_campus) then
    raise exception 'not allowed: %', p_permission using errcode = '42501';
  end if;
  perform institutify_core.need_open(p_permission, (select school_id from institutify.campuses where id = p_campus));
end $$;
-- For things the whole school shares, such as the list of classes: a holder anywhere may.
create function institutify_core.need_somewhere(p_permission text, p_school uuid) returns void
language plpgsql stable set search_path = '' as $$
begin
  if not exists (select 1 from institutify_core.held(p_permission) h where h.school_id = p_school and not h.own_classes) then
    raise exception 'not allowed: %', p_permission using errcode = '42501';
  end if;
  perform institutify_core.need_open(p_permission, p_school);
end $$;
create function institutify_core.need_reason(p_reason text) returns void
language plpgsql set search_path = '' as $$
begin
  if length(trim(coalesce(p_reason, ''))) < 5 then raise exception 'a reason is required (at least 5 letters)'; end if;
  perform set_config('institutify.reason', trim(p_reason), true);
end $$;
create function institutify_core.need_school(p_permission text, p_school uuid) returns void
language plpgsql stable set search_path = '' as $$
begin
  if not exists (select 1 from institutify_core.school_ids(p_permission) x where x = p_school) then
    raise exception 'not allowed: %', p_permission using errcode = '42501';
  end if;
  perform institutify_core.need_open(p_permission, p_school);
end $$;
-- For tables the app writes directly, such as students.
create function institutify_core.guard_write() returns trigger language plpgsql
security definer set search_path = '' as $$
begin
  if (select status from institutify.schools
      where id = (to_jsonb(coalesce(new, old))->>'school_id')::uuid) in ('read_only','closed') then
    raise exception 'this school account is read only' using errcode = 'P0001';
  end if;
  return coalesce(new, old);
end $$;

-- 1g. Settings: one safe default for all, a value per school, or per branch ---
create table setting_definitions (
  key text primary key,
  kind text not null check (kind in ('boolean','number','text','choice')),
  default_value jsonb,                         -- null = the school must choose before using it
  choices text[], min_value numeric, max_value numeric,
  label text not null, help text,
  live boolean not null default false,          -- something in the product already obeys it
  sort_order int not null default 0
);
create table school_settings (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null, branch_id uuid,     -- null = whole school
  key text not null references setting_definitions,
  value jsonb not null,
  effective_from date not null,                -- so an old payslip can be worked out again
  set_by uuid not null, reason text,
  unique nulls not distinct (school_id, branch_id, key, effective_from),
  foreign key (school_id, branch_id) references branches (school_id, id),
  foreign key (school_id, set_by) references memberships (school_id, id)
);
create function institutify_core.check_setting() returns trigger language plpgsql set search_path = '' as $$
declare d institutify.setting_definitions; ok boolean;
begin
  select * into d from institutify.setting_definitions where key = new.key;
  ok := case d.kind
    when 'boolean' then jsonb_typeof(new.value) = 'boolean'
    when 'number'  then jsonb_typeof(new.value) = 'number'
                        and (new.value)::numeric between coalesce(d.min_value, '-infinity') and coalesce(d.max_value, 'infinity')
    when 'choice'  then jsonb_typeof(new.value) = 'string' and new.value #>> '{}' = any (d.choices)
    else jsonb_typeof(new.value) = 'string' end;
  if not coalesce(ok, false) then raise exception 'wrong value for %', new.key; end if;
  return new;
end $$;
create trigger check_setting before insert or update on school_settings
  for each row execute function institutify_core.check_setting();
create function institutify_core.setting(p_school uuid, p_branch uuid, p_key text, p_on date) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select value from institutify.school_settings
     where school_id = p_school and key = p_key and effective_from <= p_on
       and (branch_id = p_branch or branch_id is null)
     order by (branch_id is not null) desc, effective_from desc limit 1),
    (select default_value from institutify.setting_definitions where key = p_key))
$$;
-- 1h. Audit --------------------------------------------------------------------
create function institutify_core.block_change() returns trigger language plpgsql as $$
begin
  raise exception '% is append-only. Post a reversal instead.', tg_table_name;
end $$;
create table audit_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  school_id uuid, actor_user uuid, table_name text not null, row_id uuid,
  action text not null, old_row jsonb, new_row jsonb,
  reason text, request_id text
);
create function institutify_core.audit() returns trigger language plpgsql security definer set search_path = '' as $$
declare o jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
        n jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
begin
  insert into institutify.audit_log (school_id, actor_user, table_name, row_id, action, old_row, new_row, reason, request_id)
  values (coalesce(coalesce(n, o)->>'school_id', coalesce(n, o)->>'id')::uuid, institutify_core.uid(), tg_table_name, (coalesce(n, o)->>'id')::uuid,
          lower(tg_op), o, n, current_setting('institutify.reason', true), current_setting('institutify.request_id', true));
  return null;
end $$;
create trigger no_change before update or delete on audit_log
  for each row execute function institutify_core.block_change();
