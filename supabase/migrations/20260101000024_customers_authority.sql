-- ============================================================================
-- ARCLUME Freight LMS — 0024 customer types, identifiers, authority snapshots (Phase 3b)
--
--   customers: customer_type (shipper | broker | direct), identifiers jsonb (flexible: usdot, mc, kra_pin, vat_no, company_no ...),
--              payment_terms_days / payment_terms_note, insurance_on_file / insurance_expiry (recorded by a PERSON from a certificate
--              or bond document: the FMCSA QCMobile pages do not document insurance fields, so none is derived from the API).
--   authority_snapshots: append-only record of each FMCSA lookup with its "as of" time. Written only by the `fmcsa-lookup` Edge Function.
--   authority_status(customer): latest snapshot + computed WARNINGS (never blocks anything).
--   Existing columns tax_number / notes stay as they are.
--
-- ROLLBACK: drop function public.authority_status(uuid), public.list_authority_snapshots(uuid,int); drop table authority_snapshots;
--           alter table customers drop column customer_type, drop column identifiers, drop column payment_terms_days, drop column payment_terms_note,
--             drop column insurance_on_file, drop column insurance_expiry; drop function app.valid_identifiers(jsonb);
-- ============================================================================

create function app.valid_identifiers(p jsonb) returns boolean
language sql immutable as $$
  select jsonb_typeof(p) = 'object'
     and not exists (select 1 from jsonb_each(p) e where e.key !~ '^[a-z][a-z0-9_]{1,29}$' or jsonb_typeof(e.value) <> 'string' or length(e.value #>> '{}') > 60)
$$;

alter table public.customers
  add column customer_type text not null default 'shipper' check (customer_type in ('shipper', 'broker', 'direct')),
  add column identifiers jsonb not null default '{}' check (app.valid_identifiers(identifiers)),
  add column payment_terms_days int check (payment_terms_days between 0 and 365),
  add column payment_terms_note text check (length(payment_terms_note) <= 500),
  add column insurance_on_file boolean not null default false,
  add column insurance_expiry date;

create table public.authority_snapshots (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  customer_id uuid,
  lookup_kind text not null check (lookup_kind in ('mc', 'usdot')),
  lookup_value text not null check (lookup_value ~ '^[0-9]{1,10}$'),
  outcome text not null check (outcome in ('found', 'not_found')),
  -- Only elements the QCMobile "API Elements" page documents are given their own columns. Values are stored as FMCSA returned them.
  dot_number text, mc_number text, legal_name text, dba_name text,
  allowed_to_operate text check (allowed_to_operate in ('Y', 'N')),
  out_of_service text check (out_of_service in ('Y', 'N')),
  out_of_service_date text,
  complaint_count int,
  phy_street text, phy_city text, phy_state text, phy_zip text, phy_country text, telephone text,
  -- The authority record is NOT documented field-by-field on the pages read, so it is kept as received and shown raw, never interpreted.
  authority_raw jsonb,
  source text not null default 'fmcsa_qcmobile',
  fetched_at timestamptz not null default now(),
  fetched_by uuid references public.profiles (id) on delete set null,
  constraint authority_snapshots_customer_org_fk foreign key (org_id, customer_id) references public.customers (org_id, id) on delete no action
);
create index authority_snapshots_org_idx on public.authority_snapshots (org_id, customer_id, fetched_at desc);
create trigger authority_snapshots_append_only before update or delete on public.authority_snapshots for each row execute function app.block_mutation();
create trigger audit_authority_snapshots after insert on public.authority_snapshots for each row execute function app.audit_row();

alter table public.authority_snapshots enable row level security;
create policy authority_snapshots_select on public.authority_snapshots for select to authenticated using (org_id = any ((select app.staff_org_ids())::uuid[]));
create policy zz_active_org on public.authority_snapshots as restrictive for all to authenticated
  using (org_id is not distinct from coalesce((select nullif(current_setting('app.org', true), '')::uuid), org_id));
revoke all on public.authority_snapshots from anon, public, authenticated;
grant select on public.authority_snapshots to authenticated;
grant all on public.authority_snapshots to service_role;

create function public.list_authority_snapshots(p_customer uuid, p_limit int default 10) returns setof public.authority_snapshots
language plpgsql stable security definer set search_path = public as $$
begin
  /* org-guard */ perform app.require_org_role(app.require_row('customers', p_customer, 'staff'), app.role_group('staff'));
  return query select * from public.authority_snapshots where customer_id = p_customer order by fetched_at desc limit least(greatest(coalesce(p_limit, 10), 1), 50);
end $$;

-- Latest snapshot plus warnings. Warnings inform; nothing here blocks a shipment, an invoice or an assignment.
create function public.authority_status(p_customer uuid, p_stale_days int default 30) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare c public.customers%rowtype; s public.authority_snapshots%rowtype; w jsonb := '[]'; v_region text; v_fmcsa boolean;
begin
  /* org-guard */ perform app.require_org_role(app.require_row('customers', p_customer, 'staff'), app.role_group('staff'));
  select * into c from public.customers where id = p_customer;
  v_region := app.org_region(c.org_id);
  v_fmcsa := coalesce((select (r.features ->> 'fmcsa')::boolean from public.region_profiles r where r.code = v_region), false);
  select * into s from public.authority_snapshots where customer_id = p_customer and outcome = 'found' order by fetched_at desc limit 1;
  if v_fmcsa and c.customer_type in ('broker', 'direct') then
    if not found then
      w := w || jsonb_build_array(jsonb_build_object('code', 'not_verified', 'text', 'Operating authority has not been checked against FMCSA yet.'));
    else
      if s.allowed_to_operate = 'N' then w := w || jsonb_build_array(jsonb_build_object('code', 'authority_inactive', 'text', 'FMCSA reports this carrier is NOT allowed to operate.')); end if;
      if s.out_of_service = 'Y' then w := w || jsonb_build_array(jsonb_build_object('code', 'out_of_service', 'text', 'FMCSA reports an out-of-service order' || coalesce(' dated ' || s.out_of_service_date, '') || '.')); end if;
      if s.fetched_at < now() - make_interval(days => greatest(coalesce(p_stale_days, 30), 1)) then
        w := w || jsonb_build_array(jsonb_build_object('code', 'stale', 'text', 'The last FMCSA check is older than ' || p_stale_days || ' days. Check again before booking.'));
      end if;
    end if;
    if not c.insurance_on_file then
      w := w || jsonb_build_array(jsonb_build_object('code', 'insurance_missing', 'text', 'No insurance or bond document is recorded on file for this customer.'));
    elsif c.insurance_expiry is not null and c.insurance_expiry < current_date then
      w := w || jsonb_build_array(jsonb_build_object('code', 'insurance_expired', 'text', 'The insurance or bond on file expired on ' || c.insurance_expiry || '.'));
    end if;
  end if;
  return jsonb_build_object('fmcsa_enabled', v_fmcsa, 'latest', case when s.id is null then null else to_jsonb(s) end, 'warnings', w);
end $$;

revoke execute on function public.list_authority_snapshots(uuid, int), public.authority_status(uuid, int) from public, anon;
grant execute on function public.list_authority_snapshots(uuid, int), public.authority_status(uuid, int) to authenticated;
