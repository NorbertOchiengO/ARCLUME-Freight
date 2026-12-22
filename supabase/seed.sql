-- ============================================================================
-- ARCLUME Freight LMS — DEVELOPMENT / DEMO SEED DATA
-- *** DO NOT RUN ON A PRODUCTION (OR ANY REAL) DATABASE ***
-- It creates demo staff and driver accounts that all share ONE publicly known password (Password123!).
-- Anyone who has read this repository can sign in to those accounts.
--
-- This file REFUSES TO RUN unless the session sets an explicit development flag first:
--   psql:        PGOPTIONS='-c arclume.allow_dev_seed=on' psql -f supabase/seed.sql
--   SQL editor:  put   set arclume.allow_dev_seed = 'on';   on the first line, then paste this file.
-- Use a throwaway database or a throwaway Supabase project only.
-- ============================================================================
do $guard$
begin
  if coalesce(current_setting('arclume.allow_dev_seed', true), '') <> 'on' then
    raise exception 'seed.sql refused to run: it creates demo users with a publicly known password. Set arclume.allow_dev_seed = on in a DEVELOPMENT database only (see the header of this file).';
  end if;
end
$guard$;

set search_path = public, extensions;

-- 1) Invitations first — the signup trigger turns them into role-bearing profiles.
insert into public.drivers (id, org_id, driver_code, address, emergency_contact_name, emergency_contact_phone, years_experience,
                            licence_number, licence_category, licence_expiry, qualifications, date_joined)
values
  ('d0000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000000a1', 'ARF-DRV-0001', '12 Canal Street, Manchester', 'Grace Mwangi', '+44 7700 900101', 12, 'MWANG912345JM9AB', 'CE', current_date + 400,
   array['ADR (dangerous goods)', 'Forklift licence', 'Driver CPC'], current_date - 1500),
  ('d0000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-0000000000a1', 'ARF-DRV-0002', '4 Mill Lane, Leeds', 'Tunde Okoye', '+44 7700 900102', 7, 'OKOYE807654AO1CD', 'C', current_date + 200,
   array['Driver CPC'], current_date - 900),
  ('d0000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-0000000000a1', 'ARF-DRV-0003', '88 Park Road, Birmingham', 'Mary Kamau', '+44 7700 900103', 4, 'KAMAU704321PK5EF', 'C1', current_date + 20,
   array['Driver CPC'], current_date - 400),
  ('d0000000-0000-4000-8000-000000000004', '00000000-0000-4000-8000-0000000000a1', 'ARF-DRV-0004', '3 Harbour View, Glasgow', 'Sam Brown', '+44 7700 900104', 9, 'BROWN609876SB3GH', 'CE', current_date - 15,
   array['Forklift licence'], current_date - 1200);   -- deliberately EXPIRED licence (demo of validation)
insert into public.reference_counters (org_id, prefix, year, last_value) values ('00000000-0000-4000-8000-0000000000a1', 'DRV', 0, 4)
on conflict (org_id, prefix, year) do update set last_value = 4;

insert into public.staff_invitations (org_id, email, full_name, role, driver_id) values
  ('00000000-0000-4000-8000-0000000000a1', 'admin@arclume.test',    'Alex Admin',      'super_admin',        null),
  ('00000000-0000-4000-8000-0000000000a1', 'ops@arclume.test',      'Olivia Operations','operations_manager', null),
  ('00000000-0000-4000-8000-0000000000a1', 'dispatch@arclume.test', 'Daniel Dispatch', 'dispatcher',         null),
  ('00000000-0000-4000-8000-0000000000a1', 'finance@arclume.test',  'Fiona Finance',   'finance_officer',    null),
  ('00000000-0000-4000-8000-0000000000a1', 'john.mwangi@arclume.test', 'John Mwangi',  'driver', 'd0000000-0000-4000-8000-000000000001'),
  ('00000000-0000-4000-8000-0000000000a1', 'amina.okoye@arclume.test', 'Amina Okoye',  'driver', 'd0000000-0000-4000-8000-000000000002'),
  ('00000000-0000-4000-8000-0000000000a1', 'peter.kamau@arclume.test', 'Peter Kamau',  'driver', 'd0000000-0000-4000-8000-000000000003'),
  ('00000000-0000-4000-8000-0000000000a1', 'sam.brown@arclume.test',   'Sam Brown',    'driver', 'd0000000-0000-4000-8000-000000000004');

