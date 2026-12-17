-- ============================================================================
-- 0004 Attendance & shifts
-- Drivers clock in/out through RPCs only (server timestamps). Historical rows
-- are never editable by drivers; administrator corrections keep the original.
-- ============================================================================
set search_path = public, extensions;

create table public.shifts (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  start_time time not null,
  end_time time not null,
  grace_minutes int not null default 10 check (grace_minutes >= 0),
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);
create trigger audit_shifts after insert or update or delete on public.shifts for each row execute function app.audit_row();

create table public.shift_schedules (
  id uuid primary key default gen_random_uuid(),
  driver_id uuid not null references public.drivers (id) on delete cascade,
  shift_id uuid not null references public.shifts (id),
  work_date date not null,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (driver_id, work_date)
);
create index shift_schedules_date_idx on public.shift_schedules (work_date);
create trigger audit_shift_schedules after insert or update or delete on public.shift_schedules for each row execute function app.audit_row();

create table public.attendance (
  id uuid primary key default gen_random_uuid(),
  driver_id uuid not null references public.drivers (id) on delete cascade,
  work_date date not null,
  schedule_id uuid references public.shift_schedules (id) on delete set null,
  status text not null default 'present' check (status in ('present', 'late', 'absent', 'approved_leave')),
  clock_in timestamptz,
  clock_out timestamptz,
  clock_in_lat double precision,
  clock_in_lng double precision,
  late_minutes int not null default 0,
  overtime_minutes int not null default 0,
  worked_minutes int,
  source text not null default 'driver' check (source in ('driver', 'admin', 'system')),
  notes text,
  corrected boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (driver_id, work_date),
  check (clock_out is null or clock_in is null or clock_out >= clock_in)
);
create index attendance_date_idx on public.attendance (work_date, status);
create trigger attendance_touch before update on public.attendance for each row execute function app.touch_updated_at();
create trigger audit_attendance after insert or update or delete on public.attendance for each row execute function app.audit_row();

-- Every correction keeps the row as it was before the change.
create table public.attendance_corrections (
  id uuid primary key default gen_random_uuid(),
  attendance_id uuid not null references public.attendance (id) on delete cascade,
  original jsonb not null,
  corrected jsonb not null,
  reason text not null check (length(btrim(reason)) >= 3),
  corrected_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);
create trigger attendance_corrections_immutable before update or delete on public.attendance_corrections
  for each row execute function app.block_mutation();

-- Direct client writes to attendance are blocked; RPCs below are the only path.
create or replace function app.attendance_guard() returns trigger
language plpgsql set search_path = public as $$
begin
  if not app.is_trusted() then
    raise exception 'Attendance is recorded through clock-in/out or a logged correction' using errcode = '42501';
  end if;
  return coalesce(new, old);
end $$;
create trigger attendance_guard before insert or update or delete on public.attendance
  for each row execute function app.attendance_guard();

create or replace function app.ops_tz() returns text language sql stable security definer set search_path = public as $$
  select coalesce((select value ->> 'timezone' from public.system_settings where key = 'operations'), 'UTC')
$$;

-- Clock in (idempotent: calling twice on the same day returns the same row).
create or replace function public.clock_in(p_lat double precision default null, p_lng double precision default null)
returns public.attendance
language plpgsql security definer set search_path = public as $$
declare
  v_driver uuid := app.current_driver_id();
  v_tz text := app.ops_tz();
  v_now timestamptz := now();
  v_date date := (v_now at time zone app.ops_tz())::date;
  v_sched public.shift_schedules%rowtype;
  v_shift public.shifts%rowtype;
  v_late int := 0;
  v_row public.attendance;
