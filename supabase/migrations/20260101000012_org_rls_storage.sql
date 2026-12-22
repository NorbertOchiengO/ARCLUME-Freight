-- ============================================================================
-- ARCLUME Freight LMS — 0012 Org-scoped RLS, storage policies, views
-- (multi-tenancy, part 4 of 5)
--
--  * has_role()/is_staff()/... (zero-argument) now read organization_members:
--    they mean "holds this role in at least one org". They remain valid as a
--    coarse gate inside RPCs; every row-level decision uses org_id.
--  * Every public RLS policy is dropped and recreated with an org_id test in
--    one of three shapes: staff-by-org, driver-ownership, self.
--  * Storage policies require a leading <org_id>/ folder (avatars stay per user).
--  * Directory views gain org_id (still security_invoker).
--
-- ROLLBACK: restore the pre-migration backup.
-- ============================================================================
set search_path = public, extensions;

-- ---------------------------------------------------------------------------
-- Authority helpers
-- ---------------------------------------------------------------------------
create or replace function app.has_role(variadic p_roles public.app_role[]) returns boolean
language sql stable security definer set search_path = public as $$
  select cardinality(app.org_ids_with_role(p_roles)) > 0
$$;

-- The org the caller works in as a driver (a driver has exactly one).
create function app.my_driver_org() returns uuid
language sql stable security definer set search_path = public as $$
  select d.org_id
    from public.drivers d
    join public.profiles p on p.id = d.profile_id
    join public.organization_members m on m.org_id = d.org_id and m.profile_id = d.profile_id
    join public.organizations o on o.id = d.org_id
   where d.profile_id = (select auth.uid()) and d.deleted_at is null and p.is_active and p.role = 'driver'
     and m.org_role = 'driver' and m.status = 'active' and o.status = 'active'
$$;

-- A driver whose membership was revoked (or whose org is suspended) is no driver at all.
create or replace function app.current_driver_id() returns uuid
language sql stable security definer set search_path = public as $$
  select d.id
    from public.drivers d
    join public.profiles p on p.id = d.profile_id
    join public.organization_members m on m.org_id = d.org_id and m.profile_id = d.profile_id
    join public.organizations o on o.id = d.org_id
   where d.profile_id = (select auth.uid()) and d.deleted_at is null and p.is_active and p.role = 'driver'
     and m.org_role = 'driver' and m.status = 'active' and o.status = 'active'
$$;

-- Platform administrators only may change role / status / e-mail on a profile.
-- Organisation roles are changed through set_member_role / set_member_status (0013).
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
     or (new.activated_at is distinct from old.activated_at and old.activated_at is not null) then
    if not app.is_platform_admin() then
      raise exception 'Only platform administrators can change a profile''s role, status or e-mail. Use organisation member management instead.' using errcode = '42501';
    end if;
    if old.id = auth.uid() then
      raise exception 'You cannot change your own role or active status' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------------------
-- Drop every existing public policy, then recreate. (The new-table policies from
-- 0009 are re-created too, so this file is the single source of truth.)
-- ---------------------------------------------------------------------------
do $$
declare r record;
begin
  for r in select schemaname, tablename, policyname from pg_policies where schemaname = 'public' loop
    execute format('drop policy %I on %I.%I', r.policyname, r.schemaname, r.tablename);
  end loop;
end $$;

-- New tables (same as 0009)
create policy organizations_select on public.organizations for select
  using (id = any ((select app.my_org_ids())::uuid[]));
create policy org_identifiers_select on public.organization_identifiers for select
  using (org_id = any ((select app.staff_org_ids())::uuid[]));
create policy org_members_select on public.organization_members for select
  using (profile_id = (select auth.uid()) or org_id = any ((select app.staff_org_ids())::uuid[]));
create policy platform_settings_select on public.platform_settings for select using ((select app.is_platform_admin()));
create policy platform_settings_write on public.platform_settings for update
  using ((select app.is_platform_admin())) with check ((select app.is_platform_admin()));
