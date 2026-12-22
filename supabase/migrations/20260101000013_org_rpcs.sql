-- ============================================================================
-- ARCLUME Freight LMS — 0013 Org-aware RPCs and helpers (multi-tenancy, part 5 of 5)
--
-- 1. Org context + guards (app.use_org, require_org_role, require_row, require_rows)
-- 2. Restrictive "active org" policy: narrows (never widens) what a caller sees
--    while an RPC has set the org context. Used by the report functions.
-- 3. Org-aware settings, time zone, notifications, audit, invitations.
-- 4. The existing SECURITY DEFINER RPCs are PATCHED IN PLACE (text patch of the
--    stored definition, asserted to match exactly once): an org guard is injected at the
--    top of each body, and the few places that read global state are rewritten.
--    Every patched body carries the marker  /* org-guard */  and the last section of
--    this file fails the migration if any expected function lacks it.
-- 5. Reports, cron jobs, public functions, organisation management RPCs.
--
-- Authority is ALWAYS read from organization_members (via app.org_ids_with_role).
-- The org context (a transaction-local setting) only selects WHICH org's settings,
-- numbering and notification recipients apply, and narrows the report queries. It never
-- grants access: every guard validates membership first and only then sets it.
--
-- ROLLBACK: restore the pre-migration backup. Original function bodies are in
-- migrations 0003-0008 (see docs/PHASE_LOG.md for the list).
-- ============================================================================
set search_path = public, extensions;

-- ---------------------------------------------------------------------------
-- 1. Context and guards
-- ---------------------------------------------------------------------------
create function app.use_org(p_org uuid) returns void
language sql volatile as $$ select set_config('app.org', coalesce(p_org::text, ''), true); $$;

-- The org the current statement works in: the context if an RPC set one, else the
-- caller's only org, else null (callers then fall back to defaults or fail loudly).
create function app.cur_org() returns uuid
language plpgsql stable security definer set search_path = public as $$
declare v text := nullif(current_setting('app.org', true), ''); v_ids uuid[];
begin
  if v is not null then return v::uuid; end if;
  v_ids := app.my_org_ids();
  if cardinality(v_ids) = 1 then return v_ids[1]; end if;
  return null;
end $$;

create function app.role_group(p_group text) returns public.app_role[]
language sql immutable as $$
  select case p_group
    when 'staff'    then array['super_admin', 'operations_manager', 'dispatcher', 'finance_officer']
    when 'admin'    then array['super_admin', 'operations_manager']
    when 'dispatch' then array['super_admin', 'operations_manager', 'dispatcher']
    when 'finance'  then array['super_admin', 'finance_officer']
    when 'finview'  then array['super_admin', 'operations_manager', 'finance_officer']
    when 'platform' then array['super_admin']
  end::public.app_role[]
$$;

-- One message for "does not exist" and "not yours": no existence oracle across tenants.
create function app.require_org_role(p_org uuid, p_roles public.app_role[]) returns void
language plpgsql volatile security definer set search_path = public as $$
begin
  if p_org is null or not (p_org = any (app.org_ids_with_role(p_roles))) then
    raise exception 'Record not found or you do not have access to it' using errcode = '42501';
  end if;
  perform app.use_org(p_org);
end $$;

create function app.require_row(p_table text, p_id uuid, p_group text) returns uuid
language plpgsql volatile security definer set search_path = public as $$
declare v_org uuid;
begin
  if p_table <> all (array['drivers', 'vehicles', 'routes', 'shipments', 'assignments', 'customers', 'invoices', 'trips',
                           'trip_events', 'documents', 'quote_requests', 'expenses', 'incidents', 'shifts', 'attendance']) then
    raise exception 'require_row: table % is not allowed', p_table;
  end if;
  if p_id is not null then
    execute format('select org_id from public.%I where id = $1', p_table) into v_org using p_id;
  end if;
  perform app.require_org_role(v_org, app.role_group(p_group));
  return v_org;
end $$;

-- p_spec = {"drivers": [uuid, ...], "vehicles": [...], ...}; null ids are ignored. All ids
-- must exist, belong to ONE organisation, and the caller needs the role group there.
create function app.require_rows(p_group text, p_spec jsonb) returns uuid
language plpgsql volatile security definer set search_path = public as $$
declare k text; v_id text; v_org uuid; v_orgs uuid[] := '{}'; v_found uuid;
begin
  for k in select jsonb_object_keys(p_spec) loop
    if k <> all (array['drivers', 'vehicles', 'routes', 'shipments', 'assignments', 'customers', 'invoices', 'quote_requests', 'documents']) then
      raise exception 'require_rows: table % is not allowed', k;
    end if;
    for v_id in select jsonb_array_elements_text(p_spec -> k) loop
      continue when v_id is null;   -- optional ids
      v_org := null;
      execute format('select org_id from public.%I where id = $1', k) into v_org using v_id::uuid;
      if v_org is null then
        raise exception 'Record not found or you do not have access to it' using errcode = '42501';
      end if;
      v_orgs := v_orgs || v_org;
    end loop;
  end loop;
  v_found := v_orgs[1];
  if v_found is null or exists (select 1 from unnest(v_orgs) o where o <> v_found) then
    raise exception 'Record not found or you do not have access to it' using errcode = '42501';
  end if;
  perform app.require_org_role(v_found, app.role_group(p_group));
  return v_found;
end $$;

