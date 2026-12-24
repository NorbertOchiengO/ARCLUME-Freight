-- ============================================================================
-- Integration framework + customer authority tests (Phase 3a/3b). Run by run.sh against a LOCAL throwaway database after the
-- migrations and seed.sql. Nothing here calls any provider.
-- ============================================================================
\set ON_ERROR_STOP off
\ir helpers.sql

create function t.errmsg(p_stmt text) returns text language plpgsql as $$
begin execute p_stmt; return 'NO ERROR'; exception when others then return sqlerrm; end $$;
grant execute on function t.errmsg(text) to public;
select id as arf from public.organizations where code = 'ARF' \gset
select id as rvh from public.organizations where code = 'RVH' \gset
select id as usa from public.organizations where code = 'USA' \gset

\echo '=== A. catalogue ==='
select t.root();
select t.ok('seven providers listed; only fmcsa, here and quickbooks have adapters', (select count(*) = 7 and count(*) filter (where available) = 3 and bool_and(provider in ('fmcsa', 'here', 'quickbooks') = available) from public.integration_providers));
select t.ok('no catalogue row is marked verified', (select not bool_or(verified) from public.integration_providers));
select t.ok('catalogue holds secret NAMES only (no value-looking content)', (select bool_and(platform_secrets::text ~ '^\{([A-Z_]+(,[A-Z_]+)*)?\}$') from public.integration_providers));
select t.ok('config cannot hold credential-looking keys', t.errmsg($q$insert into public.integration_connections (org_id, provider, config) values ('$q$ || :'usa' || $q$', 'here', '{"api_key":"x"}')$q$) like '%integration_config_no_secrets%');

\echo '=== B. listing and region filter ==='
select t.login('ops.usa@arclume.test');
select t.ok('USA ops sees fmcsa as available for the region', (select (e ->> 'region_ok')::boolean from jsonb_array_elements(public.list_integrations(:'usa')) e where e ->> 'provider' = 'fmcsa'));
select t.ok('every provider starts as Not connected (no connection object)', (select bool_and(e -> 'connection' = 'null'::jsonb) from jsonb_array_elements(public.list_integrations(:'usa')) e));
select t.login('ops@arclume.test');
select t.ok('ARF (GB) ops: fmcsa not available for the region; here is', (select bool_and((e ->> 'region_ok')::boolean = (e ->> 'provider' <> 'fmcsa' and e ->> 'provider' not in ('samsara', 'dat', 'truckstop', 'loadboard123'))) from jsonb_array_elements(public.list_integrations(:'arf')) e));
select t.fails('ARF ops cannot list another organisation''s integrations', format('select public.list_integrations(%L)', :'usa'));
select t.login('dispatch@arclume.test');
select t.fails('a dispatcher cannot list integrations (admin only)', format('select public.list_integrations(%L)', :'arf'));
select t.anon();
select t.fails('anonymous cannot call list_integrations', format('select public.list_integrations(%L)', :'arf'));

\echo '=== C. turn on / switch off / disconnect ==='
select t.login('ops@arclume.test');
select t.fails('GB organisation cannot turn on FMCSA (region feature missing)', format('select public.connect_platform_integration(%L, %L)', :'arf', 'fmcsa'));
select t.fails('a planned provider cannot be turned on', format('select public.connect_platform_integration(%L, %L)', :'arf', 'samsara'));
select t.fails('an OAuth provider cannot be turned on without its grant', format('select public.connect_platform_integration(%L, %L)', :'arf', 'quickbooks'));
select t.succeeds('GB ops can turn on HERE routing', format('select public.connect_platform_integration(%L, %L)', :'arf', 'here'));
select t.login('ops.usa@arclume.test');
select t.succeeds('US ops can turn on FMCSA', format('select public.connect_platform_integration(%L, %L)', :'usa', 'fmcsa'));
select t.ok('the connection starts pending and enabled', (select status = 'pending' and enabled from public.integration_connections where org_id = :'usa' and provider = 'fmcsa'));
select t.succeeds('kill switch off', format('select public.set_integration_enabled(%L, %L, false)', :'usa', 'fmcsa'));
select t.ok('... and it is recorded', (select not enabled from public.integration_connections where org_id = :'usa' and provider = 'fmcsa'));
select t.fails('switching a provider that is not connected fails', format('select public.set_integration_enabled(%L, %L, true)', :'usa', 'here') || ' ');
select t.ok('every state change is audited', (select count(*) >= 2 from public.audit_logs where org_id = :'usa' and action in ('integration_enabled', 'integration_disabled')));
select t.login('ops@arclume.test');
select t.ok('ARF ops sees none of the USA connections', (select count(*) = 0 from public.integration_connections where org_id = :'usa') and (select count(*) = 1 from public.integration_connections));
select t.fails('ARF ops cannot switch the USA connection', format('select public.set_integration_enabled(%L, %L, true)', :'usa', 'fmcsa'));
select t.fails('ARF ops cannot disconnect the USA connection', format('select public.disconnect_integration(%L, %L)', :'usa', 'fmcsa'));

