-- ============================================================================
-- ARCLUME Freight LMS — 0026 accounting links + OAuth state (Phase 3d)
--
--   accounting_links       one row per (organisation, provider, entity, local id): what was pushed, its external id, retry state.
--                          ARCLUME stays the source of truth. The push is ONE-WAY; nothing is read back into invoices or payments.
--   integration_oauth_states  single-use, 10-minute `state` values binding an OAuth callback to the organisation and user that started it.
--                          Service role only (no client privilege at all).
--   integration_connections.lock_until  short lease so two syncs (or a sync and a token refresh) never run at once for one connection.
--   accounting_overview(org)  counts per entity and status, plus the failures, for Settings → Integrations and Finance.
--   retry_accounting_link(org, link)  puts a failed / mismatched link back in the queue.
--
-- ROLLBACK: drop function public.accounting_overview(uuid), public.retry_accounting_link(uuid,uuid);
--           drop table accounting_links, integration_oauth_states; alter table integration_connections drop column lock_until;
-- ============================================================================

alter table public.integration_connections add column lock_until timestamptz;

create table public.integration_oauth_states (
  state text primary key check (length(state) between 32 and 128),
  org_id uuid not null references public.organizations (id) on delete cascade,
  provider text not null references public.integration_providers (provider),
  profile_id uuid not null references public.profiles (id) on delete cascade,
  return_to text not null,
  created_at timestamptz not null default now(),
  used_at timestamptz
);
create index integration_oauth_states_org_idx on public.integration_oauth_states (org_id);
alter table public.integration_oauth_states enable row level security;
create policy zz_active_org on public.integration_oauth_states as restrictive for all to authenticated using (org_id is not distinct from coalesce((select nullif(current_setting('app.org', true), '')::uuid), org_id));
revoke all on public.integration_oauth_states from anon, public, authenticated;
grant all on public.integration_oauth_states to service_role;

create table public.accounting_links (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  provider text not null references public.integration_providers (provider),
  entity_type text not null check (entity_type in ('customer', 'invoice', 'payment')),
  local_id uuid not null,
  external_id text,
  external_sync_token text,
  status text not null default 'pending' check (status in ('pending', 'synced', 'failed', 'mismatch')),
  attempts int not null default 0,
  last_error text,
  last_attempt_at timestamptz,
  next_attempt_at timestamptz not null default now(),
  last_synced_at timestamptz,
  created_at timestamptz not null default now(),
  unique (org_id, provider, entity_type, local_id)
);
create index accounting_links_org_idx on public.accounting_links (org_id, provider, status, next_attempt_at);
create trigger audit_accounting_links after insert or update of status or delete on public.accounting_links for each row execute function app.audit_row();

alter table public.accounting_links enable row level security;
create policy accounting_links_select on public.accounting_links for select to authenticated using (org_id = any ((select app.finview_org_ids())::uuid[]));
create policy zz_active_org on public.accounting_links as restrictive for all to authenticated using (org_id is not distinct from coalesce((select nullif(current_setting('app.org', true), '')::uuid), org_id));
revoke all on public.accounting_links from anon, public, authenticated;
grant select on public.accounting_links to authenticated;
grant all on public.accounting_links to service_role;

create function public.accounting_overview(p_org uuid, p_provider text default 'quickbooks') returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  /* org-guard */ perform app.require_org_role(p_org, app.role_group('finview'));
  return jsonb_build_object(
    'counts', coalesce((select jsonb_object_agg(k, c) from (select entity_type || ':' || status as k, count(*) as c from public.accounting_links where org_id = p_org and provider = p_provider group by 1) s), '{}'::jsonb),
    'problems', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'entity_type', entity_type, 'local_id', local_id, 'status', status, 'attempts', attempts, 'last_error', last_error, 'last_attempt_at', last_attempt_at,
                                                               'label', coalesce((select i.reference from public.invoices i where i.id = l.local_id and l.entity_type = 'invoice'),
                                                                                 (select c.name from public.customers c where c.id = l.local_id and l.entity_type = 'customer'),
                                                                                 (select 'Payment ' || p.reference from public.payments p where p.id = l.local_id and l.entity_type = 'payment'))) order by last_attempt_at desc)
                          from public.accounting_links l where org_id = p_org and provider = p_provider and status in ('failed', 'mismatch')), '[]'::jsonb),
    'waiting', jsonb_build_object(
      'invoices', (select count(*) from public.invoices i where i.org_id = p_org and i.status in ('issued', 'partially_paid', 'paid') and not exists (select 1 from public.accounting_links l where l.org_id = p_org and l.provider = p_provider and l.entity_type = 'invoice' and l.local_id = i.id and l.status in ('synced', 'mismatch'))),
      'payments', (select count(*) from public.payments p where p.org_id = p_org and not exists (select 1 from public.accounting_links l where l.org_id = p_org and l.provider = p_provider and l.entity_type = 'payment' and l.local_id = p.id and l.status = 'synced'))));
end $$;

create function public.retry_accounting_link(p_org uuid, p_link uuid) returns void
language plpgsql volatile security definer set search_path = public as $$
begin
  /* org-guard */ perform app.require_org_role(p_org, app.role_group('finview'));
  update public.accounting_links set status = 'pending', attempts = 0, next_attempt_at = now(), last_error = null where id = p_link and org_id = p_org and status in ('failed', 'mismatch');
  if not found then raise exception 'Nothing to retry' using errcode = 'P0002'; end if;
end $$;

revoke execute on function public.accounting_overview(uuid, text), public.retry_accounting_link(uuid, uuid) from public, anon;
grant execute on function public.accounting_overview(uuid, text), public.retry_accounting_link(uuid, uuid) to authenticated;
