-- ============================================================================
-- ARCLUME Freight LMS — 0018 compliance requirements as data (Phase 2, part 4 of 5)
--
-- compliance_requirements (region_code, subject_type, requirement_code, label, value_column, requires_expiry,
--                          blocks_assignment_if_missing_or_expired, missing_is_blocker, ...)
--   * value_column names a DATE column on drivers (subject 'driver') or vehicles (subject 'vehicle'). The existing columns
--     (licence_expiry, insurance_expiry, inspection_expiry) stay the stored values; nothing is copied or synchronised.
--     DEVIATION from ADR §2.6 (driver_compliance / vehicle_compliance value tables): they are added when a region needs a
--     requirement that has no column — i.e. when the Kenyan list (ADR Q2) arrives. Not built speculatively.
--   * blocks_assignment_if_missing_or_expired: an EXPIRED value blocks (true) or only warns (false).
--     missing_is_blocker: a MISSING value blocks (true) or only warns (false).
--   * check_assignment keeps its {ok, blockers, warnings, ...} shape and the same issue codes for the existing checks:
--     licence_missing / licence_expired / licence_expiring, insurance_unknown / _expired / _expiring, inspection_... .
--     New: medical_certificate_unknown / _expired / _expiring (US), licence_class_unchecked (region without classes).
--   * Only what exists in code today is seeded for GB and KE (all unverified); US adds the medical examiner's certificate.
--     NO Kenyan or US legal requirement is invented.
--
-- Also fixes a latent Phase-1 issue: check_assignment read the organisation settings in its DECLARE section, i.e. BEFORE the
-- org guard established the organisation context, so a dispatcher belonging to two organisations got UTC / default expiry days.
-- The values are now read after the guard.
--
-- ROLLBACK: drop table public.compliance_requirements; restore check_assignment and app.expiry_notifications_for_org from backup.
-- ============================================================================

create table public.compliance_requirements (
  region_code text not null references public.region_profiles (code) on delete cascade,
  subject_type text not null check (subject_type in ('driver', 'vehicle')),
  requirement_code text not null check (requirement_code ~ '^[a-z_]{2,30}$'),
  label text not null,
  value_column text not null,
  requires_expiry boolean not null default true,
  blocks_assignment_if_missing_or_expired boolean not null default true,
  missing_is_blocker boolean not null default false,
  sort_order int not null default 0,
  verified boolean not null default false,
  source_note text,
  primary key (region_code, subject_type, requirement_code)
);

create function app.validate_requirement_column() returns trigger
language plpgsql set search_path = public as $$
begin
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = case new.subject_type when 'driver' then 'drivers' else 'vehicles' end
                    and column_name = new.value_column and data_type = 'date') then
    raise exception 'value_column "%" is not a date column on %', new.value_column, case new.subject_type when 'driver' then 'drivers' else 'vehicles' end using errcode = '23514';
  end if;
  return new;
end $$;
create trigger compliance_requirements_column before insert or update on public.compliance_requirements for each row execute function app.validate_requirement_column();
create trigger compliance_requirements_reset before update on public.compliance_requirements for each row execute function app.reset_verified();
create trigger audit_compliance_requirements after insert or update or delete on public.compliance_requirements for each row execute function app.audit_row();

alter table public.compliance_requirements enable row level security;
create policy compliance_requirements_select on public.compliance_requirements for select to authenticated using (true);
create policy compliance_requirements_write on public.compliance_requirements for all to authenticated using (app.is_platform_admin()) with check (app.is_platform_admin());
revoke all on public.compliance_requirements from anon, public;
grant select, insert, update, delete on public.compliance_requirements to authenticated;

insert into public.compliance_requirements
  (region_code, subject_type, requirement_code, label, value_column, requires_expiry, blocks_assignment_if_missing_or_expired, missing_is_blocker, sort_order, verified, source_note)
select r.code, x.subject, x.code, x.label, x.col, true, true, x.miss_blocks, x.ord, false,
       'Seeded from what the application already checked (Phase 2). Not an official requirements list; confirm with the regulator.'
  from public.region_profiles r
 cross join (values
   ('driver',  'licence',    'Driver licence',     'licence_expiry',    true,  1),
   ('vehicle', 'insurance',  'Vehicle insurance',  'insurance_expiry',  false, 2),
   ('vehicle', 'inspection', 'Vehicle inspection', 'inspection_expiry', false, 3)) as x(subject, code, label, col, miss_blocks, ord);

