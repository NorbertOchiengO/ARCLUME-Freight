-- ============================================================================
-- Multi-tenant isolation tests (Phase 1). Run against a LOCAL throwaway database after the
-- migrations and seed.sql (two organisations: ARF and RVH; dispatch@arclume.test is a
-- dispatcher in BOTH). Part A and the completeness checks are GENERATED from the catalog, so
-- a new tenant table or RPC that forgets its org handling fails here without anyone editing
-- this file.
-- ============================================================================
\set ON_ERROR_STOP off
\ir helpers.sql

create function t.errmsg(p_stmt text) returns text language plpgsql as $$
begin execute p_stmt; return 'NO ERROR'; exception when others then return sqlerrm; end $$;
grant execute on function t.errmsg(text) to public;
select id as arf from public.organizations where code = 'ARF' \gset
select id as rvh from public.organizations where code = 'RVH' \gset
create function t.cnt(p_table text, p_org uuid) returns bigint language plpgsql as $$
declare n bigint;
begin execute format('select count(*) from public.%I where org_id = $1', p_table) into n using p_org; return n;
exception when insufficient_privilege then return 0; end $$;
grant execute on function t.cnt(text, uuid) to public;
create table t.tenant_tables as
  select c.table_name::text as tbl from information_schema.columns c
    join pg_tables pt on pt.schemaname = 'public' and pt.tablename = c.table_name
   where c.table_schema = 'public' and c.column_name = 'org_id'
     and c.table_name not in ('organization_members', 'organization_identifiers', 'organization_settings', 'reference_counters', 'public_request_log');
grant select on t.tenant_tables to public;

-- An ARF run (assignment) so there is operational data on the ARF side.
select t.login('dispatch@arclume.test');
select public.create_assignment('d0000000-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-000000000001',
  date_trunc('day', now()) + interval '1 day 8 hours', date_trunc('day', now()) + interval '1 day 17 hours',
  array['a0000000-0000-4000-8000-000000000001']::uuid[], 'b0000000-0000-4000-8000-000000000001', 'iso test', true) as asg \gset
select t.root();

\echo '=== COMPLETENESS (generated) ==='
select t.ok('every public table is either tenant-scoped (org_id) or on the reviewed global list', (
  select count(*) = 0 from pg_tables pt where pt.schemaname = 'public'
     and pt.tablename not in (select tbl from t.tenant_tables)
     and pt.tablename not in ('profiles', 'licence_categories', 'region_profiles', 'tax_codes', 'licence_classes', 'vehicle_equipment_types', 'compliance_requirements', 'integration_providers', 'organizations', 'organization_members', 'organization_identifiers',
                              'organization_settings', 'platform_settings', 'reference_counters', 'public_request_log')));
select t.ok('every tenant table has row level security enabled', (
  select count(*) = 0 from t.tenant_tables x join pg_class c on c.oid = ('public.' || x.tbl)::regclass where not c.relrowsecurity));
select t.ok('every tenant table has the restrictive active-org policy', (
  select count(*) = 0 from t.tenant_tables x
   where not exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = x.tbl and p.policyname = 'zz_active_org' and p.permissive = 'RESTRICTIVE')));
select t.ok('every tenant table has org_id NOT NULL (audit_logs excepted)', (
  select count(*) = 0 from t.tenant_tables x join information_schema.columns c on c.table_schema = 'public' and c.table_name = x.tbl and c.column_name = 'org_id'
   where c.is_nullable = 'YES' and x.tbl <> 'audit_logs'));
select t.ok('every tenant table has an org_id index', (
  select count(*) = 0 from t.tenant_tables x
   where not exists (select 1 from pg_indexes i where i.schemaname = 'public' and i.tablename = x.tbl and i.indexdef ~ '\(org_id[,)]')));
select t.ok('no permissive policy on a tenant table is org-blind (must mention org_id, a parent document, or be the own-notification policy)', (
  select count(*) = 0 from pg_policies p
   where p.schemaname = 'public' and p.tablename in (select tbl from t.tenant_tables) and p.permissive = 'PERMISSIVE'
     and coalesce(p.qual, '') || coalesce(p.with_check, '') !~ 'org_id'
     and coalesce(p.qual, '') !~ 'documents'
     and p.tablename <> 'notifications'));