-- 2) Auth users (mirrors what Supabase Auth stores; GoTrue requires '' not NULL in token columns)
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
                        created_at, updated_at, confirmation_token, recovery_token, email_change, email_change_token_new)
select '00000000-0000-0000-0000-000000000000', gen_random_uuid(), 'authenticated', 'authenticated', i.email,
       extensions.crypt('Password123!', extensions.gen_salt('bf')), now(), '{"provider":"email","providers":["email"]}', jsonb_build_object('full_name', i.full_name),
       now(), now(), '', '', '', ''
  from public.staff_invitations i where i.accepted_at is null;

insert into auth.identities (id, user_id, identity_data, provider, provider_id, last_sign_in_at, created_at, updated_at)
select gen_random_uuid(), u.id, jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true), 'email', u.id::text, now(), now(), now()
  from auth.users u where not exists (select 1 from auth.identities x where x.user_id = u.id);

update public.profiles set activated_at = now(), phone = '+44 7700 9001' || right(md5(email), 2) where true;

-- 3) Everything below runs "as" the demo super admin so audit/created_by are populated and RPC role checks pass.
select set_config('request.jwt.claim.sub', (select id::text from public.profiles where email = 'admin@arclume.test'), false);

insert into public.organization_settings (org_id, key, value) values ('00000000-0000-4000-8000-0000000000a1', 'company', jsonb_build_object(
  'name', 'ARCLUME Freight', 'address', 'Unit 4, Docklands Business Park, Manchester M1 1AA', 'email', 'operations@arclume.example',
  'phone', '+44 161 000 0000', 'tax_number', 'GB000000000 (demo)'))
on conflict (org_id, key) do update set value = excluded.value;

-- Customers
insert into public.customers (id, org_id, name, contact_name, email, phone, address, tax_number, default_invoice_type, notes) values
  ('c0000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000000a1', 'Northern Retail Group Ltd', 'Helen Marsh', 'helen@northernretail.example', '+44 161 555 0101', '1 Retail Park, Manchester', 'GB111111111', 'standard', 'Demo customer'),
  ('c0000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-0000000000a1', 'Bristol Fresh Foods', 'Raj Patel', 'raj@bristolfresh.example', '+44 117 555 0102', '22 Harbourside, Bristol', 'GB222222222', 'contract', 'Contract rates — auto-invoicing'),
  ('c0000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-0000000000a1', 'Tyne Engineering Supplies', 'Claire Dunn', 'claire@tyneeng.example', '+44 191 555 0103', '9 Quay Road, Newcastle', null, 'small_job', 'Small orders');

-- Fleet: owned vehicles get a system asset serial; hired ones carry supplier + agreement.
insert into public.vehicles (id, org_id, registration_number, make, model, vehicle_type, ownership_type, required_licence_category, capacity_cbm, max_payload_kg,
                             fuel_type, current_mileage_km, availability_status, insurance_provider, insurance_policy_no, insurance_expiry, inspection_expiry,
                             last_inspection_date, acquisition_date, acquisition_cost, ownership_doc_ref, default_driver_id) values
  ('e0000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000000a1', 'MX21 ABC', 'Volvo', 'FH16', 'tractor_unit', 'owned', 'CE', 80, 24000, 'diesel', 184250, 'available',
   'Hiscox Fleet', 'POL-88210', current_date + 240, current_date + 120, current_date - 60, current_date - 900, 98000, 'V5C-ARF-0001', 'd0000000-0000-4000-8000-000000000001'),
  ('e0000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-0000000000a1', 'LD70 XYZ', 'DAF', 'LF 230', 'box_truck', 'owned', 'C', 38, 9000, 'diesel', 96400, 'available',
   'Hiscox Fleet', 'POL-88211', current_date + 150, current_date + 60, current_date - 120, current_date - 600, 61000, 'V5C-ARF-0002', 'd0000000-0000-4000-8000-000000000002'),
  ('e0000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-0000000000a1', 'BN19 VAN', 'Mercedes-Benz', 'Sprinter', 'van', 'owned', 'B', 14, 1200, 'diesel', 143000, 'available',
   'Hiscox Fleet', 'POL-88212', current_date + 18, current_date + 200, current_date - 30, current_date - 1400, 32000, 'V5C-ARF-0003', 'd0000000-0000-4000-8000-000000000003');
