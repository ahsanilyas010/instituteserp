-- Institutify 002: classes, sections, students, guardians, who teaches what, and import.
set local search_path = institutify, extensions;

create table classes (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools,
  name text not null check (length(trim(name)) > 0), sort_order int not null,
  unique (school_id, id)
);
create unique index one_class_name on classes (school_id, lower(name));   -- "Prep" and "PREP" are one class
create table sections (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null, branch_id uuid not null, campus_id uuid not null,
  class_id uuid not null, academic_year text not null check (length(trim(academic_year)) > 0),
  name text not null check (length(trim(name)) > 0),
  group_label text,                            -- for schools whose campus has wings
  unique (school_id, id), unique (school_id, branch_id, campus_id, id),
  foreign key (school_id, branch_id, campus_id) references campuses (school_id, branch_id, id),
  foreign key (school_id, class_id) references classes (school_id, id)
);
create unique index one_section_name on sections (campus_id, class_id, academic_year, lower(name));
-- A student row holds what does not change. Where the student sits is an enrolment.
create table students (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools,
  admission_no text not null check (length(trim(admission_no)) > 0),
  full_name text not null check (length(trim(full_name)) > 0),
  father_name text, gender text check (gender in ('male','female')), date_of_birth date,
  admission_date date not null,
  unique (school_id, id), unique (school_id, admission_no)
);
create table enrollments (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null, student_id uuid not null,
  branch_id uuid not null, campus_id uuid not null,
  section_id uuid not null,
  starts_on date not null, ends_on date,
  end_reason text check (end_reason in ('promoted','section_change','transferred','left')),
  check (ends_on is null or ends_on >= starts_on),
  check ((ends_on is null) = (end_reason is null)),
  unique (school_id, id),
  foreign key (school_id, student_id) references students (school_id, id),
  foreign key (school_id, branch_id, campus_id, section_id)
    references sections (school_id, branch_id, campus_id, id),
  -- a student can never be in two sections on the same day
  exclude using gist (student_id with =, daterange(starts_on, ends_on, '[]') with &&)
);
create index on enrollments (section_id, student_id);
create index on enrollments (campus_id, section_id) where ends_on is null;

-- One guardian row per phone number in a school, so brothers and sisters share it.
create table guardians (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools,
  user_id uuid,                                -- set when they first sign in (phase 3)
  full_name text not null check (length(trim(full_name)) > 0),
  phone text not null check (phone ~ '^\+[1-9][0-9]{7,14}$'),
  unique (school_id, id), unique (school_id, phone)
);
create table student_guardians (
  school_id uuid not null, student_id uuid not null, guardian_id uuid not null,
  relation text not null, portal_access boolean not null default true,
  receives_fee_messages boolean not null default true,
  primary key (student_id, guardian_id),
  foreign key (school_id, student_id) references students (school_id, id),
  foreign key (school_id, guardian_id) references guardians (school_id, id)
);
create index on student_guardians (guardian_id);

create table teaching_assignments (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null, section_id uuid not null, membership_id uuid not null,
  subject text, is_class_teacher boolean not null default false,
  starts_on date not null, ends_on date,
  check (ends_on is null or ends_on >= starts_on),
  check (is_class_teacher or subject is not null),
  foreign key (school_id, section_id) references sections (school_id, id),
  foreign key (school_id, membership_id) references memberships (school_id, id)
);
create unique index one_class_teacher on teaching_assignments (section_id) where is_class_teacher and ends_on is null;
create unique index one_row_per_subject on teaching_assignments (section_id, membership_id, coalesce(subject, '')) where ends_on is null;
create index on teaching_assignments (membership_id) where ends_on is null;

-- Import: the file is read by the web server, kept here as a draft, checked, then posted
-- in one step. Nothing reaches the student list before that.
create table import_profiles (                 -- remembers how a school's columns match
  school_id uuid not null references schools, kind text not null check (kind = 'students'),
  mapping jsonb not null, updated_at timestamptz not null default now(),
  primary key (school_id, kind)
);
create table import_batches (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null, campus_id uuid not null,
  kind text not null check (kind = 'students'), academic_year text not null,
  file_name text not null, row_count int not null,
  rows jsonb not null,                         -- emptied when posted or thrown away
  status text not null default 'draft' check (status in ('draft','posted','discarded')),
  created_by uuid not null, created_at timestamptz not null default now(),
  posted_by uuid, posted_at timestamptz,
  foreign key (school_id, campus_id) references campuses (school_id, id),
  foreign key (school_id, created_by) references memberships (school_id, id),
  foreign key (school_id, posted_by) references memberships (school_id, id)
);