select t.ok('every public RPC carries an org guard (or is an own-row function)', (
  select count(*) = 0 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'
     and p.prosrc not like '%org-guard%' and p.proname not in ('mark_notifications_read', 'mark_profile_activated')));
select t.ok('no public RPC is executable by anon except the two public-site functions', (
  select count(*) = 0 from information_schema.routine_privileges r
   where r.routine_schema = 'public' and r.grantee = 'anon' and r.privilege_type = 'EXECUTE'
     and r.routine_name not in ('public_track_shipment', 'submit_quote_request')));
select t.ok('no cross-org-capable composite FK is missing on assignments', (
  select count(*) = 3 from pg_constraint where conrelid = 'public.assignments'::regclass and conname like '%\_org\_fk'));

\echo '=== A. GENERATED: a member of one org sees nothing of the other (every tenant table) ==='
select t.login('ops@arclume.test');   -- ARF only
select t.ok('ARF ops sees ZERO rows of org RVH in every tenant table (' || x.tbl || ')', t.cnt(x.tbl, :'rvh') = 0) from t.tenant_tables x order by x.tbl;
select t.login('ops.rvh@arclume.test');   -- RVH only
select t.ok('RVH ops sees ZERO rows of org ARF in every tenant table (' || x.tbl || ')', t.cnt(x.tbl, :'arf') = 0) from t.tenant_tables x order by x.tbl;
select t.login('ops@arclume.test');
select t.ok('positive control: ARF ops does see ARF shipments, customers, vehicles, drivers',
  t.cnt('shipments', :'arf') >= 4 and t.cnt('customers', :'arf') >= 3 and t.cnt('vehicles', :'arf') >= 5 and t.cnt('drivers', :'arf') >= 4);
select t.login('ops.rvh@arclume.test');
select t.ok('positive control: RVH ops sees its own shipment, customer, vehicle, driver',
  t.cnt('shipments', :'rvh') = 1 and t.cnt('customers', :'rvh') = 1 and t.cnt('vehicles', :'rvh') = 1 and t.cnt('drivers', :'rvh') = 1);
select t.ok('directory views are org-scoped too', (select count(*) = 0 from public.shipment_directory where org_id = :'arf')
   and (select count(*) = 1 from public.shipment_directory where org_id = :'rvh')
   and (select count(*) = 0 from public.vehicle_directory where org_id = :'arf')
   and (select count(*) = 0 from public.driver_directory where org_id = :'arf'));
select t.ok('profiles of the other org are not visible', (select count(*) = 0 from public.profiles where email in ('ops@arclume.test', 'finance@arclume.test', 'john.mwangi@arclume.test')));
select t.ok('the shared dispatcher IS visible (member of both)', (select count(*) = 1 from public.profiles where email = 'dispatch@arclume.test'));
select t.ok('org list shows only my org', (select count(*) = 1 and bool_and(code = 'RVH') from public.organizations));
select t.ok('org settings of the other org are invisible', (select count(*) = 0 from public.organization_settings where org_id = :'arf'));
select t.ok('invoice approval rules are per org (RVH has its own copy)', (select count(*) = 4 from public.invoice_approval_rules where org_id = :'rvh'));