create policy org_settings_select on public.organization_settings for select
  using (org_id = any ((select app.my_org_ids())::uuid[]));
create policy org_settings_write on public.organization_settings for update
  using ((select app.is_platform_admin()) and org_id = any ((select app.my_org_ids())::uuid[]))
  with check ((select app.is_platform_admin()) and org_id = any ((select app.my_org_ids())::uuid[]));

-- Global tables
create policy licence_cat_select on public.licence_categories for select using (true);
create policy notifications_own on public.notifications for select using (user_id = (select auth.uid()));
create policy notifications_update_own on public.notifications for update
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- profiles: self; platform admin; or someone who shares a staff-visible org with you.
create policy profiles_select on public.profiles for select using (
  id = (select auth.uid()) or (select app.is_platform_admin())
  or exists (select 1 from public.organization_members m
              where m.profile_id = profiles.id and m.org_id = any ((select app.staff_org_ids())::uuid[])));
create policy profiles_update_self on public.profiles for update
  using (id = (select auth.uid())) with check (id = (select auth.uid()));
create policy profiles_update_platform on public.profiles for update
  using ((select app.is_platform_admin())) with check ((select app.is_platform_admin()));

-- Staff-by-org: SELECT
create policy assignments_select on public.assignments for select
  using (org_id = any ((select app.staff_org_ids())::uuid[]) or driver_id = (select app.current_driver_id()));
create policy attendance_select on public.attendance for select
  using (org_id = any ((select app.staff_org_ids())::uuid[]) or driver_id = (select app.current_driver_id()));
create policy att_corr_select on public.attendance_corrections for select
  using (org_id = any ((select app.dispatch_org_ids())::uuid[]));
create policy audit_select on public.audit_logs for select
  using (org_id = any ((select app.admin_org_ids())::uuid[]) or (org_id is null and (select app.is_platform_admin())));
create policy cargo_ack_select on public.cargo_acknowledgements for select
  using (org_id = any ((select app.staff_org_ids())::uuid[]) or driver_id = (select app.current_driver_id()));
create policy cargo_select on public.cargo_items for select
  using (org_id = any ((select app.staff_org_ids())::uuid[]) or app.driver_has_shipment(shipment_id));
create policy cargo_write on public.cargo_items for all
  using (org_id = any ((select app.dispatch_org_ids())::uuid[])) with check (org_id = any ((select app.dispatch_org_ids())::uuid[]));
create policy containers_select on public.containers for select
  using (org_id = any ((select app.staff_org_ids())::uuid[]) or app.driver_has_shipment(shipment_id));
create policy containers_write on public.containers for all
  using (org_id = any ((select app.dispatch_org_ids())::uuid[])) with check (org_id = any ((select app.dispatch_org_ids())::uuid[]));
create policy customers_select on public.customers for select
  using (org_id = any ((select app.staff_org_ids())::uuid[]) or profile_id = (select auth.uid()));
create policy customers_insert on public.customers for insert
  with check (org_id = any ((select app.staff_org_ids())::uuid[]));
create policy customers_update on public.customers for update
  using (org_id = any ((select app.staff_org_ids())::uuid[])) with check (org_id = any ((select app.staff_org_ids())::uuid[]));

-- documents and their children are read through the document's own policy.
create policy documents_select on public.documents for select using (
  (org_id = any ((select app.dispatch_org_ids())::uuid[]) and doc_type <> 'invoice')
  or (org_id = any ((select app.finview_org_ids())::uuid[])
      and doc_type = any (array['invoice', 'quotation', 'proof_of_delivery', 'delivery_note', 'expense_receipt']))
  or (assigned_driver_id is not null and assigned_driver_id = (select app.current_driver_id())
      and doc_type <> all (array['invoice', 'quotation'])));