insert into public.compliance_requirements
  (region_code, subject_type, requirement_code, label, value_column, requires_expiry, blocks_assignment_if_missing_or_expired, missing_is_blocker, sort_order, verified, source_note)
values ('US', 'driver', 'medical_certificate', 'Driver medical examiner''s certificate', 'medical_certificate_expiry', true, true, false, 4, false,
        'Requested in the project brief. Expired blocks, missing warns (ADR 0002 Q5 default). Confirm the rule and its scope with FMCSA / the carrier.');

-- ---------------------------------------------------------------------------
-- Evaluate a region's requirements against one driver / vehicle row
-- ---------------------------------------------------------------------------
create function app.compliance_issues(p_subject text, p_row jsonb, p_region text, p_end date, p_warn_days int) returns jsonb
language plpgsql stable set search_path = public as $$
declare
  r record; v_date date; blk jsonb := '[]'; wrn jsonb := '[]';
  v_missing boolean;
begin
  for r in select * from public.compliance_requirements where region_code = p_region and subject_type = p_subject order by sort_order, requirement_code loop
    v_date := nullif(p_row ->> r.value_column, '')::date;
    v_missing := v_date is null or (r.requirement_code = 'licence' and p_subject = 'driver' and nullif(p_row ->> 'licence_category', '') is null);
    if v_missing then
      if r.missing_is_blocker then
        blk := app.jadd(blk, r.requirement_code || '_missing', r.label || ' details are incomplete');
      else
        wrn := app.jadd(wrn, r.requirement_code || '_unknown', format('No %s expiry recorded for this %s', lower(r.label), p_subject));
      end if;
    elsif r.requires_expiry then
      if v_date < p_end then
        if r.blocks_assignment_if_missing_or_expired then
          blk := app.jadd(blk, r.requirement_code || '_expired', format('%s expires %s, before the assignment ends', r.label, v_date));
        else
          wrn := app.jadd(wrn, r.requirement_code || '_expired', format('%s expires %s, before the assignment ends', r.label, v_date));
        end if;
      elsif v_date < current_date + p_warn_days then
        wrn := app.jadd(wrn, r.requirement_code || '_expiring', format('%s expires on %s', r.label, v_date));
      end if;
    end if;
  end loop;
  return jsonb_build_object('blockers', blk, 'warnings', wrn);
end $$;