\echo '=== B. WRITES ACROSS THE BOUNDARY ARE REFUSED ==='
select t.login('ops.rvh@arclume.test');
select t.fails('insert a shipment into the other org', format($$insert into public.shipments (org_id, customer_id, origin_name, destination_name) values (%L, 'c0000000-0000-4000-8000-000000000001', 'x', 'y')$$, :'arf'));
select t.fails('insert a shipment for the other org''s customer into my own org', format($$insert into public.shipments (org_id, customer_id, origin_name, destination_name) values (%L, 'c0000000-0000-4000-8000-000000000001', 'x', 'y')$$, :'rvh'));
select t.noeffect('update the other org''s shipment', $$update public.shipments set public_note = 'pwned' where id = 'a0000000-0000-4000-8000-000000000001'$$);
select t.noeffect('delete the other org''s vehicle', $$delete from public.vehicles where id = 'e0000000-0000-4000-8000-000000000001'$$);
select t.noeffect('update the other org''s customer', $$update public.customers set name = 'pwned' where id = 'c0000000-0000-4000-8000-000000000001'$$);
select t.fails('org_id cannot be moved by an update', $$update public.shipments set org_id = (select id from public.organizations where code = 'ARF') where id = 'a0000000-0000-4000-8000-0000000000b1'$$);
select t.fails('cannot re-point a customer into the other org', format($$update public.customers set org_id = %L where id = 'c0000000-0000-4000-8000-0000000000b1'$$, :'arf'));
select t.fails('cannot read the other org''s settings through the table', format($$select 1/(select count(*) from public.organization_settings where org_id = %L)$$, :'arf'));
select t.fails('cannot create an organisation', $$select public.create_organization('ZZZ', 'Zed', null, 'GB')$$);
select t.noeffect('cannot rename an organisation through the table', $$update public.organizations set name = 'pwned'$$);
select t.fails('cannot change organisation code', $$update public.organizations set code = 'XXX'$$);

\echo '=== C. RPCs REFUSE FOREIGN IDS (same error as "not found": no existence oracle) ==='
select t.login('ops.rvh@arclume.test');
select t.fails('set_shipment_status on an ARF shipment', $$select public.set_shipment_status('a0000000-0000-4000-8000-000000000001', 'cancelled', 'x')$$);
select t.fails('correct_shipment_status on an ARF shipment', $$select public.correct_shipment_status('a0000000-0000-4000-8000-000000000001', 'pending', 'x')$$);
select t.fails('cancel_assignment of an ARF assignment', format($$select public.cancel_assignment(%L, 'x')$$, :'asg'));
select t.fails('check_assignment with ARF driver + vehicle', $$select public.check_assignment('d0000000-0000-4000-8000-000000000002', 'e0000000-0000-4000-8000-000000000002', now() + interval '3 day', now() + interval '3 day 4 hours', array['a0000000-0000-4000-8000-000000000002']::uuid[])$$);
select t.fails('create_assignment with ARF driver, vehicle and shipment', $$select public.create_assignment('d0000000-0000-4000-8000-000000000002', 'e0000000-0000-4000-8000-000000000002', now() + interval '3 day', now() + interval '3 day 4 hours', array['a0000000-0000-4000-8000-000000000002']::uuid[], null, null, true)$$);
select t.fails('create_assignment mixing an RVH driver with an ARF shipment', $$select public.create_assignment('d0000000-0000-4000-8000-0000000000b1', 'e0000000-0000-4000-8000-0000000000b1', now() + interval '3 day', now() + interval '3 day 4 hours', array['a0000000-0000-4000-8000-000000000002']::uuid[], null, null, true)$$);
select t.fails('create_invoice for an ARF customer', $$select public.create_invoice('c0000000-0000-4000-8000-000000000001', null)$$);
select t.fails('create_document for an ARF shipment', $$select public.create_document('dispatch_note', 'a0000000-0000-4000-8000-000000000001', null, 'x', '{}'::jsonb)$$);
select t.fails('convert an ARF quote request', $$select public.convert_quote_to_shipment((select id from public.quote_requests limit 1), 'c0000000-0000-4000-8000-0000000000b1')$$);
select t.fails('get_dispatch_checks of an ARF assignment', format($$select public.get_dispatch_checks(%L)$$, :'asg'));
select t.fails('register a vehicle into the other org', format($$select public.register_vehicle(jsonb_build_object('org_id', %L, 'registration_number', 'ZZ99 ZZZ', 'make', 'X', 'model', 'Y', 'vehicle_type', 'van', 'ownership_type', 'owned', 'max_payload_kg', 1000))$$, :'arf'));
select t.fails('admin_dashboard of the other org', format($$select public.admin_dashboard(%L)$$, :'arf'));
select t.fails('driver_performance of the other org', format($$select * from public.driver_performance(%L, current_date - 30, current_date)$$, :'arf'));
select t.fails('vehicle_utilisation of the other org', format($$select * from public.vehicle_utilisation(%L, current_date - 30, current_date)$$, :'arf'));
select t.fails('RPC with a random uuid answers like a foreign one', $$select public.set_shipment_status(gen_random_uuid(), 'cancelled', 'x')$$);
select t.ok('foreign and unknown ids give the SAME message (no existence oracle)',
  t.errmsg($$select public.set_shipment_status('a0000000-0000-4000-8000-000000000001', 'cancelled', 'x')$$)
  = t.errmsg($$select public.set_shipment_status(gen_random_uuid(), 'cancelled', 'x')$$)
  and t.errmsg($$select public.set_shipment_status(gen_random_uuid(), 'cancelled', 'x')$$) like 'Record not found%');

