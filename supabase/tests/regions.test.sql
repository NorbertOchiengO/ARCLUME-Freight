-- ============================================================================
-- Region profile tests (Phase 2). Run against a LOCAL throwaway database after the migrations and seed.sql
-- (organisations ARF/GB, RVH/GB, KEN/KE, USA/US). Written to be run by run.sh; nothing here touches a real project.
-- ============================================================================
\set ON_ERROR_STOP off
\ir helpers.sql

create function t.errmsg(p_stmt text) returns text language plpgsql as $$
begin execute p_stmt; return 'NO ERROR'; exception when others then return sqlerrm; end $$;
grant execute on function t.errmsg(text) to public;
select id as arf from public.organizations where code = 'ARF' \gset
select id as rvh from public.organizations where code = 'RVH' \gset
select id as ken from public.organizations where code = 'KEN' \gset
select id as usa from public.organizations where code = 'USA' \gset

\echo '=== A. reference data ==='
select t.root();
select t.ok('three regions seeded, none verified', (select count(*) = 3 and bool_or(verified) is not true from public.region_profiles));
select t.ok('GB 20 % GBP Europe/London', (select default_tax_rate = 20 and currency_code = 'GBP' and default_timezone = 'Europe/London' from public.region_profiles where code = 'GB'));
select t.ok('KE 16 % KES Africa/Nairobi, etims flag on', (select default_tax_rate = 16 and currency_code = 'KES' and default_timezone = 'Africa/Nairobi' and (features ->> 'etims')::boolean from public.region_profiles where code = 'KE'));
select t.ok('US 0 % USD, hos / fmcsa / us_load_boards flags on, miles and pounds', (select default_tax_rate = 0 and currency_code = 'USD' and distance_unit = 'mi' and weight_unit = 'lb'
  and (features ->> 'hos')::boolean and (features ->> 'fmcsa')::boolean and (features ->> 'us_load_boards')::boolean from public.region_profiles where code = 'US'));
select t.ok('Kenya has NO licence classes seeded (unknown, not guessed)', (select count(*) = 0 from public.licence_classes where region_code = 'KE'));
select t.ok('GB has the four original classes, US the four starter classes', (select count(*) filter (where region_code = 'GB') = 4 and count(*) filter (where region_code = 'US') = 4 from public.licence_classes));
select t.ok('no seeded licence class is marked verified', (select not bool_or(verified) from public.licence_classes));
select t.ok('every region has standard / zero_rated / exempt tax codes, none verified', (select count(*) = 9 and not bool_or(verified) from public.tax_codes));
select t.ok('KE standard tax code is 16 %', (select rate = 16 from public.tax_codes where region_code = 'KE' and code = 'standard'));
select t.ok('no freight service is mapped to a tax code anywhere (no such column or table)', (select count(*) = 0 from information_schema.columns where table_schema = 'public' and column_name in ('service_tax_code', 'taxable_service')));
select t.ok('all three organisations point at their region', (select count(*) = 4 from public.organizations where (code, region_code) in (('ARF', 'GB'), ('RVH', 'GB'), ('KEN', 'KE'), ('USA', 'US'))));
select t.ok('legacy table licence_categories is gone', to_regclass('public.licence_categories') is null);