\echo '=== D. clients cannot write or read secrets ==='
select t.root();
insert into public.integration_secrets (id, org_id, ciphertext, iv) values ('f0000000-0000-4000-8000-000000000001', :'usa', 'Y2lwaGVy', 'aXY=');
update public.integration_connections set secret_ref = 'f0000000-0000-4000-8000-000000000001' where org_id = :'usa' and provider = 'fmcsa';
select t.login('ops.usa@arclume.test');
select t.fails('USA ops cannot SELECT integration_secrets (no privilege)', 'select * from public.integration_secrets');
select t.fails('USA ops cannot INSERT integration_secrets', format($q$insert into public.integration_secrets (org_id, ciphertext, iv) values (%L, 'a', 'b')$q$, :'usa'));
select t.fails('USA ops cannot INSERT a connection directly', format($q$insert into public.integration_connections (org_id, provider) values (%L, 'here')$q$, :'usa'));
select t.noeffect('USA ops cannot UPDATE a connection directly', format($q$update public.integration_connections set enabled = true where org_id = %L$q$, :'usa'));
select t.fails('USA ops cannot DELETE a connection directly', format($q$delete from public.integration_connections where org_id = %L$q$, :'usa'));
select t.ok('the connection list exposes only has_credentials, never the reference', (select (e -> 'connection') ? 'has_credentials' and not ((e -> 'connection') ? 'secret_ref') from jsonb_array_elements(public.list_integrations(:'usa')) e where e ->> 'provider' = 'fmcsa'));
select t.ok('... and has_credentials is true here', (select (e -> 'connection' ->> 'has_credentials')::boolean from jsonb_array_elements(public.list_integrations(:'usa')) e where e ->> 'provider' = 'fmcsa'));
select t.succeeds('disconnect removes the connection', format('select public.disconnect_integration(%L, %L)', :'usa', 'fmcsa'));
select t.root();
select t.ok('... and its stored credentials', (select count(*) = 0 from public.integration_secrets where id = 'f0000000-0000-4000-8000-000000000001'));

\echo '=== E. run history and webhook inbox are append-only; deliveries are idempotent ==='
select t.root();
insert into public.integration_sync_runs (org_id, provider, kind, started_at, status, stats) values (:'usa', 'fmcsa', 'lookup', now(), 'ok', '{"found":1}');
insert into public.integration_webhook_events (org_id, provider, idempotency_key, event_type) values (:'usa', 'quickbooks', 'evt-1', 'invoice.updated');
select t.fails('a sync run cannot be updated', $q$update public.integration_sync_runs set status = 'failed'$q$);
select t.fails('a sync run cannot be deleted', $q$delete from public.integration_sync_runs$q$);
select t.fails('a webhook event cannot be updated', $q$update public.integration_webhook_events set event_type = 'x'$q$);
select t.ok('a repeated delivery with the same key is rejected', t.errmsg(format($q$insert into public.integration_webhook_events (org_id, provider, idempotency_key) values (%L, 'quickbooks', 'evt-1')$q$, :'usa')) like '%duplicate key%');
select t.login('ops.usa@arclume.test');
select t.ok('USA ops sees its run via list_sync_runs', (select count(*) = 1 from public.list_sync_runs(:'usa')));
select t.login('ops@arclume.test');
select t.ok('ARF ops sees no USA runs or events', (select count(*) = 0 from public.integration_sync_runs) and (select count(*) = 0 from public.integration_webhook_events));
select t.fails('ARF ops cannot list USA runs', format('select * from public.list_sync_runs(%L)', :'usa'));

\echo '=== F. customers: types, identifiers, authority warnings ==='
select t.root();
select app.use_org(:'usa');
insert into public.customers (id, org_id, name, customer_type, identifiers) values
  ('c1000000-0000-4000-8000-000000000001', :'usa', 'Broker One LLC', 'broker', '{"mc":"123456","usdot":"7654321"}'),
  ('c1000000-0000-4000-8000-000000000002', :'usa', 'Shipper Two Inc', 'shipper', '{}');
