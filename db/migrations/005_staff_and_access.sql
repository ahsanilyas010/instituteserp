-- Institutify 005: opening a school, its staff, signing in, and who may read what.
set local search_path = institutify, extensions;

-- Members and one-time links ---------------------------------------------------
create function institutify_core.make_member(p_school uuid, p_name text, p_email text, p_phone text) returns uuid
language plpgsql set search_path = '' as $$
declare v_user uuid; v_member uuid; v_email text := nullif(lower(trim(p_email)), ''); v_phone text;
begin
  if nullif(trim(p_phone), '') is not null then
    v_phone := institutify_core.clean_phone(p_phone, (select dial_code from institutify.schools where id = p_school));
    if v_phone is null then raise exception 'the phone number is not complete'; end if;
  end if;
  if v_email is null and v_phone is null then raise exception 'an email or a phone number is needed to sign in'; end if;
  if length(trim(coalesce(p_name, ''))) = 0 then raise exception 'a name is needed'; end if;
  insert into institutify_core.logins (school_id, email, phone) values (p_school, v_email, v_phone) returning user_id into v_user;
  insert into institutify.memberships (school_id, user_id, full_name) values (p_school, v_user, trim(p_name)) returning id into v_member;
  return v_member;
end $$;
create function institutify_core.make_link(p_member uuid, p_link_hash bytea) returns void
language plpgsql set search_path = '' as $$
declare m institutify.memberships;
begin
  select * into m from institutify.memberships where id = p_member;
  if length(p_link_hash) <> 32 then raise exception 'bad link'; end if;
  delete from institutify_core.sign_in_links where user_id = m.user_id and used_at is null;   -- only the newest works
  insert into institutify_core.sign_in_links (token_hash, school_id, user_id, created_by)
  values (p_link_hash, m.school_id, m.user_id, institutify_core.member_id(m.school_id));
  insert into institutify.audit_log (school_id, actor_user, table_name, row_id, action, new_row)
  values (m.school_id, institutify_core.uid(), 'sign_in_links', p_member, 'insert', jsonb_build_object('for', m.full_name));
end $$;

-- Opening a school, and its own rules --------------------------------------------
create function institutify_core.make_branch(p_school uuid, p_name text, p_prefix text) returns uuid
language plpgsql set search_path = '' as $$
declare v_id uuid;
begin
  insert into institutify.branches (school_id, name) values (p_school, p_name) returning id into v_id;
  insert into institutify.campuses (school_id, branch_id, name, kind) values (p_school, v_id, 'Main', 'mixed');
  insert into institutify.ledger_accounts (school_id, branch_id, kind, name)
  select p_school, v_id, k, initcap(replace(k, '_', ' '))
  from unnest(array['fees_receivable','fee_income','fee_discount','fine_income','fee_write_off',
                    'owner_drawings','cash_variance','opening_balance']) k;
  insert into institutify.document_counters (school_id, branch_id, kind, prefix)
  values (p_school, v_id, 'challan', p_prefix || 'C-'), (p_school, v_id, 'receipt', p_prefix || 'R-');
  return v_id;
end $$;

-- Makes a complete school in one step. p_link_hash is the hash of the owner's one-time link.
create function institutify_platform.create_school(p_name text, p_slug text, p_package text, p_owner_name text,
                                       p_owner_email text, p_owner_phone text, p_first_branch text, p_trial_days int, p_link_hash bytea)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_member uuid;