begin
  if v_driver is null then raise exception 'Only drivers can clock in' using errcode = '42501'; end if;
  if (select employment_status from public.drivers where id = v_driver) <> 'active' then
    raise exception 'Your driver account is not active for duty' using errcode = '42501';
  end if;

  select * into v_row from public.attendance where driver_id = v_driver and work_date = v_date;
  if found and v_row.clock_in is not null then return v_row; end if;

  select * into v_sched from public.shift_schedules where driver_id = v_driver and work_date = v_date;
  if found then
    select * into v_shift from public.shifts where id = v_sched.shift_id;
    v_late := greatest(0, floor(extract(epoch from (v_now - ((v_date + v_shift.start_time) at time zone v_tz))) / 60)::int - v_shift.grace_minutes);
  end if;

  if exists (select 1 from public.attendance where driver_id = v_driver and work_date = v_date) then
    -- an 'absent'/'leave' row exists for today: driver arriving overrides only 'absent' auto-marks
    update public.attendance set clock_in = v_now, clock_in_lat = p_lat, clock_in_lng = p_lng, source = 'driver',
           status = case when v_late > 0 then 'late' else 'present' end, late_minutes = v_late, schedule_id = v_sched.id
     where driver_id = v_driver and work_date = v_date and status = 'absent' and source = 'system'
     returning * into v_row;
    if v_row.id is null then raise exception 'Attendance is already recorded for today; please contact your supervisor' using errcode = '23505'; end if;
  else
    insert into public.attendance (driver_id, work_date, schedule_id, status, clock_in, clock_in_lat, clock_in_lng, late_minutes, source)
    values (v_driver, v_date, v_sched.id, case when v_late > 0 then 'late' else 'present' end, v_now, p_lat, p_lng, v_late, 'driver')
    returning * into v_row;
  end if;

  perform app.notify_roles(array['super_admin', 'operations_manager', 'dispatcher']::public.app_role[], 'driver_clocked_in',
    (select p.full_name from public.drivers d join public.profiles p on p.id = d.profile_id where d.id = v_driver) || ' clocked in',
    case when v_late > 0 then format('%s min late', v_late) end, '/admin/attendance', 'info');
  return v_row;
end $$;

create or replace function public.clock_out() returns public.attendance
language plpgsql security definer set search_path = public as $$
declare
  v_driver uuid := app.current_driver_id();
  v_row public.attendance;
  v_now timestamptz := now();
  v_end timestamptz;
  v_worked int;
  v_ot int := 0;
begin
  if v_driver is null then raise exception 'Only drivers can clock out' using errcode = '42501'; end if;
  select * into v_row from public.attendance
   where driver_id = v_driver and clock_in is not null and clock_out is null order by clock_in desc limit 1;
  if not found then raise exception 'You are not clocked in' using errcode = '55000'; end if;
  if exists (select 1 from public.trips where driver_id = v_driver and status = 'in_progress') then
    raise exception 'Finish or report your active journey before clocking out' using errcode = '55000';
  end if;

  v_worked := floor(extract(epoch from (v_now - v_row.clock_in)) / 60)::int;
  select ((v_row.work_date + s.end_time) at time zone app.ops_tz()) into v_end
    from public.shift_schedules ss join public.shifts s on s.id = ss.shift_id where ss.id = v_row.schedule_id;
  if v_end is not null and v_end < v_row.clock_in then v_end := v_end + interval '1 day'; end if;  -- overnight shifts
  if v_end is not null then v_ot := greatest(0, floor(extract(epoch from (v_now - v_end)) / 60)::int); end if;

  update public.attendance set clock_out = v_now, worked_minutes = v_worked, overtime_minutes = v_ot
   where id = v_row.id returning * into v_row;
  return v_row;
end $$;

-- Administrator correction / manual record (absence, approved leave, fixed times). Keeps the original.
create or replace function public.admin_record_attendance(
  p_driver uuid, p_date date, p_status text, p_clock_in timestamptz default null,
  p_clock_out timestamptz default null, p_reason text default null, p_overtime_minutes int default null
) returns public.attendance
language plpgsql security definer set search_path = public as $$
declare
  v_row public.attendance;
  v_before jsonb;