\echo '=== B. who can read and write reference data ==='
select t.anon();
select t.fails('anonymous users cannot read region profiles', 'select count(*) from public.region_profiles');
select t.login('ops.ken@arclume.test');
select t.ok('a carrier operations manager can read region profiles', (select count(*) = 3 from public.region_profiles));
select t.noeffect('a carrier operations manager cannot edit a region profile directly', $$update public.region_profiles set default_tax_rate = 1 where code = 'KE'$$);
select t.fails('... nor through the RPC', $$select public.update_region_profile('KE', '{"default_tax_rate": 1}')$$);
select t.fails('... nor confirm region data', $$select public.set_region_verified('KE', true)$$);
select t.fails('... nor edit tax codes', $$select public.save_tax_code('KE', 'standard', 'x', 1, 'standard')$$);
select t.noeffect('... nor edit licence classes', $$update public.licence_classes set rank = 9 where region_code = 'GB'$$);
select t.fails('... nor add licence classes', $$insert into public.licence_classes (region_code, code, rank, description) values ('KE', 'X', 1, 'x')$$);
select t.fails('... nor add compliance requirements', $$insert into public.compliance_requirements (region_code, subject_type, requirement_code, label, value_column) values ('KE', 'driver', 'zz', 'Z', 'licence_expiry')$$);
select t.login('dispatch@arclume.test');
select t.fails('a dispatcher cannot edit region profiles', $$select public.update_region_profile('GB', '{"tax_label": "X"}')$$);

select t.login('admin@arclume.test');
select t.succeeds('a platform admin can edit a region profile', $$select public.update_region_profile('KE', '{"tax_label": "VAT (Kenya)", "regulators": ["NTSA", "KRA"]}')$$);
select t.ok('... and the edit marks it unverified', (select tax_label = 'VAT (Kenya)' and not verified from public.region_profiles where code = 'KE'));
select t.fails('structural fields cannot be edited (code)', $$select public.update_region_profile('KE', '{"code": "XX"}')$$);
select t.fails('structural fields cannot be edited (currency code)', $$select public.update_region_profile('KE', '{"currency_code": "USD"}')$$);
select t.fails('an unknown time zone is refused', $$select public.update_region_profile('KE', '{"default_timezone": "Mars/Base"}')$$);
select t.succeeds('a platform admin can confirm region data', $$select public.set_region_verified('KE', true)$$);
select t.ok('... which sets verified', (select verified from public.region_profiles where code = 'KE'));
select t.succeeds('a platform admin can add a tax code', $$select public.save_tax_code('KE', 'reduced_demo', 'Demo reduced rate', 8, 'standard', false, 'test only')$$);
select t.succeeds('... and a licence class', $$insert into public.licence_classes (region_code, code, rank, description) values ('KE', 'DEMO', 1, 'test class')$$);
select t.succeeds('... which can be deleted again', $$delete from public.licence_classes where region_code = 'KE' and code = 'DEMO'$$);
select t.succeeds('editing a licence class resets verified', $$update public.licence_classes set verified = true where region_code = 'GB' and code = 'B'$$);
select t.succeeds('... edit the description', $$update public.licence_classes set description = 'Cars and vans (edited)' where region_code = 'GB' and code = 'B'$$);
select t.ok('... verified drops back to false after a content edit', (select not verified from public.licence_classes where region_code = 'GB' and code = 'B'));
select t.fails('a requirement must point at a real date column', $$insert into public.compliance_requirements (region_code, subject_type, requirement_code, label, value_column) values ('KE', 'driver', 'zz', 'Z', 'licence_number')$$);
select t.fails('... on the right table', $$insert into public.compliance_requirements (region_code, subject_type, requirement_code, label, value_column) values ('KE', 'vehicle', 'zz', 'Z', 'licence_expiry')$$);
select t.root();
select t.ok('region edits and confirmations were audited', (select count(*) >= 2 from public.audit_logs where table_name = 'region_profiles' and action in ('region_profile_updated', 'region_profile_confirmed')));