-- ---------------------------------------------------------------------------
-- 2. Restrictive active-org policy (narrows only).
-- ---------------------------------------------------------------------------
do $$
declare r record;
begin
  for r in select c.table_name from information_schema.columns c
            join pg_tables t on t.schemaname = c.table_schema and t.tablename = c.table_name
           where c.table_schema = 'public' and c.column_name = 'org_id'
             and c.table_name not in ('organization_members', 'organization_identifiers', 'organization_settings',
                                      'reference_counters', 'public_request_log') loop
    execute format($f$create policy zz_active_org on public.%I as restrictive for all to authenticated
      using (org_id is not distinct from coalesce((select nullif(current_setting('app.org', true), '')::uuid), org_id))$f$, r.table_name);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 3. Settings, time zone, notifications, audit, invitations
-- ---------------------------------------------------------------------------
create or replace function app.setting(p_key text, p_field text, p_default text default null) returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select value ->> p_field from public.organization_settings where org_id = app.cur_org() and key = p_key), p_default)
$$;
create function app.org_setting(p_org uuid, p_key text, p_field text, p_default text default null) returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select value ->> p_field from public.organization_settings where org_id = p_org and key = p_key), p_default)
$$;
create or replace function app.ops_tz() returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select value ->> 'timezone' from public.organization_settings where org_id = app.cur_org() and key = 'operations'), 'UTC')
$$;
create or replace function app.company_block() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce((select value from public.organization_settings where org_id = app.cur_org() and key = 'company'), '{}'::jsonb)
$$;

create or replace function app.notify_user(p_user uuid, p_type text, p_title text, p_body text default null, p_link text default null,
                                           p_severity text default 'info', p_data jsonb default '{}', p_dedupe text default null) returns void
language plpgsql security definer set search_path = public as $$
declare v_org uuid := app.cur_org();
begin
  if p_user is null then return; end if;
  if v_org is null then raise exception 'notify_user called without an organisation context' using errcode = 'P0001'; end if;
  insert into public.notifications (org_id, user_id, type, title, body, link, severity, data, dedupe_key)
  values (v_org, p_user, p_type, p_title, p_body, p_link, p_severity, p_data, p_dedupe)
  on conflict (user_id, dedupe_key) where dedupe_key is not null do nothing;
end $$;

-- Recipients are members of the CURRENT org only. Platform admins are notified only where they hold a membership.
create or replace function app.notify_roles(p_roles public.app_role[], p_type text, p_title text, p_body text default null,
                                            p_link text default null, p_severity text default 'info', p_data jsonb default '{}',
                                            p_dedupe text default null) returns void
language plpgsql security definer set search_path = public as $$
declare v_org uuid := app.cur_org(); r record;
begin
  if v_org is null then raise exception 'notify_roles called without an organisation context' using errcode = 'P0001'; end if;
  for r in select distinct m.profile_id as id
             from public.organization_members m
             join public.profiles p on p.id = m.profile_id
             join public.organizations o on o.id = m.org_id
            where m.org_id = v_org and m.status = 'active' and p.is_active and o.status = 'active'
              and (m.org_role = any (p_roles) or ('super_admin' = any (p_roles) and p.role = 'super_admin')) loop
    perform app.notify_user(r.id, p_type, p_title, p_body, p_link, p_severity, p_data, p_dedupe);
  end loop;
end $$;

create or replace function app.audit_event(p_action text, p_table text, p_record text, p_data jsonb default null, p_reason text default null) returns void
language sql security definer set search_path = public as $$
  insert into public.audit_logs (org_id, actor_id, actor_role, action, table_name, record_id, new_data, reason)
  values (app.cur_org(), auth.uid(), (select role::text from public.profiles where id = auth.uid()), p_action, p_table, p_record, p_data, p_reason);
$$;

create or replace function app.audit_row() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_old jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  v_new jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  v_org uuid;
begin
  if tg_op = 'UPDATE' and v_old = v_new then return new; end if;
  v_org := coalesce((v_new ->> 'org_id')::uuid, (v_old ->> 'org_id')::uuid,
                    case when tg_table_name = 'organizations' then coalesce((v_new ->> 'id')::uuid, (v_old ->> 'id')::uuid) end);
  insert into public.audit_logs (org_id, actor_id, actor_role, action, table_name, record_id, old_data, new_data)
  values (v_org, auth.uid(), (select role::text from public.profiles where id = auth.uid()),
          lower(tg_op), tg_table_name, coalesce(v_new ->> 'id', v_old ->> 'id', v_new ->> 'key', v_old ->> 'key'), v_old, v_new);
  return coalesce(new, old);
end $$;

create trigger audit_organizations after insert or update or delete on public.organizations for each row execute function app.audit_row();
create trigger audit_org_members after insert or update or delete on public.organization_members for each row execute function app.audit_row();
create trigger audit_org_settings after insert or update or delete on public.organization_settings for each row execute function app.audit_row();
create trigger audit_platform_settings after insert or update or delete on public.platform_settings for each row execute function app.audit_row();
create trigger audit_org_identifiers after insert or update or delete on public.organization_identifiers for each row execute function app.audit_row();

-- Accepting an invitation creates the profile AND the membership.
create or replace function app.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare inv public.staff_invitations%rowtype;
begin
  select * into inv from public.staff_invitations
   where lower(email) = lower(new.email) and accepted_at is null
   order by created_at desc limit 1;

  insert into public.profiles (id, email, full_name, role, invited_at)
  values (new.id, new.email,
          coalesce(inv.full_name, new.raw_user_meta_data ->> 'full_name', split_part(new.email, '@', 1)),
          coalesce(inv.role, 'customer'), case when inv.id is not null then now() end);

  if inv.id is not null then
    update public.staff_invitations set accepted_at = now() where id = inv.id;
    insert into public.organization_members (org_id, profile_id, org_role, created_by)
    values (inv.org_id, new.id, case when inv.role = 'super_admin' then 'operations_manager'::public.app_role else inv.role end, inv.invited_by)
    on conflict (org_id, profile_id) do update set status = 'active', org_role = excluded.org_role;
    if inv.driver_id is not null then
      update public.drivers set profile_id = new.id where id = inv.driver_id and profile_id is null and org_id = inv.org_id;
    end if;
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------------------
-- 4. In-place patching of the existing RPC bodies
-- ---------------------------------------------------------------------------
create function app._patch_function(p_sig text, p_edits jsonb default '[]', p_prologue text default null) returns void
language plpgsql set search_path = public as $$
declare
  v_oid oid := p_sig::regprocedure::oid;
  v_def text := pg_get_functiondef(v_oid);
  v_start int; v_begin int; e text[]; v_cnt int; i int;
