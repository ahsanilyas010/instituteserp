-- Institutify 004: daily student attendance.
set local search_path = institutify, extensions;

create table holidays (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools, branch_id uuid,   -- null = the whole school
  from_date date not null, to_date date not null, name text not null check (length(trim(name)) > 0),
  check (to_date between from_date and from_date + 120),
  foreign key (school_id, branch_id) references branches (school_id, id)
);
-- A row here means the class was sent. While the teacher is still marking, the marks are on the phone.
create table attendance_sessions (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null, section_id uuid not null, on_date date not null,
  submitted_by uuid not null, submitted_at timestamptz not null default now(),
  phone_time timestamptz,                      -- when Submit was pressed, by the phone's clock
  request_key uuid not null unique,            -- made on the phone, so a retry counts once
  unique (section_id, on_date),
  unique (school_id, id, section_id, on_date),
  foreign key (school_id, section_id) references sections (school_id, id),
  foreign key (school_id, submitted_by) references memberships (school_id, id)
);
create index on attendance_sessions (school_id, on_date);
create table attendance_marks (
  school_id uuid not null, session_id uuid not null, section_id uuid not null, on_date date not null,
  student_id uuid not null,
  status text not null check (status in ('present','absent','late','leave')),
  primary key (session_id, student_id),
  unique (student_id, on_date),                -- one mark a day, even if the student moved section
  foreign key (school_id, session_id, section_id, on_date) references attendance_sessions (school_id, id, section_id, on_date),
  foreign key (school_id, student_id) references students (school_id, id)
);
create index on attendance_marks (section_id, on_date);
create table attendance_mark_changes (
  id bigint generated always as identity primary key,
  school_id uuid not null, session_id uuid not null, section_id uuid not null, student_id uuid not null, on_date date not null,
  old_status text not null, new_status text not null,
  reason text not null, changed_by uuid not null, changed_at timestamptz not null default now(),
  foreign key (session_id, student_id) references attendance_marks (session_id, student_id),
  foreign key (school_id, changed_by) references memberships (school_id, id)
);
create index on attendance_mark_changes (session_id);
create trigger no_change before update or delete on attendance_mark_changes
  for each row execute function institutify_core.block_change();

create function institutify_core.log_mark_change() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status = old.status then return null; end if;
  insert into institutify.attendance_mark_changes (school_id, session_id, section_id, student_id, on_date, old_status, new_status, reason, changed_by)
  values (new.school_id, new.session_id, new.section_id, new.student_id, new.on_date, old.status, new.status,
          current_setting('institutify.reason', true), institutify_core.member_id(new.school_id));
  return null;
end $$;
create trigger log_change after update on attendance_marks
  for each row execute function institutify_core.log_mark_change();

-- Is the school open for this branch on this day? No choice of weekly days off = open every day.
create function institutify_core.is_school_day(p_branch uuid, p_on date) returns boolean
language sql stable security definer set search_path = '' as $$
  select not exists (select 1 from institutify.holidays h where h.school_id = b.school_id
                     and (h.branch_id is null or h.branch_id = b.id) and p_on between h.from_date and h.to_date)
     and not (extract(isodow from p_on)::int = any (case institutify_core.setting(b.school_id, b.id, 'school.days_off', p_on) #>> '{}'
           when 'sunday' then array[7] when 'saturday_sunday' then array[6,7]
           when 'friday' then array[5] when 'friday_saturday' then array[5,6] else array[]::int[] end))
  from institutify.branches b where b.id = p_branch
$$;