create policy delivery_notes_select on public.delivery_notes for select
  using (exists (select 1 from public.documents d where d.id = delivery_notes.document_id));
create policy dispatch_notes_select on public.dispatch_notes for select
  using (exists (select 1 from public.documents d where d.id = dispatch_notes.document_id));
create policy doc_sigs_select on public.document_signatures for select
  using (exists (select 1 from public.documents d where d.id = document_signatures.document_id));
create policy doc_versions_select on public.document_versions for select
  using (exists (select 1 from public.documents d where d.id = document_versions.document_id));

create policy drivers_select on public.drivers for select
  using (org_id = any ((select app.staff_org_ids())::uuid[]) or profile_id = (select auth.uid()));
create policy drivers_write_admin on public.drivers for all
  using (org_id = any ((select app.admin_org_ids())::uuid[])) with check (org_id = any ((select app.admin_org_ids())::uuid[]));
create policy drivers_update_self on public.drivers for update
  using (profile_id = (select auth.uid()) and org_id = (select app.my_driver_org()))
  with check (profile_id = (select auth.uid()) and org_id = (select app.my_driver_org()));

create policy expenses_select on public.expenses for select
  using (org_id = any ((select app.finview_org_ids())::uuid[]) or org_id = any ((select app.dispatch_org_ids())::uuid[])
         or driver_id = (select app.current_driver_id()));
create policy expenses_insert_staff on public.expenses for insert
  with check (org_id = any ((select app.finview_org_ids())::uuid[]));
create policy expenses_update_staff on public.expenses for update
  using (org_id = any ((select app.finview_org_ids())::uuid[])) with check (org_id = any ((select app.finview_org_ids())::uuid[]));
create policy gps_select on public.gps_locations for select using (org_id = any ((select app.dispatch_org_ids())::uuid[]));
create policy incidents_select on public.incidents for select
  using (org_id = any ((select app.staff_org_ids())::uuid[]) or driver_id = (select app.current_driver_id()));

create policy rules_select on public.invoice_approval_rules for select using (org_id = any ((select app.staff_org_ids())::uuid[]));
create policy rules_write on public.invoice_approval_rules for all
  using (org_id = any ((select app.finance_org_ids())::uuid[])) with check (org_id = any ((select app.finance_org_ids())::uuid[]));
create policy invoice_items_select on public.invoice_items for select using (org_id = any ((select app.finview_org_ids())::uuid[]));
create policy invoice_items_write on public.invoice_items for all
  using (org_id = any ((select app.finance_org_ids())::uuid[])) with check (org_id = any ((select app.finance_org_ids())::uuid[]));
create policy invoices_select on public.invoices for select using (org_id = any ((select app.finview_org_ids())::uuid[]));
create policy invoices_insert on public.invoices for insert with check (org_id = any ((select app.finance_org_ids())::uuid[]));
create policy invoices_update on public.invoices for update
  using (org_id = any ((select app.finance_org_ids())::uuid[])) with check (org_id = any ((select app.finance_org_ids())::uuid[]));
create policy payments_select on public.payments for select using (org_id = any ((select app.finview_org_ids())::uuid[]));

create policy quotes_select on public.quote_requests for select using (org_id = any ((select app.dispatch_org_ids())::uuid[]));
create policy quotes_update on public.quote_requests for update
  using (org_id = any ((select app.dispatch_org_ids())::uuid[])) with check (org_id = any ((select app.dispatch_org_ids())::uuid[]));

create policy routes_select on public.routes for select
  using (org_id = any ((select app.staff_org_ids())::uuid[]) or app.driver_has_route(id));
create policy routes_write on public.routes for all
  using (org_id = any ((select app.dispatch_org_ids())::uuid[])) with check (org_id = any ((select app.dispatch_org_ids())::uuid[]));
create policy route_stops_select on public.route_stops for select
  using (org_id = any ((select app.staff_org_ids())::uuid[]) or app.driver_has_route(route_id));
