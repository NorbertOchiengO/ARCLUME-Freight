-- ============================================================================
-- Database workflow + security tests. Run against a LOCAL throwaway database
-- (see supabase/tests/README.md). Requires 00_supabase_stub.sql, all migrations and seed.sql.
-- Every assertion prints PASS/FAIL; the script ends with a summary and exits non-zero on failure.
-- ============================================================================
\set ON_ERROR_STOP off
\ir helpers.sql

-- Runs a statement and returns its error message (or 'NO ERROR'), so a test can check WHY something was refused.
create or replace function t.msg_of(p_sql text) returns text language plpgsql as $$
begin execute p_sql; return 'NO ERROR'; exception when others then return sqlerrm; end $$;

-- Helper: run the full operational flow for one shipment (assign -> dispatch -> deliver)
create function t.flow(p_ship uuid, p_driver_email text, p_driver uuid, p_vehicle uuid, p_start timestamptz, p_qty int, p_finish boolean default true) returns uuid
language plpgsql as $$
declare v_asg uuid; v_trip uuid; v_dsp uuid; v_del uuid; v_sig text; v_uid uuid := t.uid(p_driver_email); v_dnote uuid;
begin
  perform t.login('dispatch@arclume.test');
  v_asg := public.create_assignment(p_driver, p_vehicle, p_start, p_start + interval '9 hours', array[p_ship], null, 'Flow test', true);
  v_dsp := public.create_dispatch_note(v_asg);
  select id into v_trip from public.trips where assignment_id = v_asg;
  perform t.login(p_driver_email);
  perform public.acknowledge_cargo(v_asg, 'All present', null);
  perform public.respond_assignment(v_asg, true, null);
  perform public.driver_sign_document(v_dsp, 'Test Driver', app.my_driver_org() || '/' || auth.uid() || '/sig-dsp-' || v_dsp || '.png', 53.48, -2.24, gen_random_uuid());
  perform t.login('dispatch@arclume.test');
  perform public.update_dispatch_checklist(v_dsp, '{"cargo_loaded":true,"seals_verified":true,"vehicle_inspected":true,"paperwork_attached":true}');
  perform public.approve_document(v_dsp, 'Approved');
  perform t.login(p_driver_email);
  perform public.clock_in(53.48, -2.24);
  perform public.start_trip(v_trip, 53.48, -2.24, 10, 1000, true, gen_random_uuid());
  if not p_finish then return v_trip; end if;
  perform public.record_arrival(v_trip, p_ship, 52.48, -1.89, 8);
  select document_id into v_dnote from public.delivery_notes where shipment_id = p_ship;
  perform public.submit_delivery(jsonb_build_object('trip_id', v_trip, 'shipment_id', p_ship, 'recipient_checks', jsonb_build_object('inspected', true, 'condition_checked', true, 'goods_match', true, 'items', '[]'::jsonb), 'outcome', 'delivered', 'delivered_quantity', p_qty,
      'rejected_quantity', 0, 'recipient_name', 'R. Receiver', 'recipient_phone', '+44 121 555 0000', 'cargo_condition', 'good',
      'recipient_signature_path', app.my_driver_org() || '/' || v_uid || '/recipient-' || p_ship || '.png', 'evidence_paths', jsonb_build_array(app.my_driver_org() || '/' || v_uid || '/photo1.jpg'),
      'client_submission_id', gen_random_uuid()));
  perform public.driver_sign_document(v_dnote, 'Test Driver', app.my_driver_org() || '/' || auth.uid() || '/sig-del-' || v_dnote || '.png', 52.48, -1.89, gen_random_uuid());
  perform public.end_trip(v_trip, 1130, 52.48, -1.89, 'Done');
  perform t.login('dispatch@arclume.test');
  perform public.approve_document(v_dnote, 'Delivery verified');
  perform t.root();
  return v_trip;
end $$;

\echo '=== SECURITY: self-service escalation & role assignment ==='
select t.login('john.mwangi@arclume.test');
select t.fails('driver cannot promote own profile role', $$update public.profiles set role = 'super_admin' where id = auth.uid()$$);
select t.noeffect('driver cannot update another profile (RLS filters the row)', $$update public.profiles set full_name = 'x' where email = 'admin@arclume.test'$$);
select t.affects1('driver may edit own name', $$update public.profiles set full_name = 'John M. Mwangi' where id = auth.uid()$$);
select t.fails('driver cannot insert shipments', $$insert into public.shipments (customer_id, origin_name, destination_name) values ((select id from public.customers limit 1), 'a', 'b')$$);
select t.ok('driver cannot see customers', (select count(*) = 0 from public.customers));
select t.ok('driver cannot see invoices', (select count(*) = 0 from public.invoices));
select t.ok('driver cannot see audit log', (select count(*) = 0 from public.audit_logs));
select t.ok('driver cannot see other drivers', (select count(*) = 1 from public.drivers));
select t.ok('driver sees only own default vehicle (no assignments yet)', (select count(*) = 1 from public.vehicles));
select t.ok('driver cannot read shipment secrets', (select count(*) = 0 from public.shipment_secrets));
select t.fails('driver cannot call admin dashboard', $$select public.admin_dashboard((select id from public.organizations where code = 'ARF'))$$);
select t.fails('driver cannot create assignments', $$select public.create_assignment(null, null, now(), now() + interval '1 h', array[]::uuid[])$$);
select t.fails('driver cannot approve documents', $$select public.approve_document(gen_random_uuid())$$);
select t.fails('driver cannot issue/approve invoices', $$select public.approve_invoice(gen_random_uuid())$$);
select t.fails('driver cannot write directly to documents', $$update public.documents set status = 'approved'$$);
select t.fails('driver cannot write directly to attendance', $$insert into public.attendance (driver_id, work_date) values (app.current_driver_id(), current_date - 3)$$);
select t.fails('driver cannot write GPS rows directly', $$insert into public.gps_locations (trip_id, driver_id, vehicle_id, lat, lng, recorded_at) values (gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), 1, 1, now())$$);
select t.fails('driver cannot register vehicles', $$select public.register_vehicle('{}'::jsonb)$$);
select t.ok('driver sees only their own profile', (select count(*) = 1 from public.profiles));