begin
  if v_def !~* 'language plpgsql' then raise exception 'patch %: not a plpgsql function', p_sig; end if;
  for i in 0 .. jsonb_array_length(p_edits) - 1 loop
    e := array[p_edits -> i ->> 0, p_edits -> i ->> 1];
    v_cnt := (length(v_def) - length(replace(v_def, e[1], ''))) / length(e[1]);
    if v_cnt <> 1 then raise exception 'patch %: expected exactly one match of "%" but found %', p_sig, left(e[1], 70), v_cnt; end if;
    v_def := replace(v_def, e[1], e[2]);
  end loop;
  if p_prologue is not null then
    v_start := position('$function$' in v_def);
    v_begin := position(E'\nbegin' in substr(v_def, v_start));
    if v_begin = 0 then raise exception 'patch %: no BEGIN found', p_sig; end if;
    v_def := left(v_def, v_start - 1 + v_begin - 1 + length(E'\nbegin'))
             || E'\n  /* org-guard */ ' || p_prologue || substr(v_def, v_start + v_begin - 1 + length(E'\nbegin'));
  end if;
  execute v_def;
end $$;

-- Prologue shortcuts
create function app._p_row(p_table text, p_arg text, p_group text) returns text language sql immutable as
  $$ select format('perform app.require_row(%L, %s, %L);', p_table, p_arg, p_group) $$;

do $patch$
declare
  v_driver constant text := 'perform app.use_org(app.my_driver_org());';