insert into public.vehicles (id, org_id, registration_number, make, model, vehicle_type, ownership_type, required_licence_category, capacity_cbm, max_payload_kg,
                             fuel_type, current_mileage_km, availability_status, insurance_provider, insurance_policy_no, insurance_expiry, inspection_expiry) values
  ('e0000000-0000-4000-8000-000000000004', '00000000-0000-4000-8000-0000000000a1', 'HR22 HIR', 'Scania', 'R450', 'tractor_unit', 'hired', 'CE', 80, 25000, 'diesel', 210000, 'available',
   'Supplier fleet policy', 'SUP-5510', current_date + 90, current_date + 45),
  ('e0000000-0000-4000-8000-000000000005', '00000000-0000-4000-8000-0000000000a1', 'GL68 RNT', 'Iveco', 'Daily 7.2t', 'box_truck', 'hired', 'C1', 30, 3500, 'diesel', 120500, 'available',
   'Supplier fleet policy', 'SUP-5511', current_date + 70, current_date + 30);
insert into public.vehicle_hire_agreements (vehicle_id, org_id, supplier_name, supplier_contact, supplier_phone, supplier_vehicle_ref, agreement_ref, hire_start, hire_end, hire_charge, charge_period, terms) values
  ('e0000000-0000-4000-8000-000000000004', '00000000-0000-4000-8000-0000000000a1', 'Pennine Truck Hire', 'Dave Hill', '+44 1422 555 010', 'PTH-0457', 'HIRE-2026-014', current_date - 30, current_date + 150, 310, 'day', 'Fuel excluded. Damage waiver included.'),
  ('e0000000-0000-4000-8000-000000000005', '00000000-0000-4000-8000-0000000000a1', 'Clydeside Rentals', 'Moira Reid', '+44 141 555 020', 'CR-8832', 'HIRE-2026-021', current_date - 10, current_date + 20, 185, 'day', 'Hire ends soon — renew if still required.');

insert into public.vehicle_maintenance (vehicle_id, org_id, kind, status, scheduled_for, performed_on, mileage_km, cost, vendor, description, next_due_date) values
  ('e0000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000000a1', 'service', 'completed', null, current_date - 60, 180000, 840.50, 'Volvo Trucks Manchester', 'Annual service', current_date + 300),
  ('e0000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-0000000000a1', 'tyre_replacement', 'completed', null, current_date - 20, 95000, 1190.00, 'Kwik Tyres', 'Front axle tyres', null),
  ('e0000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-0000000000a1', 'oil_change', 'scheduled', current_date + 5, null, null, null, 'In-house workshop', 'Oil & filter', null);

-- Shifts and a week of scheduling
insert into public.shifts (id, org_id, name, start_time, end_time, grace_minutes) values
  ('50000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000000a1', 'Early', '06:00', '14:00', 10),
  ('50000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-0000000000a1', 'Day',   '08:00', '17:00', 10),
  ('50000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-0000000000a1', 'Late',  '13:00', '21:00', 10);
insert into public.shift_schedules (driver_id, shift_id, work_date)
select d.id, case when d.driver_code in ('ARF-DRV-0001') then '50000000-0000-4000-8000-000000000001'::uuid
                  when d.driver_code in ('ARF-DRV-0002') then '50000000-0000-4000-8000-000000000002'::uuid
                  else '50000000-0000-4000-8000-000000000003'::uuid end, g::date
  from public.drivers d cross join generate_series(current_date, current_date + 6, interval '1 day') g
 where d.driver_code <> 'ARF-DRV-0004';

