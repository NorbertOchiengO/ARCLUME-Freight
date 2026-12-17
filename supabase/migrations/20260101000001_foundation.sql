-- ============================================================================
-- ARCLUME Freight LMS — 0001 Foundation
-- Roles, helper functions, reference generation, settings, profiles,
-- invitations, notifications, audit log.
-- ============================================================================
set search_path = public, extensions;

create extension if not exists pgcrypto with schema extensions;
create extension if not exists btree_gist with schema extensions;

create schema if not exists app;
grant usage on schema app to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Roles
-- ---------------------------------------------------------------------------
create type public.app_role as enum (
  'super_admin', 'operations_manager', 'dispatcher', 'finance_officer', 'driver', 'customer'
);

-- ---------------------------------------------------------------------------
-- Generic helpers
-- ---------------------------------------------------------------------------
create or replace function app.touch_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- True when the statement runs as a trusted database role (SECURITY DEFINER
-- RPC owner, service_role, migrations) rather than directly as a browser user.
-- Guard triggers use this to block direct client writes to sensitive columns
-- while still letting our vetted RPCs perform the same change.
create or replace function app.is_trusted() returns boolean
language sql stable as $$
  select current_user not in ('anon', 'authenticated')
$$;

-- Immutable (append-only) tables.
create or replace function app.block_mutation() returns trigger
language plpgsql as $$
begin
  raise exception '% is append-only: % is not permitted. Record a correction instead.', tg_table_name, tg_op
    using errcode = '42501';
end $$;

-- ---------------------------------------------------------------------------
-- Reference generation (concurrency-safe)
-- A single-row upsert takes a row lock, so concurrent transactions queue and
-- can never receive the same number. Rolled-back transactions do not burn one.
-- ---------------------------------------------------------------------------
create table public.reference_counters (
  prefix text not null,
  year int not null,
  last_value int not null default 0,
  primary key (prefix, year)
);
alter table public.reference_counters enable row level security; -- no policies: internal only

create or replace function app.next_reference(p_prefix text) returns text
language plpgsql security definer set search_path = public as $$
declare
  v_year int := extract(year from (now() at time zone 'UTC'))::int;
  v int;
begin
  insert into reference_counters (prefix, year, last_value) values (p_prefix, v_year, 1)
  on conflict (prefix, year) do update set last_value = reference_counters.last_value + 1
  returning last_value into v;
  return format('ARF-%s-%s-%s', p_prefix, v_year, lpad(v::text, 4, '0'));
end $$;

-- Non-annual codes, e.g. ARF-DRV-0001 / ARF-AST-0001.
create or replace function app.next_code(p_prefix text) returns text
language plpgsql security definer set search_path = public as $$
declare v int;
begin
  insert into reference_counters (prefix, year, last_value) values (p_prefix, 0, 1)
  on conflict (prefix, year) do update set last_value = reference_counters.last_value + 1
  returning last_value into v;
  return format('ARF-%s-%s', p_prefix, lpad(v::text, 4, '0'));
end $$;

revoke all on function app.next_reference(text), app.next_code(text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- System settings (key/value, staff-readable, super-admin-writable)
-- ---------------------------------------------------------------------------
create table public.system_settings (
  key text primary key,
  value jsonb not null,
  description text,
  updated_by uuid,
  updated_at timestamptz not null default now()
);

insert into public.system_settings (key, value, description) values
  ('company', jsonb_build_object(
     'name', 'ARCLUME Freight', 'address', 'Registered address — configure in Settings',
     'email', 'operations@example.com', 'phone', '+00 000 000 0000', 'tax_number', ''),
   'Company details printed on documents'),
  ('finance', jsonb_build_object(
     'currency', 'GBP', 'default_vat_rate', 20, 'payment_terms_days', 30,
     'payment_instructions', 'Pay by bank transfer quoting the invoice number. Bank details: configure in Settings.'),
   'Invoice defaults'),
  ('operations', jsonb_build_object(
     'timezone', 'Europe/London', 'gps_interval_seconds', 30, 'gps_min_distance_m', 25,
     'stale_gps_minutes', 10, 'on_time_grace_minutes', 30, 'min_trips_for_ranking', 3,
     'missed_shift_after_minutes', 30, 'expiry_warning_days', 30),
   'Operational thresholds'),
  ('public_tracking', jsonb_build_object('require_code', false),
   'When true, the public tracking page also requires the shipment tracking code');

-- ---------------------------------------------------------------------------
-- Profiles (one per auth user)
-- ---------------------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text not null,
  full_name text not null default '',
  phone text,
  avatar_path text,
  role public.app_role not null default 'customer',
  is_active boolean not null default true,
  invited_at timestamptz,
  activated_at timestamptz,
  last_seen_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index profiles_email_key on public.profiles (lower(email));
create index profiles_role_idx on public.profiles (role) where is_active;
create trigger profiles_touch before update on public.profiles for each row execute function app.touch_updated_at();

-- Invitations: the ONLY way an account receives a staff/driver role.
-- Rows are written by the `invite-user` Edge Function (service role) or by seed data.
create table public.staff_invitations (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  full_name text,
  role public.app_role not null,
  driver_id uuid, -- FK added in the fleet migration
  invited_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  accepted_at timestamptz
);
create index staff_invitations_email_idx on public.staff_invitations (lower(email)) where accepted_at is null;
alter table public.staff_invitations enable row level security;

-- Role helpers --------------------------------------------------------------
create or replace function app.user_role() returns public.app_role
language sql stable security definer set search_path = public as $$
  select role from public.profiles where id = auth.uid() and is_active
$$;

create or replace function app.has_role(variadic p_roles public.app_role[]) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select role = any (p_roles) from public.profiles where id = auth.uid() and is_active), false)
$$;

