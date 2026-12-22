-- ============================================================================
-- ARCLUME Freight LMS — 0009 Organizations (multi-tenancy, part 1 of 5)
-- See docs/adr/0001-multi-tenancy.md.
--
-- Adds: organizations, organization_identifiers, organization_members,
-- platform_settings, organization_settings, the org-aware helper functions,
-- and the default organisation (code ARF) that owns all existing data.
--
-- This file does NOT yet change any existing table, policy or RPC.
-- ROLLBACK (safe at this point, nothing depends on these objects yet):
--   drop table public.organization_settings, public.platform_settings,
--        public.organization_identifiers, public.organization_members,
--        public.organizations cascade;
--   drop function app.is_platform_admin(), app.org_role(uuid), app.my_org_ids(),
--        app.org_ids_with_role(public.app_role[]), app.staff_org_ids(), app.admin_org_ids(),
--        app.dispatch_org_ids(), app.finance_org_ids(), app.finview_org_ids(),
--        app.can_access_org(uuid), app.is_staff(uuid), app.is_admin(uuid),
--        app.can_dispatch(uuid), app.can_finance(uuid), app.can_view_finance(uuid);
-- Take a backup before applying to real data.
-- ============================================================================
set search_path = public, extensions;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table public.organizations (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[A-Z0-9]{2,6}$'),      -- IMMUTABLE: part of every reference
  name text not null check (length(btrim(name)) between 2 and 120),
  slug text unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$'),  -- optional ?carrier=<slug> routing
  region_code text not null default 'GB',                          -- becomes an FK to region profiles in Phase 2
  status text not null default 'active' check (status in ('active', 'suspended', 'archived')),
  is_intake boolean not null default false,                        -- receives public quote requests
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles (id)
);
create unique index organizations_one_intake on public.organizations ((true)) where is_intake;

create function app.organizations_code_immutable() returns trigger
language plpgsql as $$
begin
  if new.code is distinct from old.code then
    raise exception 'Organisation code is immutable (it is part of every reference number)' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger organizations_code_immutable before update on public.organizations
  for each row execute function app.organizations_code_immutable();

create table public.organization_identifiers (
  org_id uuid not null references public.organizations (id) on delete cascade,
  kind text not null check (kind ~ '^[a-z0-9_]{2,40}$'),          -- usdot, mc, kra_pin, ein, vat_number ...
  value text not null check (length(btrim(value)) > 0),
  verified boolean not null default false,
  primary key (org_id, kind)
);

create table public.organization_members (
  org_id uuid not null references public.organizations (id) on delete cascade,
  profile_id uuid not null references public.profiles (id) on delete cascade,
  org_role public.app_role not null check (org_role <> 'super_admin'),   -- platform admins are never stored as a role
  status text not null default 'active' check (status in ('active', 'revoked')),
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles (id),
  primary key (org_id, profile_id)
);
create index organization_members_profile_idx on public.organization_members (profile_id) where status = 'active';
-- A driver belongs to exactly one organisation (ADR §2.5).
create unique index organization_members_one_org_per_driver
  on public.organization_members (profile_id) where org_role = 'driver';

create table public.platform_settings (
  key text primary key,
  value jsonb not null default '{}',
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id)
);

create table public.organization_settings (
  org_id uuid not null references public.organizations (id) on delete cascade,
  key text not null,
  value jsonb not null default '{}',
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id),
  primary key (org_id, key)
);

create trigger organization_settings_touch before update on public.organization_settings
  for each row execute function app.touch_updated_at();
create trigger platform_settings_touch before update on public.platform_settings
  for each row execute function app.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Org-aware authority helpers. Authority is read from organization_members on
-- every call (nothing is cached in the token), so role changes and revocation
-- take effect on the next query.
-- ---------------------------------------------------------------------------
create function app.is_platform_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select role = 'super_admin' from public.profiles where id = (select auth.uid()) and is_active), false)
$$;

-- Role of the caller in one org. 'super_admin' for platform admins (every non-archived org).
create function app.org_role(p_org uuid) returns public.app_role
language sql stable security definer set search_path = public as $$
  select case
    when app.is_platform_admin()
         and exists (select 1 from public.organizations o where o.id = p_org and o.status <> 'archived')
      then 'super_admin'::public.app_role
    else (select m.org_role
            from public.organization_members m
            join public.organizations o on o.id = m.org_id
            join public.profiles p on p.id = m.profile_id
           where m.org_id = p_org and m.profile_id = (select auth.uid())
             and m.status = 'active' and o.status = 'active' and p.is_active)
  end
$$;

-- Orgs where the caller holds one of the roles. 'super_admin' in the list means
-- "platform admins count", exactly as has_role('super_admin', ...) did before.
create function app.org_ids_with_role(p_roles public.app_role[]) returns uuid[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(o.id), '{}'::uuid[])
    from public.organizations o
   where (app.is_platform_admin() and 'super_admin' = any (p_roles) and o.status <> 'archived')
      or exists (select 1
                   from public.organization_members m
                   join public.profiles p on p.id = m.profile_id
                  where m.org_id = o.id and m.profile_id = (select auth.uid())
                    and m.status = 'active' and p.is_active and o.status = 'active'
                    and m.org_role = any (p_roles))
$$;

create function app.my_org_ids() returns uuid[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(o.id), '{}'::uuid[])
    from public.organizations o
   where (app.is_platform_admin() and o.status <> 'archived')
      or exists (select 1
                   from public.organization_members m
                   join public.profiles p on p.id = m.profile_id
                  where m.org_id = o.id and m.profile_id = (select auth.uid())
                    and m.status = 'active' and p.is_active and o.status = 'active')