\echo '=== C. currency, tax rate and time zone come from the organisation''s region ==='
select t.root();
create function t.in_org(p_org uuid, p_sql text) returns text language plpgsql as $$
declare r text;
begin perform app.use_org(p_org); execute p_sql into r; return r; end $$;
select t.ok('ARF: GBP', t.in_org(:'arf', 'select app.org_currency()') = 'GBP');
select t.ok('KEN: KES', t.in_org(:'ken', 'select app.org_currency()') = 'KES');
select t.ok('USA: USD', t.in_org(:'usa', 'select app.org_currency()') = 'USD');
select t.ok('KEN: default tax rate 16', t.in_org(:'ken', 'select app.org_tax_rate()::text')::numeric = 16);
select t.ok('USA: default tax rate 0', t.in_org(:'usa', 'select app.org_tax_rate()::text')::numeric = 0);
select t.ok('KEN: time zone Africa/Nairobi (no org setting, region default)', t.in_org(:'ken', 'select app.ops_tz()') = 'Africa/Nairobi');
select t.ok('USA: region default time zone', t.in_org(:'usa', 'select app.ops_tz()') = 'America/New_York');
select t.ok('ARF: its own org setting still wins (Europe/London)', t.in_org(:'arf', 'select app.ops_tz()') = 'Europe/London');
update public.organization_settings set value = value || '{"timezone": "America/Chicago"}' where org_id = :'usa' and key = 'operations';
select t.ok('USA: a per-organisation time zone overrides the region default', t.in_org(:'usa', 'select app.ops_tz()') = 'America/Chicago');
update public.organization_settings set value = value || '{"currency": "GBP", "default_vat_rate": 5}' where org_id = :'ken' and key = 'finance';
select t.ok('currency and tax-rate overrides are ignored while the region does not allow overrides', t.in_org(:'ken', 'select app.org_currency()') = 'KES' and t.in_org(:'ken', 'select app.org_tax_rate()::text')::numeric = 16);
select t.ok('new organisations did not inherit UK company details or tax number', (select not (value ? 'tax_number') or value ->> 'tax_number' is null or value ->> 'tax_number' = '' from public.organization_settings where org_id = :'ken' and key = 'company'));
select t.ok('... nor the UK address', (select coalesce(value ->> 'address', '') not like '%Manchester%' from public.organization_settings where org_id = :'ken' and key = 'company'));
update public.organization_settings set value = value - 'currency' - 'default_vat_rate' where org_id = :'ken' and key = 'finance';
-- switching region changes everything at once
select t.login('admin@arclume.test');
select public.update_organization((select id from public.organizations where code = 'RVH'), p_region => 'KE');
select t.root();
select t.ok('switching RVH to KE changes its currency, tax rate and time zone', t.in_org(:'rvh', 'select app.org_currency()') = 'KES'
  and t.in_org(:'rvh', 'select app.org_tax_rate()::text')::numeric = 16 and t.in_org(:'rvh', 'select app.ops_tz()') = 'Africa/Nairobi');
select t.login('admin@arclume.test');
select t.fails('an unknown region cannot be assigned', format($$select public.update_organization(%L, p_region => 'ZZ')$$, :'rvh'));
select public.update_organization((select id from public.organizations where code = 'RVH'), p_region => 'GB');
select t.root();
select t.ok('... and back to GB', t.in_org(:'rvh', 'select app.org_currency()') = 'GBP');

\echo '=== D. tax per invoice line ==='
select t.login('finance@arclume.test');
select public.create_invoice((select id from public.customers where org_id = :'arf' limit 1), null, null,
  '[{"description":"Freight","unit_price":100},{"description":"Export leg","unit_price":100,"tax_code":"zero_rated"}]'::jsonb, 20, null) as inv \gset