create policy route_stops_write on public.route_stops for all
  using (org_id = any ((select app.dispatch_org_ids())::uuid[])) with check (org_id = any ((select app.dispatch_org_ids())::uuid[]));

create policy schedules_select on public.shift_schedules for select
  using (org_id = any ((select app.staff_org_ids())::uuid[]) or driver_id = (select app.current_driver_id()));
create policy schedules_write on public.shift_schedules for all
  using (org_id = any ((select app.dispatch_org_ids())::uuid[])) with check (org_id = any ((select app.dispatch_org_ids())::uuid[]));
create policy shifts_select on public.shifts for select
  using (org_id = any ((select app.staff_org_ids())::uuid[]) or org_id = (select app.my_driver_org()));
create policy shifts_write on public.shifts for all
  using (org_id = any ((select app.dispatch_org_ids())::uuid[])) with check (org_id = any ((select app.dispatch_org_ids())::uuid[]));

create policy secrets_select on public.shipment_secrets for select using (org_id = any ((select app.dispatch_org_ids())::uuid[]));
create policy history_select on public.shipment_status_history for select
  using (org_id = any ((select app.staff_org_ids())::uuid[]) or app.driver_has_shipment(shipment_id));
create policy sstops_select on public.shipment_stops for select
  using (org_id = any ((select app.staff_org_ids())::uuid[]) or app.driver_has_shipment(shipment_id));
create policy sstops_write on public.shipment_stops for all
  using (org_id = any ((select app.dispatch_org_ids())::uuid[])) with check (org_id = any ((select app.dispatch_org_ids())::uuid[]));
create policy shipments_select on public.shipments for select
  using (org_id = any ((select app.staff_org_ids())::uuid[]) or app.driver_has_shipment(id));
create policy shipments_insert on public.shipments for insert with check (org_id = any ((select app.dispatch_org_ids())::uuid[]));
create policy shipments_update on public.shipments for update
  using (org_id = any ((select app.dispatch_org_ids())::uuid[])) with check (org_id = any ((select app.dispatch_org_ids())::uuid[]));

create policy trip_events_select on public.trip_events for select
  using (org_id = any ((select app.staff_org_ids())::uuid[]) or driver_id = (select app.current_driver_id()));
create policy trips_select on public.trips for select
  using (org_id = any ((select app.staff_org_ids())::uuid[]) or driver_id = (select app.current_driver_id()));

create policy vdocs_select on public.vehicle_documents for select using (org_id = any ((select app.staff_org_ids())::uuid[]));
create policy vdocs_write on public.vehicle_documents for all
  using (org_id = any ((select app.admin_org_ids())::uuid[])) with check (org_id = any ((select app.admin_org_ids())::uuid[]));
create policy hire_select on public.vehicle_hire_agreements for select using (org_id = any ((select app.finview_org_ids())::uuid[]));
create policy hire_write on public.vehicle_hire_agreements for all
  using (org_id = any ((select app.admin_org_ids())::uuid[])) with check (org_id = any ((select app.admin_org_ids())::uuid[]));
create policy maint_select on public.vehicle_maintenance for select using (org_id = any ((select app.staff_org_ids())::uuid[]));
create policy maint_write on public.vehicle_maintenance for all
  using (org_id = any ((select app.admin_org_ids())::uuid[])) with check (org_id = any ((select app.admin_org_ids())::uuid[]));
create policy vehicles_select on public.vehicles for select
  using (org_id = any ((select app.staff_org_ids())::uuid[]) or app.driver_has_vehicle(id));
create policy vehicles_update_admin on public.vehicles for update
  using (org_id = any ((select app.admin_org_ids())::uuid[])) with check (org_id = any ((select app.admin_org_ids())::uuid[]));
create policy vehicles_delete_admin on public.vehicles for delete using (org_id = any ((select app.admin_org_ids())::uuid[]));