create or replace function app.is_staff() returns boolean
language sql stable as $$ select app.has_role('super_admin', 'operations_manager', 'dispatcher', 'finance_officer') $$;
create or replace function app.is_admin() returns boolean
language sql stable as $$ select app.has_role('super_admin', 'operations_manager') $$;
create or replace function app.can_dispatch() returns boolean
language sql stable as $$ select app.has_role('super_admin', 'operations_manager', 'dispatcher') $$;
create or replace function app.can_finance() returns boolean
language sql stable as $$ select app.has_role('super_admin', 'finance_officer') $$;
create or replace function app.can_view_finance() returns boolean
language sql stable as $$ select app.has_role('super_admin', 'operations_manager', 'finance_officer') $$;

grant execute on all functions in schema app to authenticated, service_role;
-- Column defaults are evaluated with the caller's privileges, so authenticated needs EXECUTE.
-- The `app` schema must NEVER be added to PostgREST's exposed schemas (it is not by default).
revoke execute on function app.next_reference(text), app.next_code(text) from public, anon;
grant execute on function app.next_reference(text), app.next_code(text) to authenticated, service_role;

-- New auth user -> profile. Role comes ONLY from a pending invitation; every
-- other signup becomes a harmless 'customer'. user_metadata is never trusted.
create or replace function app.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  inv public.staff_invitations%rowtype;
begin
  select * into inv from public.staff_invitations
   where lower(email) = lower(new.email) and accepted_at is null
   order by created_at desc limit 1;

  insert into public.profiles (id, email, full_name, role, invited_at)
  values (
    new.id, new.email,
    coalesce(inv.full_name, new.raw_user_meta_data ->> 'full_name', split_part(new.email, '@', 1)),
    coalesce(inv.role, 'customer'),
    case when inv.id is not null then now() end
  );

  if inv.id is not null then
    update public.staff_invitations set accepted_at = now() where id = inv.id;
    if inv.driver_id is not null then
      update public.drivers set profile_id = new.id where id = inv.driver_id and profile_id is null;
    end if;
  end if;
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function app.handle_new_user();

-- Stop users escalating their own privileges through the profiles table.
create or replace function app.guard_profile() returns trigger
language plpgsql set search_path = public as $$
begin
  if app.is_trusted() then return new; end if;

  if new.id is distinct from old.id then
    raise exception 'Profile id cannot be changed' using errcode = '42501';
  end if;

  if new.role is distinct from old.role
     or new.is_active is distinct from old.is_active
     or new.email is distinct from old.email
     or new.activated_at is distinct from old.activated_at and old.activated_at is not null then
    if not app.is_admin() then
      raise exception 'Only administrators can change role, status or email' using errcode = '42501';
    end if;
    if old.id = auth.uid() then
      raise exception 'You cannot change your own role or active status' using errcode = '42501';
    end if;
    -- Only a super admin may grant, revoke or modify admin-level roles.
    if (new.role is distinct from old.role)
       and (old.role in ('super_admin', 'operations_manager') or new.role in ('super_admin', 'operations_manager'))
       and app.user_role() <> 'super_admin' then
      raise exception 'Only a Super Admin can assign administrator roles' using errcode = '42501';
    end if;
    if old.role = 'super_admin' and app.user_role() <> 'super_admin' then
      raise exception 'Only a Super Admin can modify a Super Admin' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
