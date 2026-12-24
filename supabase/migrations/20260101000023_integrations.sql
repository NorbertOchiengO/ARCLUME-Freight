-- ============================================================================
-- ARCLUME Freight LMS — 0023 integration framework (Phase 3a)
--
--   integration_providers          global catalogue (what exists, which region feature it needs, whether an adapter is implemented)
--   integration_connections        one row per (organisation, provider): status, kill switch, NON-secret config, secret_ref
--   integration_secrets            AES-256-GCM ciphertext written and read ONLY by Edge Functions (service role). No client policy exists
--                                  and every client privilege is revoked, so the browser can never read, list or count it.
--   integration_sync_runs          append-only history of every sync / lookup
--   integration_webhook_events     append-only inbox with an idempotency key (a repeated delivery is rejected by a unique index)
--
-- Credentials model (ADR 0003): carrier-owned credentials (e.g. a QuickBooks OAuth grant) are stored per organisation, encrypted with the
-- platform key INTEGRATION_ENC_KEY (an Edge Function secret, never in the database). Platform-level partner credentials (FMCSA webKey, HERE key,
-- the Intuit app id/secret) are Edge Function secrets and never touch the database at all.
--
-- Client access: staff admins (super_admin / operations_manager) read their own organisation's rows through RPCs. Nothing is written directly.
-- ROLLBACK: drop function public.list_integrations(uuid), public.set_integration_enabled(uuid,text,boolean), public.disconnect_integration(uuid,text),
--           public.list_sync_runs(uuid,text,int), public.connect_platform_integration(uuid,text);
--           drop table integration_webhook_events, integration_sync_runs, integration_connections, integration_secrets, integration_providers;
-- ============================================================================

create table public.integration_providers (
  provider text primary key check (provider ~ '^[a-z0-9_]{2,30}$'),
  category text not null check (category in ('verification', 'routing', 'accounting', 'eld', 'load_source', 'fuel_card', 'factoring')),
  name text not null,
  description text,
  auth_kind text not null check (auth_kind in ('platform_key', 'oauth2', 'api_key')),
  -- region_profiles.features flag that must be true for the organisation's region; null = every region
  required_feature text,
  -- true only when an adapter for it exists in this codebase
  available boolean not null default false,
  phase text,
  -- Names of platform-level Edge Function secrets this provider needs (names only, never values)
  platform_secrets text[] not null default '{}',
  docs_url text,
  sort_order int not null default 100,
  verified boolean not null default false,
  source_note text
);

create table public.integration_secrets (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  ciphertext text not null,
  iv text not null,
  key_version int not null default 1,
  created_at timestamptz not null default now(),
  rotated_at timestamptz
);
create index integration_secrets_org_idx on public.integration_secrets (org_id);

create table public.integration_connections (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  provider text not null references public.integration_providers (provider),
  status text not null default 'pending' check (status in ('pending', 'connected', 'error')),
  -- Kill switch: a disabled connection is never called by a schedule or a user action.
  enabled boolean not null default true,
  config jsonb not null default '{}',
  secret_ref uuid references public.integration_secrets (id) on delete set null,
  last_sync_at timestamptz,
  last_error text,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, provider),
  -- config is for non-secret settings only. Belt and braces: refuse keys that look like credentials.
  constraint integration_config_no_secrets check (not (config ?| array['access_token', 'refresh_token', 'client_secret', 'api_key', 'apikey', 'password', 'secret', 'webkey', 'token']))
);
create index integration_connections_org_idx on public.integration_connections (org_id);
create trigger integration_connections_touch before update on public.integration_connections for each row execute function app.touch_updated_at();
create trigger audit_integration_connections after insert or update or delete on public.integration_connections for each row execute function app.audit_row();

create table public.integration_sync_runs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  connection_id uuid,                              -- no FK: history outlives a disconnected connection
  provider text not null,
  kind text not null,                              -- e.g. 'lookup', 'push_customers', 'push_invoices', 'push_payments', 'token_refresh'
  started_at timestamptz not null,
  finished_at timestamptz not null default now(),
  status text not null check (status in ('ok', 'partial', 'failed')),
  stats jsonb not null default '{}',               -- counts only; never payloads
  error text
);
create index integration_sync_runs_org_idx on public.integration_sync_runs (org_id, finished_at desc);
create trigger integration_sync_runs_append_only before update or delete on public.integration_sync_runs for each row execute function app.block_mutation();

create table public.integration_webhook_events (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  connection_id uuid,
  provider text not null,
  idempotency_key text not null check (length(idempotency_key) between 1 and 200),
  event_type text,
  payload jsonb not null default '{}',             -- already redacted by the receiving function
  received_at timestamptz not null default now(),
  unique (provider, idempotency_key)
);
create index integration_webhook_events_org_idx on public.integration_webhook_events (org_id, received_at desc);
create trigger integration_webhook_events_append_only before update or delete on public.integration_webhook_events for each row execute function app.block_mutation();