$$;

-- Fixed role sets, used by policies as:  org_id = any ((select app.staff_org_ids())::uuid[])
create function app.staff_org_ids() returns uuid[] language sql stable as $$
  select app.org_ids_with_role(array['super_admin', 'operations_manager', 'dispatcher', 'finance_officer']::public.app_role[]) $$;
create function app.admin_org_ids() returns uuid[] language sql stable as $$
  select app.org_ids_with_role(array['super_admin', 'operations_manager']::public.app_role[]) $$;
create function app.dispatch_org_ids() returns uuid[] language sql stable as $$
  select app.org_ids_with_role(array['super_admin', 'operations_manager', 'dispatcher']::public.app_role[]) $$;
create function app.finance_org_ids() returns uuid[] language sql stable as $$
  select app.org_ids_with_role(array['super_admin', 'finance_officer']::public.app_role[]) $$;
create function app.finview_org_ids() returns uuid[] language sql stable as $$
  select app.org_ids_with_role(array['super_admin', 'operations_manager', 'finance_officer']::public.app_role[]) $$;

-- Scalar forms for RPC code (the zero-argument forms keep their old names and
-- now mean "in at least one org"; see 0012).
create function app.can_access_org(p_org uuid) returns boolean language sql stable as $$ select p_org = any (app.my_org_ids()) $$;
create function app.is_staff(p_org uuid) returns boolean language sql stable as $$ select p_org = any (app.staff_org_ids()) $$;
create function app.is_admin(p_org uuid) returns boolean language sql stable as $$ select p_org = any (app.admin_org_ids()) $$;
create function app.can_dispatch(p_org uuid) returns boolean language sql stable as $$ select p_org = any (app.dispatch_org_ids()) $$;
create function app.can_finance(p_org uuid) returns boolean language sql stable as $$ select p_org = any (app.finance_org_ids()) $$;
create function app.can_view_finance(p_org uuid) returns boolean language sql stable as $$ select p_org = any (app.finview_org_ids()) $$;

-- ---------------------------------------------------------------------------
-- Default organisation: owns every existing row. Code ARF keeps every existing
-- reference valid (they were already minted as ARF-<PREFIX>-<YYYY>-<NNNN>).
-- It is the platform's own organisation and the public-quote intake org (Q8).
-- ---------------------------------------------------------------------------
insert into public.organizations (id, code, name, slug, region_code, is_intake)
values ('00000000-0000-4000-8000-0000000000a1', 'ARF',
        coalesce((select value ->> 'name' from public.system_settings where key = 'company'), 'ARCLUME Freight'),
        'arclume', 'GB', true);

-- Memberships from the current single role. A platform admin gets a membership
-- too (role operations_manager) so that notifications reach them; their
-- authority comes from profiles.role = 'super_admin', not from this row.
insert into public.organization_members (org_id, profile_id, org_role, status)
select '00000000-0000-4000-8000-0000000000a1', p.id,
       case when p.role = 'super_admin' then 'operations_manager'::public.app_role else p.role end,
       case when p.is_active then 'active' else 'revoked' end
  from public.profiles p;

-- Settings: company/finance/operations are per org; public_tracking is platform-wide.
insert into public.organization_settings (org_id, key, value)
select '00000000-0000-4000-8000-0000000000a1', key, value
  from public.system_settings where key in ('company', 'finance', 'operations');
insert into public.platform_settings (key, value)
select key, value from public.system_settings where key = 'public_tracking';
insert into public.platform_settings (key, value)
select 'public_tracking', '{"require_code": false}' where not exists (select 1 from public.platform_settings where key = 'public_tracking');

-- ---------------------------------------------------------------------------
-- RLS for the new tables (deny by default; writes go through RPCs, except settings)
-- ---------------------------------------------------------------------------
alter table public.organizations enable row level security;
alter table public.organization_identifiers enable row level security;
alter table public.organization_members enable row level security;
alter table public.platform_settings enable row level security;
alter table public.organization_settings enable row level security;

create policy organizations_select on public.organizations for select
  using (id = any ((select app.my_org_ids())::uuid[]));
create policy org_identifiers_select on public.organization_identifiers for select
  using (org_id = any ((select app.staff_org_ids())::uuid[]));
create policy org_members_select on public.organization_members for select
  using (profile_id = (select auth.uid()) or org_id = any ((select app.staff_org_ids())::uuid[]));
create policy platform_settings_select on public.platform_settings for select
  using ((select app.is_platform_admin()));
create policy platform_settings_write on public.platform_settings for update
  using ((select app.is_platform_admin())) with check ((select app.is_platform_admin()));
create policy org_settings_select on public.organization_settings for select
  using (org_id = any ((select app.my_org_ids())::uuid[]));
create policy org_settings_write on public.organization_settings for update
  using (org_id = any ((select app.org_ids_with_role(array['super_admin']::public.app_role[]))::uuid[]))
  with check (org_id = any ((select app.org_ids_with_role(array['super_admin']::public.app_role[]))::uuid[]));

grant select on public.organizations, public.organization_identifiers, public.organization_members to authenticated;
grant select, update on public.platform_settings, public.organization_settings to authenticated;
grant all on public.organizations, public.organization_identifiers, public.organization_members,
             public.platform_settings, public.organization_settings to service_role;
-- Writes to organizations / identifiers / members go through SECURITY DEFINER RPCs (0013).