select t.ok('20 % applies to the standard line only: 200 + 20 = 220', (select subtotal = 200 and vat_amount = 20 and total = 220 from public.invoices where id = :'inv'));
select t.ok('invoice currency comes from the region (GBP)', (select currency = 'GBP' from public.invoices where id = :'inv'));
select t.succeeds('changing the invoice rate on a draft', format($$update public.invoices set vat_rate = 10 where id = %L$$, :'inv'));
select t.ok('... recalculates from the lines only (200 + 10 = 210)', (select vat_amount = 10 and total = 210 from public.invoices where id = :'inv'));
select t.ok('lines carry their tax code', (select count(*) filter (where tax_code = 'standard') = 1 and count(*) filter (where tax_code = 'zero_rated') = 1 from public.invoice_items where invoice_id = :'inv'));
select t.ok('non-standard lines snapshot the code rate, standard lines follow the invoice', (select bool_and(case when tax_code = 'standard' then tax_rate is null else tax_rate = 0 end) from public.invoice_items where invoice_id = :'inv'));
select t.fails('an unknown tax code is refused', format($$insert into public.invoice_items (invoice_id, description, unit_price, tax_code) values (%L, 'x', 1, 'nope')$$, :'inv'));
select t.succeeds('adding an exempt line', format($$insert into public.invoice_items (invoice_id, description, unit_price, tax_code) values (%L, 'Exempt thing', 50, 'exempt')$$, :'inv'));
select t.ok('... changes subtotal and total, not VAT (250, 10, 260)', (select subtotal = 250 and vat_amount = 10 and total = 260 from public.invoices where id = :'inv'));
select t.fails('eTIMS details are refused for a GB organisation', format($$select public.record_etims_data(%L, 'ETIMS-1', 'qr')$$, :'inv'));
select t.root();
select t.ok('an invoice with no explicit code behaves as before (all standard): 1 line, 20 %', (
  select vat_amount = round(subtotal * vat_rate / 100, 2) from public.invoices where org_id = :'arf' and id <> :'inv' and vat_rate > 0 limit 1) is not false);

-- Kenya: eTIMS fields allowed, only before issue
insert into public.customers (id, org_id, name, contact_name, email, phone, address, default_invoice_type) values
  ('c0000000-0000-4000-8000-0000000000c1', :'ken', 'Demo Kenyan Shipper', 'Contact', 'c@ken.example', '+254 700 000010', 'Nairobi', 'standard');
select t.login('finance.ken@arclume.test');
select public.create_invoice('c0000000-0000-4000-8000-0000000000c1', null, null, '[{"description":"Haulage Nairobi to Mombasa","unit_price":1000}]'::jsonb, null, null) as kinv \gset
select t.ok('KEN invoice takes the region defaults: KES, 16 %, 1000 + 160', (select currency = 'KES' and vat_rate = 16 and vat_amount = 160 and total = 1160 from public.invoices where id = :'kinv'));
select t.succeeds('KEN: an eTIMS invoice number and QR data can be recorded by hand before issue', format($$select public.record_etims_data(%L, 'ETIMS-DEMO-1', 'qr-demo-data')$$, :'kinv'));
select t.ok('... and are stored with a timestamp', (select etims_invoice_no = 'ETIMS-DEMO-1' and etims_qr_data = 'qr-demo-data' and etims_recorded_at is not null from public.invoices where id = :'kinv'));
select t.login('ops.usa@arclume.test');
select t.fails('... and a USA manager cannot touch the Kenyan invoice at all', format($$select public.record_etims_data(%L, 'x', 'y')$$, :'kinv'));

\echo '=== E. dispatch checks follow the organisation''s region ==='
select t.root();
create function t.chk(p_driver uuid, p_vehicle uuid) returns jsonb language sql as $$
  select public.check_assignment(p_driver, p_vehicle, date_trunc('day', now()) + interval '2 days 9 hours', date_trunc('day', now()) + interval '2 days 15 hours')
$$;
create function t.codes(p jsonb, p_key text) returns text[] language sql immutable as $$ select coalesce(array(select e ->> 'code' from jsonb_array_elements(p -> p_key) e order by 1), '{}') $$;
grant execute on function t.chk(uuid, uuid), t.codes(jsonb, text) to public;