begin
  if not app.can_dispatch() then raise exception 'Not authorised' using errcode = '42501'; end if;
  if p_reason is null or length(btrim(p_reason)) < 3 then raise exception 'A reason is required for attendance records and corrections' using errcode = '23514'; end if;
  if p_status not in ('present', 'late', 'absent', 'approved_leave') then raise exception 'Invalid status' using errcode = '23514'; end if;

  select * into v_row from public.attendance where driver_id = p_driver and work_date = p_date;
  if found then
    v_before := to_jsonb(v_row);
    update public.attendance set status = p_status, clock_in = coalesce(p_clock_in, clock_in), clock_out = coalesce(p_clock_out, clock_out),
           overtime_minutes = coalesce(p_overtime_minutes, overtime_minutes), corrected = true, source = 'admin',
           worked_minutes = case when coalesce(p_clock_in, clock_in) is not null and coalesce(p_clock_out, clock_out) is not null
             then floor(extract(epoch from (coalesce(p_clock_out, clock_out) - coalesce(p_clock_in, clock_in))) / 60)::int else worked_minutes end,
           notes = coalesce(notes || E'\n', '') || p_reason
     where id = v_row.id returning * into v_row;
    insert into public.attendance_corrections (attendance_id, original, corrected, reason, corrected_by)
    values (v_row.id, v_before, to_jsonb(v_row), p_reason, auth.uid());
  else
    insert into public.attendance (driver_id, work_date, status, clock_in, clock_out, source, notes, overtime_minutes, corrected,
                                   schedule_id, worked_minutes)
    values (p_driver, p_date, p_status, p_clock_in, p_clock_out, 'admin', p_reason, coalesce(p_overtime_minutes, 0), false,
            (select id from public.shift_schedules where driver_id = p_driver and work_date = p_date),
            case when p_clock_in is not null and p_clock_out is not null then floor(extract(epoch from (p_clock_out - p_clock_in)) / 60)::int end)
    returning * into v_row;
    perform app.audit_event('manual_attendance', 'attendance', v_row.id::text, to_jsonb(v_row), p_reason);
  end if;
  return v_row;
end $$;

-- Scheduled job: mark scheduled-but-absent drivers and alert admins (run every ~15 min via pg_cron).
create or replace function public.mark_missed_shifts() returns int
language plpgsql security definer set search_path = public as $$
declare
  r record;
  v_n int := 0;
  v_after int := coalesce((select (value ->> 'missed_shift_after_minutes')::int from public.system_settings where key = 'operations'), 30);
  v_tz text := app.ops_tz();
begin
  if not app.is_trusted() and not app.is_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  for r in
    select ss.id as schedule_id, ss.driver_id, ss.work_date, p.full_name, sh.name as shift_name
      from public.shift_schedules ss
      join public.shifts sh on sh.id = ss.shift_id
      join public.drivers d on d.id = ss.driver_id and d.deleted_at is null and d.employment_status = 'active'
      join public.profiles p on p.id = d.profile_id
     where ((ss.work_date + sh.start_time) at time zone v_tz) + make_interval(mins => sh.grace_minutes + v_after) < now()
       and ss.work_date >= current_date - 2
       and not exists (select 1 from public.attendance a where a.driver_id = ss.driver_id and a.work_date = ss.work_date)
  loop
    insert into public.attendance (driver_id, work_date, schedule_id, status, source, notes)
    values (r.driver_id, r.work_date, r.schedule_id, 'absent', 'system', 'Auto-marked: no clock-in recorded')
    on conflict (driver_id, work_date) do nothing;
    perform app.notify_roles(array['super_admin', 'operations_manager', 'dispatcher']::public.app_role[], 'driver_missed_shift',
      r.full_name || ' has not reported for ' || r.shift_name, 'Auto-marked absent. Correct it if there is a valid reason.',
      '/admin/attendance', 'warning', jsonb_build_object('driver_id', r.driver_id), 'missed:' || r.driver_id || ':' || r.work_date);
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;