begin
  -- ---- staff RPCs: single row ------------------------------------------------
  perform app._patch_function('public.admin_record_attendance(uuid,date,text,timestamp with time zone,timestamp with time zone,text,integer)', '[]', app._p_row('drivers', 'p_driver', 'dispatch'));
  perform app._patch_function('public.approve_document(uuid,text)', '[]', app._p_row('documents', 'p_document', 'dispatch'));
  perform app._patch_function('public.cancel_assignment(uuid,text)', '[]', app._p_row('assignments', 'p_id', 'dispatch'));
  perform app._patch_function('public.correct_shipment_status(uuid,text,text)', '[]', app._p_row('shipments', 'p_shipment', 'admin'));
  perform app._patch_function('public.correct_trip_event(uuid,text,text,jsonb)', '[]', app._p_row('trip_events', 'p_event', 'admin'));
  perform app._patch_function('public.create_dispatch_note(uuid)', '[]', app._p_row('assignments', 'p_assignment', 'dispatch'));
  perform app._patch_function('public.get_dispatch_checks(uuid)', '[]', app._p_row('assignments', 'p_assignment', 'staff'));
  perform app._patch_function('public.issue_invoice(uuid)', '[]', app._p_row('invoices', 'p_id', 'finance'));
  perform app._patch_function('public.submit_invoice_for_approval(uuid)', '[]', app._p_row('invoices', 'p_id', 'finance'));
  perform app._patch_function('public.void_invoice(uuid,text)', '[]', app._p_row('invoices', 'p_id', 'finance'));
  perform app._patch_function('public.record_payment(uuid,numeric,text,date,text,text)', '[]', app._p_row('invoices', 'p_invoice', 'finance'));
  perform app._patch_function('public.reject_document(uuid,text)', '[]', app._p_row('documents', 'p_document', 'dispatch'));
  perform app._patch_function('public.revise_document(uuid,text,jsonb)', '[]', app._p_row('documents', 'p_document', 'dispatch'));
  perform app._patch_function('public.update_dispatch_checklist(uuid,jsonb)', '[]', app._p_row('documents', 'p_document', 'dispatch'));
  perform app._patch_function('public.review_expense(uuid,text,text)', '[]', app._p_row('expenses', 'p_id', 'finview'));
  perform app._patch_function('public.set_shipment_status(uuid,text,text)', '[]', app._p_row('shipments', 'p_shipment', 'dispatch'));
  perform app._patch_function('public.update_incident(uuid,text,text)', '[]', app._p_row('incidents', 'p_id', 'dispatch'));

  -- ---- staff RPCs: several rows that must share one org ------------------------
  perform app._patch_function('public.check_assignment(uuid,uuid,timestamp with time zone,timestamp with time zone,uuid[],uuid)', '[]',
    $g$perform app.require_rows('dispatch', jsonb_build_object('drivers', jsonb_build_array(p_driver), 'vehicles', jsonb_build_array(p_vehicle),
         'shipments', to_jsonb(coalesce(p_shipments, '{}'::uuid[])), 'assignments', jsonb_build_array(p_exclude)));$g$);
  perform app._patch_function('public.create_assignment(uuid,uuid,timestamp with time zone,timestamp with time zone,uuid[],uuid,text,boolean)', '[]',
    $g$perform app.require_rows('dispatch', jsonb_build_object('drivers', jsonb_build_array(p_driver), 'vehicles', jsonb_build_array(p_vehicle),
         'shipments', to_jsonb(coalesce(p_shipments, '{}'::uuid[])), 'routes', jsonb_build_array(p_route)));$g$);
  perform app._patch_function('public.update_assignment(uuid,uuid,uuid,timestamp with time zone,timestamp with time zone,uuid[],uuid,text,boolean)', '[]',
    $g$perform app.require_rows('dispatch', jsonb_build_object('assignments', jsonb_build_array(p_id), 'drivers', jsonb_build_array(p_driver),
         'vehicles', jsonb_build_array(p_vehicle), 'shipments', to_jsonb(coalesce(p_shipments, '{}'::uuid[])), 'routes', jsonb_build_array(p_route)));$g$);
  perform app._patch_function('public.convert_quote_to_shipment(uuid,uuid)', '[]',
    $g$perform app.require_rows('dispatch', jsonb_build_object('quote_requests', jsonb_build_array(p_quote), 'customers', jsonb_build_array(p_customer)));$g$);
  perform app._patch_function('public.create_document(text,uuid,uuid,text,jsonb)', '[]',
    $g$perform app.require_rows('dispatch', jsonb_build_object('shipments', jsonb_build_array(p_shipment), 'assignments', jsonb_build_array(p_assignment)));$g$);
  perform app._patch_function('public.create_invoice(uuid,uuid,text,jsonb,numeric,text)', '[]',
    $g$perform app.require_rows('finance', jsonb_build_object('customers', jsonb_build_array(p_customer), 'shipments', jsonb_build_array(p_shipment)));$g$);

  -- ---- register_vehicle: org comes from the payload and is validated -------------
  perform app._patch_function('public.register_vehicle(jsonb,jsonb)', jsonb_build_array(
      jsonb_build_array(E'insert into public.vehicles (\n    registration_number,', E'insert into public.vehicles (\n    org_id, registration_number,'),
      jsonb_build_array(E'values (\n    v.registration_number, v.make,', E'values (\n    v.org_id, v.registration_number, v.make,')),
    $g$perform app.require_org_role((p_vehicle ->> 'org_id')::uuid, app.role_group('admin'));$g$);

  -- ---- invoice rules are per organisation ----------------------------------------
  perform app._patch_function('public.approve_invoice(uuid,boolean)', jsonb_build_array(
      jsonb_build_array('v_role public.app_role := app.user_role();', 'v_role public.app_role;'),
      jsonb_build_array('select * into rule from public.invoice_approval_rules where invoice_type = inv.invoice_type;',
                        E'v_role := app.org_role(inv.org_id);\n  select * into rule from public.invoice_approval_rules where org_id = inv.org_id and invoice_type = inv.invoice_type;')),
    app._p_row('invoices', 'p_id', 'staff'));
  perform app._patch_function('public.submit_invoice_for_approval(uuid)', jsonb_build_array(
      jsonb_build_array('select * into rule from public.invoice_approval_rules where invoice_type = inv.invoice_type;',
                        'select * into rule from public.invoice_approval_rules where org_id = inv.org_id and invoice_type = inv.invoice_type;')));
  perform app._patch_function('app.run_invoice_workflow(uuid)', jsonb_build_array(
      jsonb_build_array('select * into rule from public.invoice_approval_rules where invoice_type = s.invoice_type;',
                        'select * into rule from public.invoice_approval_rules where org_id = s.org_id and invoice_type = s.invoice_type;')),
    'perform app.use_org((select org_id from public.shipments where id = p_shipment));');
  perform app._patch_function('app.invoice_guard()', jsonb_build_array(
      jsonb_build_array('select * into rule from public.invoice_approval_rules where invoice_type = new.invoice_type;',
                        'select * into rule from public.invoice_approval_rules where org_id = new.org_id and invoice_type = new.invoice_type;')));

  -- ---- internal helpers that mint references or notify ---------------------------
  perform app._patch_function('app.create_doc(text,text,text,jsonb,text,uuid,uuid,uuid,uuid,uuid,uuid,boolean,boolean,text)', jsonb_build_array(
      jsonb_build_array('declare v_id uuid; v_ref text := coalesce(p_reference, app.next_reference(p_prefix));', 'declare v_id uuid; v_org uuid; v_ref text;')),
    $g$v_org := coalesce((select org_id from public.shipments where id = p_shipment), (select org_id from public.assignments where id = p_assignment),
                   (select org_id from public.invoices where id = p_invoice), (select org_id from public.customers where id = p_customer),
                   (select org_id from public.trips where id = p_trip), app.cur_org());
  if v_org is null then raise exception 'Document has no organisation'; end if;
  perform app.use_org(v_org);
  v_ref := coalesce(p_reference, app.next_reference(v_org, p_prefix));$g$);
  perform app._patch_function('app.vehicle_before_write()', jsonb_build_array(
      jsonb_build_array('app.next_code(''AST'')', 'app.next_code(new.org_id, ''AST'')')));
  perform app._patch_function('app.cargo_changed_notify()', '[]', 'perform app.use_org((select org_id from public.shipments where id = coalesce(new.shipment_id, old.shipment_id)));');
  perform app._patch_function('app.incident_notify()', '[]', 'perform app.use_org(new.org_id);');

  -- ---- driver app RPCs: the driver's single org -------------------------------------
  perform app._patch_function('public.acknowledge_cargo(uuid,text,text)', '[]', v_driver);
  perform app._patch_function('public.clock_in(double precision,double precision)', '[]', v_driver);
  perform app._patch_function('public.clock_out()', '[]', v_driver);
  perform app._patch_function('public.driver_sign_document(uuid,text,text,double precision,double precision,uuid)', jsonb_build_array(
      jsonb_build_array($e$p_signature_path not like v_driver::text || '/%' and p_signature_path not like auth.uid()::text || '/%'$e$, $e$p_signature_path not like app.my_driver_org()::text || '/' || auth.uid()::text || '/%'$e$)), v_driver);
  perform app._patch_function('public.end_trip(uuid,numeric,double precision,double precision,text,uuid,timestamp with time zone)', '[]', v_driver);
  perform app._patch_function('public.record_arrival(uuid,uuid,double precision,double precision,real,timestamp with time zone,uuid)', '[]', v_driver);
  perform app._patch_function('public.record_gps(uuid,jsonb)', '[]', v_driver);
  perform app._patch_function('public.record_trip_event(uuid,text,uuid,text,text,double precision,double precision,real,timestamp with time zone,uuid,jsonb)', '[]', v_driver);
  perform app._patch_function('public.report_incident(text,text,text,uuid,uuid,double precision,double precision,text[],uuid,timestamp with time zone)', jsonb_build_array(
      jsonb_build_array($e$where x like auth.uid()::text || '/%'$e$, $e$where x like app.my_driver_org()::text || '/' || auth.uid()::text || '/%'$e$)), v_driver);
  perform app._patch_function('public.start_trip(uuid,double precision,double precision,real,numeric,boolean,uuid,timestamp with time zone)', '[]', v_driver);
  perform app._patch_function('public.submit_delivery(jsonb)', jsonb_build_array(
      jsonb_build_array($e$where x like auth.uid()::text || '/%'$e$, $e$where x like app.my_driver_org()::text || '/' || auth.uid()::text || '/%'$e$),
      jsonb_build_array($e$v_sigpath not like auth.uid()::text || '/%'$e$, $e$v_sigpath not like app.my_driver_org()::text || '/' || auth.uid()::text || '/%'$e$)), v_driver);
  perform app._patch_function('public.submit_expense(text,numeric,text,date,uuid,uuid,text,numeric,numeric,uuid)', jsonb_build_array(
      jsonb_build_array($e$p_receipt_path not like auth.uid()::text || '/%'$e$, $e$p_receipt_path not like app.my_driver_org()::text || '/' || auth.uid()::text || '/%'$e$)), v_driver);
  perform app._patch_function('public.driver_bundle()', '[]', v_driver);