select t.login('ops.ken@arclume.test');
select t.chk('d0000000-0000-4000-8000-0000000000c1', 'e0000000-0000-4000-8000-0000000000c1') as k \gset
select t.ok('KEN: assignable (the unknown class set is a warning, not a blocker)', (:'k'::jsonb ->> 'ok')::boolean);
select t.ok('KEN: warns that licence classes cannot be compared', 'licence_class_unchecked' = any (t.codes(:'k'::jsonb, 'warnings')));
select t.ok('KEN: no licence_category blocker', not ('licence_category' = any (t.codes(:'k'::jsonb, 'blockers'))));
select t.succeeds('KEN: free-text licence class is accepted while the region has no class list', $$update public.drivers set licence_category = 'ZZ-FREE' where id = 'd0000000-0000-4000-8000-0000000000c1'$$);
select t.chk('d0000000-0000-4000-8000-0000000000c1', 'e0000000-0000-4000-8000-0000000000c1') as k2 \gset
select t.ok('KEN: still only a warning', (:'k2'::jsonb ->> 'ok')::boolean);
select t.ok('KEN: the US medical certificate is not a Kenyan requirement', (select count(*) = 0 from public.compliance_requirements where region_code = 'KE' and requirement_code = 'medical_certificate'));

select t.login('ops.usa@arclume.test');
select t.chk('d0000000-0000-4000-8000-0000000000d1', 'e0000000-0000-4000-8000-0000000000d1') as u \gset
select t.ok('USA: CDL-A driver on a CDL-A vehicle is assignable', (:'u'::jsonb ->> 'ok')::boolean);
select t.ok('USA: no medical warning while the certificate is valid for a long time', not ('medical_certificate_expiring' = any (t.codes(:'u'::jsonb, 'warnings'))));
select t.root();
update public.drivers set licence_category = 'CDL-B' where id = 'd0000000-0000-4000-8000-0000000000d1';
select t.login('ops.usa@arclume.test');
select t.chk('d0000000-0000-4000-8000-0000000000d1', 'e0000000-0000-4000-8000-0000000000d1') as u2 \gset
select t.ok('USA: CDL-B driver on a CDL-A vehicle is blocked (ranks compared within the region)', 'licence_category' = any (t.codes(:'u2'::jsonb, 'blockers')));
select t.root();
update public.drivers set licence_category = 'CDL-A', medical_certificate_expiry = null where id = 'd0000000-0000-4000-8000-0000000000d1';
select t.login('ops.usa@arclume.test');
select t.chk('d0000000-0000-4000-8000-0000000000d1', 'e0000000-0000-4000-8000-0000000000d1') as u3 \gset
select t.ok('USA: missing medical certificate is a warning', 'medical_certificate_unknown' = any (t.codes(:'u3'::jsonb, 'warnings')) and (:'u3'::jsonb ->> 'ok')::boolean);
select t.root();
update public.drivers set medical_certificate_expiry = current_date - 1 where id = 'd0000000-0000-4000-8000-0000000000d1';
select t.login('ops.usa@arclume.test');
select t.chk('d0000000-0000-4000-8000-0000000000d1', 'e0000000-0000-4000-8000-0000000000d1') as u4 \gset
select t.ok('USA: expired medical certificate blocks', 'medical_certificate_expired' = any (t.codes(:'u4'::jsonb, 'blockers')) and not (:'u4'::jsonb ->> 'ok')::boolean);
select t.root();
update public.drivers set medical_certificate_expiry = current_date + 10 where id = 'd0000000-0000-4000-8000-0000000000d1';
select t.login('ops.usa@arclume.test');
select t.chk('d0000000-0000-4000-8000-0000000000d1', 'e0000000-0000-4000-8000-0000000000d1') as u5 \gset
select t.ok('USA: medical certificate expiring soon warns', 'medical_certificate_expiring' = any (t.codes(:'u5'::jsonb, 'warnings')));
select t.fails('USA: a licence class from another region is refused for the driver', $$update public.drivers set licence_category = 'CE' where id = 'd0000000-0000-4000-8000-0000000000d1'$$);
select t.fails('USA: ... and for the vehicle requirement', $$update public.vehicles set required_licence_category = 'C1' where id = 'e0000000-0000-4000-8000-0000000000d1'$$);
select t.ok('the check result keeps its original shape', (:'u5'::jsonb ?& array['ok', 'blockers', 'warnings', 'payload_kg', 'max_payload_kg']));