-- Shipments (pending, ready to be assigned in the demo)
insert into public.shipments (id, org_id, customer_id, status, priority, service_type, origin_name, origin_lat, origin_lng, destination_name, dest_lat, dest_lng,
                              consignee_name, consignee_phone, special_handling, est_departure, est_arrival, quoted_amount, invoice_type, public_note) values
  ('a0000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000000a1', 'c0000000-0000-4000-8000-000000000001', 'pending', 'standard', 'Freight Transportation', 'Manchester', 53.4808, -2.2426,
   'Birmingham', 52.4862, -1.8904, 'Birmingham DC receiving', '+44 121 555 0201', 'Keep dry. Tail-lift required.', now() + interval '1 day', now() + interval '1 day 5 hours', 1850.00, 'standard',
   'Your goods are being prepared for collection.'),
  ('a0000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-0000000000a1', 'c0000000-0000-4000-8000-000000000002', 'pending', 'express', 'Freight Transportation', 'Bristol', 51.4545, -2.5879,
   'Leeds', 53.8008, -1.5491, 'Leeds Cold Store', '+44 113 555 0202', 'Temperature-controlled: 2–5°C', now() + interval '1 day', now() + interval '1 day 6 hours', 2400.00, 'contract', null),
  ('a0000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-0000000000a1', 'c0000000-0000-4000-8000-000000000003', 'pending', 'standard', 'Last-Mile Delivery', 'Newcastle', 54.9783, -1.6178,
   'Sunderland', 54.9069, -1.3838, 'Wearside Fabrication', '+44 191 555 0203', null, now() + interval '2 days', now() + interval '2 days 3 hours', 320.00, 'small_job', null),
  ('a0000000-0000-4000-8000-000000000004', '00000000-0000-4000-8000-0000000000a1', 'c0000000-0000-4000-8000-000000000001', 'pending', 'standard', 'Cargo Coordination', 'Port of Felixstowe', 51.9563, 1.3189,
   'Manchester', 53.4808, -2.2426, 'Northern Retail DC', '+44 161 555 0204', 'Two containers — seals must be intact on arrival.', now() + interval '3 days', now() + interval '3 days 9 hours', 3100.00, 'standard', null);

insert into public.containers (shipment_id, org_id, container_no, container_type, seal_no, tare_kg, gross_kg) values
  ('a0000000-0000-4000-8000-000000000004', '00000000-0000-4000-8000-0000000000a1', 'MSKU1234567', '40HC', 'SL-90211', 3900, 21200),
  ('a0000000-0000-4000-8000-000000000004', '00000000-0000-4000-8000-0000000000a1', 'TCLU7654321', '20GP', 'SL-90212', 2300, 14300);
insert into public.cargo_items (shipment_id, org_id, container_id, description, category, quantity, package_type, weight_kg, length_cm, width_cm, height_cm, handling_instructions) values
  ('a0000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000000a1', null, 'Packaged retail stock', 'palletised', 12, 'pallets', 8400, 120, 100, 150, 'Do not stack above 2 high'),
  ('a0000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000000a1', null, 'Display fixtures', 'general', 8, 'cartons', 640, 80, 60, 60, null),
  ('a0000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-0000000000a1', null, 'Chilled dairy products', 'perishable', 18, 'pallets', 9500, 120, 100, 140, 'Keep at 2–5°C. Check reefer log on arrival.'),
  ('a0000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-0000000000a1', null, 'Steel fittings', 'general', 6, 'crates', 780, 100, 80, 70, null),
  ('a0000000-0000-4000-8000-000000000004', '00000000-0000-4000-8000-0000000000a1', (select id from public.containers where container_no = 'MSKU1234567'), 'Consumer electronics', 'containerised', 1, 'container', 17300, null, null, null, 'High value — no unscheduled stops'),
  ('a0000000-0000-4000-8000-000000000004', '00000000-0000-4000-8000-0000000000a1', (select id from public.containers where container_no = 'TCLU7654321'), 'Homeware', 'containerised', 1, 'container', 12000, null, null, null, null);

-- A drafted route
insert into public.routes (id, org_id, name, origin_name, origin_lat, origin_lng, destination_name, dest_lat, dest_lng, distance_km, est_duration_min, routing_provider, delivery_instructions, status, created_by) values
  ('b0000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000000a1', 'Manchester → Birmingham (M6)', 'Manchester', 53.4808, -2.2426, 'Birmingham', 52.4862, -1.8904, 130, 130, 'estimate',
   'Deliver to goods-in, Bay 4. Call consignee 30 minutes before arrival.', 'draft', (select id from public.profiles where email = 'admin@arclume.test'));