end $patch$;

-- ---------------------------------------------------------------------------
-- 5a. Reports: become org-scoped. The original bodies are kept unchanged as invoker-rights
--     functions in schema app (RLS + the active-org policy then restrict every table they
--     read); public wrappers validate membership, set the org and call them.
-- ---------------------------------------------------------------------------
alter function public.admin_dashboard() set schema app;
alter function app.admin_dashboard() rename to rpt_admin_dashboard;
alter function app.rpt_admin_dashboard() security invoker;
alter function public.delivery_performance_series(date, date) set schema app;
alter function app.delivery_performance_series(date, date) rename to rpt_delivery_performance_series;
alter function app.rpt_delivery_performance_series(date, date) security invoker;
alter function public.driver_performance(date, date) set schema app;
alter function app.driver_performance(date, date) rename to rpt_driver_performance;
alter function app.rpt_driver_performance(date, date) security invoker;
alter function public.vehicle_utilisation(date, date) set schema app;
alter function app.vehicle_utilisation(date, date) rename to rpt_vehicle_utilisation;
alter function app.rpt_vehicle_utilisation(date, date) security invoker;
-- finance block of the dashboard: decided for the active org
select app._patch_function('app.rpt_admin_dashboard()', jsonb_build_array(
  jsonb_build_array('case when app.can_view_finance() then', 'case when app.can_view_finance(app.cur_org()) then')));

create function public.admin_dashboard(p_org_id uuid) returns jsonb
language plpgsql stable set search_path = public as $$
begin
  /* org-guard */ perform app.require_org_role(p_org_id, app.role_group('staff'));
  return app.rpt_admin_dashboard();
end $$;

do $$
declare r record; v_res text;
begin
  for r in select * from (values
    ('delivery_performance_series', 'p_from date, p_to date', 'p_from, p_to'),
    ('driver_performance', 'p_from date, p_to date', 'p_from, p_to'),
    ('vehicle_utilisation', 'p_from date, p_to date', 'p_from, p_to')) as x(fn, params, args) loop
    select pg_get_function_result(p.oid) into v_res from pg_proc p where p.pronamespace = 'app'::regnamespace and p.proname = 'rpt_' || r.fn;
    execute format($f$create function public.%I(p_org_id uuid, %s) returns %s
      language plpgsql stable set search_path = public as $b$
      begin
        /* org-guard */ perform app.require_org_role(p_org_id, app.role_group('staff'));
        return query select * from app.%I(%s);
      end $b$
    $f$, r.fn, r.params, v_res, 'rpt_' || r.fn, r.args);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 5b. Cron jobs: loop over organisations, each with its own time zone and settings.
-- ---------------------------------------------------------------------------
create or replace function app.missed_shifts_for_org(p_org uuid) returns int
language plpgsql security definer set search_path = public as $$
declare
  r record; v_n int := 0;
  v_after int := coalesce(app.org_setting(p_org, 'operations', 'missed_shift_after_minutes')::int, 30);
  v_tz text := coalesce(app.org_setting(p_org, 'operations', 'timezone'), 'UTC');