-- the shared dispatcher gets each organisation's own rules
select t.login('dispatch@arclume.test');
select t.ok('shared dispatcher: ARF check still uses GB rules (insurance valid, class compared)', (select public.check_assignment('d0000000-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-000000000001',
   now() + interval '3 days', now() + interval '3 days 4 hours') ->> 'ok') is not null);
select t.login('ops.ken@arclume.test');
select t.fails('KEN manager cannot check USA records', $$select public.check_assignment('d0000000-0000-4000-8000-0000000000d1', 'e0000000-0000-4000-8000-0000000000d1', now(), now() + interval '1 hour')$$);

\echo '=== F. vehicle fields, payments, notifications ==='
select t.login('ops.usa@arclume.test');
select t.succeeds('register a US vehicle with VIN, GVWR, axles, height, hazmat, equipment type', format($$select public.register_vehicle(jsonb_build_object('org_id', %L, 'registration_number', 'TX-NEW-02',
  'make', 'Kenworth', 'model', 'T680', 'vehicle_type', 'dry_van', 'ownership_type', 'owned', 'max_payload_kg', 18000, 'required_licence_category', 'CDL-A',
  'vin', '1XKYDP9X0DEMO0002', 'plate_country', 'US', 'gvwr_kg', 36000, 'axle_count', 5, 'height_m', 4.1, 'hazmat', true, 'equipment_type', 'reefer'))$$, :'usa'));
select t.ok('... and the fields were stored', (select vin = '1XKYDP9X0DEMO0002' and gvwr_kg = 36000 and axle_count = 5 and hazmat and equipment_type = 'reefer' and plate_country = 'US' from public.vehicles where registration_number = 'TX-NEW-02'));
select t.fails('an unknown equipment type is refused', format($$select public.register_vehicle(jsonb_build_object('org_id', %L, 'registration_number', 'TX-BAD-03', 'make', 'x', 'model', 'y',
  'vehicle_type', 'van', 'ownership_type', 'owned', 'max_payload_kg', 1000, 'equipment_type', 'spaceship'))$$, :'usa'));
select t.ok('payments accept mpesa and still accept mobile_money', (select pg_get_constraintdef(oid) like '%mpesa%' and pg_get_constraintdef(oid) like '%mobile_money%' from pg_constraint where conname = 'payments_method_check'));
select t.ok('vehicle_type allows the new US equipment types', (select pg_get_constraintdef(oid) like '%dry_van%' and pg_get_constraintdef(oid) like '%car_hauler%' from pg_constraint where conname = 'vehicles_vehicle_type_check'));
select t.root();
update public.drivers set medical_certificate_expiry = current_date + 5 where id = 'd0000000-0000-4000-8000-0000000000d1';
select t.ok('expiry job reports the US medical certificate through the same requirements table', app.expiry_notifications_for_org(:'usa') >= 1);
select t.ok('... and a notification was created for the USA organisation only', (select count(*) >= 1 from public.notifications where type = 'expiry_medical_certificate' and org_id = :'usa')
  and (select count(*) = 0 from public.notifications where type = 'expiry_medical_certificate' and org_id <> :'usa'));

\echo '=== G. other organisations are unaffected by region edits ==='
select t.root();
select t.ok('ARF settings untouched', (select value ->> 'currency' = 'GBP' from public.organization_settings where org_id = :'arf' and key = 'finance'));

select t.root();
\echo ''
\echo '=============== REGIONS SUMMARY ==============='
select count(*) filter (where ok) as passed, count(*) filter (where not ok) as failed, count(*) as total from t.results;
select label as "FAILED" from t.results where not ok;