insert into public.route_stops (route_id, org_id, sequence, stop_type, name, lat, lng) values
  ('b0000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000000a1', 0, 'pickup', 'Manchester depot', 53.4808, -2.2426),
  ('b0000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000000a1', 1, 'waypoint', 'Stoke-on-Trent services', 53.0027, -2.1794),
  ('b0000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000000a1', 2, 'delivery', 'Birmingham DC', 52.4862, -1.8904);

-- Public quote requests
insert into public.quote_requests (org_id, name, business, email, phone, origin, destination, service, preferred_date, cargo, requirements) values
  ('00000000-0000-4000-8000-0000000000a1', 'Jordan Ellis', 'Ellis & Co', 'jordan@ellis.example', '+44 7700 900555', 'Sheffield', 'Cardiff', 'Freight Transportation', current_date + 7, '10 pallets of packaged retail stock', 'Tail-lift needed'),
  ('00000000-0000-4000-8000-0000000000a1', 'Priya Nair', null, 'priya@example.com', '+44 7700 900556', 'London', 'Brighton', 'Last-Mile Delivery', current_date + 3, 'Furniture, approx 20 items', null);

-- ---------------------------------------------------------------------------
-- 4) A second carrier organisation, to demonstrate (and test) tenant isolation.
--    Rift Valley Haulage (RVH) has its own ops manager, finance officer, driver, customer,
--    vehicle, route and shipment. dispatch@arclume.test is a dispatcher in BOTH organisations.
-- ---------------------------------------------------------------------------
select public.create_organization('RVH', 'Rift Valley Haulage', 'rift-valley', 'GB');

insert into public.drivers (id, org_id, driver_code, address, emergency_contact_name, emergency_contact_phone, years_experience,
                            licence_number, licence_category, licence_expiry, qualifications, date_joined)
values ('d0000000-0000-4000-8000-0000000000b1', (select id from public.organizations where code = 'RVH'), 'RVH-DRV-0001',
        '5 Lakeside Road, Preston', 'Ruth Njeri', '+44 7700 900201', 6, 'NJERI506789RN2JK', 'C', current_date + 300, array['Driver CPC'], current_date - 700);
insert into public.reference_counters (org_id, prefix, year, last_value) values ((select id from public.organizations where code = 'RVH'), 'DRV', 0, 1)
on conflict (org_id, prefix, year) do update set last_value = 1;

insert into public.staff_invitations (org_id, email, full_name, role, driver_id) values
  ((select id from public.organizations where code = 'RVH'), 'ops.rvh@arclume.test',     'Rita RVH Operations', 'operations_manager', null),
  ((select id from public.organizations where code = 'RVH'), 'finance.rvh@arclume.test', 'Felix RVH Finance',   'finance_officer',    null),
  ((select id from public.organizations where code = 'RVH'), 'driver.rvh@arclume.test',  'Daniel RVH Driver',   'driver', 'd0000000-0000-4000-8000-0000000000b1');

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
                        created_at, updated_at, confirmation_token, recovery_token, email_change, email_change_token_new)
select '00000000-0000-0000-0000-000000000000', gen_random_uuid(), 'authenticated', 'authenticated', i.email,
       extensions.crypt('Password123!', extensions.gen_salt('bf')), now(), '{"provider":"email","providers":["email"]}', jsonb_build_object('full_name', i.full_name),
       now(), now(), '', '', '', ''
  from public.staff_invitations i where i.accepted_at is null;
insert into auth.identities (id, user_id, identity_data, provider, provider_id, last_sign_in_at, created_at, updated_at)
select gen_random_uuid(), u.id, jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true), 'email', u.id::text, now(), now(), now()
  from auth.users u where not exists (select 1 from auth.identities x where x.user_id = u.id);
update public.profiles set activated_at = now() where activated_at is null;

-- One person, two organisations: the shared dispatcher.
select public.set_member_role((select id from public.organizations where code = 'RVH'),
                              (select id from public.profiles where email = 'dispatch@arclume.test'), 'dispatcher');