-- ---------------------------------------------------------------------------
-- check_assignment: loop over the region's requirements; rank licence classes within the region
-- ---------------------------------------------------------------------------
select app._patch_function('public.check_assignment(uuid,uuid,timestamptz,timestamptz,uuid[],uuid)', jsonb_build_array(
  -- declarations
  jsonb_build_array('v_dr int; v_vr int;', 'v_dr int; v_vr int; v_c jsonb; v_region text;'),
  -- settings must be read AFTER the organisation guard has set the context
  jsonb_build_array($e$  if not app.can_dispatch() then raise exception 'Not authorised' using errcode = '42501'; end if;
$e$, $e$  if not app.can_dispatch() then raise exception 'Not authorised' using errcode = '42501'; end if;
  v_warn_days := coalesce(app.setting('operations', 'expiry_warning_days')::int, 30);
  v_tz := app.ops_tz();
  v_day := (p_start at time zone v_tz)::date;
  v_region := app.org_region(app.cur_org());
$e$),
  -- driver licence expiry block -> requirements loop
  jsonb_build_array($e$    if d.licence_expiry is null or d.licence_category is null then
      blockers := app.jadd(blockers, 'licence_missing', 'Driver licence details are incomplete');
    elsif d.licence_expiry < p_end::date then
      blockers := app.jadd(blockers, 'licence_expired', format('Driver licence expires %s, before the assignment ends', d.licence_expiry));
    elsif d.licence_expiry < current_date + v_warn_days then
      warnings := app.jadd(warnings, 'licence_expiring', format('Driver licence expires on %s', d.licence_expiry));
    end if;
$e$, $e$    v_c := app.compliance_issues('driver', to_jsonb(d), v_region, p_end::date, v_warn_days);
    blockers := blockers || (v_c -> 'blockers'); warnings := warnings || (v_c -> 'warnings');
$e$),
  -- vehicle insurance + inspection blocks -> requirements loop
  jsonb_build_array($e$    if v.insurance_expiry is null then
      warnings := app.jadd(warnings, 'insurance_unknown', 'No insurance expiry recorded for this vehicle');
    elsif v.insurance_expiry < p_end::date then
      blockers := app.jadd(blockers, 'insurance_expired', format('Vehicle insurance expires %s', v.insurance_expiry));
    elsif v.insurance_expiry < current_date + v_warn_days then
      warnings := app.jadd(warnings, 'insurance_expiring', format('Vehicle insurance expires on %s', v.insurance_expiry));
    end if;
    if v.inspection_expiry is null then
      warnings := app.jadd(warnings, 'inspection_unknown', 'No inspection expiry recorded for this vehicle');
    elsif v.inspection_expiry < p_end::date then
      blockers := app.jadd(blockers, 'inspection_expired', format('Vehicle inspection expires %s', v.inspection_expiry));
    elsif v.inspection_expiry < current_date + v_warn_days then
      warnings := app.jadd(warnings, 'inspection_expiring', format('Vehicle inspection expires on %s', v.inspection_expiry));
    end if;
$e$, $e$    v_c := app.compliance_issues('vehicle', to_jsonb(v), v_region, p_end::date, v_warn_days);
    blockers := blockers || (v_c -> 'blockers'); warnings := warnings || (v_c -> 'warnings');
$e$),
  -- BUSINESS RULE 4: ranks come from the organisation's region
  jsonb_build_array($e$    select rank into v_dr from public.licence_categories where code = d.licence_category;
    select rank into v_vr from public.licence_categories where code = v.required_licence_category;
    if coalesce(v_dr, 0) < coalesce(v_vr, 99) then
$e$, $e$    select rank into v_dr from public.licence_classes where region_code = v_region and code = d.licence_category;
    select rank into v_vr from public.licence_classes where region_code = v_region and code = v.required_licence_category;
    if v.required_licence_category is not null and not exists (select 1 from public.licence_classes where region_code = v_region) then
      warnings := app.jadd(warnings, 'licence_class_unchecked',
        'No licence classes are defined for this region, so the driver''s class could not be compared with the vehicle''s requirement');
    elsif v.required_licence_category is not null and coalesce(v_dr, 0) < coalesce(v_vr, 99) then
$e$)));

-- ---------------------------------------------------------------------------
-- Expiry notifications driven by the same requirements
-- ---------------------------------------------------------------------------
create or replace function app.expiry_notifications_for_org(p_org uuid) returns integer
language plpgsql security definer set search_path = public as $$
declare r record; v_n int := 0; v_days int := coalesce(app.org_setting(p_org, 'operations', 'expiry_warning_days')::int, 30);
        v_region text := app.org_region(p_org);
begin
  perform app.use_org(p_org);
  for r in
    select req.requirement_code as kind, d.id::text as ref, p.full_name || ' — ' || lower(req.label) as label,
           nullif(to_jsonb(d) ->> req.value_column, '')::date as expires, '/admin/drivers' as link
      from public.compliance_requirements req
      cross join public.drivers d join public.profiles p on p.id = d.profile_id
     where req.region_code = v_region and req.subject_type = 'driver' and req.requires_expiry
       and d.org_id = p_org and d.deleted_at is null and d.employment_status = 'active'
       and nullif(to_jsonb(d) ->> req.value_column, '')::date < current_date + v_days
    union all
    select req.requirement_code, v.id::text, v.registration_number || ' — ' || lower(req.label),
           nullif(to_jsonb(v) ->> req.value_column, '')::date, '/admin/vehicles'
      from public.compliance_requirements req
      cross join public.vehicles v
     where req.region_code = v_region and req.subject_type = 'vehicle' and req.requires_expiry
       and v.org_id = p_org and v.deleted_at is null
       and nullif(to_jsonb(v) ->> req.value_column, '')::date < current_date + v_days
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