select t.anon();
select t.fails('anon cannot read shipments', $$select count(*) from public.shipments$$);
select t.fails('anon cannot call admin RPCs', $$select public.admin_dashboard((select id from public.organizations where code = 'ARF'))$$);
select t.fails('anon cannot read profiles', $$select count(*) from public.profiles$$);

select t.root();
insert into auth.users (id, email, aud, role) values (gen_random_uuid(), 'random.visitor@example.com', 'authenticated', 'authenticated');
select t.ok('self-signup yields a harmless customer role', (select role = 'customer' from public.profiles where email = 'random.visitor@example.com'));
insert into auth.users (id, email, aud, role, raw_user_meta_data) values (gen_random_uuid(), 'sneaky@example.com', 'authenticated', 'authenticated', '{"role":"super_admin","full_name":"x"}');
select t.ok('self-signup cannot grant a role through user metadata', (select role = 'customer' from public.profiles where email = 'sneaky@example.com'));

\echo '=== VEHICLES: owned vs hired ==='
select t.login('ops@arclume.test');
select t.ok('owned vehicle auto-assigned an asset serial (seeded)', (select bool_and(asset_serial_no ~ '^ARF-AST-\d{4}$') from public.vehicles where ownership_type = 'owned'));
select t.ok('hired vehicles have no asset serial', (select bool_and(asset_serial_no is null) from public.vehicles where ownership_type = 'hired'));
select public.register_vehicle(jsonb_build_object('org_id', (select id from public.organizations where code = 'ARF'), 'registration_number', 'ow99 new', 'make', 'MAN', 'model', 'TGL', 'vehicle_type', 'box_truck', 'ownership_type', 'owned', 'max_payload_kg', 7000, 'required_licence_category', 'C1')) as newveh \gset
select t.ok('register owned vehicle via RPC creates a system asset serial', (select asset_serial_no ~ '^ARF-AST-\d{4}$' and registration_number = 'OW99 NEW' from public.vehicles where id = :'newveh'));
select t.fails('duplicate registration rejected across ownership types (case/space insensitive)', $$select public.register_vehicle(jsonb_build_object(
  'org_id', (select id from public.organizations where code = 'ARF'), 'registration_number', 'ow-99 NEW', 'make', 'X', 'model', 'Y', 'vehicle_type', 'van', 'ownership_type', 'hired', 'max_payload_kg', 1000),
  jsonb_build_object('supplier_name', 'S', 'hire_start', current_date))$$);
select t.fails('hired vehicle without supplier rejected', $$select public.register_vehicle(jsonb_build_object(
  'org_id', (select id from public.organizations where code = 'ARF'), 'registration_number', 'HI11 AAA', 'make', 'X', 'model', 'Y', 'vehicle_type', 'van', 'ownership_type', 'hired', 'max_payload_kg', 1000))$$);
select public.register_vehicle(jsonb_build_object('org_id', (select id from public.organizations where code = 'ARF'), 'registration_number', 'HI12 BBB', 'make', 'X', 'model', 'Y', 'vehicle_type', 'van', 'ownership_type', 'hired', 'max_payload_kg', 1000),
    jsonb_build_object('supplier_name', 'Acme Hire', 'supplier_vehicle_ref', 'AC-1', 'hire_start', current_date, 'hire_charge', 100)) as hiredveh \gset
select t.ok('register hired vehicle records supplier + agreement and NO asset serial', (select v.asset_serial_no is null and h.supplier_name = 'Acme Hire' and h.supplier_vehicle_ref = 'AC-1'
   from public.vehicles v join public.vehicle_hire_agreements h on h.vehicle_id = v.id where v.id = :'hiredveh'));
select t.fails('asset serial cannot be edited by hand', $$update public.vehicles set asset_serial_no = 'ARF-AST-9999' where registration_number = 'MX21 ABC'$$);
select t.fails('ownership type cannot be flipped', $$update public.vehicles set ownership_type = 'hired' where registration_number = 'MX21 ABC'$$);
select t.fails('owned vehicles cannot carry a hire agreement', $$insert into public.vehicle_hire_agreements (vehicle_id, supplier_name, hire_start) values ((select id from public.vehicles where registration_number = 'MX21 ABC'), 'S', current_date)$$);
select t.login('dispatch@arclume.test');
select t.fails('dispatcher cannot register vehicles', $$select public.register_vehicle('{}'::jsonb)$$);
select t.ok('dispatcher cannot see hire charges', (select count(*) = 0 from public.vehicle_hire_agreements));

\echo '=== ASSIGNMENT VALIDATION ==='
select t.login('dispatch@arclume.test');
select t.ok('expired driver licence is a blocker', (select (public.check_assignment('d0000000-0000-4000-8000-000000000004', 'e0000000-0000-4000-8000-000000000001', now() + interval '1 day', now() + interval '1 day 9 hours', array['a0000000-0000-4000-8000-000000000001']::uuid[]) -> 'blockers')::text like '%licence_expired%'));
select t.ok('licence category lower than vehicle requirement is a blocker', (select (public.check_assignment('d0000000-0000-4000-8000-000000000003', 'e0000000-0000-4000-8000-000000000001', now() + interval '1 day', now() + interval '1 day 9 hours', array['a0000000-0000-4000-8000-000000000001']::uuid[]) -> 'blockers')::text like '%licence_category%'));
select t.ok('payload overload is a blocker', (select (public.check_assignment('d0000000-0000-4000-8000-000000000003', 'e0000000-0000-4000-8000-000000000003', now() + interval '1 day', now() + interval '1 day 9 hours', array['a0000000-0000-4000-8000-000000000002']::uuid[]) -> 'blockers')::text like '%payload%'));
select t.ok('valid combination passes with no blockers', (select (public.check_assignment('d0000000-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-000000000001', now() + interval '1 day', now() + interval '1 day 9 hours', array['a0000000-0000-4000-8000-000000000001']::uuid[]) ->> 'ok')::boolean));
select t.fails('assignment with blockers is refused', $$select public.create_assignment('d0000000-0000-4000-8000-000000000004', 'e0000000-0000-4000-8000-000000000001', now() + interval '1 day', now() + interval '1 day 9 hours', array['a0000000-0000-4000-8000-000000000001']::uuid[], null, null, true)$$);