\echo '=== D. BYPASS ATTEMPTS: DB-level constraints hold even if an RPC or policy is wrong ==='
select t.root();
select t.fails('assignment: ARF driver with an RVH vehicle (composite FK)', $$insert into public.assignments (driver_id, vehicle_id, scheduled_start, scheduled_end, status)
   values ('d0000000-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-0000000000b1', now() + interval '9 day', now() + interval '9 day 2 hours', 'planned')$$);
select t.fails('assignment: explicit org_id that contradicts the driver', format($$insert into public.assignments (org_id, driver_id, vehicle_id, scheduled_start, scheduled_end, status)
   values (%L, 'd0000000-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-000000000001', now() + interval '9 day', now() + interval '9 day 2 hours', 'planned')$$, :'rvh'));
select t.fails('shipment: ARF customer linked to an RVH assignment (composite FK)', format($$update public.shipments set assignment_id = %L where id = 'a0000000-0000-4000-8000-0000000000b1'$$, :'asg'));
select t.fails('cargo item for an RVH shipment cannot claim org ARF', format($$insert into public.cargo_items (org_id, shipment_id, description, category, quantity, package_type, weight_kg)
   values (%L, 'a0000000-0000-4000-8000-0000000000b1', 'x', 'general', 1, 'box', 1)$$, :'arf'));
select t.succeeds('cargo item inherits org_id from its shipment', $$insert into public.cargo_items (shipment_id, description, category, quantity, package_type, weight_kg)
   values ('a0000000-0000-4000-8000-0000000000b1', 'inherits', 'general', 1, 'box', 1)$$);
select t.ok('...and it got RVH', (select org_id = (select id from public.organizations where code = 'RVH') from public.cargo_items where description = 'inherits'));
select t.fails('expense: RVH driver but an ARF vehicle', $$insert into public.expenses (driver_id, vehicle_id, category, amount, expense_date, status)
   values ('d0000000-0000-4000-8000-0000000000b1', 'e0000000-0000-4000-8000-000000000001', 'fuel', 10, current_date, 'submitted')$$);
select t.fails('driver_code is unique per org, but a duplicate inside the org is refused', $$update public.drivers set driver_code = 'ARF-DRV-0001' where id = 'd0000000-0000-4000-8000-000000000002'$$);
select t.succeeds('the same licence number may exist in two orgs', $$update public.drivers set licence_number = 'MWANG912345JM9AB' where id = 'd0000000-0000-4000-8000-0000000000b1'$$);
select t.fails('a driver account cannot be a member of two orgs', format($$insert into public.organization_members (org_id, profile_id, org_role) values (%L, (select id from public.profiles where email = 'john.mwangi@arclume.test'), 'driver')$$, :'rvh'));
select t.fails('super_admin is never stored as an org role', format($$insert into public.organization_members (org_id, profile_id, org_role) values (%L, (select id from public.profiles where email = 'ops@arclume.test'), 'super_admin')$$, :'rvh'));
select t.fails('org code format enforced', $$insert into public.organizations (code, name) values ('x-1', 'Bad code')$$);
select t.fails('only one intake organisation', $$insert into public.organizations (code, name, is_intake) values ('ZZ', 'Second intake', true)$$);
select t.fails('audit log rows cannot be edited', $$update public.audit_logs set org_id = null$$);