begin
  if not institutify_core.is_platform('owner', 'support') then raise exception 'seller staff only' using errcode = '42501'; end if;
  if p_slug = any (array['www','app','admin','api','demo','help','status','mail','console','support']) then
    raise exception 'this web address is kept back';
  end if;
  insert into institutify.schools (name, slug, trial_ends_on)
  values (trim(p_name), p_slug, current_date + p_trial_days) returning id into v_id;
  insert into institutify_platform.subscriptions (school_id, package_key, starts_on) values (v_id, p_package, current_date);
  insert into institutify.roles (school_id, key, name, own_classes)
  select distinct v_id, role_key, role_name, own_classes from institutify.role_templates;
  insert into institutify.role_permissions (school_id, role_id, permission_key)
  select v_id, r.id, t.permission_key from institutify.role_templates t
  join institutify.roles r on r.school_id = v_id and r.key = t.role_key;
  v_member := institutify_core.make_member(v_id, p_owner_name, p_owner_email, p_owner_phone);
  insert into institutify.role_assignments (school_id, membership_id, role_id)
  select v_id, v_member, id from institutify.roles where school_id = v_id and key = 'owner';
  perform institutify_core.make_branch(v_id, p_first_branch, '');
  perform institutify_core.make_link(v_member, p_link_hash);
  insert into institutify_platform.school_status_history (school_id, new_status, reason, changed_by)
  values (v_id, 'trial', 'opened', institutify_core.uid());
  return v_id;
end $$;