-- ---------------------------------------------------------------------------
-- RLS: deny by default. Staff admins may READ connections / runs / events of their own organisations. Nobody writes directly; secrets: nobody at all.
-- ---------------------------------------------------------------------------
alter table public.integration_providers enable row level security;
alter table public.integration_secrets enable row level security;
alter table public.integration_connections enable row level security;
alter table public.integration_sync_runs enable row level security;
alter table public.integration_webhook_events enable row level security;

create policy integration_providers_select on public.integration_providers for select to authenticated using (true);
create policy integration_connections_select on public.integration_connections for select to authenticated
  using (org_id = any ((select app.admin_org_ids())::uuid[]));
create policy integration_sync_runs_select on public.integration_sync_runs for select to authenticated
  using (org_id = any ((select app.admin_org_ids())::uuid[]));
create policy integration_webhook_events_select on public.integration_webhook_events for select to authenticated
  using (org_id = any ((select app.admin_org_ids())::uuid[]));
-- (no policy at all on integration_secrets)

do $$
declare t text;
begin
  foreach t in array array['integration_secrets', 'integration_connections', 'integration_sync_runs', 'integration_webhook_events'] loop
    execute format($f$create policy zz_active_org on public.%I as restrictive for all to authenticated
      using (org_id is not distinct from coalesce((select nullif(current_setting('app.org', true), '')::uuid), org_id))$f$, t);
  end loop;
end $$;

revoke all on public.integration_providers, public.integration_secrets, public.integration_connections, public.integration_sync_runs, public.integration_webhook_events from anon, public, authenticated;
grant select on public.integration_providers, public.integration_connections, public.integration_sync_runs, public.integration_webhook_events to authenticated;
grant all on public.integration_providers, public.integration_secrets, public.integration_connections, public.integration_sync_runs, public.integration_webhook_events to service_role;

-- ---------------------------------------------------------------------------
-- Catalogue. Only providers whose adapter exists in this codebase are `available`. Others are listed honestly as "planned".
-- ---------------------------------------------------------------------------
insert into public.integration_providers (provider, category, name, description, auth_kind, required_feature, available, phase, platform_secrets, docs_url, sort_order, verified, source_note) values
  ('fmcsa', 'verification', 'FMCSA carrier lookup', 'Look up a carrier or broker by MC / USDOT number on the FMCSA QCMobile service.', 'platform_key', 'fmcsa', true, '3b',
   '{FMCSA_WEBKEY}', 'https://mobile.fmcsa.dot.gov/QCDevsite/docs/qcApi', 10, false, 'Endpoints per the QCMobile docs page; response fields beyond the carrier elements table are not documented there (see ADR 0003).'),
  ('here', 'routing', 'HERE truck routing', 'Truck-aware route distance and time using the vehicle''s weight, height, width, length and axles.', 'platform_key', null, true, '3c',
   '{HERE_API_KEY}', 'https://docs.here.com/routing/docs/routing-v8-truck-routing', 20, false, 'Kenya is not on HERE''s truck-restriction coverage list: routes there are computed WITHOUT truck restrictions.'),
  ('quickbooks', 'accounting', 'QuickBooks Online', 'One-way push of customers, issued invoices and recorded payments.', 'oauth2', null, true, '3d',
   '{QBO_CLIENT_ID,QBO_CLIENT_SECRET}', 'https://developer.intuit.com/app/developer/qbo/docs/develop/authentication-and-authorization/oauth-2.0', 30, false, 'Availability of QuickBooks Online in Kenya is unverified.'),
  ('samsara', 'eld', 'Samsara (ELD / telematics)', 'Hours-of-service clocks and vehicle locations.', 'api_key', 'hos', false, '4', '{}', 'https://developers.samsara.com/docs/tms-compliance', 40, false, 'Planned (Phase 4).'),
  ('dat', 'load_source', 'DAT load board', 'Load search and import.', 'oauth2', 'us_load_boards', false, '6', '{}', 'https://www.dat.com/api-integration', 50, false, 'Planned (Phase 6); access must be granted by DAT.'),
  ('truckstop', 'load_source', 'Truckstop', 'Load search and import.', 'oauth2', 'us_load_boards', false, '6', '{}', 'https://developer.truckstop.com/reference/overview', 51, false, 'Planned (Phase 6); terms unverified.'),
  ('loadboard123', 'load_source', '123Loadboard', 'Load search and import.', 'api_key', 'us_load_boards', false, '6', '{}', 'https://www.123loadboard.com/api/', 52, false, 'Planned (Phase 6); partner access required.');