-- Which sections, and which students -----------------------------------------
create function institutify_core.office_section_ids(p_permission text) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select s.id from institutify.sections s where s.campus_id in (select institutify_core.campus_ids(p_permission))
$$;
create function institutify_core.own_section_ids(p_permission text, p_class_teacher_only boolean default false) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select s.id from institutify_core.held(p_permission) h
  join institutify.teaching_assignments t on t.membership_id = h.membership_id
   and t.starts_on <= institutify_core.today(h.school_id)
   and (t.ends_on is null or t.ends_on >= institutify_core.today(h.school_id))
   and (t.is_class_teacher or not p_class_teacher_only)
  join institutify.sections s on s.id = t.section_id
   and (h.branch_id is null or h.branch_id = s.branch_id)
   and (h.campus_id is null or h.campus_id = s.campus_id)
  where h.own_classes
$$;
create function institutify_core.section_ids(p_permission text) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select institutify_core.office_section_ids(p_permission) union select institutify_core.own_section_ids(p_permission)
$$;
-- A teacher sees who is in the class, or was in the last month: a late register still needs
-- the child who left yesterday. The office sees everyone who ever was.
create function institutify_core.student_ids(p_permission text) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select e.student_id from institutify.enrollments e
  where e.section_id in (select institutify_core.office_section_ids(p_permission))
  union
  select e.student_id from institutify.enrollments e
  where (e.ends_on is null or e.ends_on >= current_date - 31) and e.section_id in (select institutify_core.own_section_ids(p_permission))
$$;
create function institutify_core.guardian_ids() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select distinct sg.guardian_id from institutify.student_guardians sg
  where sg.student_id in (select institutify_core.student_ids('contacts.read'))
$$;

-- "0300 1234567", "92-300-1234567" and "+92 300 1234567" are one number.
create function institutify_core.clean_phone(p_text text, p_dial_code text) returns text
language sql immutable set search_path = '' as $$
  select case when x.full ~ '^\+[1-9][0-9]{7,14}$' then x.full end from (
    select case
      when p_text ~ '[A-Za-z]' then null
      when trim(p_text) like '+%' then '+' || d
      when d like '00%' then '+' || substr(d, 3)
      when d like '0%' then '+' || p_dial_code || substr(d, 2)
      when d like p_dial_code || '%' and length(d) > 10 then '+' || d
      else '+' || p_dial_code || d end as full
    from (select regexp_replace(coalesce(p_text, ''), '[^0-9]', '', 'g') as d) q) x
$$;