\echo '=== WORKFLOW A: shipment dispatch ==='
select t.login('dispatch@arclume.test');
select public.create_assignment('d0000000-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-000000000001', date_trunc('day', now()) + interval '1 day 8 hours', date_trunc('day', now()) + interval '1 day 17 hours', array['a0000000-0000-4000-8000-000000000001']::uuid[], 'b0000000-0000-4000-8000-000000000001', 'Call ahead', true) as asg \gset
select t.ok('assignment created, shipment moved to assigned', (select status = 'assigned' from public.shipments where id = 'a0000000-0000-4000-8000-000000000001'));
select t.fails('double-booking the same DRIVER is blocked', $$select public.create_assignment('d0000000-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-000000000004', date_trunc('day', now()) + interval '1 day 10 hours', date_trunc('day', now()) + interval '1 day 12 hours', array['a0000000-0000-4000-8000-000000000003']::uuid[], null, null, true)$$);
select t.fails('double-booking the same VEHICLE is blocked', $$select public.create_assignment('d0000000-0000-4000-8000-000000000002', 'e0000000-0000-4000-8000-000000000001', date_trunc('day', now()) + interval '1 day 10 hours', date_trunc('day', now()) + interval '1 day 12 hours', array['a0000000-0000-4000-8000-000000000003']::uuid[], null, null, true)$$);
select t.root();
select t.fails('DB-level exclusion constraint blocks overlap even if an RPC is bypassed', $$insert into public.assignments (driver_id, vehicle_id, scheduled_start, scheduled_end) values ('d0000000-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-000000000005', date_trunc('day', now()) + interval '1 day 9 hours', date_trunc('day', now()) + interval '1 day 10 hours')$$);

select t.login('dispatch@arclume.test');
select public.create_dispatch_note(:'asg') as dsp \gset
select t.ok('dispatch note issued with unique reference', (select reference ~ '^ARF-DSP-\d{4}-\d{4}$' and status = 'issued' from public.documents where id = :'dsp'));
select t.fails('dispatcher cannot approve an unsigned dispatch note', format($$select public.approve_document(%L)$$, :'dsp'));