-- ---------------------------------------------------------------------------
-- RPCs
-- ---------------------------------------------------------------------------
create function public.list_integrations(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_region text;
begin
  /* org-guard */ perform app.require_org_role(p_org, app.role_group('admin'));
  v_region := app.org_region(p_org);
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'provider', p.provider, 'category', p.category, 'name', p.name, 'description', p.description, 'auth_kind', p.auth_kind,
      'available', p.available, 'phase', p.phase, 'docs_url', p.docs_url, 'platform_secrets', to_jsonb(p.platform_secrets),
      'verified', p.verified, 'source_note', p.source_note,
      'region_ok', (p.required_feature is null or coalesce((select (r.features ->> p.required_feature)::boolean from public.region_profiles r where r.code = v_region), false)),
      'required_feature', p.required_feature,
      'connection', (select jsonb_build_object('status', c.status, 'enabled', c.enabled, 'config', c.config, 'last_sync_at', c.last_sync_at,
                                               'last_error', c.last_error, 'connected_at', c.created_at, 'has_credentials', c.secret_ref is not null)
                       from public.integration_connections c where c.org_id = p_org and c.provider = p.provider)
    ) order by p.sort_order, p.provider)
    from public.integration_providers p), '[]'::jsonb);
end $$;

create function public.set_integration_enabled(p_org uuid, p_provider text, p_enabled boolean) returns void
language plpgsql volatile security definer set search_path = public as $$
begin
  /* org-guard */ perform app.require_org_role(p_org, app.role_group('admin'));
  if p_enabled is null then raise exception 'enabled must be true or false' using errcode = '22023'; end if;
  update public.integration_connections set enabled = p_enabled where org_id = p_org and provider = p_provider;
  if not found then raise exception 'That integration is not connected' using errcode = 'P0002'; end if;
  perform app.audit_event(case when p_enabled then 'integration_enabled' else 'integration_disabled' end, 'integration_connections', p_provider, null, null);
end $$;

-- Disconnect removes the stored credentials too. (Revoking the grant at the provider is a separate step the user may also want.)
create function public.disconnect_integration(p_org uuid, p_provider text) returns void
language plpgsql volatile security definer set search_path = public as $$
declare v_secret uuid;
begin
  /* org-guard */ perform app.require_org_role(p_org, app.role_group('admin'));
  select secret_ref into v_secret from public.integration_connections where org_id = p_org and provider = p_provider;
  if not found then raise exception 'That integration is not connected' using errcode = 'P0002'; end if;
  delete from public.integration_connections where org_id = p_org and provider = p_provider;
  if v_secret is not null then delete from public.integration_secrets where id = v_secret and org_id = p_org; end if;
  perform app.audit_event('integration_disconnected', 'integration_connections', p_provider, null, null);
end $$;


-- Turns on a provider that uses a PLATFORM-level key (FMCSA, HERE) for this organisation. No credential is involved: the key lives in Edge Function secrets.
-- Whether that key is actually configured is shown separately (integration-status); the first successful call sets status 'connected'.
create function public.connect_platform_integration(p_org uuid, p_provider text) returns void
language plpgsql volatile security definer set search_path = public as $$
declare pr public.integration_providers%rowtype;
begin
  /* org-guard */ perform app.require_org_role(p_org, app.role_group('admin'));
  select * into pr from public.integration_providers where provider = p_provider;
  if not found or pr.auth_kind <> 'platform_key' then raise exception 'That provider cannot be turned on this way' using errcode = '22023'; end if;
  if not pr.available then raise exception '% is not available yet', pr.name using errcode = '55000'; end if;
  if pr.required_feature is not null and not coalesce((select (r.features ->> pr.required_feature)::boolean from public.region_profiles r where r.code = app.org_region(p_org)), false) then
    raise exception '% is not available for this organisation''s region', pr.name using errcode = '55000';
  end if;
  insert into public.integration_connections (org_id, provider, status, created_by) values (p_org, p_provider, 'pending', auth.uid())
  on conflict (org_id, provider) do update set enabled = true;
  perform app.audit_event('integration_enabled', 'integration_connections', p_provider, null, null);
end $$;

create function public.list_sync_runs(p_org uuid, p_provider text default null, p_limit int default 20) returns setof public.integration_sync_runs
language plpgsql stable security definer set search_path = public as $$
begin
  /* org-guard */ perform app.require_org_role(p_org, app.role_group('admin'));
  return query select * from public.integration_sync_runs
                where org_id = p_org and (p_provider is null or provider = p_provider)
                order by finished_at desc limit least(greatest(coalesce(p_limit, 20), 1), 100);
end $$;

revoke execute on function public.list_integrations(uuid), public.set_integration_enabled(uuid, text, boolean), public.disconnect_integration(uuid, text), public.list_sync_runs(uuid, text, int), public.connect_platform_integration(uuid, text) from public, anon;
grant execute on function public.list_integrations(uuid), public.set_integration_enabled(uuid, text, boolean), public.disconnect_integration(uuid, text), public.list_sync_runs(uuid, text, int), public.connect_platform_integration(uuid, text) to authenticated;