-- ---------------------------------------------------------------------------
-- Storage: leading <org_id>/ folder on every bucket except avatars (a profile-level asset).
--   driver uploads : <org_id>/<profile_id>/...      documents : <org_id>/<document_id>/vN.pdf
--   vehicle docs   : <org_id>/...
-- Objects stored under the old (unprefixed) paths are not readable after this migration
-- (clean break, ADR §7 / Q2). Move them through the Storage API if you have any.
-- ---------------------------------------------------------------------------
drop policy if exists storage_driver_upload on storage.objects;
drop policy if exists storage_owner_read on storage.objects;
drop policy if exists storage_staff_read on storage.objects;
drop policy if exists storage_staff_write_vehicle_docs on storage.objects;
drop policy if exists storage_driver_read_docs on storage.objects;
drop policy if exists storage_finance_read_docs on storage.objects;

create policy storage_avatar_own on storage.objects for all to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy storage_avatar_staff_read on storage.objects for select to authenticated
  using (bucket_id = 'avatars' and app.is_staff());
create policy storage_driver_upload on storage.objects for insert to authenticated
  with check (bucket_id = any (array['signatures', 'delivery-evidence', 'receipts', 'incident-photos'])
              and (storage.foldername(name))[1] = (select app.my_driver_org())::text
              and (storage.foldername(name))[2] = (select auth.uid())::text);
create policy storage_owner_read on storage.objects for select to authenticated
  using (bucket_id = any (array['signatures', 'delivery-evidence', 'receipts', 'incident-photos'])
         and (storage.foldername(name))[1] = (select app.my_driver_org())::text
         and (storage.foldername(name))[2] = (select auth.uid())::text);
create policy storage_staff_read on storage.objects for select to authenticated
  using (bucket_id = any (array['signatures', 'delivery-evidence', 'receipts', 'incident-photos', 'vehicle-documents', 'documents'])
         and (storage.foldername(name))[1] = any ((select app.staff_org_ids())::text[]));
create policy storage_staff_write_vehicle_docs on storage.objects for all to authenticated
  using (bucket_id = 'vehicle-documents' and (storage.foldername(name))[1] = any ((select app.admin_org_ids())::text[]))
  with check (bucket_id = 'vehicle-documents' and (storage.foldername(name))[1] = any ((select app.admin_org_ids())::text[]));
create policy storage_driver_read_docs on storage.objects for select to authenticated
  using (bucket_id = 'documents' and exists (
    select 1 from public.documents d
     where d.id::text = (storage.foldername(objects.name))[2]
       and d.org_id::text = (storage.foldername(objects.name))[1]
       and d.assigned_driver_id = (select app.current_driver_id())
       and d.doc_type <> all (array['invoice', 'quotation'])));
create policy storage_finance_read_docs on storage.objects for select to authenticated
  using (bucket_id = 'documents' and (storage.foldername(name))[1] = any ((select app.finview_org_ids())::text[]));

-- ---------------------------------------------------------------------------
-- Views: expose org_id (appended as the last column), keep security_invoker.
-- ---------------------------------------------------------------------------
do $$
declare
  r record; v_def text;
begin
  for r in select * from (values
      ('shipment_directory', 's'), ('driver_directory', 'd'), ('vehicle_directory', 'v'), ('live_fleet', 't')) as x(v, a) loop
    v_def := pg_get_viewdef(('public.' || r.v)::regclass, true);
    v_def := regexp_replace(v_def, E'\n   FROM ', format(E',\n    %s.org_id\n   FROM ', r.a));
    v_def := replace(v_def, 'app.is_staff()', format('(%s.org_id = any ((select app.staff_org_ids())::uuid[]))', r.a));
    v_def := regexp_replace(v_def, ';\s*$', '');
    execute format('create or replace view public.%I with (security_invoker = true) as %s', r.v, v_def);
    if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = r.v and column_name = 'org_id') then
      raise exception 'view % did not gain org_id', r.v;
    end if;
  end loop;
end $$;