\echo '=== E. REFERENCES ARE PER ORGANISATION ==='
select t.ok('ARF shipment references carry the ARF code', (select bool_and(reference ~ '^ARF-SHP-\d{4}-\d{4}$') from public.shipments where org_id = :'arf'));
select t.ok('RVH shipment reference carries the RVH code', (select reference ~ '^RVH-SHP-\d{4}-0001$' from public.shipments where id = 'a0000000-0000-4000-8000-0000000000b1'));
select t.login('ops.rvh@arclume.test');
select t.succeeds('RVH can create a second shipment', $$insert into public.shipments (org_id, customer_id, origin_name, destination_name, invoice_type)
  values ((select id from public.organizations where code = 'RVH'), 'c0000000-0000-4000-8000-0000000000b1', 'A', 'B', 'standard')$$);
select t.root();
select t.ok('RVH counter is independent: second RVH shipment is 0002', (select count(*) = 1 from public.shipments where org_id = :'rvh' and reference ~ '^RVH-SHP-\d{4}-0002$'));
select t.ok('ARF numbering was not touched by RVH activity', (select count(*) = 4 from public.shipments where org_id = :'arf'));
select t.ok('driver codes are per org', (select driver_code = 'RVH-DRV-0001' from public.drivers where id = 'd0000000-0000-4000-8000-0000000000b1'));
select t.ok('references are globally unique across orgs', (select count(*) = count(distinct reference) from public.shipments));