create trigger profiles_guard before update on public.profiles for each row execute function app.guard_profile();

-- The signed-in user records that they completed account activation (set password).
create or replace function public.mark_profile_activated() returns void
language sql security definer set search_path = public as $$
  update public.profiles set activated_at = coalesce(activated_at, now()), last_seen_at = now() where id = auth.uid();
$$;

-- ---------------------------------------------------------------------------
-- Audit log (append-only)
-- ---------------------------------------------------------------------------
create table public.audit_logs (
  id bigint generated always as identity primary key,
  actor_id uuid,
  actor_role text,
  action text not null,
  table_name text not null,
  record_id text,
  old_data jsonb,
  new_data jsonb,
  reason text,
  created_at timestamptz not null default now()
);
create index audit_logs_table_idx on public.audit_logs (table_name, created_at desc);
create index audit_logs_record_idx on public.audit_logs (record_id);
create index audit_logs_actor_idx on public.audit_logs (actor_id, created_at desc);
alter table public.audit_logs enable row level security;
create trigger audit_logs_immutable before update or delete on public.audit_logs
  for each row execute function app.block_mutation();

create or replace function app.audit_row() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_old jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  v_new jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
begin
  if tg_op = 'UPDATE' and v_old = v_new then return new; end if;
  insert into public.audit_logs (actor_id, actor_role, action, table_name, record_id, old_data, new_data)
  values (auth.uid(), (select role::text from public.profiles where id = auth.uid()),
          lower(tg_op), tg_table_name, coalesce(v_new ->> 'id', v_old ->> 'id'), v_old, v_new);
  return coalesce(new, old);
end $$;

-- Explicit, reasoned audit entry for RPC-level actions (approvals, corrections…).
create or replace function app.audit_event(p_action text, p_table text, p_record text, p_data jsonb default null, p_reason text default null)
returns void language sql security definer set search_path = public as $$
  insert into public.audit_logs (actor_id, actor_role, action, table_name, record_id, new_data, reason)
  values (auth.uid(), (select role::text from public.profiles where id = auth.uid()), p_action, p_table, p_record, p_data, p_reason);
$$;

create trigger audit_profiles after insert or update or delete on public.profiles for each row execute function app.audit_row();
create trigger audit_settings after insert or update or delete on public.system_settings for each row execute function app.audit_row();

-- ---------------------------------------------------------------------------
-- Notifications
-- ---------------------------------------------------------------------------
create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  type text not null,
  title text not null,
  body text,
  link text,
  severity text not null default 'info' check (severity in ('info', 'warning', 'critical')),
  data jsonb not null default '{}'::jsonb,
  dedupe_key text,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index notifications_user_idx on public.notifications (user_id, created_at desc);
create index notifications_unread_idx on public.notifications (user_id) where read_at is null;
create unique index notifications_dedupe_idx on public.notifications (user_id, dedupe_key) where dedupe_key is not null;
alter table public.notifications enable row level security;

create or replace function app.notify_user(
  p_user uuid, p_type text, p_title text, p_body text default null, p_link text default null,
  p_severity text default 'info', p_data jsonb default '{}'::jsonb, p_dedupe text default null
) returns void language plpgsql security definer set search_path = public as $$
begin
  if p_user is null then return; end if;
  insert into public.notifications (user_id, type, title, body, link, severity, data, dedupe_key)
  values (p_user, p_type, p_title, p_body, p_link, p_severity, p_data, p_dedupe)
  on conflict (user_id, dedupe_key) where dedupe_key is not null do nothing;
end $$;

create or replace function app.notify_roles(
  p_roles public.app_role[], p_type text, p_title text, p_body text default null, p_link text default null,
  p_severity text default 'info', p_data jsonb default '{}'::jsonb, p_dedupe text default null
) returns void language plpgsql security definer set search_path = public as $$
declare r record;
begin
  for r in select id from public.profiles where is_active and role = any (p_roles) loop
    perform app.notify_user(r.id, p_type, p_title, p_body, p_link, p_severity, p_data, p_dedupe);
  end loop;
end $$;

create or replace function public.mark_notifications_read(p_ids uuid[] default null) returns void
language sql security definer set search_path = public as $$
  update public.notifications set read_at = now()
   where user_id = auth.uid() and read_at is null and (p_ids is null or id = any (p_ids));
$$;

revoke execute on function app.notify_user(uuid, text, text, text, text, text, jsonb, text),
  app.notify_roles(public.app_role[], text, text, text, text, text, jsonb, text),
  app.audit_event(text, text, text, jsonb, text) from public, anon, authenticated;