-- p_marks: [{"student":uuid,"status":"present"}, ...]
create function submit_attendance(p_section uuid, p_date date, p_marks jsonb, p_phone_time timestamptz, p_key uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare s institutify.sections; v_id uuid; v_me uuid; v_missing int; v_today date; v_days int; x institutify.attendance_sessions;
begin
  select * into s from institutify.sections where id = p_section for update;   -- one submission at a time per class
  if s.id is null or not (s.campus_id in (select institutify_core.campus_ids('attendance.take'))
                          or s.id in (select institutify_core.own_section_ids('attendance.take', true))) then
    raise exception 'only the class teacher or the office can send attendance for this class' using errcode = '42501';
  end if;
  v_me := institutify_core.member_id(s.school_id);
  select * into x from institutify.attendance_sessions where section_id = p_section and on_date = p_date;
  if x.request_key = p_key and x.submitted_by = v_me then return x.id; end if;   -- the same send, twice
  perform institutify_core.need_open('attendance.take', s.school_id);
  if x.id is not null then
    raise exception 'attendance for this day was already sent by %',
      (select full_name from institutify.memberships where id = x.submitted_by) using errcode = 'P0001', hint = 'already_sent';
  end if;
  v_today := institutify_core.today(s.school_id);
  v_days := (institutify_core.setting(s.school_id, s.branch_id, 'attendance.accept_days', v_today))::int;
  if p_date > v_today then raise exception 'attendance cannot be sent for a day that has not come'; end if;
  if p_date < v_today - v_days then raise exception 'attendance can be sent up to % days late. Ask the office', v_days; end if;
  insert into institutify.attendance_sessions (school_id, section_id, on_date, submitted_by, phone_time, request_key)
  values (s.school_id, p_section, p_date, v_me, p_phone_time, p_key) returning id into v_id;
  -- Only students of this class on that day. A child who moved away while the phone was offline is skipped.
  insert into institutify.attendance_marks (school_id, session_id, section_id, on_date, student_id, status)
  select s.school_id, v_id, p_section, p_date, e.student_id, m.status
  from institutify.enrollments e
  join jsonb_to_recordset(p_marks) as m(student uuid, status text) on m.student = e.student_id
  where e.section_id = p_section and daterange(e.starts_on, e.ends_on, '[]') @> p_date and m.status is not null;
  select count(*) into v_missing from institutify.enrollments e
    where e.section_id = p_section and daterange(e.starts_on, e.ends_on, '[]') @> p_date
      and not exists (select 1 from institutify.attendance_marks m where m.session_id = v_id and m.student_id = e.student_id);
  if v_missing > 0 then
    raise exception '% still % no mark', v_missing || case when v_missing = 1 then ' student' else ' students' end,
      case when v_missing = 1 then 'has' else 'have' end using errcode = 'P0001', hint = 'unmarked';
  end if;
  if not exists (select 1 from institutify.attendance_marks where session_id = v_id) then raise exception 'this class has no students on that day'; end if;
  return v_id;
end $$;

-- The class teacher can fix a mark on the same day. After that it is the office's job.
create function correct_mark(p_session uuid, p_student uuid, p_status text, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare x institutify.attendance_sessions;
begin
  select * into x from institutify.attendance_sessions where id = p_session;
  if not (x.section_id in (select institutify_core.office_section_ids('attendance.correct'))
          or (x.on_date = institutify_core.today(x.school_id)
              and x.section_id in (select institutify_core.own_section_ids('attendance.take', true)))) then
    raise exception 'you cannot change this mark. The class teacher can on the same day, and the office later' using errcode = '42501';
  end if;
  perform institutify_core.need_open('attendance.take', x.school_id);
  perform institutify_core.need_reason(p_reason);
  update institutify.attendance_marks set status = p_status where session_id = p_session and student_id = p_student;
  if not found then raise exception 'this student has no mark on that day'; end if;
end $$;

create function add_holiday(p_school uuid, p_branch uuid, p_from date, p_to date, p_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if p_branch is null then perform institutify_core.need_school('classes.manage', p_school);
  else perform institutify_core.need('classes.manage', p_branch); end if;
  insert into institutify.holidays (school_id, branch_id, from_date, to_date, name)
  values (p_school, p_branch, p_from, coalesce(p_to, p_from), trim(p_name)) returning id into v_id;
  return v_id;
end $$;
create function remove_holiday(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare h institutify.holidays;
begin
  select * into h from institutify.holidays where id = p_id;
  if h.branch_id is null then perform institutify_core.need_school('classes.manage', h.school_id);
  else perform institutify_core.need('classes.manage', h.branch_id); end if;
  delete from institutify.holidays where id = p_id;
end $$;

-- One line per class for a day: what the office looks at every morning.
create function attendance_day(p_school uuid, p_on date)
returns table (section_id uuid, branch text, campus text, class text, section text, class_teacher text, students bigint,
               school_day boolean, session_id uuid, submitted_at timestamptz, submitted_by text,
               present bigint, absent bigint, late bigint, on_leave bigint)
language sql stable security definer set search_path = '' as $$
  select s.id, b.name, k.name, c.name, s.name, tm.full_name, e.n, institutify_core.is_school_day(b.id, p_on),
         x.id, x.submitted_at, sm.full_name, coalesce(a.p, 0), coalesce(a.a, 0), coalesce(a.l, 0), coalesce(a.v, 0)
  from institutify.sections s
  join institutify.classes c on c.id = s.class_id
  join institutify.campuses k on k.id = s.campus_id
  join institutify.branches b on b.id = s.branch_id
  join lateral (select count(*) as n from institutify.enrollments e
                where e.section_id = s.id and daterange(e.starts_on, e.ends_on, '[]') @> p_on) e on e.n > 0
  left join institutify.teaching_assignments t on t.section_id = s.id and t.is_class_teacher
    and t.starts_on <= p_on and (t.ends_on is null or t.ends_on >= p_on)
  left join institutify.memberships tm on tm.id = t.membership_id
  left join institutify.attendance_sessions x on x.section_id = s.id and x.on_date = p_on
  left join institutify.memberships sm on sm.id = x.submitted_by
  left join lateral (select count(*) filter (where m.status = 'present') as p, count(*) filter (where m.status = 'absent') as a,
                            count(*) filter (where m.status = 'late') as l, count(*) filter (where m.status = 'leave') as v
                     from institutify.attendance_marks m where m.session_id = x.id) a on true
  where s.school_id = p_school and s.id in (select institutify_core.section_ids('attendance.read'))
  order by b.name, k.name, c.sort_order, c.name, s.name
$$;