-- Classes and sections --------------------------------------------------------
create function add_campus(p_branch uuid, p_name text, p_kind text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  perform institutify_core.need('structure.manage', p_branch);
  insert into institutify.campuses (school_id, branch_id, name, kind)
  select school_id, id, trim(p_name), p_kind from institutify.branches where id = p_branch returning id into v_id;
  return v_id;
end $$;
create function rename_place(p_id uuid, p_name text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_branch uuid;
begin
  select id into v_branch from institutify.branches where id = p_id
    union all select branch_id from institutify.campuses where id = p_id limit 1;
  perform institutify_core.need('structure.manage', v_branch);
  update institutify.branches set name = trim(p_name) where id = p_id;
  update institutify.campuses set name = trim(p_name) where id = p_id;
end $$;
-- Play group, Nursery, KG, 1, 2 ... 10. A guess that the school can change.
create function institutify_core.class_order(p_name text) returns int
language sql immutable set search_path = '' as $$
  select 10 * (case when p_name ~* 'play' then 1 when p_name ~* 'nurs' then 10
    when p_name ~* '(kg|k\.g|prep|kinder|recep|mont)' then 20 + coalesce(left(substring(p_name from '[0-9]+'), 1)::int, 0)
    when p_name ~ '[0-9]' then 100 + left(substring(p_name from '[0-9]+'), 3)::int else 90 end)
$$;
create function add_class(p_school uuid, p_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  perform institutify_core.need_somewhere('classes.manage', p_school);
  insert into institutify.classes (school_id, name, sort_order)
  values (p_school, trim(p_name), institutify_core.class_order(p_name)) returning id into v_id;
  return v_id;
end $$;
create function move_class(p_class uuid, p_up boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare v_school uuid;
begin
  select school_id into v_school from institutify.classes where id = p_class;
  perform institutify_core.need_somewhere('classes.manage', v_school);
  update institutify.classes c set sort_order = 10 * x.pos + case when c.id = p_class then case when p_up then -15 else 15 end else 0 end
  from (select id, row_number() over (order by sort_order, name) as pos from institutify.classes where school_id = v_school) x
  where x.id = c.id;
end $$;
create function add_section(p_campus uuid, p_class uuid, p_year text, p_name text, p_group text default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  perform institutify_core.need_campus('classes.manage', p_campus);
  insert into institutify.sections (school_id, branch_id, campus_id, class_id, academic_year, name, group_label)
  select school_id, branch_id, id, p_class, trim(p_year), trim(p_name), nullif(trim(p_group), '')
  from institutify.campuses where id = p_campus returning id into v_id;
  return v_id;
end $$;
create function set_teaching(p_section uuid, p_member uuid, p_subject text, p_class_teacher boolean) returns uuid
language plpgsql security definer set search_path = '' as $$
declare s institutify.sections; v_id uuid; v_today date;
begin
  select * into s from institutify.sections where id = p_section for update;
  perform institutify_core.need_campus('classes.manage', s.campus_id);
  v_today := institutify_core.today(s.school_id);
  if not exists (select 1 from institutify.memberships where id = p_member and school_id = s.school_id and status = 'active') then
    raise exception 'this person does not have an active sign-in in this school';
  end if;
  -- the person must be able to see the class once it is given to them
  if not exists (select 1 from institutify.role_assignments ra
                 join institutify.role_permissions rp on rp.role_id = ra.role_id and rp.permission_key = 'attendance.take'
                 where ra.membership_id = p_member and (ra.branch_id is null or ra.branch_id = s.branch_id)
                   and (ra.campus_id is null or ra.campus_id = s.campus_id)) then
    raise exception 'this person has no teaching role in this campus. Give them the role first';
  end if;
  if p_class_teacher then                      -- one class teacher at a time; the old one ends
    delete from institutify.teaching_assignments where section_id = p_section and is_class_teacher and ends_on is null and starts_on = v_today;
    update institutify.teaching_assignments set ends_on = v_today - 1
      where section_id = p_section and is_class_teacher and ends_on is null;
  end if;
  insert into institutify.teaching_assignments (school_id, section_id, membership_id, subject, is_class_teacher, starts_on)
  values (s.school_id, p_section, p_member, nullif(trim(p_subject), ''), p_class_teacher, v_today) returning id into v_id;
  return v_id;
end $$;
create function end_teaching(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare t institutify.teaching_assignments; v_today date;
begin
  select * into t from institutify.teaching_assignments where id = p_id for update;
  perform institutify_core.need_campus('classes.manage', (select campus_id from institutify.sections where id = t.section_id));
  v_today := institutify_core.today(t.school_id);
  if t.starts_on >= v_today then delete from institutify.teaching_assignments where id = p_id;
  else update institutify.teaching_assignments set ends_on = v_today - 1 where id = p_id and ends_on is null; end if;
end $$;

-- Students ---------------------------------------------------------------------
create function institutify_core.link_guardian(p_school uuid, p_student uuid, p_name text, p_phone text, p_relation text,
                                               p_check_name boolean default true) returns uuid
language plpgsql set search_path = '' as $$
declare v_id uuid; v_phone text; v_known text;
begin
  v_phone := institutify_core.clean_phone(p_phone, (select dial_code from institutify.schools where id = p_school));
  if v_phone is null then raise exception 'the guardian''s phone number is not complete: %', coalesce(nullif(trim(p_phone), ''), 'empty'); end if;
  if length(trim(coalesce(p_name, ''))) = 0 then raise exception 'the guardian needs a name'; end if;
  insert into institutify.guardians (school_id, full_name, phone) values (p_school, trim(p_name), v_phone)
    on conflict (school_id, phone) do nothing;  -- a brother or sister may already be here
  select id, full_name into v_id, v_known from institutify.guardians where school_id = p_school and phone = v_phone;
  -- One wrong digit would one day show a child to another family, so a person must look.
  if p_check_name and lower(v_known) <> lower(trim(p_name)) then
    raise exception 'this phone number is already saved for %. If it is the same person, use that name. If not, check the number', v_known;
  end if;
  insert into institutify.student_guardians (school_id, student_id, guardian_id, relation)
  values (p_school, p_student, v_id, lower(coalesce(nullif(trim(p_relation), ''), 'guardian')))
    on conflict (student_id, guardian_id) do update set relation = excluded.relation;
  return v_id;
end $$;
create function institutify_core.admit(p_section uuid, p_admission_no text, p_name text, p_father text, p_gender text,
                                       p_born date, p_admitted date) returns uuid
language plpgsql set search_path = '' as $$
declare s institutify.sections; v_id uuid;
begin
  select * into s from institutify.sections where id = p_section;
  if p_admitted > institutify_core.today(s.school_id) + 120 then raise exception 'the admission date is too far ahead'; end if;
  if p_born is not null and p_born >= p_admitted then raise exception 'the date of birth must be before the admission date'; end if;
  insert into institutify.students (school_id, admission_no, full_name, father_name, gender, date_of_birth, admission_date)
  values (s.school_id, trim(p_admission_no), trim(p_name), nullif(trim(p_father), ''), p_gender, p_born, p_admitted)
  returning id into v_id;
  insert into institutify.enrollments (school_id, student_id, branch_id, campus_id, section_id, starts_on)
  values (s.school_id, v_id, s.branch_id, s.campus_id, s.id, p_admitted);
  return v_id;
end $$;
-- p_guardians: [{"name":..,"phone":..,"relation":..}, ...]
create function admit_student(p_section uuid, p_admission_no text, p_name text, p_father text, p_gender text,
                              p_born date, p_admitted date, p_guardians jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid; g jsonb; v_school uuid;
begin
  perform institutify_core.need_campus('students.manage', (select campus_id from institutify.sections where id = p_section));
  select school_id into v_school from institutify.sections where id = p_section;
  v_id := institutify_core.admit(p_section, p_admission_no, p_name, p_father, p_gender, p_born, p_admitted);
  for g in select * from jsonb_array_elements(coalesce(p_guardians, '[]')) loop
    perform institutify_core.link_guardian(v_school, v_id, g->>'name', g->>'phone', g->>'relation');
  end loop;
  return v_id;
end $$;
-- The campus the student is in now, or was in last.
create function institutify_core.need_student(p_permission text, p_student uuid) returns institutify.enrollments
language plpgsql stable set search_path = '' as $$
declare e institutify.enrollments;
begin
  select * into e from institutify.enrollments where student_id = p_student order by starts_on desc limit 1;
  perform institutify_core.need_campus(p_permission, e.campus_id);
  return e;
end $$;
create function update_student(p_student uuid, p_admission_no text, p_name text, p_father text, p_gender text, p_born date) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform institutify_core.need_student('students.manage', p_student);
  update institutify.students set admission_no = trim(p_admission_no), full_name = trim(p_name),
    father_name = nullif(trim(p_father), ''), gender = p_gender, date_of_birth = p_born where id = p_student;
end $$;
-- To another section, or back into the school after leaving. The old row closes the day before.
create function move_student(p_student uuid, p_section uuid, p_on date, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare e institutify.enrollments; s institutify.sections;
begin
  perform 1 from institutify.students where id = p_student for update;
  e := institutify_core.need_student('students.manage', p_student);
  select * into s from institutify.sections where id = p_section;
  perform institutify_core.need_campus('students.manage', s.campus_id);
  perform institutify_core.need_reason(p_reason);
  if p_on > institutify_core.today(e.school_id) then raise exception 'choose today or an earlier day'; end if;
  if e.ends_on is null then
    if e.section_id = p_section then raise exception 'the student is already in this section'; end if;
    if exists (select 1 from institutify.attendance_marks where student_id = p_student and on_date >= p_on) then
      raise exception 'attendance is already marked on or after that day. Choose a later day';
    end if;
    if p_on <= e.starts_on then                -- put in the wrong section by mistake: correct the row itself
      update institutify.enrollments set branch_id = s.branch_id, campus_id = s.campus_id, section_id = s.id where id = e.id;
      return;
    end if;
    update institutify.enrollments set ends_on = p_on - 1, end_reason = 'section_change' where id = e.id;
  elsif p_on <= e.ends_on then
    raise exception 'the student left on %. Choose a later day', to_char(e.ends_on, 'DD Mon YYYY');
  end if;
  insert into institutify.enrollments (school_id, student_id, branch_id, campus_id, section_id, starts_on)
  values (s.school_id, p_student, s.branch_id, s.campus_id, s.id, p_on);
end $$;
create function mark_left(p_student uuid, p_last_day date, p_kind text, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare e institutify.enrollments;
begin
  perform 1 from institutify.students where id = p_student for update;
  e := institutify_core.need_student('students.manage', p_student);
  perform institutify_core.need_reason(p_reason);
  if e.ends_on is not null then raise exception 'this student has already left'; end if;
  if p_kind not in ('left', 'transferred') then raise exception 'choose left or transferred'; end if;
  if p_last_day > institutify_core.today(e.school_id) or p_last_day < e.starts_on then
    raise exception 'the last day must be between % and today', to_char(e.starts_on, 'DD Mon YYYY');
  end if;
  if exists (select 1 from institutify.attendance_marks where student_id = p_student and on_date > p_last_day) then
    raise exception 'attendance is already marked after that day';
  end if;
  update institutify.enrollments set ends_on = p_last_day, end_reason = p_kind where id = e.id;
end $$;
create function save_guardian(p_student uuid, p_name text, p_phone text, p_relation text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare e institutify.enrollments;
begin
  e := institutify_core.need_student('students.manage', p_student);
  return institutify_core.link_guardian(e.school_id, p_student, p_name, p_phone, p_relation);
end $$;
create function update_guardian(p_guardian uuid, p_student uuid, p_name text, p_phone text, p_relation text) returns void
language plpgsql security definer set search_path = '' as $$
declare e institutify.enrollments; v_phone text;
begin
  e := institutify_core.need_student('students.manage', p_student);
  if not exists (select 1 from institutify.student_guardians where student_id = p_student and guardian_id = p_guardian) then
    raise exception 'this guardian is not on this student';
  end if;
  v_phone := institutify_core.clean_phone(p_phone, (select dial_code from institutify.schools where id = e.school_id));
  if v_phone is null then raise exception 'the guardian''s phone number is not complete'; end if;
  update institutify.guardians set full_name = trim(p_name), phone = v_phone where id = p_guardian;
  update institutify.student_guardians set relation = lower(coalesce(nullif(trim(p_relation), ''), 'guardian'))
    where student_id = p_student and guardian_id = p_guardian;
end $$;
create function unlink_guardian(p_student uuid, p_guardian uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform institutify_core.need_student('students.manage', p_student);
  perform institutify_core.need_reason(p_reason);
  delete from institutify.student_guardians where student_id = p_student and guardian_id = p_guardian;
end $$;

-- Import -------------------------------------------------------------------------
-- rows: [{"n":2,"admission_no":..,"name":..,"class":..,"section":..,"admitted":"2026-04-01",
--         "father":..,"gender":..,"born":..,"guardian":..,"phone":..,"relation":..}, ...]
create function start_import(p_campus uuid, p_year text, p_file text, p_rows jsonb, p_mapping jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_school uuid;
begin
  perform institutify_core.need_campus('students.manage', p_campus);
  select school_id into v_school from institutify.campuses where id = p_campus;
  if jsonb_array_length(p_rows) = 0 then raise exception 'the file has no students in it'; end if;
  if jsonb_array_length(p_rows) > 5000 then raise exception 'bring in at most 5,000 students at a time'; end if;
  if length(trim(coalesce(p_year, ''))) = 0 then raise exception 'choose the academic year first'; end if;
  insert into institutify.import_profiles (school_id, kind, mapping) values (v_school, 'students', p_mapping)
    on conflict (school_id, kind) do update set mapping = excluded.mapping, updated_at = now();
  insert into institutify.import_batches (school_id, campus_id, kind, academic_year, file_name, row_count, rows, created_by)
  values (v_school, p_campus, 'students', trim(p_year), p_file, jsonb_array_length(p_rows), p_rows, institutify_core.member_id(v_school))
  returning id into v_id;
  return v_id;
end $$;
create function institutify_core.import_rows(p_batch uuid)
returns table (n int, admission_no text, name text, class text, section text, admitted text, father text,
               gender text, born text, guardian text, phone text, relation text)
language sql stable set search_path = '' as $$
  select (r->>'n')::int, nullif(trim(r->>'admission_no'), ''), nullif(trim(r->>'name'), ''),
         nullif(trim(r->>'class'), ''), nullif(trim(r->>'section'), ''), nullif(trim(r->>'admitted'), ''),
         nullif(trim(r->>'father'), ''), nullif(lower(trim(r->>'gender')), ''), nullif(trim(r->>'born'), ''),
         nullif(trim(r->>'guardian'), ''), nullif(trim(r->>'phone'), ''), nullif(trim(r->>'relation'), '')
  from institutify.import_batches b, jsonb_array_elements(b.rows) r where b.id = p_batch
$$;
create function institutify_core.is_date(p_text text) returns boolean language plpgsql immutable set search_path = '' as $$
begin perform p_text::date; return p_text ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'; exception when others then return false; end $$;
-- blocks = the import cannot be posted. The others are worth a look.
create function import_problems(p_batch uuid) returns table (row_no int, problem text, blocks boolean)
language plpgsql stable security definer set search_path = '' as $$
declare b institutify.import_batches; v_dial text;
begin
  select * into b from institutify.import_batches where id = p_batch;
  perform institutify_core.need_campus('students.manage', b.campus_id);
  select dial_code into v_dial from institutify.schools where id = b.school_id;
  return query
  with r as materialized (select * from institutify_core.import_rows(p_batch)),
  p as (
    select r.n, 'No name' as problem from r where r.name is null
    union all select r.n, 'No admission number' from r where r.admission_no is null
    union all select r.n, 'Admission number ' || r.admission_no || ' is in this file ' || count(*) over (partition by r.admission_no) || ' times'
      from r where r.admission_no in (select x.admission_no from r x group by 1 having count(*) > 1)
    union all select r.n, 'Admission number ' || r.admission_no || ' already belongs to ' || s.full_name
      from r join institutify.students s on s.school_id = b.school_id and s.admission_no = r.admission_no
    union all select r.n, 'No class' from r where r.class is null
    union all select r.n, 'No section' from r where r.section is null
    union all select r.n, 'Class ' || r.class || ' ' || r.section || ' does not exist in this campus for ' || b.academic_year
      from r where r.class is not null and r.section is not null and not exists (
        select 1 from institutify.sections s join institutify.classes c on c.id = s.class_id
        where s.campus_id = b.campus_id and s.academic_year = b.academic_year
          and lower(c.name) = lower(r.class) and lower(s.name) = lower(r.section))
    union all select r.n, 'No admission date' from r where r.admitted is null
    union all select r.n, 'Admission date is not a date: ' || r.admitted from r where r.admitted is not null and not institutify_core.is_date(r.admitted)
    union all select r.n, 'Admission date is too far ahead: ' || r.admitted from r
      where institutify_core.is_date(r.admitted) and r.admitted > to_char(institutify_core.today(b.school_id) + 120, 'YYYY-MM-DD')
    union all select r.n, 'Date of birth is not a date: ' || r.born from r where r.born is not null and not institutify_core.is_date(r.born)
    union all select r.n, 'Date of birth is after the admission date' from r
      where institutify_core.is_date(r.born) and institutify_core.is_date(r.admitted) and r.born >= r.admitted
    union all select r.n, 'Gender must be male or female, not ' || r.gender from r where r.gender is not null and r.gender not in ('male','female')
    union all select r.n, 'Phone number is not complete: ' || r.phone from r
      where r.phone is not null and institutify_core.clean_phone(r.phone, v_dial) is null
    union all select r.n, 'Guardian ' || r.guardian || ' has no phone number' from r where r.guardian is not null and r.phone is null
  ), g as (
    select r.n, institutify_core.clean_phone(r.phone, v_dial) as phone, coalesce(r.guardian, r.father) as who from r where r.phone is not null
  )
  select p.n, p.problem, true from p
  union all
  select g.n, 'Phone ' || g.phone || ' is also given for ' || o.who || '. They will be saved as one guardian', false
    from g join (select phone, min(who) as who from (
      select g.phone, g.who from g union all
      select x.phone, x.full_name from institutify.guardians x where x.school_id = b.school_id) q group by phone having count(distinct lower(who)) > 1) o using (phone)
    where lower(g.who) <> lower(o.who)
  order by 3 desc, 1, 2;
end $$;
-- For a new school: make the classes and sections that the file names.
create function import_make_sections(p_batch uuid) returns int
language plpgsql security definer set search_path = '' as $$
declare b institutify.import_batches; r record; v_class uuid; v_made int := 0;
begin
  select * into b from institutify.import_batches where id = p_batch and status = 'draft';
  if b.id is null then raise exception 'this import is already finished'; end if;
  perform institutify_core.need_campus('students.manage', b.campus_id);
  perform institutify_core.need_campus('classes.manage', b.campus_id);
  for r in select min(x.class) as class, min(x.section) as section from institutify_core.import_rows(p_batch) x
           where x.class is not null and x.section is not null group by lower(x.class), lower(x.section) order by 1, 2 loop
    select id into v_class from institutify.classes where school_id = b.school_id and lower(name) = lower(r.class);
    if v_class is null then v_class := institutify.add_class(b.school_id, r.class); end if;
    if not exists (select 1 from institutify.sections where campus_id = b.campus_id and class_id = v_class
                   and academic_year = b.academic_year and lower(name) = lower(r.section)) then
      perform institutify.add_section(b.campus_id, v_class, b.academic_year, r.section);
      v_made := v_made + 1;
    end if;
  end loop;
  return v_made;
end $$;
create function post_import(p_batch uuid) returns int
language plpgsql security definer set search_path = '' as $$
declare b institutify.import_batches; r record; v_student uuid; v_section uuid; v_n int := 0;
begin
  select * into b from institutify.import_batches where id = p_batch for update;
  perform institutify_core.need_campus('students.manage', b.campus_id);
  if b.status <> 'draft' then raise exception 'this import is already finished'; end if;
  if exists (select 1 from institutify.import_problems(p_batch) where blocks) then
    raise exception 'some rows still have problems. Nothing was saved';
  end if;
  perform set_config('institutify.reason', 'import: ' || b.file_name, true);
  for r in select * from institutify_core.import_rows(p_batch) order by n loop
    select s.id into v_section from institutify.sections s join institutify.classes c on c.id = s.class_id
      where s.campus_id = b.campus_id and s.academic_year = b.academic_year
        and lower(c.name) = lower(r.class) and lower(s.name) = lower(r.section);
    v_student := institutify_core.admit(v_section, r.admission_no, r.name, r.father, r.gender, r.born::date, r.admitted::date);
    if r.phone is not null then
      perform institutify_core.link_guardian(b.school_id, v_student,
        coalesce(r.guardian, r.father, 'Guardian of ' || r.name), r.phone,
        coalesce(r.relation, case when r.guardian is null and r.father is not null then 'father' end), false);
    end if;
    v_n := v_n + 1;
  end loop;
  -- the draft held children's details; the student list holds them now
  update institutify.import_batches set status = 'posted', rows = '[]',
    posted_by = institutify_core.member_id(b.school_id), posted_at = now() where id = p_batch;
  return v_n;
end $$;
create function discard_import(p_batch uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform institutify_core.need_campus('students.manage', (select campus_id from institutify.import_batches where id = p_batch));
  update institutify.import_batches set status = 'discarded', rows = '[]' where id = p_batch and status = 'draft';
end $$;