insert into public.customers (id, org_id, name, contact_name, email, phone, address, default_invoice_type) values
  ('c0000000-0000-4000-8000-0000000000b1', (select id from public.organizations where code = 'RVH'), 'Lakeland Produce Co', 'Mo Hassan',
   'mo@lakeland.example', '+44 1772 555 0301', '7 Market Street, Preston', 'standard');
insert into public.vehicles (id, org_id, registration_number, make, model, vehicle_type, ownership_type, required_licence_category, capacity_cbm, max_payload_kg,
                             fuel_type, current_mileage_km, availability_status, insurance_provider, insurance_policy_no, insurance_expiry, inspection_expiry,
                             acquisition_date, acquisition_cost, ownership_doc_ref) values
  ('e0000000-0000-4000-8000-0000000000b1', (select id from public.organizations where code = 'RVH'), 'PR21 RVH', 'MAN', 'TGM 18.250', 'box_truck', 'owned', 'C', 40, 9500,
   'diesel', 51000, 'available', 'Hiscox Fleet', 'POL-RVH-1', current_date + 200, current_date + 150, current_date - 300, 54000, 'V5C-RVH-0001');
insert into public.routes (id, org_id, name, origin_name, origin_lat, origin_lng, destination_name, dest_lat, dest_lng, distance_km, est_duration_min, routing_provider, status, created_by) values
  ('b0000000-0000-4000-8000-0000000000b1', (select id from public.organizations where code = 'RVH'), 'Preston → Carlisle (M6)', 'Preston', 53.7632, -2.7031,
   'Carlisle', 54.8925, -2.9329, 120, 100, 'estimate', 'draft', (select id from public.profiles where email = 'ops.rvh@arclume.test'));
insert into public.shipments (id, org_id, customer_id, status, priority, service_type, origin_name, origin_lat, origin_lng, destination_name, dest_lat, dest_lng,
                              consignee_name, consignee_phone, est_departure, est_arrival, quoted_amount, invoice_type) values
  ('a0000000-0000-4000-8000-0000000000b1', (select id from public.organizations where code = 'RVH'), 'c0000000-0000-4000-8000-0000000000b1', 'pending', 'standard',
   'Freight Transportation', 'Preston', 53.7632, -2.7031, 'Carlisle', 54.8925, -2.9329, 'Carlisle Depot', '+44 1228 555 0302',
   now() + interval '1 day', now() + interval '1 day 4 hours', 900.00, 'standard');
insert into public.cargo_items (shipment_id, description, category, quantity, package_type, weight_kg) values
  ('a0000000-0000-4000-8000-0000000000b1', 'Fresh produce crates', 'perishable', 20, 'crates', 3000);

-- ---------------------------------------------------------------------------
-- 5) Region demonstration organisations (Phase 2). Obviously fictional.
--    KEN  region KE  Savannah Freight Ltd (demo)    — Kenya has NO licence classes seeded (unverified / unknown),
--                                                      so dispatch warns that classes cannot be compared.
--    USA  region US  Lone Star Carriers LLC (demo)  — US starter classes (unverified) and the medical certificate rule.
-- ---------------------------------------------------------------------------
select public.create_organization('KEN', 'Savannah Freight Ltd (demo)', 'savannah-demo', 'KE');
select public.create_organization('USA', 'Lone Star Carriers LLC (demo)', 'lone-star-demo', 'US');

insert into public.drivers (id, org_id, driver_code, address, emergency_contact_name, emergency_contact_phone, years_experience,
                            licence_number, licence_category, licence_expiry, qualifications, date_joined) values
  ('d0000000-0000-4000-8000-0000000000c1', (select id from public.organizations where code = 'KEN'), 'KEN-DRV-0001', 'Demo address, Nakuru', 'Demo Contact', '+254 700 000001', 8,
   'KE-DEMO-0001', 'CE', current_date + 400, array[]::text[], current_date - 500);
insert into public.drivers (id, org_id, driver_code, address, emergency_contact_name, emergency_contact_phone, years_experience,
                            licence_number, licence_category, licence_expiry, medical_certificate_expiry, licence_endorsements, qualifications, date_joined) values
  ('d0000000-0000-4000-8000-0000000000d1', (select id from public.organizations where code = 'USA'), 'USA-DRV-0001', 'Demo address, Dallas TX', 'Demo Contact', '+1 555 010 0001', 10,
   'US-DEMO-0001', 'CDL-A', current_date + 400, current_date + 200, array['T', 'N'], array[]::text[], current_date - 900);