create function institutify_platform.set_school_status(p_school uuid, p_status text, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_old text;
begin
  if not institutify_core.is_platform('owner', 'billing') then raise exception 'seller staff only' using errcode = '42501'; end if;
  perform institutify_core.need_reason(p_reason);
  select status into v_old from institutify.schools where id = p_school for update;
  update institutify.schools set status = p_status where id = p_school;
  insert into institutify_platform.school_status_history (school_id, old_status, new_status, reason, changed_by)
  values (p_school, v_old, p_status, p_reason, institutify_core.uid());
end $$;

create function institutify.add_branch(p_school uuid, p_name text, p_prefix text) returns uuid
language plpgsql security definer set search_path = '' as $$
begin
  perform institutify_core.need_school('structure.manage', p_school);
  return institutify_core.make_branch(p_school, p_name, p_prefix);
end $$;

create function institutify.change_setting(p_school uuid, p_branch uuid, p_key text, p_value jsonb,
                                      p_from date, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform institutify_core.need_school('settings.manage', p_school);
  perform institutify_core.need_reason(p_reason);
  if p_from < institutify_core.today(p_school) then raise exception 'a rule cannot change the past. Choose today or a later day'; end if;
  insert into institutify.school_settings (school_id, branch_id, key, value, effective_from, set_by, reason)
  values (p_school, p_branch, p_key, p_value, p_from, institutify_core.member_id(p_school), p_reason)
  on conflict (school_id, branch_id, key, effective_from) do update   -- the audit log keeps the old value
    set value = excluded.value, set_by = excluded.set_by, reason = excluded.reason;
end $$;

-- This is how one school lets its principal take fees and another does not.
create function institutify.set_role_permission(p_role uuid, p_permission text, p_on boolean, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare r institutify.roles;
begin
  select * into r from institutify.roles where id = p_role;
  if r.id is null then raise exception 'role not found'; end if;
  perform institutify_core.need_school('roles.manage', r.school_id);
  if r.key = 'owner' then raise exception 'the owner role cannot be changed'; end if;
  if exists (select 1 from institutify.role_assignments
             where role_id = p_role and membership_id = institutify_core.member_id(r.school_id)) then
    raise exception 'you cannot change a role you hold';
  end if;
  perform institutify_core.need_reason(p_reason);
  if p_on then
    insert into institutify.role_permissions (school_id, role_id, permission_key)
    values (r.school_id, p_role, p_permission) on conflict do nothing;
  else
    delete from institutify.role_permissions where role_id = p_role and permission_key = p_permission;
  end if;
end $$;

create function institutify.grant_support(p_school uuid, p_staff uuid, p_reason text, p_hours int) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if not exists (select 1 from institutify_core.school_ids('support.grant') x where x = p_school) then
    raise exception 'not allowed: support.grant' using errcode = '42501';
  end if;
  insert into institutify.support_grants (school_id, staff_user, reason, granted_by, ends_at)
  values (p_school, p_staff, p_reason, institutify_core.member_id(p_school), now() + make_interval(hours => p_hours))
  returning id into v_id;
  return v_id;
end $$;

create function revoke_support(p_grant uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update institutify.support_grants set revoked_at = now() where id = p_grant and revoked_at is null
    and school_id in (select institutify_core.school_ids('support.grant'));
  if not found then raise exception 'not allowed: support.grant' using errcode = '42501'; end if;
end $$;
create function update_school(p_school uuid, p_name text, p_phone text, p_address text, p_colour text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform institutify_core.need_school('settings.manage', p_school);
  if length(trim(coalesce(p_name, ''))) = 0 then raise exception 'the school needs a name'; end if;
  update institutify.schools set name = trim(p_name), phone = nullif(trim(p_phone), ''),
    address = nullif(trim(p_address), ''), colour = lower(p_colour) where id = p_school;
end $$;

-- Staff ------------------------------------------------------------------------
-- Nobody can hand out, or sign in as, more rights than they hold. Without this, an admin
-- could make a new sign-in link for the owner and use it.
create function institutify_core.covers_role(p_role uuid, p_branch uuid, p_campus uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select r.school_id in (select institutify_core.school_ids('roles.manage'))
    or (r.key <> 'owner' and not exists (
      select 1 from institutify.role_permissions rp
      where rp.role_id = r.id and not exists (
        select 1 from institutify_core.held(rp.permission_key) h
        where h.school_id = r.school_id and not h.own_classes
          and (h.branch_id is null or h.branch_id = p_branch) and (h.campus_id is null or h.campus_id = p_campus))))
  from institutify.roles r where r.id = p_role
$$;
create function institutify_core.need_over(p_member uuid) returns institutify.memberships
language plpgsql stable set search_path = '' as $$
declare m institutify.memberships;
begin
  select * into m from institutify.memberships where id = p_member;
  if m.id is null or not exists (select 1 from institutify_core.held('staff.manage') h where h.school_id = m.school_id and not h.own_classes) then
    raise exception 'not allowed: staff.manage' using errcode = '42501';
  end if;
  perform institutify_core.need_open('staff.manage', m.school_id);
  if exists (select 1 from institutify.role_assignments ra where ra.membership_id = p_member
             and not institutify_core.covers_role(ra.role_id, ra.branch_id, ra.campus_id)) then
    raise exception 'this person has rights that you do not have. Ask the owner' using errcode = '42501';
  end if;
  return m;
end $$;
create function institutify_core.need_place(p_permission text, p_school uuid, p_branch uuid, p_campus uuid) returns void
language plpgsql stable set search_path = '' as $$
begin
  if p_campus is not null then perform institutify_core.need_campus(p_permission, p_campus);
  elsif p_branch is not null then perform institutify_core.need(p_permission, p_branch);
  else perform institutify_core.need_school(p_permission, p_school); end if;
end $$;
create function give_role(p_member uuid, p_role uuid, p_branch uuid, p_campus uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare m institutify.memberships; v_id uuid;
begin
  m := institutify_core.need_over(p_member);
  perform institutify_core.need_place('staff.manage', m.school_id, p_branch, p_campus);
  if m.id = institutify_core.member_id(m.school_id) then raise exception 'you cannot change your own rights'; end if;
  if not coalesce(institutify_core.covers_role(p_role, p_branch, p_campus), false) then
    raise exception 'you cannot give a role with rights that you do not have. Ask the owner' using errcode = '42501';
  end if;
  if p_branch is not null and exists (select 1 from institutify.roles where id = p_role and key = 'owner') then
    raise exception 'an owner is always for the whole school';
  end if;
  if exists (select 1 from institutify.role_assignments where membership_id = p_member and role_id = p_role
             and branch_id is not distinct from p_branch and campus_id is not distinct from p_campus) then
    raise exception 'this person already has that role there';
  end if;
  insert into institutify.role_assignments (school_id, membership_id, role_id, branch_id, campus_id)
  values (m.school_id, p_member, p_role, p_branch, p_campus) returning id into v_id;
  return v_id;
end $$;
create function add_staff(p_school uuid, p_name text, p_email text, p_phone text, p_role uuid, p_branch uuid, p_campus uuid, p_link_hash bytea) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_member uuid;
begin
  perform institutify_core.need_place('staff.manage', p_school, p_branch, p_campus);
  v_member := institutify_core.make_member(p_school, p_name, p_email, p_phone);
  perform institutify.give_role(v_member, p_role, p_branch, p_campus);
  perform institutify_core.make_link(v_member, p_link_hash);
  return v_member;
end $$;
create function institutify_core.keep_an_owner() returns trigger language plpgsql set search_path = '' as $$
declare v_school uuid := old.school_id;
begin
  if not exists (select 1 from institutify.memberships m join institutify.role_assignments ra on ra.membership_id = m.id and ra.branch_id is null
                 join institutify.roles r on r.id = ra.role_id and r.key = 'owner'
                 where m.school_id = v_school and m.status = 'active') then
    raise exception 'the school must keep at least one owner';
  end if;
  return null;
end $$;
create trigger keep_an_owner after update of status on memberships for each row execute function institutify_core.keep_an_owner();
create trigger keep_an_owner after delete on role_assignments for each row execute function institutify_core.keep_an_owner();
create function take_role(p_assignment uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare ra institutify.role_assignments; m institutify.memberships;
begin
  select * into ra from institutify.role_assignments where id = p_assignment;
  m := institutify_core.need_over(ra.membership_id);
  perform institutify_core.need_place('staff.manage', m.school_id, ra.branch_id, ra.campus_id);
  perform institutify_core.need_reason(p_reason);
  if m.id = institutify_core.member_id(m.school_id) then raise exception 'you cannot change your own rights'; end if;
  delete from institutify.role_assignments where id = p_assignment;
end $$;
create function new_sign_in_link(p_member uuid, p_link_hash bytea) returns void
language plpgsql security definer set search_path = '' as $$
declare m institutify.memberships;
begin
  m := institutify_core.need_over(p_member);
  if m.status <> 'active' then raise exception 'this person''s sign-in is switched off'; end if;
  perform institutify_core.make_link(p_member, p_link_hash);
end $$;
create function update_staff(p_member uuid, p_name text, p_email text, p_phone text) returns void
language plpgsql security definer set search_path = '' as $$
declare m institutify.memberships; v_email text := nullif(lower(trim(p_email)), ''); v_phone text;
begin
  m := institutify_core.need_over(p_member);
  if nullif(trim(p_phone), '') is not null then
    v_phone := institutify_core.clean_phone(p_phone, (select dial_code from institutify.schools where id = m.school_id));
    if v_phone is null then raise exception 'the phone number is not complete'; end if;
  end if;
  if v_email is null and v_phone is null then raise exception 'an email or a phone number is needed to sign in'; end if;
  update institutify_core.logins set email = v_email, phone = v_phone where user_id = m.user_id;
  update institutify.memberships set full_name = trim(p_name) where id = p_member;
end $$;
create function set_staff_status(p_member uuid, p_status text, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare m institutify.memberships;
begin
  m := institutify_core.need_over(p_member);
  perform institutify_core.need_reason(p_reason);
  if m.id = institutify_core.member_id(m.school_id) then raise exception 'you cannot switch off your own sign-in'; end if;
  update institutify.memberships set status = p_status where id = p_member;
  if p_status <> 'active' then                 -- out everywhere, now
    delete from institutify_core.sessions where user_id = m.user_id;
    delete from institutify_core.sign_in_links where user_id = m.user_id and used_at is null;
  end if;
end $$;
-- Contact details of staff, for those who manage staff.
create function staff_list(p_school uuid)
returns table (membership_id uuid, full_name text, status text, email text, phone text, has_password boolean, last_seen_at timestamptz,
               link_waiting boolean, i_can_manage boolean, roles jsonb)
language sql stable security definer set search_path = '' as $$
  select m.id, m.full_name, m.status, l.email, l.phone, l.password_hash is not null,
    (select max(s.last_seen_at) from institutify_core.sessions s where s.user_id = m.user_id),
    exists (select 1 from institutify_core.sign_in_links k where k.user_id = m.user_id and k.used_at is null and k.expires_at > now()),
    not exists (select 1 from institutify.role_assignments ra where ra.membership_id = m.id
                and not institutify_core.covers_role(ra.role_id, ra.branch_id, ra.campus_id))
      and exists (select 1 from institutify_core.held('staff.manage') h where h.school_id = p_school and not h.own_classes),
    coalesce((select jsonb_agg(jsonb_build_object('id', ra.id, 'role', r.name, 'key', r.key, 'branch', b.name, 'campus', c.name) order by r.name)
      from institutify.role_assignments ra join institutify.roles r on r.id = ra.role_id
      left join institutify.branches b on b.id = ra.branch_id left join institutify.campuses c on c.id = ra.campus_id
      where ra.membership_id = m.id), '[]')
  from institutify.memberships m join institutify_core.logins l on l.user_id = m.user_id
  where m.school_id = p_school and (
    p_school in (select institutify_core.school_ids('staff.read'))
    or exists (select 1 from institutify.role_assignments ra
               join institutify.campuses c on c.school_id = ra.school_id and (ra.branch_id is null or c.branch_id = ra.branch_id)
                 and (ra.campus_id is null or c.id = ra.campus_id)
               where ra.membership_id = m.id and c.id in (select institutify_core.campus_ids('staff.read'))))
  order by m.status, m.full_name
$$;
-- What the signed-in person may do, for showing and hiding buttons. The functions check again.
create function my_rights(p_school uuid) returns table (permission text, everywhere boolean, own_classes boolean)
language sql stable security definer set search_path = '' as $$
  select rp.permission_key, bool_or(ra.branch_id is null), bool_and(r.own_classes)
  from institutify.memberships m join institutify.role_assignments ra on ra.membership_id = m.id
  join institutify.roles r on r.id = ra.role_id join institutify.role_permissions rp on rp.role_id = ra.role_id
  where m.user_id = institutify_core.uid() and m.school_id = p_school and m.status = 'active' group by 1
$$;
-- Taking a file out of the system leaves a line in the history.
create function log_export(p_school uuid, p_what text, p_count int) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from institutify_core.held(case p_what when 'everything' then 'export.full' when 'contact list' then 'contacts.read' else 'students.read' end) h
                 where h.school_id = p_school) then
    raise exception 'not allowed: export' using errcode = '42501';
  end if;
  insert into institutify.audit_log (school_id, actor_user, table_name, action, new_row)
  values (p_school, institutify_core.uid(), 'exports', 'insert', jsonb_build_object('what', p_what, 'rows', p_count));
end $$;

-- Signing in. Only the web server's own role may call these, before it knows who is asking.
-- Tokens and passwords are hashed by the web server. The database never sees them.
create function institutify_core.school_by_slug(p_slug text)
returns table (id uuid, name text, slug text, status text, colour text, phone text, timezone text)
language sql stable security definer set search_path = '' as $$
  select id, name, slug, status, colour, phone, timezone from institutify.schools where slug = p_slug
$$;
create function institutify_core.sign_in_lookup(p_school uuid, p_who text, p_from bytea)
returns table (user_id uuid, password_hash text, wait boolean)
language sql stable security definer set search_path = '' as $$
  with l as (
    select x.* from institutify_core.logins x join institutify.memberships m on m.user_id = x.user_id and m.status = 'active'
    join institutify.schools s on s.id = x.school_id and s.status <> 'closed'
    where x.school_id = p_school and (x.email = lower(trim(p_who)) or x.phone = institutify_core.clean_phone(p_who, s.dial_code))
  )
  select l.user_id, l.password_hash,
    -- 8 wrong tries on one person, or 100 from one place (a school shares one connection), in 15 minutes
    (select count(*) from institutify_core.sign_in_attempts a where a.user_id = l.user_id and not a.ok and a.at > now() - interval '15 minutes'
       and a.at > coalesce((select max(b.at) from institutify_core.sign_in_attempts b where b.user_id = l.user_id and b.ok), '-infinity')) >= 8
    or (select count(*) from institutify_core.sign_in_attempts a where a.from_hash = p_from and not a.ok and a.at > now() - interval '15 minutes') >= 100
  from (select 1) one left join l on true
$$;
create function institutify_core.note_sign_in(p_school uuid, p_user uuid, p_from bytea, p_ok boolean) returns void
language sql security definer set search_path = '' as $$
  delete from institutify_core.sign_in_attempts where at < now() - interval '30 days';
  insert into institutify_core.sign_in_attempts (school_id, user_id, from_hash, ok) values (p_school, p_user, p_from, p_ok);
$$;
create function institutify_core.start_session(p_school uuid, p_user uuid, p_token_hash bytea, p_device text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from institutify.memberships m join institutify.schools s on s.id = m.school_id and s.status <> 'closed'
                 where m.user_id = p_user and m.school_id = p_school and m.status = 'active') then
    raise exception 'this sign-in is switched off';
  end if;
  delete from institutify_core.sessions where expires_at < now();
  insert into institutify_core.sessions (token_hash, school_id, user_id, expires_at, device)
  values (p_token_hash, p_school, p_user, now() + interval '30 days', left(p_device, 200));
end $$;
-- A cookie counts only at the school it was made for.
create function institutify_core.read_session(p_school uuid, p_token_hash bytea)
returns table (user_id uuid, membership_id uuid, full_name text)
language plpgsql security definer set search_path = '' as $$
begin
  update institutify_core.sessions s set last_seen_at = now()
    where s.token_hash = p_token_hash and s.school_id = p_school and s.last_seen_at < now() - interval '10 minutes'
      and s.last_seen_at > now() - interval '14 days';
  return query select s.user_id, m.id, m.full_name from institutify_core.sessions s
    join institutify.memberships m on m.user_id = s.user_id and m.school_id = s.school_id and m.status = 'active'
    join institutify.schools c on c.id = s.school_id and c.status <> 'closed'
    where s.token_hash = p_token_hash and s.school_id = p_school and s.expires_at > now()
      and s.last_seen_at > now() - interval '14 days';
end $$;
create function institutify_core.end_session(p_token_hash bytea) returns void
language sql security definer set search_path = '' as $$ delete from institutify_core.sessions where token_hash = p_token_hash $$;
create function institutify_core.read_link(p_school uuid, p_token_hash bytea)
returns table (user_id uuid, full_name text, sign_in_as text, first_time boolean)
language sql stable security definer set search_path = '' as $$
  select k.user_id, m.full_name, coalesce(l.email, l.phone), l.password_hash is null
  from institutify_core.sign_in_links k join institutify_core.logins l on l.user_id = k.user_id
  join institutify.memberships m on m.user_id = k.user_id and m.status = 'active'
  join institutify.schools s on s.id = k.school_id and s.status <> 'closed'
  where k.token_hash = p_token_hash and k.school_id = p_school and k.used_at is null and k.expires_at > now()
$$;
create function institutify_core.use_link(p_school uuid, p_token_hash bytea, p_password_hash text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_user uuid;
begin
  update institutify_core.sign_in_links k set used_at = now()
    where k.token_hash = p_token_hash and k.school_id = p_school and k.used_at is null and k.expires_at > now()
      and exists (select 1 from institutify.memberships m where m.user_id = k.user_id and m.status = 'active')
    returning k.user_id into v_user;
  if v_user is null then raise exception 'this link has been used or has ended. Ask the office for a new one'; end if;
  update institutify_core.logins set password_hash = p_password_hash where user_id = v_user;
  delete from institutify_core.sessions where user_id = v_user;
  delete from institutify_core.sign_in_attempts where user_id = v_user and not ok;
  return v_user;
end $$;
create function institutify_core.change_password(p_user uuid, p_new_hash text, p_keep_session bytea) returns void
language sql security definer set search_path = '' as $$
  update institutify_core.logins set password_hash = p_new_hash where user_id = p_user;
  delete from institutify_core.sessions where user_id = p_user and token_hash <> p_keep_session;
$$;
create function institutify_core.password_of(p_user uuid) returns text
language sql stable security definer set search_path = '' as $$ select password_hash from institutify_core.logins where user_id = p_user $$;

-- Rules for every table ----------------------------------------------------------
do $$ declare t text; begin
  foreach t in array array['schools','branches','campuses','memberships','roles','role_permissions','role_assignments','support_grants',
      'school_settings','classes','sections','students','enrollments','teaching_assignments','holidays',
      'guardians','student_guardians','fee_heads','fee_structures',
      'student_fee_adjustments','approval_rules','ledger_accounts','challans','payments',
      'cash_handovers','expenses','cash_day_closings'] loop
    execute format('create trigger audit after insert or update or delete on %I
                    for each row execute function institutify_core.audit()', t);
  end loop;
  foreach t in array array['branches','campuses','memberships','roles','role_permissions','role_assignments',
      'school_settings','classes','sections','students','enrollments','teaching_assignments','holidays',
      'attendance_sessions','attendance_marks','import_batches','guardians','student_guardians',
      'fee_heads','fee_structures','student_fee_adjustments','approval_rules'] loop
    execute format('create trigger guard before insert or update or delete on %I
                    for each row execute function institutify_core.guard_write()', t);
  end loop;
  -- Row level security on every table, and reading only. Writing goes through functions.
  for t in select c.relname from pg_class c where c.relnamespace = 'institutify'::regnamespace and c.relkind = 'r' loop
    execute format('alter table %I enable row level security', t);
    execute format('grant select on %I to institutify_user', t);
  end loop;
end $$;
revoke select on document_counters from institutify_user;
grant usage on schema institutify, institutify_core to institutify_user;
grant usage on schema institutify_core to institutify_app;
grant select on student_balances, charge_status to institutify_user;

create policy read on permissions for select to institutify_user using (true);
create policy read on role_templates for select to institutify_user using (true);
create policy read on setting_definitions for select to institutify_user using (true);
create policy read on schools for select to institutify_user using (id in (select institutify_core.my_school_ids()));
create policy read on campuses for select to institutify_user using (id in (select institutify_core.my_campus_ids()));
create policy read on branches for select to institutify_user
  using (id in (select c.branch_id from campuses c where c.id in (select institutify_core.my_campus_ids())));
create policy read on classes for select to institutify_user using (school_id in (select institutify_core.my_school_ids()));
create policy read on roles for select to institutify_user using (school_id in (select institutify_core.my_school_ids()));
create policy read on memberships for select to institutify_user using (school_id in (select institutify_core.my_school_ids()));
create policy read on holidays for select to institutify_user using (school_id in (select institutify_core.my_school_ids()));
create policy read on role_permissions for select to institutify_user using (school_id in (select institutify_core.school_ids('roles.manage')));
create policy read on role_assignments for select to institutify_user
  using (membership_id in (select id from memberships where user_id = (select institutify_core.uid()))
         or school_id in (select institutify_core.school_ids('staff.read')));
create policy read on support_grants for select to institutify_user using (school_id in (select institutify_core.school_ids('support.grant')));
create policy read on school_settings for select to institutify_user using (school_id in (select institutify_core.my_school_ids()));
create policy read on sections for select to institutify_user
  using (id in (select institutify_core.section_ids('students.read')) or campus_id in (select institutify_core.campus_ids('classes.manage')));
create policy read on teaching_assignments for select to institutify_user
  using (section_id in (select institutify_core.section_ids('students.read')) or section_id in (select institutify_core.office_section_ids('classes.manage')));
create policy read on students for select to institutify_user using (id in (select institutify_core.student_ids('students.read')));
create policy read on enrollments for select to institutify_user
  using (section_id in (select institutify_core.office_section_ids('students.read'))
         or ((ends_on is null or ends_on >= current_date - 31) and section_id in (select institutify_core.own_section_ids('students.read'))));
create policy read on student_guardians for select to institutify_user using (student_id in (select institutify_core.student_ids('contacts.read')));
create policy read on guardians for select to institutify_user using (id in (select institutify_core.guardian_ids()));
create policy read on import_batches for select to institutify_user using (campus_id in (select institutify_core.campus_ids('students.manage')));
create policy read on import_profiles for select to institutify_user
  using (school_id in (select h.school_id from institutify_core.held('students.manage') h));
create policy read on attendance_sessions for select to institutify_user using (section_id in (select institutify_core.section_ids('attendance.read')));
create policy read on attendance_marks for select to institutify_user using (section_id in (select institutify_core.section_ids('attendance.read')));
create policy read on attendance_mark_changes for select to institutify_user using (section_id in (select institutify_core.section_ids('attendance.read')));
create policy read on ledger_accounts for select to institutify_user using (branch_id in (select institutify_core.branch_ids('money.read')));
create policy read on journal_entries for select to institutify_user using (branch_id in (select institutify_core.branch_ids('money.read')));
create policy read on journal_lines for select to institutify_user using (branch_id in (select institutify_core.branch_ids('money.read')));
create policy read on payments for select to institutify_user using (branch_id in (select institutify_core.branch_ids('money.read')));
-- The reviewer reads what changed in the rules and the money, not children's details.
create policy read on audit_log for select to institutify_user
  using (school_id in (select institutify_core.school_ids('audit.read'))
         and (table_name not in ('students','guardians','student_guardians','enrollments')
              or school_id in (select institutify_core.school_ids('contacts.read'))));
-- The other money tables have no policy yet, so they show nothing. Phase 2 adds each with its test.

-- Postgres lets everyone run a new function. Take that away, then give back a short list.
revoke execute on all functions in schema institutify, institutify_core, institutify_platform from public;
grant execute on function institutify_core.uid(), institutify_core.held(text), institutify_core.school_ids(text), institutify_core.branch_ids(text),
  institutify_core.campus_ids(text), institutify_core.section_ids(text), institutify_core.office_section_ids(text),
  institutify_core.own_section_ids(text, boolean), institutify_core.student_ids(text), institutify_core.guardian_ids(),
  institutify_core.my_school_ids(), institutify_core.my_campus_ids(),
  institutify_core.member_id(uuid), institutify_core.today(uuid), institutify_core.setting(uuid, uuid, text, date),
  institutify_core.has_module(uuid, text), institutify_core.is_school_day(uuid, date) to institutify_user;
grant execute on all functions in schema institutify to institutify_user;   -- each one checks the caller itself
grant execute on function institutify_core.school_by_slug(text), institutify_core.sign_in_lookup(uuid, text, bytea),
  institutify_core.note_sign_in(uuid, uuid, bytea, boolean), institutify_core.start_session(uuid, uuid, bytea, text),
  institutify_core.read_session(uuid, bytea), institutify_core.end_session(bytea), institutify_core.read_link(uuid, bytea),
  institutify_core.use_link(uuid, bytea, text), institutify_core.change_password(uuid, text, bytea), institutify_core.password_of(uuid)
  to institutify_app;