begin
  perform app.use_org(p_org);
  for r in
    select ss.id as schedule_id, ss.driver_id, ss.work_date, p.full_name, sh.name as shift_name
      from public.shift_schedules ss
      join public.shifts sh on sh.id = ss.shift_id
      join public.drivers d on d.id = ss.driver_id and d.deleted_at is null and d.employment_status = 'active'
      join public.profiles p on p.id = d.profile_id
     where ss.org_id = p_org
       and ((ss.work_date + sh.start_time) at time zone v_tz) + make_interval(mins => sh.grace_minutes + v_after) < now()
       and ss.work_date >= current_date - 2
       and not exists (select 1 from public.attendance a where a.driver_id = ss.driver_id and a.work_date = ss.work_date)
  loop
    insert into public.attendance (org_id, driver_id, work_date, schedule_id, status, source, notes)
    values (p_org, r.driver_id, r.work_date, r.schedule_id, 'absent', 'system', 'Auto-marked: no clock-in recorded')
    on conflict (driver_id, work_date) do nothing;
    perform app.notify_roles(array['super_admin', 'operations_manager', 'dispatcher']::public.app_role[], 'driver_missed_shift',
      r.full_name || ' has not reported for ' || r.shift_name, 'Auto-marked absent. Correct it if there is a valid reason.',
      '/admin/attendance', 'warning', jsonb_build_object('driver_id', r.driver_id), 'missed:' || r.driver_id || ':' || r.work_date);
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

create or replace function public.mark_missed_shifts() returns int
language plpgsql security definer set search_path = public as $$
declare v_org uuid; v_n int := 0;
begin
  /* org-guard */
  if not app.is_trusted() and not app.is_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  for v_org in select o.id from public.organizations o
                where o.status = 'active' and (app.is_trusted() or o.id = any (app.admin_org_ids())) loop
    v_n := v_n + app.missed_shifts_for_org(v_org);
  end loop;
  return v_n;
end $$;

create function app.expiry_notifications_for_org(p_org uuid) returns int
language plpgsql security definer set search_path = public as $$
declare r record; v_n int := 0; v_days int := coalesce(app.org_setting(p_org, 'operations', 'expiry_warning_days')::int, 30);
begin
  perform app.use_org(p_org);
  for r in
    select 'licence' as kind, d.id::text as ref, p.full_name || ' — driving licence' as label, d.licence_expiry as expires, '/admin/drivers' as link
      from drivers d join profiles p on p.id = d.profile_id
     where d.org_id = p_org and d.deleted_at is null and d.employment_status = 'active' and d.licence_expiry < current_date + v_days
    union all select 'insurance', v.id::text, v.registration_number || ' — insurance', v.insurance_expiry, '/admin/vehicles'
      from vehicles v where v.org_id = p_org and v.deleted_at is null and v.insurance_expiry < current_date + v_days
    union all select 'inspection', v.id::text, v.registration_number || ' — inspection', v.inspection_expiry, '/admin/vehicles'
      from vehicles v where v.org_id = p_org and v.deleted_at is null and v.inspection_expiry < current_date + v_days
    union all select 'hire', v.id::text, v.registration_number || ' — hire agreement', h.hire_end, '/admin/vehicles'
      from vehicle_hire_agreements h join vehicles v on v.id = h.vehicle_id
     where h.org_id = p_org and h.status = 'active' and h.hire_end < current_date + v_days
    union all select 'service', m.vehicle_id::text || m.id::text, v.registration_number || ' — scheduled ' || m.kind, m.scheduled_for, '/admin/vehicles'
      from vehicle_maintenance m join vehicles v on v.id = m.vehicle_id
     where m.org_id = p_org and m.status = 'scheduled' and m.scheduled_for < current_date + 7
  loop
    perform app.notify_roles(array['super_admin', 'operations_manager']::public.app_role[], 'expiry_' || r.kind,
      r.label || case when r.expires < current_date then ' has EXPIRED' else ' expires soon' end,
      'Date: ' || r.expires, r.link, case when r.expires < current_date then 'critical' else 'warning' end, '{}'::jsonb,
      'expiry:' || r.kind || ':' || r.ref || ':' || r.expires);
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

create or replace function public.generate_expiry_notifications() returns int
language plpgsql security definer set search_path = public as $$
declare v_org uuid; v_n int := 0;
begin
  /* org-guard */
  if not app.is_trusted() and not app.is_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  for v_org in select o.id from public.organizations o
                where o.status = 'active' and (app.is_trusted() or o.id = any (app.admin_org_ids())) loop
    v_n := v_n + app.expiry_notifications_for_org(v_org);
  end loop;
  return v_n;
end $$;

-- ---------------------------------------------------------------------------
-- 5c. Public (unauthenticated) functions
-- ---------------------------------------------------------------------------
-- Tracking: reference format now carries the org code; "code required" is ONE platform setting;
-- a suspended/archived org's shipments answer exactly like an unknown reference.
select app._patch_function('public.public_track_shipment(text,text)', jsonb_build_array(
  jsonb_build_array('^ARF-SHP-\d{4}-\d{4,}$', '^[A-Z0-9]{2,6}-SHP-\d{4}-\d{4,}$'),
  jsonb_build_array('select * into s from public.shipments where reference = v_ref and deleted_at is null;',
                    'select * into s from public.shipments where reference = v_ref and deleted_at is null and org_id in (select id from public.organizations where status = ''active'');'),
  jsonb_build_array('from public.system_settings where key = ''public_tracking''', 'from public.platform_settings where key = ''public_tracking''')),
  'null; /* public: the org is resolved from the shipment reference, never from caller authority */');