insert into public.reference_counters (org_id, prefix, year, last_value) values
  ((select id from public.organizations where code = 'KEN'), 'DRV', 0, 1), ((select id from public.organizations where code = 'USA'), 'DRV', 0, 1)
on conflict (org_id, prefix, year) do update set last_value = 1;

insert into public.staff_invitations (org_id, email, full_name, role, driver_id) values
  ((select id from public.organizations where code = 'KEN'), 'ops.ken@arclume.test',    'Amina KEN Operations', 'operations_manager', null),
  ((select id from public.organizations where code = 'KEN'), 'finance.ken@arclume.test', 'Wanjiru KEN Finance', 'finance_officer', null),
  ((select id from public.organizations where code = 'KEN'), 'driver.ken@arclume.test', 'Juma KEN Driver',      'driver', 'd0000000-0000-4000-8000-0000000000c1'),
  ((select id from public.organizations where code = 'USA'), 'ops.usa@arclume.test',    'Casey USA Operations', 'operations_manager', null),
  ((select id from public.organizations where code = 'USA'), 'driver.usa@arclume.test', 'Dana USA Driver',      'driver', 'd0000000-0000-4000-8000-0000000000d1');

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
                        created_at, updated_at, confirmation_token, recovery_token, email_change, email_change_token_new)
select '00000000-0000-0000-0000-000000000000', gen_random_uuid(), 'authenticated', 'authenticated', i.email,
       extensions.crypt('Password123!', extensions.gen_salt('bf')), now(), '{"provider":"email","providers":["email"]}', jsonb_build_object('full_name', i.full_name),
       now(), now(), '', '', '', ''
  from public.staff_invitations i where i.accepted_at is null;
insert into auth.identities (id, user_id, identity_data, provider, provider_id, last_sign_in_at, created_at, updated_at)
select gen_random_uuid(), u.id, jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true), 'email', u.id::text, now(), now(), now()
  from auth.users u where not exists (select 1 from auth.identities x where x.user_id = u.id);
update public.profiles set activated_at = now() where activated_at is null;

insert into public.vehicles (id, org_id, registration_number, make, model, vehicle_type, ownership_type, required_licence_category, capacity_cbm, max_payload_kg,
                             fuel_type, current_mileage_km, availability_status, insurance_provider, insurance_policy_no, insurance_expiry, inspection_expiry,
                             acquisition_date, acquisition_cost, ownership_doc_ref, plate_country, gvwr_kg, axle_count, equipment_type) values
  ('e0000000-0000-4000-8000-0000000000c1', (select id from public.organizations where code = 'KEN'), 'KXX 000A', 'Isuzu', 'FVZ (demo)', 'rigid_truck', 'owned', 'C', 45, 12000,
   'diesel', 80000, 'available', 'Demo Insurer', 'POL-KEN-1', current_date + 200, current_date + 150, current_date - 300, 5000000, 'LOGBOOK-KEN-1', 'KE', 24000, 3, 'box_truck');
insert into public.vehicles (id, org_id, registration_number, make, model, vehicle_type, ownership_type, required_licence_category, capacity_cbm, max_payload_kg,
                             fuel_type, current_mileage_km, availability_status, insurance_provider, insurance_policy_no, insurance_expiry, inspection_expiry,
                             acquisition_date, acquisition_cost, ownership_doc_ref, vin, plate_country, gvwr_kg, axle_count, height_m, hazmat, equipment_type) values
  ('e0000000-0000-4000-8000-0000000000d1', (select id from public.organizations where code = 'USA'), 'TX-DEMO-01', 'Freightliner', 'Cascadia (demo)', 'tractor_unit', 'owned', 'CDL-A', 80, 20000,
   'diesel', 250000, 'available', 'Demo Insurer', 'POL-USA-1', current_date + 200, current_date + 150, current_date - 600, 120000, 'TITLE-USA-1',
   '1FUJGLDR0DEMO0001', 'US', 36000, 5, 4.11, false, 'dry_van');

-- The default invoice approval rules are created by the migration; tweak them in Settings.
select set_config('request.jwt.claim.sub', '', false);