select app.use_org(:'arf');
insert into public.customers (id, org_id, name, customer_type) values ('c1000000-0000-4000-8000-000000000003', :'arf', 'UK Broker Ltd', 'broker');
select t.root();
select t.ok('a bad customer type is refused', t.errmsg(format($q$insert into public.customers (org_id, name, customer_type) values (%L, 'x', 'carrier')$q$, :'usa')) like '%customer_type%');
select t.ok('identifier keys must be lower_snake', t.errmsg(format($q$insert into public.customers (org_id, name, identifiers) values (%L, 'x', '{"MC":"1"}')$q$, :'usa')) like '%identifiers%');
select t.ok('identifier values must be strings', t.errmsg(format($q$insert into public.customers (org_id, name, identifiers) values (%L, 'x', '{"mc":1}')$q$, :'usa')) like '%identifiers%');
select t.ok('payment terms are bounded', t.errmsg(format($q$insert into public.customers (org_id, name, payment_terms_days) values (%L, 'x', 999)$q$, :'usa')) like '%payment_terms_days%');

select t.login('ops.usa@arclume.test');
select t.ok('a broker with no FMCSA check and no insurance record gets both warnings', (select (public.authority_status('c1000000-0000-4000-8000-000000000001') -> 'warnings') @> '[{"code":"not_verified"},{"code":"insurance_missing"}]'::jsonb));
select t.ok('a shipper gets no authority warnings', (select jsonb_array_length(public.authority_status('c1000000-0000-4000-8000-000000000002') -> 'warnings') = 0));
select t.root();
insert into public.authority_snapshots (org_id, customer_id, lookup_kind, lookup_value, outcome, dot_number, legal_name, allowed_to_operate, out_of_service, out_of_service_date, fetched_at)
  values (:'usa', 'c1000000-0000-4000-8000-000000000001', 'mc', '123456', 'found', '7654321', 'BROKER ONE LLC', 'N', 'Y', '01/02/2026', now() - interval '45 days');
update public.customers set insurance_on_file = true, insurance_expiry = current_date - 1 where id = 'c1000000-0000-4000-8000-000000000001';
select t.login('ops.usa@arclume.test');
select t.ok('inactive authority, out-of-service, stale check and expired insurance are all warned', (select (public.authority_status('c1000000-0000-4000-8000-000000000001') -> 'warnings') @> '[{"code":"authority_inactive"},{"code":"out_of_service"},{"code":"stale"},{"code":"insurance_expired"}]'::jsonb));
select t.ok('warnings are informational: the customer can still be edited and has a shipment-ready record', (select count(*) = 1 from public.customers where id = 'c1000000-0000-4000-8000-000000000001' and is_active));
select t.ok('latest snapshot carries its as-of time', (select (public.authority_status('c1000000-0000-4000-8000-000000000001') -> 'latest' ->> 'fetched_at') is not null));
select t.ok('list_authority_snapshots returns the history', (select count(*) = 1 from public.list_authority_snapshots('c1000000-0000-4000-8000-000000000001')));
select t.fails('the browser cannot insert snapshots', format($q$insert into public.authority_snapshots (org_id, lookup_kind, lookup_value, outcome) values (%L, 'mc', '1', 'found')$q$, :'usa'));
select t.fails('snapshots are append-only (update)', $q$update public.authority_snapshots set legal_name = 'x'$q$);
select t.root();
select t.fails('snapshots are append-only (delete, even as root)', $q$delete from public.authority_snapshots$q$);
select t.ok('a snapshot cannot point at another organisation''s customer', t.errmsg(format($q$insert into public.authority_snapshots (org_id, customer_id, lookup_kind, lookup_value, outcome) values (%L, 'c1000000-0000-4000-8000-000000000001', 'mc', '1', 'not_found')$q$, :'arf')) like '%authority_snapshots_customer_org_fk%');
select t.ok('lookup numbers are digits only', t.errmsg(format($q$insert into public.authority_snapshots (org_id, lookup_kind, lookup_value, outcome) values (%L, 'mc', '1; drop', 'not_found')$q$, :'usa')) like '%lookup_value%');

select t.login('ops@arclume.test');
select t.fails('ARF ops cannot read the USA customer''s authority status', $q$select public.authority_status('c1000000-0000-4000-8000-000000000001')$q$);
select t.fails('ARF ops cannot list the USA customer''s snapshots', $q$select * from public.list_authority_snapshots('c1000000-0000-4000-8000-000000000001')$q$);
select t.ok('ARF ops sees no USA snapshots', (select count(*) = 0 from public.authority_snapshots));
select t.ok('a GB organisation gets fmcsa_enabled=false and no warnings even for a broker', (select (public.authority_status('c1000000-0000-4000-8000-000000000003') ->> 'fmcsa_enabled') = 'false' and jsonb_array_length(public.authority_status('c1000000-0000-4000-8000-000000000003') -> 'warnings') = 0));