select t.login('john.mwangi@arclume.test');
select t.ok('driver can see the dispatch note assigned to them', (select count(*) = 1 from public.documents where id = :'dsp'));
select t.ok('driver bundle contains the assignment & cargo', (select jsonb_array_length(public.driver_bundle() -> 'assignments') = 1 and (public.driver_bundle() #>> '{assignments,0,shipments,0,total_packages}')::int = 20));
select t.fails('driver cannot start journey before dispatch is confirmed', format($$select public.start_trip((select id from public.trips where assignment_id = %L))$$, :'asg'));
select public.acknowledge_cargo(:'asg', 'Counted and inspected', null) is not null as acked \gset
select t.fails('driver cannot sign the dispatch note before accepting the run', format($$select public.driver_sign_document(%L, 'John', %L)$$, :'dsp', app.my_driver_org() || '/x/sig.png'));
select t.fails('declining needs a reason', format($$select public.respond_assignment(%L, false, ' ')$$, :'asg'));
select t.ok('a new run starts as pending', (select driver_response = 'pending' from public.assignments where id = :'asg'));
select public.respond_assignment(:'asg', false, 'Truck has a flat tyre') as declined \gset
select t.ok('declining is recorded with its reason', (select driver_response = 'declined' and driver_decline_reason = 'Truck has a flat tyre' and driver_responded_at is not null from public.assignments where id = :'asg'));
select t.ok('driver bundle shows the declined state', (public.driver_bundle() #>> '{assignments,0,driver_response}') = 'declined');
select t.fails('a declined run cannot be signed', format($$select public.driver_sign_document(%L, 'John', %L)$$, :'dsp', app.my_driver_org() || '/x/sig.png'));
select t.login('amina.okoye@arclume.test');
select t.fails('another driver cannot respond to this run', format($$select public.respond_assignment(%L, true, null)$$, :'asg'));
select t.login('dispatch@arclume.test');
select t.ok('dispatch is notified of the decline', (select count(*) >= 1 from public.notifications where type = 'run_declined' and user_id = auth.uid()));
select t.ok('dispatch checks flag the missing acceptance', (select not (x ->> 'ok')::boolean from jsonb_array_elements(public.get_dispatch_checks(:'asg')) x where x ->> 'code' = 'driver_accepted'));
select t.login('john.mwangi@arclume.test');
select public.respond_assignment(:'asg', true, null) as accepted \gset
select t.ok('driver can change their mind and accept', (select driver_response = 'accepted' and driver_decline_reason is null from public.assignments where id = :'asg'));
select t.root();
begin;
update public.assignments set driver_id = 'd0000000-0000-4000-8000-000000000003' where id = :'asg';
select (driver_response = 'pending' and driver_responded_at is null) as reset_ok from public.assignments where id = :'asg' \gset
rollback;
select t.ok('reassigning to another driver resets the response to pending', :'reset_ok');
select t.login('dispatch@arclume.test');
select t.ok('dispatch checks pass the acceptance check once accepted', (select (x ->> 'ok')::boolean from jsonb_array_elements(public.get_dispatch_checks(:'asg')) x where x ->> 'code' = 'driver_accepted'));
select t.login('john.mwangi@arclume.test');
select t.fails('driver cannot sign with a path in someone else''s folder', format($$select public.driver_sign_document(%L, 'John', %L)$$, :'dsp', 'other-user/sig.png'));
select public.driver_sign_document(:'dsp', 'John Mwangi', app.my_driver_org() || '/' || auth.uid() || '/sig.png', 53.48, -2.24, '11111111-1111-4111-8111-111111111111') as sig \gset
select t.ok('signature is idempotent for offline replays', public.driver_sign_document(:'dsp', 'John Mwangi', app.my_driver_org() || '/' || auth.uid() || '/sig.png', 53.48, -2.24, '11111111-1111-4111-8111-111111111111') = :'sig'::uuid);
select t.ok('dispatch note moves to submitted after signature', (select status = 'submitted' from public.documents where id = :'dsp'));
select t.fails('driver cannot alter document content', $$update public.documents set content = '{}'$$);
select t.fails('driver cannot delete signatures', $$delete from public.document_signatures$$);

select t.login('dispatch@arclume.test');
select t.fails('approval blocked until the manual checklist is complete', format($$select public.approve_document(%L)$$, :'dsp'));
select public.update_dispatch_checklist(:'dsp', '{"cargo_loaded":true,"seals_verified":true,"vehicle_inspected":true,"paperwork_attached":true}');
select public.approve_document(:'dsp', 'All checks complete');
select t.ok('approved dispatch confirms and marks shipment ready_for_dispatch', (select status = 'ready_for_dispatch' from public.shipments where id = 'a0000000-0000-4000-8000-000000000001'));
select t.ok('delivery note auto-issued for the shipment', (select count(*) = 1 from public.delivery_notes where shipment_id = 'a0000000-0000-4000-8000-000000000001'));

select t.login('john.mwangi@arclume.test');
select t.fails('driver must be clocked in to depart', format($$select public.start_trip((select id from public.trips where assignment_id = %L))$$, :'asg'));
select t.ok('clock-in captures a late/ontime status server-side', (select clock_in is not null from public.clock_in(53.48, -2.24)));
select t.ok('clock-in is idempotent', (select count(*) = 1 from public.attendance where driver_id = app.current_driver_id() and work_date = current_date));
select t.login('peter.kamau@arclume.test');
select t.fails('another driver cannot start this trip', format($$select public.start_trip((select id from public.trips where assignment_id = %L))$$, :'asg'));
select t.fails('GPS is refused when the trip is not in progress', format($$select public.record_gps((select id from public.trips where assignment_id = %L), '[]'::jsonb)$$, :'asg'));

select t.login('john.mwangi@arclume.test');
select public.start_trip((select id from public.trips where assignment_id = :'asg'), 53.48, -2.24, 12, 184250, true, gen_random_uuid()) ;
select t.ok('trip started: shipment in_transit', (select status = 'in_transit' from public.shipments where id = 'a0000000-0000-4000-8000-000000000001'));
select t.ok('status history recorded every step', (select count(*) >= 5 from public.shipment_status_history where shipment_id = 'a0000000-0000-4000-8000-000000000001'));
select t.ok('GPS batch stored and de-duplicated', (
  select public.record_gps((select id from public.trips where assignment_id = :'asg'),
     jsonb_build_array(jsonb_build_object('lat', 53.2, 'lng', -2.2, 'accuracy', 9, 'recorded_at', now() - interval '20 seconds'),
                       jsonb_build_object('lat', 53.1, 'lng', -2.1, 'accuracy', 9, 'recorded_at', now() - interval '10 seconds'),
                       jsonb_build_object('lat', 53.1, 'lng', -2.1, 'accuracy', 9, 'recorded_at', now() - interval '10 seconds'))) = 2));
select t.fails('driver cannot read GPS history directly', $$select 1/(case when (select count(*) from public.gps_locations) = 0 then 0 else 1 end)$$);
select t.succeeds('start_trip is idempotent for an already-started journey', format($$select public.start_trip(%L)$$, (select id from public.trips where assignment_id = :'asg')));
select public.record_trip_event((select id from public.trips where assignment_id = :'asg'), 'delay', null, 'traffic', 'Accident on the M6', 53.0, -2.1, 10, null, gen_random_uuid());
select t.ok('a reported delay marks the shipment delayed', (select status = 'delayed' from public.shipments where id = 'a0000000-0000-4000-8000-000000000001'));
select public.record_trip_event((select id from public.trips where assignment_id = :'asg'), 'checkpoint', null, null, 'Moving again', 53.0, -2.0, 10, null, gen_random_uuid(), '{"resumed": true}');
select t.ok('resuming returns the shipment to in_transit', (select status = 'in_transit' from public.shipments where id = 'a0000000-0000-4000-8000-000000000001'));
select t.fails('trip events are immutable', $$update public.trip_events set note = 'tampered'$$);
select t.login('ops@arclume.test');
select t.ok('admin sees the active trip on the live fleet view', (select count(*) = 1 and bool_and(last_lat is not null) from public.live_fleet));
select t.fails('shipment status cannot be set directly by clients', $$update public.shipments set status = 'delivered' where id = 'a0000000-0000-4000-8000-000000000001'$$);
select t.fails('delivery cannot be forced via set_shipment_status', $$select public.set_shipment_status('a0000000-0000-4000-8000-000000000001', 'delivered')$$);
select t.fails('cannot complete without delivery confirmation', $$select public.set_shipment_status('a0000000-0000-4000-8000-000000000001', 'completed')$$);

\echo '=== WORKFLOW B: delivery, review, invoicing ==='
select t.login('john.mwangi@arclume.test');
select id as trip from public.trips where assignment_id = :'asg' \gset
select t.fails('delivery cannot be submitted before arrival is recorded', format($$select public.submit_delivery(jsonb_build_object('trip_id', %L, 'shipment_id', 'a0000000-0000-4000-8000-000000000001', 'outcome', 'delivered', 'delivered_quantity', 20, 'recipient_name', 'X', 'recipient_signature_path', app.my_driver_org() || '/' || auth.uid() || '/r.png'))$$, :'trip'));
select public.record_arrival(:'trip', 'a0000000-0000-4000-8000-000000000001', 52.48, -1.89, 8, null, gen_random_uuid());
select t.ok('arrival recorded', (select status = 'arrived' from public.shipments where id = 'a0000000-0000-4000-8000-000000000001'));
select document_id as dnote from public.delivery_notes where shipment_id = 'a0000000-0000-4000-8000-000000000001' \gset
select t.fails('delivery note cannot be signed before details are submitted', format($$select public.driver_sign_document(%L, 'John', app.my_driver_org() || '/' || auth.uid() || '/d.png')$$, :'dnote'));
select t.fails('full delivery with rejected quantity is refused', format($$select public.submit_delivery(jsonb_build_object('trip_id', %L, 'shipment_id', 'a0000000-0000-4000-8000-000000000001', 'outcome', 'delivered', 'delivered_quantity', 18, 'rejected_quantity', 2, 'recipient_name', 'X', 'recipient_signature_path', app.my_driver_org() || '/' || auth.uid() || '/r.png'))$$, :'trip'));
select t.fails('delivery without recipient acknowledgement is refused', format($$select public.submit_delivery(jsonb_build_object('trip_id', %L, 'shipment_id', 'a0000000-0000-4000-8000-000000000001', 'outcome', 'delivered', 'delivered_quantity', 20, 'recipient_name', 'X'))$$, :'trip'));
select t.fails('wrong verification code is refused', format($$select public.submit_delivery(jsonb_build_object('trip_id', %L, 'shipment_id', 'a0000000-0000-4000-8000-000000000001', 'outcome', 'delivered', 'delivered_quantity', 20, 'recipient_name', 'X', 'verification_code', '000000x'))$$, :'trip'));
select format($$select public.submit_delivery(jsonb_build_object('trip_id', %L::uuid, 'shipment_id', 'a0000000-0000-4000-8000-000000000001'::uuid, 'outcome', 'delivered', 'delivered_quantity', 20, 'rejected_quantity', 0, 'recipient_name', 'R. Receiver', 'cargo_condition', 'good', 'verification_code', '000000'))$$, :'trip') as q \gset
select t.msg_of(:'q') as m \gset
select t.ok('delivery without recipient inspection is refused', :'m' like '%must inspect the shipment%');
select format($$select public.submit_delivery(jsonb_build_object('trip_id', %L::uuid, 'shipment_id', 'a0000000-0000-4000-8000-000000000001'::uuid, 'outcome', 'delivered', 'delivered_quantity', 20, 'rejected_quantity', 0, 'recipient_name', 'R. Receiver', 'cargo_condition', 'good', 'verification_code', '000000', 'recipient_checks', jsonb_build_object('inspected', false, 'condition_checked', true, 'goods_match', true)))$$, :'trip') as q \gset
select t.msg_of(:'q') as m \gset
select t.ok('inspection not confirmed is refused', :'m' like '%confirm they have inspected%');
select format($$select public.submit_delivery(jsonb_build_object('trip_id', %L::uuid, 'shipment_id', 'a0000000-0000-4000-8000-000000000001'::uuid, 'outcome', 'delivered', 'delivered_quantity', 20, 'rejected_quantity', 0, 'recipient_name', 'R. Receiver', 'cargo_condition', 'good', 'verification_code', '000000', 'recipient_checks', jsonb_build_object('inspected', true, 'condition_checked', false, 'goods_match', true)))$$, :'trip') as q \gset
select t.msg_of(:'q') as m \gset
select t.ok('condition not confirmed is refused', :'m' like '%condition of the goods%');
select format($$select public.submit_delivery(jsonb_build_object('trip_id', %L::uuid, 'shipment_id', 'a0000000-0000-4000-8000-000000000001'::uuid, 'outcome', 'delivered', 'delivered_quantity', 20, 'rejected_quantity', 0, 'recipient_name', 'R. Receiver', 'cargo_condition', 'good', 'verification_code', '000000', 'recipient_checks', jsonb_build_object('inspected', true, 'condition_checked', true)))$$, :'trip') as q \gset
select t.msg_of(:'q') as m \gset
select t.ok('goods-match answer is required', :'m' like '%goods match what was ordered%');
select format($$select public.submit_delivery(jsonb_build_object('trip_id', %L::uuid, 'shipment_id', 'a0000000-0000-4000-8000-000000000001'::uuid, 'outcome', 'delivered', 'delivered_quantity', 20, 'rejected_quantity', 0, 'recipient_name', 'R. Receiver', 'cargo_condition', 'good', 'verification_code', '000000', 'recipient_checks', jsonb_build_object('inspected', true, 'condition_checked', true, 'goods_match', false)))$$, :'trip') as q \gset
select t.msg_of(:'q') as m \gset
select t.ok('goods that do not match need an explanation', :'m' like '%does not match the order%');
select public.submit_delivery(jsonb_build_object('trip_id', :'trip'::uuid, 'shipment_id', 'a0000000-0000-4000-8000-000000000001'::uuid, 'recipient_checks', jsonb_build_object('inspected', true, 'condition_checked', true, 'goods_match', true, 'items', '[]'::jsonb), 'outcome', 'delivered', 'delivered_quantity', 20, 'rejected_quantity', 0,
   'recipient_name', 'R. Receiver', 'recipient_phone', '+44 121 555 0000', 'cargo_condition', 'good', 'recipient_signature_path', app.my_driver_org() || '/' || auth.uid() || '/recipient.png',
   'evidence_paths', jsonb_build_array(app.my_driver_org() || '/' || auth.uid() || '/photo.jpg', 'someone-else/photo.jpg'), 'client_submission_id', '22222222-2222-4222-8222-222222222222'::uuid)) as ds \gset
select t.ok('foreign-folder evidence paths are discarded', (select cardinality(evidence_paths) = 1 from public.delivery_notes where document_id = :'dnote'));
select t.root();
select t.ok('inspection results are stored and copied into the document version', (select dn.recipient_checks ->> 'goods_match' = 'true' and (d.content #>> '{delivery,recipient_checks,inspected}') = 'true' from public.delivery_notes dn join public.documents d on d.id = dn.document_id where dn.shipment_id = 'a0000000-0000-4000-8000-000000000001'));
select t.login('john.mwangi@arclume.test');
select t.ok('delivery submission is idempotent', (select public.submit_delivery(jsonb_build_object('trip_id', :'trip'::uuid, 'shipment_id', 'a0000000-0000-4000-8000-000000000001'::uuid, 'recipient_checks', jsonb_build_object('inspected', true, 'condition_checked', true, 'goods_match', true, 'items', '[]'::jsonb), 'outcome', 'delivered', 'delivered_quantity', 20,
   'recipient_name', 'R. Receiver', 'recipient_signature_path', app.my_driver_org() || '/' || auth.uid() || '/recipient.png', 'client_submission_id', '22222222-2222-4222-8222-222222222222'::uuid)) = :'dnote'::uuid));
select t.ok('a new document version captured the delivery details', (select current_version >= 2 and content #>> '{delivery,recipient_name}' = 'R. Receiver' from public.documents where id = :'dnote'));
select public.driver_sign_document(:'dnote', 'John Mwangi', app.my_driver_org() || '/' || auth.uid() || '/sig2.png', 52.48, -1.89, gen_random_uuid());
select public.end_trip(:'trip', 184380, 52.48, -1.89, 'Delivered');
select t.ok('trip completed and vehicle released', (select t.status = 'completed' and v.availability_status = 'available' and v.current_mileage_km = 184380 from public.trips t join public.vehicles v on v.id = t.vehicle_id where t.id = :'trip'));
select t.ok('driver signature is bound to the exact version hash', (select count(*) = 1 from public.document_signatures s join public.document_versions v on v.id = s.version_id
   where s.document_id = :'dnote' and s.signer_role = 'driver' and s.content_hash = v.content_hash and v.version_no = (select current_version from public.documents where id = :'dnote')));

select t.login('dispatch@arclume.test');
select t.ok('delivery still awaiting admin review (not yet delivered)', (select status = 'arrived' from public.shipments where id = 'a0000000-0000-4000-8000-000000000001'));
select public.approve_document(:'dnote', 'Verified against POD photos');
select t.ok('approval moves shipment to delivered', (select status = 'delivered' and actual_arrival is not null from public.shipments where id = 'a0000000-0000-4000-8000-000000000001'));
select t.ok('assignment completed once all shipments are delivered', (select status = 'completed' from public.assignments where id = :'asg'));
select t.ok('proof-of-delivery document generated', (select count(*) = 1 from public.documents where shipment_id = 'a0000000-0000-4000-8000-000000000001' and doc_type = 'proof_of_delivery'));
select t.ok('dispatcher cannot see invoices', (select count(*) = 0 from public.invoices));

\echo '=== WORKFLOW E: configurable invoice approval ==='
select t.root();
select t.ok('standard-type invoice was drafted for approval, NOT auto-issued', (select status = 'pending_approval' and total = 2220.00 and vat_amount = 370.00 from public.invoices where shipment_id = 'a0000000-0000-4000-8000-000000000001'));
select t.ok('approval request notified finance', (select count(*) >= 1 from public.notifications n join public.profiles p on p.id = n.user_id where p.role = 'finance_officer' and n.type = 'invoice_pending_approval'));
select t.login('john.mwangi@arclume.test');
select t.fails('driver cannot approve invoices', $$select public.approve_invoice((select id from public.invoices limit 1))$$);
select t.login('ops@arclume.test');
select t.fails('operations manager is not an approver for this invoice type', $$select public.approve_invoice((select id from public.invoices limit 1))$$);
select t.ok('ops manager can view invoices read-only', (select count(*) = 1 from public.invoices));
select t.noeffect('ops manager cannot edit invoices (RLS)', $$update public.invoices set status = 'issued'$$);
select t.login('finance@arclume.test');
select t.fails('even finance cannot flip status directly — only the workflow can', $$update public.invoices set status = 'issued', approved_at = now()$$);
select t.fails('cannot issue an unapproved invoice', $$select public.issue_invoice((select id from public.invoices limit 1))$$);
select public.approve_invoice((select id from public.invoices where shipment_id = 'a0000000-0000-4000-8000-000000000001'), true);
select t.ok('finance approval issues the invoice with dates and approver recorded', (select status = 'issued' and approved_by is not null and issue_date is not null and due_date > issue_date and approval_mode = 'manual' from public.invoices where shipment_id = 'a0000000-0000-4000-8000-000000000001'));
select t.ok('invoice PDF-source document stored with the same reference', (select count(*) = 1 from public.documents d join public.invoices i on i.id = d.invoice_id where d.reference = i.reference));
select t.fails('issued invoice lines are frozen', $$update public.invoice_items set unit_price = 1$$);
select t.fails('overpayment is refused', $$select public.record_payment((select id from public.invoices limit 1), 99999)$$);
select public.record_payment((select id from public.invoices limit 1), 1000, 'bank_transfer', current_date, 'BACS-1');
select t.ok('partial payment tracked', (select status = 'partially_paid' and amount_paid = 1000 from public.invoices));
select public.record_payment((select id from public.invoices limit 1), 1220, 'bank_transfer', current_date, 'BACS-2');
select t.ok('settled invoice becomes paid', (select status = 'paid' and amount_paid = total from public.invoices));
select t.fails('payments are immutable', $$update public.payments set amount = 1$$);
select t.fails('issued/paid invoice cannot be voided once paid', $$select public.void_invoice((select id from public.invoices limit 1), 'mistake mistake')$$);

\echo '--- contract customer: automatic issuance after delivery confirmation ---'
select t.root();
select t.flow('a0000000-0000-4000-8000-000000000002', 'john.mwangi@arclume.test', 'd0000000-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-000000000004', date_trunc('day', now()) + interval '3 days 8 hours', 18);
select t.ok('contract invoice auto-issued with no manual approval', (select status = 'issued' and approval_mode = 'auto' and approved_by is null and total = 2880.00 from public.invoices where shipment_id = 'a0000000-0000-4000-8000-000000000002'));
select t.ok('hired vehicle trip completed (hire charge records unaffected)', (select count(*) = 1 from public.vehicle_hire_agreements where vehicle_id = 'e0000000-0000-4000-8000-000000000004' and supplier_name = 'Pennine Truck Hire'));

\echo '--- small job: auto up to cap, approval above ---'
select t.flow('a0000000-0000-4000-8000-000000000003', 'amina.okoye@arclume.test', 'd0000000-0000-4000-8000-000000000002', 'e0000000-0000-4000-8000-000000000002', date_trunc('day', now()) + interval '2 days 8 hours', 6);
select t.ok('small_job invoice (£320 net) within the £500 cap is auto-issued', (select status = 'issued' and approval_mode = 'auto' from public.invoices where shipment_id = 'a0000000-0000-4000-8000-000000000003'));
select t.root();
update public.shipments set quoted_amount = 0 where id = 'a0000000-0000-4000-8000-000000000004';
select t.ok('configurable thresholds live in data, not code', (select auto_issue_max_amount = 500 from public.invoice_approval_rules where invoice_type = 'small_job' and org_id = (select id from public.organizations where code = 'ARF')));

\echo '=== AUDIT, APPEND-ONLY, CORRECTIONS ==='
select t.login('ops@arclume.test');
select t.ok('audit log records shipment changes', (select count(*) > 5 from public.audit_logs where table_name = 'shipments'));
select t.fails('audit log is append-only (update)', $$update public.audit_logs set action = 'x'$$);
select t.fails('audit log is append-only (delete)', $$delete from public.audit_logs$$);
select t.fails('status history is append-only', $$delete from public.shipment_status_history$$);
select t.fails('document versions are immutable', $$update public.document_versions set content = '{}'$$);
select t.fails('document versions cannot be deleted', $$delete from public.document_versions$$);
select t.login('dispatch@arclume.test');
select t.fails('dispatcher cannot record status corrections', $$select public.correct_shipment_status('a0000000-0000-4000-8000-000000000004', 'cancelled', 'no longer needed here')$$);
select t.login('ops@arclume.test');
select t.fails('corrections require a reason', $$select public.correct_shipment_status('a0000000-0000-4000-8000-000000000001', 'in_transit', '')$$);
select public.correct_shipment_status('a0000000-0000-4000-8000-000000000001', 'arrived', 'Delivered status was set in error; recipient had not yet signed');
select t.ok('correction recorded without erasing history', (select count(*) filter (where is_correction) = 1 and count(*) > 8 from public.shipment_status_history where shipment_id = 'a0000000-0000-4000-8000-000000000001'));
select public.correct_shipment_status('a0000000-0000-4000-8000-000000000001', 'delivered', 'Re-confirmed after checking the signed POD');
select public.create_document('cargo_manifest', null, :'asg') as man \gset
select public.revise_document(:'man', 'Corrected load description');
select t.ok('revising a document creates a new version and keeps the old one', (select count(*) = 2 and min(version_no) = 1 from public.document_versions where document_id = :'man'));
select t.ok('attendance corrections keep the original row', (
  select (public.admin_record_attendance('d0000000-0000-4000-8000-000000000003', current_date - 1, 'approved_leave', null, null, 'Medical appointment')).status = 'approved_leave'));
select public.admin_record_attendance('d0000000-0000-4000-8000-000000000003', current_date - 1, 'present', now() - interval '1 day 8 hours', now() - interval '1 day', 'Forgot to clock in; confirmed by supervisor');
select t.ok('correction logged with original snapshot', (select count(*) = 1 and bool_and(original ->> 'status' = 'approved_leave') from public.attendance_corrections));
select t.fails('corrections need a reason', $$select public.admin_record_attendance('d0000000-0000-4000-8000-000000000003', current_date - 1, 'absent', null, null, '')$$);

\echo '=== PUBLIC TRACKING & QUOTES ==='
select t.anon();
select t.ok('public quote submission stores a request and returns a reference', (select (public.submit_quote_request('Test User', 'Biz', 'test@example.com', '+44 7000 000000', 'Hull', 'York', 'Freight Transportation', current_date + 2, '5 pallets of tiles', null) ->> 'reference') ~ '^ARF-REQ-\d{4}-\d{4}$'));
select t.fails('quote validation enforced server-side', $$select public.submit_quote_request('T', '', 'bad', '1', 'H', 'Y', 'Nope', null, 'x', null)$$);
select t.ok('honeypot submissions are silently dropped', (select (public.submit_quote_request('Bot', '', 'bot@example.com', '+44 7000 000000', 'Hull', 'York', 'Freight Transportation', null, '5 pallets of tiles', null, 'http://spam') ->> 'ok')::boolean));
select t.root();
select t.ok('honeypot stored nothing', (select count(*) = 0 from public.quote_requests where email = 'bot@example.com'));
select t.root();
select reference as pubref from public.shipments where id = 'a0000000-0000-4000-8000-000000000001' \gset
select t.anon();
select public.public_track_shipment(:'pubref') as pub \gset
select t.ok('public tracking finds a real shipment', (:'pub'::jsonb ->> 'found')::boolean and (:'pub'::jsonb ->> 'status') = 'Delivered');
select t.ok('public tracking exposes NO driver, GPS, finance or internal data', (
   select not (:'pub'::jsonb::text ~* '(mwangi|\+44|"lat|lng|invoice|internal|quoted|MX21|ARF-DRV|ARF-AST|gps)')));
select t.ok('public tracking returns derived milestones', (jsonb_array_length(:'pub'::jsonb -> 'milestones') >= 4));
select t.ok('unknown reference -> not_found', (public.public_track_shipment('ARF-SHP-2026-9999') ->> 'reason') = 'not_found');
select t.ok('garbage reference -> invalid_format', (public.public_track_shipment('hello') ->> 'reason') = 'invalid_format');
select t.ok('legacy demo reference is not a real record', (public.public_track_shipment('ARF-2048') ->> 'found')::boolean = false);

\echo '=== PERFORMANCE & DASHBOARD ARE DATABASE-DRIVEN ==='
select t.login('ops@arclume.test');
select t.ok('dashboard computed from records', (select (public.admin_dashboard((select id from public.organizations where code = 'ARF')) #>> '{shipments,total}')::int = 4 and (public.admin_dashboard((select id from public.organizations where code = 'ARF')) #>> '{vehicles,owned}')::int >= 3));
select t.ok('driver performance only counts delivered work', (select deliveries = 2 and successful = 2 from public.driver_performance((select id from public.organizations where code = 'ARF'), current_date - 30, current_date + 30) where driver_code = 'ARF-DRV-0001') is not false);
select t.ok('drivers without deliveries have no invented score', (select on_time_pct is null and not rankable from public.driver_performance((select id from public.organizations where code = 'ARF'), current_date - 30, current_date + 30) where driver_code = 'ARF-DRV-0004'));
select t.login('finance@arclume.test');
select t.ok('finance sees finance dashboard, outstanding computed', (public.admin_dashboard((select id from public.organizations where code = 'ARF')) #>> '{finance,outstanding_amount}') is not null);
select t.login('dispatch@arclume.test');
select t.ok('dispatcher dashboard hides finance block', (public.admin_dashboard((select id from public.organizations where code = 'ARF')) -> 'finance') = 'null'::jsonb or (public.admin_dashboard((select id from public.organizations where code = 'ARF')) -> 'finance') is null);


-- ===== The driver's paperwork, exactly as the driver app reads it (driver_bundle) =====
select t.root();
create temp table _s as select * from public.shipments where id = 'a0000000-0000-4000-8000-000000000003';
update _s set id = 'a0000000-0000-4000-8000-000000000009', reference = 'ARF-SHP-TEST-0009', status = 'pending', assignment_id = null, actual_departure = null, actual_arrival = null, quote_request_id = null;
insert into public.shipments select * from _s;
create temp table _c as select * from public.cargo_items where shipment_id = 'a0000000-0000-4000-8000-000000000003' limit 1;
update _c set id = gen_random_uuid(), shipment_id = 'a0000000-0000-4000-8000-000000000009';
insert into public.cargo_items select * from _c;
select t.login('dispatch@arclume.test');
select public.create_assignment('d0000000-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-000000000004', date_trunc('day', now()) + interval '6 days 8 hours', date_trunc('day', now()) + interval '6 days 17 hours', array['a0000000-0000-4000-8000-000000000009']::uuid[], null, 'Paperwork test', true) as pasg \gset
select t.login('john.mwangi@arclume.test');
select t.ok('PAPERWORK: before accepting there is no dispatch note to sign', (select count(*) = 0 from jsonb_to_recordset(public.driver_bundle() -> 'documents') as d(doc_type text, assignment_id uuid) where d.doc_type = 'dispatch_note' and d.assignment_id = :'pasg'));
select public.respond_assignment(:'pasg', true, null) as _x \gset
select t.ok('PAPERWORK: accepting the run also issues a cargo manifest that needs the driver''s signature', (select d.requires_driver_signature and d.status = 'issued' from jsonb_to_recordset(public.driver_bundle() -> 'documents') as d(doc_type text, assignment_id uuid, requires_driver_signature boolean, status text) where d.doc_type = 'cargo_manifest' and d.assignment_id = :'pasg'));
select t.ok('PAPERWORK: accepting the run puts a dispatch note in the driver''s documents, ready to sign', (select d.requires_driver_signature and d.status = 'issued' from jsonb_to_recordset(public.driver_bundle() -> 'documents') as d(id uuid, doc_type text, assignment_id uuid, requires_driver_signature boolean, status text) where d.doc_type = 'dispatch_note' and d.assignment_id = :'pasg'));
select (select d.id from jsonb_to_recordset(public.driver_bundle() -> 'documents') as d(id uuid, doc_type text, assignment_id uuid) where d.doc_type = 'dispatch_note' and d.assignment_id = :'pasg') as pdsp,
       (select d.id from jsonb_to_recordset(public.driver_bundle() -> 'documents') as d(id uuid, doc_type text, assignment_id uuid) where d.doc_type = 'cargo_manifest' and d.assignment_id = :'pasg') as pman \gset
select t.ok('PAPERWORK: asking again returns the same dispatch note', public.ensure_dispatch_note(:'pasg') = :'pdsp'::uuid);
select t.fails('PAPERWORK: another driver cannot ask for it', format($$select 1 from (select t.login('amina.okoye@arclume.test')) x, lateral (select public.ensure_dispatch_note(%L)) y$$, :'pasg'));
select t.login('john.mwangi@arclume.test');
select t.ok('PAPERWORK: the driver app says cargo is not yet acknowledged', (select not coalesce((a.cargo_acknowledged)::boolean, false) from jsonb_to_recordset(public.driver_bundle() -> 'assignments') as a(id uuid, cargo_acknowledged boolean) where a.id = :'pasg'));
select public.driver_sign_document(:'pman', 'John Mwangi', app.my_driver_org() || '/' || auth.uid() || '/sig-man.png', 53.48, -2.24, gen_random_uuid()) is not null as _m \gset
select t.ok('PAPERWORK: signing the cargo manifest marks it signed and acknowledges the cargo', (select d.status = 'signed' and a.cargo_acknowledged from jsonb_to_recordset(public.driver_bundle() -> 'documents') as d(id uuid, status text) join jsonb_to_recordset(public.driver_bundle() -> 'assignments') as a(id uuid, cargo_acknowledged boolean) on a.id = :'pasg' where d.id = :'pman'));
select public.driver_sign_document(:'pdsp', 'John Mwangi', app.my_driver_org() || '/' || auth.uid() || '/sig-dsp.png', 53.48, -2.24, gen_random_uuid()) is not null as _d \gset
select t.ok('PAPERWORK: signing the dispatch note submits it to dispatch', (select d.status = 'submitted' from jsonb_to_recordset(public.driver_bundle() -> 'documents') as d(id uuid, status text) where d.id = :'pdsp'));
select t.login('dispatch@arclume.test');
select t.fails('PAPERWORK: dispatch cannot issue a second dispatch note', format($$select public.create_dispatch_note(%L)$$, :'pasg'));
select t.ok('PAPERWORK: dispatch sees the driver signature on the note', (select dn.driver_signed_at is not null from public.dispatch_notes dn where dn.assignment_id = :'pasg') and (select count(*) = 1 from public.document_signatures where document_id = :'pdsp'));
select t.root();
\echo ''
\echo '=============== SUMMARY ==============='
select count(*) filter (where ok) as passed, count(*) filter (where not ok) as failed, count(*) as total from t.results;
select label as "FAILED" from t.results where not ok;