\echo '=== F. ONE PERSON, TWO ORGS (dispatch@arclume.test) ==='
select t.login('dispatch@arclume.test');
select t.ok('sees shipments of both orgs', (select count(distinct org_id) = 2 from public.shipments));
select t.ok('lists both organisations', (select count(*) = 2 from public.organizations));
select t.ok('dashboard per org: ARF counts 4, RVH counts 2 (no mixing)',
  (public.admin_dashboard(:'arf') #>> '{shipments,total}')::int = 4 and (public.admin_dashboard(:'rvh') #>> '{shipments,total}')::int = 2);
select t.ok('dispatcher still has no finance block in either org', (public.admin_dashboard(:'arf') -> 'finance') = 'null'::jsonb and (public.admin_dashboard(:'rvh') -> 'finance') = 'null'::jsonb);
select t.fails('an RPC cannot mix the two orgs (ARF driver + RVH shipment)', $$select public.create_assignment('d0000000-0000-4000-8000-000000000002', 'e0000000-0000-4000-8000-000000000002', now() + interval '4 day', now() + interval '4 day 4 hours', array['a0000000-0000-4000-8000-0000000000b1']::uuid[], null, null, true)$$);
select t.succeeds('can dispatch inside RVH', $$select public.create_assignment('d0000000-0000-4000-8000-0000000000b1', 'e0000000-0000-4000-8000-0000000000b1', now() + interval '4 day', now() + interval '4 day 4 hours', array['a0000000-0000-4000-8000-0000000000b1']::uuid[], null, null, true)$$);
select t.ok('the new RVH assignment has an RVH reference', (select reference ~ '^RVH-ASN-' and org_id = :'rvh' from public.assignments where driver_id = 'd0000000-0000-4000-8000-0000000000b1'));
select t.fails('dispatcher cannot manage members (not an admin in any org)', format($$select public.set_member_role(%L, (select id from public.profiles where email = 'finance.rvh@arclume.test'), 'dispatcher')$$, :'rvh'));
select t.fails('dispatcher cannot see finance', format($$select 1/(select count(*) from public.invoices where org_id = %L)$$, :'arf'));

\echo '=== G. NOTIFICATIONS STAY INSIDE THE ORG ==='
select t.anon();
select public.submit_quote_request('Carrier Test', 'Biz', 'carrier@example.com', '+44 7000 000001', 'Preston', 'Leeds', 'Freight Transportation', current_date + 2, '5 pallets of tiles', null, null, 'rift-valley') as q1 \gset
select public.submit_quote_request('Intake Test', 'Biz', 'intake@example.com', '+44 7000 000002', 'Hull', 'York', 'Freight Transportation', current_date + 2, '5 pallets of tiles', null, null, 'no-such-carrier') as q2 \gset
select public.submit_quote_request('Default Test', 'Biz', 'default@example.com', '+44 7000 000003', 'Hull', 'York', 'Freight Transportation', current_date + 2, '5 pallets of tiles', null) as q3 \gset
select t.root();
select t.ok('?carrier=rift-valley request lands in RVH with an RVH reference', (select org_id = :'rvh' and reference ~ '^RVH-REQ-' from public.quote_requests where email = 'carrier@example.com'));
select t.ok('unknown carrier falls back to the intake org (ARF)', (select org_id = :'arf' and reference ~ '^ARF-REQ-' from public.quote_requests where email = 'intake@example.com'));
select t.ok('no carrier -> intake org', (select org_id = :'arf' from public.quote_requests where email = 'default@example.com'));
select t.ok('RVH ops was notified of the RVH request', (select count(*) = 1 from public.notifications n where n.user_id = t.uid('ops.rvh@arclume.test') and n.type = 'quote_request' and n.org_id = :'rvh'));
select t.ok('ARF ops was NOT notified of the RVH request', (select count(*) = 0 from public.notifications n where n.user_id = t.uid('ops@arclume.test') and n.title like '%RVH-REQ%'));
select t.ok('the shared dispatcher gets each request tagged with the right org', (select count(*) filter (where org_id = :'rvh') = 1 and count(*) filter (where org_id = :'arf') >= 2
     from public.notifications n where n.user_id = t.uid('dispatch@arclume.test') and n.type = 'quote_request'));
select t.ok('every notification has an org', (select count(*) = 0 from public.notifications where org_id is null));

\echo '=== H. PUBLIC TRACKING ==='
select t.anon();
select t.ok('RVH shipment can be tracked by its own reference', (public.public_track_shipment('RVH-SHP-' || to_char(now(), 'YYYY') || '-0001') ->> 'found')::boolean);
select t.root();
update public.organizations set status = 'suspended' where code = 'RVH';
select t.anon();
select t.ok('a suspended org''s shipment answers exactly like an unknown reference', (public.public_track_shipment('RVH-SHP-' || to_char(now(), 'YYYY') || '-0001') ->> 'reason') = 'not_found');
select t.root();
select t.login('ops.rvh@arclume.test');
select t.ok('members of a suspended org lose access at once', (select count(*) = 0 from public.shipments) and (select count(*) = 0 from public.organizations));
select t.fails('...and cannot call RPCs', $$select public.set_shipment_status('a0000000-0000-4000-8000-0000000000b1', 'cancelled', 'x')$$);
select t.login('admin@arclume.test');
select t.ok('platform admin still sees the suspended org', (select count(*) = 1 from public.organizations where code = 'RVH'));
select t.root();
update public.organizations set status = 'active' where code = 'RVH';

\echo '=== I. MEMBERSHIP IS THE AUTHORITY (not the profile role, not the token) ==='
select t.login('ops.rvh@arclume.test');
select t.fails('org ops manager cannot grant operations_manager', format($$select public.set_member_role(%L, t.uid('finance.rvh@arclume.test'), 'operations_manager')$$, :'rvh'));
select t.succeeds('org ops manager can change a finance officer to dispatcher', format($$select public.set_member_role(%L, t.uid('finance.rvh@arclume.test'), 'dispatcher')$$, :'rvh'));
select t.fails('cannot manage members of ANOTHER org', format($$select public.set_member_role(%L, t.uid('finance@arclume.test'), 'dispatcher')$$, :'arf'));
select t.fails('cannot make a driver a dispatcher', format($$select public.set_member_role(%L, t.uid('driver.rvh@arclume.test'), 'dispatcher')$$, :'rvh'));
select t.fails('cannot change own role', format($$select public.set_member_role(%L, t.uid('ops.rvh@arclume.test'), 'dispatcher')$$, :'rvh'));
select t.noeffect('cannot edit anyone''s profile role directly', $$update public.profiles set role = 'super_admin' where email = 'finance.rvh@arclume.test'$$);
select t.noeffect('cannot edit another person''s profile', $$update public.profiles set full_name = 'x' where email = 'finance.rvh@arclume.test'$$);
select t.succeeds('revoke a member', format($$select public.set_member_status(%L, t.uid('finance.rvh@arclume.test'), 'revoked')$$, :'rvh'));
select t.login('finance.rvh@arclume.test');
select t.ok('a revoked member sees nothing on their very next query', (select count(*) = 0 from public.shipments) and (select count(*) = 0 from public.customers));
select t.fails('...and cannot use RPCs', $$select public.create_invoice('c0000000-0000-4000-8000-0000000000b1', null)$$);
select t.login('ops.rvh@arclume.test');
select t.succeeds('re-activate', format($$select public.set_member_status(%L, t.uid('finance.rvh@arclume.test'), 'active')$$, :'rvh'));
select t.login('admin@arclume.test');
select t.succeeds('platform admin can create an organisation', $$select public.create_organization('NEW', 'Newco Haulage', 'newco', 'GB')$$);
select t.ok('...it gets default settings and approval rules copied from the intake org', (
  select (select count(*) from public.organization_settings where org_id = o.id) >= 2 and (select count(*) from public.invoice_approval_rules where org_id = o.id) = 4
    from public.organizations o where code = 'NEW'));
select t.fails('organisation codes are unique', $$select public.create_organization('ARF', 'Dup', null, 'GB')$$);
select t.ok('platform admin sees all four organisations (ARF, RVH and the Phase 2 KEN, USA)', (select count(*) filter (where code in ('ARF', 'RVH', 'KEN', 'USA')) = 4 from public.organizations));

\echo '=== J. DRIVER SIDE ==='
select t.login('driver.rvh@arclume.test');
select t.ok('RVH driver sees no ARF assignments or trips', (select count(*) = 0 from public.assignments where org_id = :'arf') and (select count(*) = 0 from public.trips where org_id = :'arf'));
select t.ok('RVH driver bundle contains no ARF data', (public.driver_bundle())::text !~ 'ARF-');
select t.fails('RVH driver cannot sign an ARF document', $$select public.driver_sign_document((select id from public.documents where org_id = (select id from public.organizations where code = 'ARF') limit 1), 'x', 'y', null, null, gen_random_uuid())$$);
select t.login('john.mwangi@arclume.test');
select t.ok('ARF driver bundle contains no RVH data', (public.driver_bundle())::text !~ 'RVH-');

\echo '=== K. STORAGE ==='
select t.root();
insert into storage.objects (bucket_id, name) select 'documents', :'arf' || '/' || gen_random_uuid() || '/v1.pdf';
insert into storage.objects (bucket_id, name) select 'vehicle-documents', :'arf' || '/e0000000/ins.pdf';
insert into storage.objects (bucket_id, name) select 'vehicle-documents', :'rvh' || '/e00000b1/ins.pdf';
insert into storage.objects (bucket_id, name) select 'vehicle-documents', 'legacy-unprefixed/ins.pdf';
select t.login('ops@arclume.test');
select t.ok('ARF ops reads only ARF-prefixed objects', (select count(*) = 2 from storage.objects) );
select t.login('ops.rvh@arclume.test');
select t.ok('RVH ops reads only RVH-prefixed objects', (select count(*) = 1 and bool_and(name like :'rvh' || '/%') from storage.objects));
select t.fails('RVH ops cannot write into the ARF folder', format($$insert into storage.objects (bucket_id, name) values ('vehicle-documents', %L)$$, :'arf' || '/x.pdf'));
select t.succeeds('RVH ops can write into the RVH folder', format($$insert into storage.objects (bucket_id, name) values ('vehicle-documents', %L)$$, :'rvh' || '/x.pdf'));
select t.fails('unprefixed (legacy) paths are not writable', $$insert into storage.objects (bucket_id, name) values ('vehicle-documents', 'legacy/x.pdf')$$);
select t.login('driver.rvh@arclume.test');
select t.fails('a driver cannot upload into another org''s folder', format($$insert into storage.objects (bucket_id, name) values ('delivery-evidence', %L)$$, :'arf' || '/' || t.uid('driver.rvh@arclume.test') || '/a.jpg'));
select t.succeeds('a driver can upload into <own org>/<own id>/', format($$insert into storage.objects (bucket_id, name) values ('delivery-evidence', %L)$$, :'rvh' || '/' || t.uid('driver.rvh@arclume.test') || '/a.jpg'));

select t.root();
\echo ''
\echo '=============== ISOLATION SUMMARY ==============='
select count(*) filter (where ok) as passed, count(*) filter (where not ok) as failed, count(*) as total from t.results;
select label as "FAILED" from t.results where not ok;
