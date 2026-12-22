-- ============================================================================
-- ARCLUME Freight LMS — 0010 org_id columns (multi-tenancy, part 2 of 5)
--
-- Adds org_id to every tenant table and assigns all existing rows to the
-- default organisation (ARF). Existing rows are filled by a constant column
-- DEFAULT that is dropped immediately afterwards: no UPDATE runs, so no audit,
-- guard or append-only trigger fires and no table is rewritten.
--
-- After this migration an INSERT must supply org_id (roots) or have it filled
-- by the inherit trigger (children, added in 0011) — otherwise NOT NULL fails.
-- Do not deploy 0010 without 0011..0013 (the app cannot write in between).
--
-- ROLLBACK (before 0011 is applied): for each table below
--   alter table public.<t> drop column org_id;
-- plus: drop the reference_counters change (see end of file). From 0011 on,
-- restore the pre-migration backup.
-- ============================================================================
set search_path = public, extensions;

do $$
declare
  v_default constant uuid := '00000000-0000-4000-8000-0000000000a1';
  t text;
  -- NOT NULL org_id on all of these.
  v_tenant text[] := array[
    'assignments', 'attendance', 'attendance_corrections', 'cargo_acknowledgements', 'cargo_items', 'containers',
    'customers', 'delivery_notes', 'dispatch_notes', 'document_signatures', 'document_versions', 'documents',
    'drivers', 'expenses', 'gps_locations', 'incidents', 'invoice_approval_rules', 'invoice_items', 'invoices',
    'notifications', 'payments', 'quote_requests', 'route_stops', 'routes', 'shift_schedules', 'shifts',
    'shipment_secrets', 'shipment_status_history', 'shipment_stops', 'shipments', 'staff_invitations',
    'trip_events', 'trips', 'vehicle_documents', 'vehicle_hire_agreements', 'vehicle_maintenance', 'vehicles'];
begin
  foreach t in array v_tenant loop
    execute format('alter table public.%I add column org_id uuid not null default %L references public.organizations (id)', t, v_default);
    execute format('alter table public.%I alter column org_id drop default', t);
    execute format('create index %I on public.%I (org_id)', t || '_org_idx', t);
  end loop;

  -- audit_logs: nullable (platform-level actions have no org); existing rows -> default org.
  execute format('alter table public.audit_logs add column org_id uuid default %L references public.organizations (id)', v_default);
  execute 'alter table public.audit_logs alter column org_id drop default';
  execute 'create index audit_logs_org_idx on public.audit_logs (org_id, created_at desc)';

  -- public_request_log: diagnostics only, nullable, global by design.
  execute 'alter table public.public_request_log add column org_id uuid references public.organizations (id)';
end $$;

-- Hot composite indexes (org first). Unmeasured on real data: revisit after load testing.
create index shipments_org_status_idx on public.shipments (org_id, status);
create index invoices_org_status_idx on public.invoices (org_id, status);
create index assignments_org_start_idx on public.assignments (org_id, scheduled_start);

-- ---------------------------------------------------------------------------
-- Reference counters become per organisation.
-- ---------------------------------------------------------------------------
alter table public.reference_counters
  add column org_id uuid not null default '00000000-0000-4000-8000-0000000000a1' references public.organizations (id);
alter table public.reference_counters alter column org_id drop default;
alter table public.reference_counters drop constraint reference_counters_pkey;
alter table public.reference_counters add primary key (org_id, prefix, year);