drop function public.submit_quote_request(text, text, text, text, text, text, text, date, text, text, text);
create function public.submit_quote_request(
  p_name text, p_business text, p_email text, p_phone text, p_origin text, p_destination text, p_service text,
  p_date date, p_cargo text, p_requirements text, p_website text default null, p_carrier text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_key text := app.caller_key(); v_recent int; v_ref text; v_id uuid; v_org uuid;
begin
  /* org-guard: the organisation is chosen here from a public slug, never from caller authority */
  if nullif(p_website, '') is not null then  -- honeypot: silently accept, store nothing
    return jsonb_build_object('ok', true, 'reference', 'ARF-REQ-0000-0000');
  end if;
  select count(*) into v_recent from public.public_request_log where kind = 'quote' and key = v_key and created_at > now() - interval '1 hour';
  if v_recent >= 5 then raise exception 'Too many requests from your connection. Please try again later or call us.' using errcode = '54000'; end if;
  if length(btrim(coalesce(p_name, ''))) < 2 or length(p_name) > 100 or p_email !~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' or length(p_email) > 200
     or length(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g')) not between 7 and 15
     or length(btrim(coalesce(p_origin, ''))) < 2 or length(btrim(coalesce(p_destination, ''))) < 2
     or length(btrim(coalesce(p_cargo, ''))) < 5 or length(p_cargo) > 600 or length(coalesce(p_requirements, '')) > 1000
     or length(coalesce(p_business, '')) > 120 or length(p_origin) > 120 or length(p_destination) > 120
     or p_service not in ('Freight Transportation', 'Last-Mile Delivery', 'Warehousing and Distribution', 'Cargo Coordination', 'Other')
     or (p_date is not null and p_date < current_date - 1) then
    raise exception 'Some details are invalid. Please check the form and try again.' using errcode = '22023';
  end if;
  -- Unknown, suspended or archived carriers silently fall back to the intake organisation.
  select id into v_org from public.organizations where slug = lower(btrim(p_carrier)) and status = 'active' and not is_intake;
  if v_org is null then select id into v_org from public.organizations where is_intake and status = 'active'; end if;
  if v_org is null then raise exception 'Quote requests are not being accepted right now.' using errcode = '55000'; end if;
  perform app.use_org(v_org);
  insert into public.quote_requests (org_id, name, business, email, phone, origin, destination, service, preferred_date, cargo, requirements)
  values (v_org, btrim(p_name), nullif(btrim(coalesce(p_business, '')), ''), btrim(p_email), btrim(p_phone), btrim(p_origin), btrim(p_destination), p_service,
          p_date, btrim(p_cargo), nullif(btrim(coalesce(p_requirements, '')), ''))
  returning id, reference into v_id, v_ref;
  insert into public.public_request_log (kind, key, ok) values ('quote', v_key, true);
  perform app.notify_roles(array['super_admin', 'operations_manager', 'dispatcher']::public.app_role[], 'quote_request', 'New quote request ' || v_ref,
    btrim(p_name) || ' · ' || btrim(p_origin) || ' → ' || btrim(p_destination), '/admin/shipments?tab=quotes', 'info', jsonb_build_object('quote_id', v_id));
  return jsonb_build_object('ok', true, 'reference', v_ref);
end $$;

-- ---------------------------------------------------------------------------
-- 5d. Organisation management (platform admins; org admins for their own members)
-- ---------------------------------------------------------------------------
create function public.create_organization(p_code text, p_name text, p_slug text default null, p_region text default 'GB') returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_src uuid;
begin
  /* org-guard */
  if not app.is_platform_admin() then raise exception 'Only platform administrators can create organisations' using errcode = '42501'; end if;
  insert into public.organizations (code, name, slug, region_code, created_by)
  values (upper(btrim(p_code)), btrim(p_name), nullif(lower(btrim(p_slug)), ''), coalesce(p_region, 'GB'), auth.uid())
  returning id into v_id;
  -- Start from the intake organisation's configuration (company name replaced) and approval rules.
  select id into v_src from public.organizations where is_intake limit 1;
  if v_src is not null then
    insert into public.organization_settings (org_id, key, value, updated_by)
    select v_id, key, case when key = 'company' then value || jsonb_build_object('name', btrim(p_name)) else value end, auth.uid()
      from public.organization_settings where org_id = v_src;
    insert into public.invoice_approval_rules (org_id, invoice_type, label, description, auto_issue, auto_issue_max_amount,
                                               requires_delivery_confirmation, approver_roles, is_active)
    select v_id, invoice_type, label, description, auto_issue, auto_issue_max_amount, requires_delivery_confirmation, approver_roles, is_active
      from public.invoice_approval_rules where org_id = v_src;
  end if;
  perform app.use_org(v_id);
  perform app.audit_event('create_organization', 'organizations', v_id::text, jsonb_build_object('code', upper(btrim(p_code)), 'name', p_name), null);
  return v_id;
end $$;

create function public.update_organization(p_id uuid, p_name text default null, p_slug text default null, p_status text default null,
                                           p_region text default null, p_make_intake boolean default false) returns void
language plpgsql security definer set search_path = public as $$
begin
  /* org-guard */
  if not app.is_platform_admin() then raise exception 'Only platform administrators can change organisations' using errcode = '42501'; end if;
  if not exists (select 1 from public.organizations where id = p_id) then raise exception 'Organisation not found' using errcode = 'P0002'; end if;
  if p_make_intake then update public.organizations set is_intake = false where is_intake and id <> p_id; end if;
  update public.organizations set
    name = coalesce(nullif(btrim(p_name), ''), name),
    slug = case when p_slug is null then slug else nullif(lower(btrim(p_slug)), '') end,
    status = coalesce(p_status, status),
    region_code = coalesce(p_region, region_code),
    is_intake = case when p_make_intake then true else is_intake end
   where id = p_id;
end $$;

-- Add or change a member. Platform admins: any role. Organisation operations managers:
-- dispatcher / finance_officer / driver only (mirrors the former "only a Super Admin can
-- assign administrator roles" rule). A driver account may only be a driver, in exactly one org.
create function public.set_member_role(p_org uuid, p_profile uuid, p_role public.app_role) returns void
language plpgsql security definer set search_path = public as $$
declare v_kind public.app_role;
begin
  /* org-guard */
  perform app.require_org_role(p_org, app.role_group('admin'));
  if p_role = 'super_admin' or p_role = 'customer' then raise exception 'That role cannot be assigned to an organisation member' using errcode = '22023'; end if;
  if p_role = 'operations_manager' and not app.is_platform_admin() then
    raise exception 'Only a platform administrator can assign the operations manager role' using errcode = '42501';
  end if;
  select role into v_kind from public.profiles where id = p_profile;
  if v_kind is null then raise exception 'Person not found' using errcode = 'P0002'; end if;
  if v_kind = 'super_admin' then raise exception 'Platform administrators are managed on the platform level' using errcode = '42501'; end if;
  if (v_kind = 'driver') <> (p_role = 'driver') then
    raise exception 'Driver accounts can only hold the driver role, and staff accounts cannot be drivers' using errcode = '22023';
  end if;
  if p_profile = auth.uid() then raise exception 'You cannot change your own role' using errcode = '42501'; end if;
  -- An ops manager may not touch another admin's membership.
  if not app.is_platform_admin() and exists (select 1 from public.organization_members
        where org_id = p_org and profile_id = p_profile and org_role = 'operations_manager') then
    raise exception 'Only a platform administrator can change an operations manager' using errcode = '42501';
  end if;
  insert into public.organization_members (org_id, profile_id, org_role, status, created_by)
  values (p_org, p_profile, p_role, 'active', auth.uid())
  on conflict (org_id, profile_id) do update set org_role = excluded.org_role, status = 'active';
  perform app.audit_event('set_member_role', 'organization_members', p_org || ':' || p_profile, jsonb_build_object('role', p_role), null);
end $$;

create function public.set_member_status(p_org uuid, p_profile uuid, p_status text) returns void
language plpgsql security definer set search_path = public as $$
declare v_role public.app_role;
begin
  /* org-guard */
  perform app.require_org_role(p_org, app.role_group('admin'));
  if p_status not in ('active', 'revoked') then raise exception 'Invalid status' using errcode = '22023'; end if;
  if p_profile = auth.uid() then raise exception 'You cannot change your own access' using errcode = '42501'; end if;
  select org_role into v_role from public.organization_members where org_id = p_org and profile_id = p_profile;
  if v_role is null then raise exception 'Member not found' using errcode = 'P0002'; end if;
  if v_role = 'operations_manager' and not app.is_platform_admin() then
    raise exception 'Only a platform administrator can change an operations manager' using errcode = '42501';
  end if;
  update public.organization_members set status = p_status where org_id = p_org and profile_id = p_profile;
  perform app.audit_event('set_member_status', 'organization_members', p_org || ':' || p_profile, jsonb_build_object('status', p_status), null);
end $$;

-- Existing account -> membership (used by invite-user when the e-mail already has an account).
create function public.add_org_member_by_email(p_org uuid, p_email text, p_role public.app_role) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_profile uuid;
begin
  /* org-guard */
  perform app.require_org_role(p_org, app.role_group('admin'));
  select id into v_profile from public.profiles where lower(email) = lower(btrim(p_email));
  if v_profile is null then raise exception 'No account exists for that e-mail' using errcode = 'P0002'; end if;
  perform public.set_member_role(p_org, v_profile, p_role);
  perform app.notify_user(v_profile, 'added_to_organisation', 'You were added to ' || (select name from public.organizations where id = p_org),
                          null, '/admin', 'info');
  return v_profile;
end $$;

-- Name / phone of a member, by an admin of an org the person belongs to (profiles are otherwise self-edit / platform-admin only).
create function public.update_member_profile(p_org uuid, p_profile uuid, p_full_name text, p_phone text) returns void
language plpgsql security definer set search_path = public as $$
begin
  /* org-guard */
  perform app.require_org_role(p_org, app.role_group('admin'));
  if not exists (select 1 from public.organization_members where org_id = p_org and profile_id = p_profile) then
    raise exception 'Record not found or you do not have access to it' using errcode = '42501';
  end if;
  if exists (select 1 from public.profiles where id = p_profile and role = 'super_admin') and not app.is_platform_admin() then
    raise exception 'Platform administrators manage their own profile' using errcode = '42501';
  end if;
  update public.profiles set full_name = coalesce(nullif(btrim(p_full_name), ''), full_name), phone = nullif(btrim(coalesce(p_phone, '')), '')
   where id = p_profile;
  perform app.audit_event('update_member_profile', 'profiles', p_profile::text, jsonb_build_object('full_name', p_full_name), null);
end $$;

-- ---------------------------------------------------------------------------
-- 6. Retire the single-tenant settings table; privileges for new functions.
-- ---------------------------------------------------------------------------
drop table public.system_settings;

revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated, service_role;
grant execute on function public.public_track_shipment(text, text),
  public.submit_quote_request(text, text, text, text, text, text, text, date, text, text, text, text) to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 7. Fail the migration if any expected function was not patched.
-- ---------------------------------------------------------------------------
do $$
declare v_missing text;
begin
  select string_agg(n.nspname || '.' || p.proname, ', ') into v_missing
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.prokind = 'f'
     and p.proname not in ('mark_notifications_read', 'mark_profile_activated')   -- own-row functions, no org input
     and p.prosrc not like '%org-guard%';
  if v_missing is not null then raise exception 'RPCs without an org guard: %', v_missing; end if;
end $$;