\echo '=== G. accounting links, OAuth state, overview ==='
select t.root();
insert into public.integration_connections (org_id, provider, status) values (:'arf', 'quickbooks', 'connected');
insert into public.accounting_links (id, org_id, provider, entity_type, local_id, external_id, status, last_error) values
  ('a1000000-0000-4000-8000-000000000001', :'arf', 'quickbooks', 'invoice', gen_random_uuid(), 'Q1', 'synced', null),
  ('a1000000-0000-4000-8000-000000000002', :'arf', 'quickbooks', 'invoice', gen_random_uuid(), null, 'failed', 'Line 1 uses tax code "standard", which is not mapped'),
  ('a1000000-0000-4000-8000-000000000003', :'arf', 'quickbooks', 'invoice', gen_random_uuid(), 'Q3', 'mismatch', 'QuickBooks total 110.00 differs');
insert into public.accounting_links (org_id, provider, entity_type, local_id, status) values (:'usa', 'quickbooks', 'invoice', gen_random_uuid(), 'failed');
insert into public.integration_oauth_states (state, org_id, provider, profile_id, return_to) values (repeat('s', 40), :'arf', 'quickbooks', t.uid('ops@arclume.test'), 'https://app.example.test/admin/settings');
select t.ok('one link per (org, provider, entity, local id)', t.errmsg(format($q$insert into public.accounting_links (org_id, provider, entity_type, local_id) select org_id, provider, entity_type, local_id from public.accounting_links where id = 'a1000000-0000-4000-8000-000000000001'$q$)) like '%duplicate key%');
select t.ok('status is constrained', t.errmsg(format($q$update public.accounting_links set status = 'done' where id = 'a1000000-0000-4000-8000-000000000001'$q$)) like '%status%');
select t.ok('a state value must be long enough to be unguessable', t.errmsg(format($q$insert into public.integration_oauth_states (state, org_id, provider, profile_id, return_to) values ('short', %L, 'quickbooks', t.uid('ops@arclume.test'), 'x')$q$, :'arf')) like '%state%');

select t.login('finance@arclume.test');
select t.ok('finance officer sees counts and the two problems for their organisation', (select (o -> 'counts' ->> 'invoice:synced') = '1' and jsonb_array_length(o -> 'problems') = 2 from (select public.accounting_overview(:'arf') as o) x));
select t.ok('problems carry a readable reason', (select bool_or(p ->> 'last_error' like '%not mapped%') from jsonb_array_elements(public.accounting_overview(:'arf') -> 'problems') p));
select t.ok('finance officer can read links of their organisation only', (select count(*) = 3 from public.accounting_links) );
select t.succeeds('retry puts a failed link back in the queue', format('select public.retry_accounting_link(%L, %L)', :'arf', 'a1000000-0000-4000-8000-000000000002'));
select t.fails('a synced link cannot be "retried"', format('select public.retry_accounting_link(%L, %L)', :'arf', 'a1000000-0000-4000-8000-000000000001'));
select t.fails('finance cannot touch another organisation''s links', format('select public.retry_accounting_link(%L, %L)', :'usa', 'a1000000-0000-4000-8000-000000000002'));
select t.fails('finance cannot read another organisation''s overview', format('select public.accounting_overview(%L)', :'usa'));
select t.fails('the browser cannot insert links', format($q$insert into public.accounting_links (org_id, provider, entity_type, local_id) values (%L, 'quickbooks', 'invoice', gen_random_uuid())$q$, :'arf'));
select t.fails('the browser cannot update links directly', $q$update public.accounting_links set status = 'synced'$q$);
select t.fails('OAuth states are invisible to every client role', 'select * from public.integration_oauth_states');
select t.login('dispatch@arclume.test');
select t.fails('a dispatcher cannot read the accounting overview', format('select public.accounting_overview(%L)', :'arf'));
select t.ok('... nor the links', (select count(*) = 0 from public.accounting_links));
select t.login('ops.usa@arclume.test');
select t.ok('USA ops sees only USA links', (select count(*) = 1 from public.accounting_links));
select t.root();
select t.ok('retry reset attempts and error', (select status = 'pending' and attempts = 0 and last_error is null from public.accounting_links where id = 'a1000000-0000-4000-8000-000000000002'));
select t.ok('state changes on links are audited', (select count(*) >= 1 from public.audit_logs where table_name = 'accounting_links' and org_id = :'arf'));

select t.root();
\echo ''
\echo '=============== INTEGRATIONS SUMMARY ==============='
select count(*) filter (where ok) as passed, count(*) filter (where not ok) as failed, count(*) as total from t.results;
select label as "FAILED" from t.results where not ok;
