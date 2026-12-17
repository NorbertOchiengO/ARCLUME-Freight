-- ============================================================================
-- 0005 Documents, signatures, finance, expenses, incidents
-- ============================================================================
set search_path = public, extensions;

-- ---------------------------------------------------------------------------
-- Invoice approval rules (configurable business logic — see Settings UI)
-- ---------------------------------------------------------------------------
create table public.invoice_approval_rules (
  invoice_type text primary key,
  label text not null,
  description text,
  auto_issue boolean not null default false,
  auto_issue_max_amount numeric(14, 2),          -- auto-issue only up to this total; above it approval is required
  requires_delivery_confirmation boolean not null default true,
  approver_roles public.app_role[] not null default array['super_admin', 'finance_officer']::public.app_role[],
  is_active boolean not null default true,
  updated_at timestamptz not null default now()
);
insert into public.invoice_approval_rules (invoice_type, label, description, auto_issue, auto_issue_max_amount, requires_delivery_confirmation) values
  ('standard',   'Standard freight invoice',   'Drafted on delivery confirmation and held for finance approval before issue.', false, null, true),
  ('contract',   'Contract customer',          'Pre-agreed rates: issued automatically once delivery is confirmed.',            true,  null, true),
  ('small_job',  'Small job (auto up to cap)', 'Auto-issued when delivery is confirmed and the total is within the cap; otherwise needs approval.', true, 500, true),
  ('pro_forma',  'Pro-forma / advance',        'May be issued before delivery, but only after approval.',                       false, null, false);
alter table public.invoice_approval_rules enable row level security;
create trigger audit_rules after insert or update or delete on public.invoice_approval_rules for each row execute function app.audit_row();
create trigger rules_touch before update on public.invoice_approval_rules for each row execute function app.touch_updated_at();

alter table public.customers add constraint customers_invoice_type_fk foreign key (default_invoice_type) references public.invoice_approval_rules (invoice_type);
alter table public.shipments add constraint shipments_invoice_type_fk foreign key (invoice_type) references public.invoice_approval_rules (invoice_type);

-- ---------------------------------------------------------------------------
-- Invoices & payments
-- ---------------------------------------------------------------------------
create table public.invoices (
  id uuid primary key default gen_random_uuid(),
  reference text not null unique default app.next_reference('INV'),
  customer_id uuid not null references public.customers (id),
  shipment_id uuid references public.shipments (id) on delete set null,
  invoice_type text not null default 'standard' references public.invoice_approval_rules (invoice_type),
  status text not null default 'draft'
    check (status in ('draft', 'pending_approval', 'approved', 'issued', 'partially_paid', 'paid', 'void')),
  approval_mode text check (approval_mode in ('auto', 'manual')),
  currency text not null default 'GBP',
  issue_date date,
  due_date date,
  subtotal numeric(14, 2) not null default 0,
  vat_rate numeric(5, 2) not null default 0 check (vat_rate >= 0 and vat_rate <= 100),
  vat_amount numeric(14, 2) not null default 0,
  total numeric(14, 2) not null default 0,
  amount_paid numeric(14, 2) not null default 0 check (amount_paid >= 0),
  payment_instructions text,
  notes text,
  submitted_at timestamptz,
  approved_by uuid references public.profiles (id) on delete set null,
  approved_at timestamptz,
  issued_by uuid references public.profiles (id) on delete set null,
  issued_at timestamptz,
  voided_at timestamptz,
  void_reason text,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (amount_paid <= total or status = 'void')
);
create index invoices_status_idx on public.invoices (status);
create index invoices_customer_idx on public.invoices (customer_id);
create index invoices_shipment_idx on public.invoices (shipment_id);
create unique index invoices_one_live_per_shipment on public.invoices (shipment_id) where shipment_id is not null and status <> 'void';
create trigger invoices_touch before update on public.invoices for each row execute function app.touch_updated_at();
create trigger audit_invoices after insert or update or delete on public.invoices for each row execute function app.audit_row();

create table public.invoice_items (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.invoices (id) on delete cascade,
  kind text not null default 'transport' check (kind in ('transport', 'additional', 'other')),
  description text not null,
  quantity numeric(12, 3) not null default 1 check (quantity > 0),
  weight_kg numeric(12, 2),
  unit_price numeric(14, 2) not null default 0,
  line_total numeric(14, 2) generated always as (round(quantity * unit_price, 2)) stored,
  sort_order int not null default 0
);
create index invoice_items_invoice_idx on public.invoice_items (invoice_id, sort_order);
create trigger audit_invoice_items after insert or update or delete on public.invoice_items for each row execute function app.audit_row();

create or replace function app.invoice_recalc(p_invoice uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_sub numeric(14, 2); v_rate numeric(5, 2); v_vat numeric(14, 2);
begin
  select coalesce(sum(line_total), 0) into v_sub from public.invoice_items where invoice_id = p_invoice;
  select vat_rate into v_rate from public.invoices where id = p_invoice;
  v_vat := round(v_sub * coalesce(v_rate, 0) / 100, 2);
  update public.invoices set subtotal = v_sub, vat_amount = v_vat, total = v_sub + v_vat where id = p_invoice;
end $$;

create or replace function app.invoice_items_changed() returns trigger
language plpgsql set search_path = public as $$
declare v_inv uuid := coalesce(new.invoice_id, old.invoice_id); v_status text;
begin
  select status into v_status from public.invoices where id = v_inv;
  if v_status is distinct from 'draft' and not app.is_trusted() then
    raise exception 'Invoice lines can only be edited while the invoice is a draft' using errcode = '42501';
  end if;
  return coalesce(new, old);
end $$;
create trigger invoice_items_guard before insert or update or delete on public.invoice_items for each row execute function app.invoice_items_changed();

create or replace function app.invoice_items_recalc() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform app.invoice_recalc(coalesce(new.invoice_id, old.invoice_id));
  return null;
end $$;
create trigger invoice_items_recalc after insert or update or delete on public.invoice_items for each row execute function app.invoice_items_recalc();

create or replace function app.invoice_vat_recalc() returns trigger
language plpgsql as $$
begin
  -- recompute amounts when the VAT rate changes on a draft
  new.vat_amount := round(new.subtotal * new.vat_rate / 100, 2);
  new.total := new.subtotal + new.vat_amount;
  return new;
end $$;
create trigger invoice_vat before update of vat_rate on public.invoices for each row execute function app.invoice_vat_recalc();

-- BUSINESS RULE 9 — an invoice cannot reach 'approved'/'issued' unless its rule is satisfied.
create or replace function app.invoice_guard() returns trigger
language plpgsql set search_path = public as $$
declare
  rule public.invoice_approval_rules%rowtype;
  v_ship_status text;
begin
  if tg_op = 'INSERT' then
    if new.status not in ('draft', 'pending_approval') and not app.is_trusted() then
      raise exception 'New invoices must start as drafts' using errcode = '42501';
    end if;
    return new;
  end if;

  -- Money / lifecycle columns are workflow-managed.
  if not app.is_trusted() and (
       new.status is distinct from old.status or new.approved_by is distinct from old.approved_by
    or new.approved_at is distinct from old.approved_at or new.issued_at is distinct from old.issued_at
    or new.amount_paid is distinct from old.amount_paid or new.approval_mode is distinct from old.approval_mode) then
    raise exception 'Invoice status and approval are changed through the approval workflow only' using errcode = '42501';
  end if;
  if old.status not in ('draft', 'pending_approval') and not app.is_trusted()
     and (new.customer_id is distinct from old.customer_id or new.vat_rate is distinct from old.vat_rate
          or new.shipment_id is distinct from old.shipment_id or new.invoice_type is distinct from old.invoice_type) then
    raise exception 'An issued invoice cannot be edited; void it and raise a replacement' using errcode = '42501';
  end if;

  if new.status in ('approved', 'issued') and old.status not in ('approved', 'issued', 'partially_paid', 'paid') then
    select * into rule from public.invoice_approval_rules where invoice_type = new.invoice_type;
    if rule.requires_delivery_confirmation and new.shipment_id is not null then
      select status into v_ship_status from public.shipments where id = new.shipment_id;
      if v_ship_status not in ('delivered', 'partially_delivered', 'completed') then
        raise exception 'Invoice type "%" cannot be issued before delivery is confirmed', new.invoice_type using errcode = '23514';
      end if;
    end if;
    if new.total <= 0 then raise exception 'An invoice with a zero total cannot be issued' using errcode = '23514'; end if;
    if new.approved_at is null and not (rule.auto_issue and new.approval_mode = 'auto'
        and (rule.auto_issue_max_amount is null or new.total <= rule.auto_issue_max_amount)) then
      raise exception 'Invoice type "%" requires approval before issue', new.invoice_type using errcode = '23514';
    end if;
  end if;
  return new;
end $$;
create trigger invoices_guard before insert or update on public.invoices for each row execute function app.invoice_guard();

create table public.payments (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.invoices (id),
  amount numeric(14, 2) not null check (amount > 0),
  method text not null default 'bank_transfer' check (method in ('bank_transfer', 'cash', 'card', 'mobile_money', 'cheque', 'other')),
  paid_on date not null default current_date,
  reference text,
  note text,
  recorded_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);
create index payments_invoice_idx on public.payments (invoice_id, paid_on);
create trigger payments_immutable before update or delete on public.payments for each row execute function app.block_mutation();
create trigger audit_payments after insert on public.payments for each row execute function app.audit_row();

-- ---------------------------------------------------------------------------
-- Documents (dispatch notes, delivery notes, POD, manifests, invoices …)
-- ---------------------------------------------------------------------------
create table public.documents (
  id uuid primary key default gen_random_uuid(),
  reference text not null unique,
  doc_type text not null check (doc_type in (
    'dispatch_note', 'delivery_note', 'proof_of_delivery', 'cargo_manifest', 'invoice', 'quotation', 'expense_receipt', 'incident_report')),
  title text not null,
  status text not null default 'draft'
    check (status in ('draft', 'issued', 'signed', 'submitted', 'approved', 'rejected', 'void')),
  shipment_id uuid references public.shipments (id) on delete set null,
  assignment_id uuid references public.assignments (id) on delete set null,
  trip_id uuid references public.trips (id) on delete set null,
  invoice_id uuid references public.invoices (id) on delete set null,
  customer_id uuid references public.customers (id) on delete set null,
  assigned_driver_id uuid references public.drivers (id) on delete set null,
  content jsonb not null default '{}'::jsonb,        -- mirror of the current version's content
  current_version int not null default 1,
  requires_driver_signature boolean not null default false,
  requires_recipient_signature boolean not null default false,
  issued_by uuid references public.profiles (id) on delete set null,
  issued_at timestamptz,
  approved_by uuid references public.profiles (id) on delete set null,
  approved_at timestamptz,
  review_note text,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index documents_driver_idx on public.documents (assigned_driver_id, status);
create index documents_shipment_idx on public.documents (shipment_id);
create index documents_type_status_idx on public.documents (doc_type, status);
create index documents_assignment_idx on public.documents (assignment_id);
create trigger documents_touch before update on public.documents for each row execute function app.touch_updated_at();
create trigger audit_documents after insert or update or delete on public.documents for each row execute function app.audit_row();

create table public.document_versions (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents (id) on delete cascade,
  version_no int not null,
  content jsonb not null,
  content_hash text not null,
  reason text,
  pdf_path text,
  pdf_generated_at timestamptz,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (document_id, version_no)
);
create index document_versions_doc_idx on public.document_versions (document_id, version_no desc);

-- Versions are immutable. The ONLY permitted change is attaching a rendered PDF once.
create or replace function app.document_version_guard() returns trigger
language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Document versions cannot be deleted' using errcode = '42501';
  end if;
  if old.pdf_path is null and new.pdf_path is not null
     and (to_jsonb(new) - 'pdf_path' - 'pdf_generated_at') = (to_jsonb(old) - 'pdf_path' - 'pdf_generated_at') then
    return new;
  end if;
  raise exception 'Document versions are immutable; create a new version instead' using errcode = '42501';
end $$;
create trigger document_versions_guard before update or delete on public.document_versions
  for each row execute function app.document_version_guard();

create table public.document_signatures (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents (id) on delete cascade,
  version_id uuid not null references public.document_versions (id),
  signer_role text not null check (signer_role in ('driver', 'recipient', 'admin')),
  signer_id uuid references public.profiles (id) on delete set null,
  signer_name text not null,
  signature_path text,                 -- Storage object (PNG) in the private `signatures` bucket
  verification_method text not null default 'drawn' check (verification_method in ('drawn', 'code', 'typed')),
  content_hash text not null,          -- hash of the exact version content that was signed
  lat double precision,
  lng double precision,
  signed_at timestamptz not null default now(),
  client_signature_id uuid unique
);
create index document_signatures_doc_idx on public.document_signatures (document_id, signed_at);
create trigger document_signatures_immutable before update or delete on public.document_signatures
  for each row execute function app.block_mutation();

-- BUSINESS RULE 8 — a signed document cannot be silently modified.
create or replace function app.document_guard() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    if old.status <> 'draft' then raise exception 'Issued documents cannot be deleted; void them instead' using errcode = '42501'; end if;
    return old;
  end if;
  if new.content is distinct from old.content or new.current_version is distinct from old.current_version then
    if not app.is_trusted() then
      raise exception 'Document content changes only through revise_document (which keeps every version)' using errcode = '42501';
    end if;
  end if;
  if not app.is_trusted() and (new.status is distinct from old.status or new.reference is distinct from old.reference
      or new.assigned_driver_id is distinct from old.assigned_driver_id or new.doc_type is distinct from old.doc_type) then
    raise exception 'Document workflow fields are managed by the document RPCs' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger documents_guard before update or delete on public.documents for each row execute function app.document_guard();

create table public.dispatch_notes (
  document_id uuid primary key references public.documents (id) on delete cascade,
  assignment_id uuid not null references public.assignments (id) on delete cascade,
  checklist jsonb not null default jsonb_build_object(
    'cargo_loaded', false, 'seals_verified', false, 'vehicle_inspected', false, 'paperwork_attached', false),
  checks_passed_at timestamptz,
  approved_by uuid references public.profiles (id) on delete set null,
  approved_at timestamptz,
  driver_signed_at timestamptz,
  confirmed_at timestamptz,          -- set only when BOTH approval and driver acknowledgement exist
  created_at timestamptz not null default now()
);
create unique index dispatch_notes_assignment_key on public.dispatch_notes (assignment_id);

create table public.delivery_notes (
  document_id uuid primary key references public.documents (id) on delete cascade,
  shipment_id uuid not null references public.shipments (id) on delete cascade,
  trip_id uuid references public.trips (id) on delete set null,
  arrival_at timestamptz,
  arrival_lat double precision,
  arrival_lng double precision,
  recipient_name text,
  recipient_phone text,
  delivered_quantity int,
  rejected_quantity int,
  missing_quantity int,
  cargo_condition text check (cargo_condition in ('good', 'minor_damage', 'major_damage', 'wet', 'other')),
  outcome text check (outcome in ('delivered', 'partial', 'failed')),
  remarks text,
  evidence_paths text[] not null default '{}',
  recipient_signature_path text,
  recipient_verified_by text check (recipient_verified_by in ('signature', 'code')),
  recipient_signed_at timestamptz,
  submitted_at timestamptz,
  client_submission_id uuid unique,
  created_at timestamptz not null default now()
);
create unique index delivery_notes_shipment_key on public.delivery_notes (shipment_id);

-- ---------------------------------------------------------------------------
-- Expenses
-- ---------------------------------------------------------------------------
create table public.expenses (
  id uuid primary key default gen_random_uuid(),
  reference text not null unique default app.next_reference('EXP'),
  driver_id uuid references public.drivers (id) on delete set null,
  vehicle_id uuid references public.vehicles (id) on delete set null,
  trip_id uuid references public.trips (id) on delete set null,
  shipment_id uuid references public.shipments (id) on delete set null,
  category text not null check (category in ('fuel', 'toll', 'parking', 'repair', 'accommodation', 'meals', 'other')),
  amount numeric(12, 2) not null check (amount > 0),
  currency text not null default 'GBP',
  description text,
  expense_date date not null default current_date,
  litres numeric(9, 2) check (litres > 0),
  odometer_km numeric(10, 1),
  receipt_path text,
  status text not null default 'submitted' check (status in ('submitted', 'approved', 'rejected')),
  reviewed_by uuid references public.profiles (id) on delete set null,
  reviewed_at timestamptz,
  review_note text,
  submitted_by uuid references public.profiles (id) on delete set null,
  client_id uuid unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index expenses_status_idx on public.expenses (status, expense_date desc);
create index expenses_vehicle_idx on public.expenses (vehicle_id, expense_date desc);
create index expenses_driver_idx on public.expenses (driver_id, expense_date desc);
create trigger expenses_touch before update on public.expenses for each row execute function app.touch_updated_at();
create trigger audit_expenses after insert or update or delete on public.expenses for each row execute function app.audit_row();

create or replace function app.expense_guard() returns trigger
language plpgsql set search_path = public as $$
begin
  if not app.is_trusted() and new.status is distinct from old.status then
    raise exception 'Expenses are approved or rejected through review_expense' using errcode = '42501';
  end if;
  if not app.is_trusted() and old.status <> 'submitted' and (new.amount is distinct from old.amount) then
    raise exception 'Reviewed expenses cannot be edited' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger expenses_guard before update on public.expenses for each row execute function app.expense_guard();

-- ---------------------------------------------------------------------------
-- Incidents
-- ---------------------------------------------------------------------------
create table public.incidents (
  id uuid primary key default gen_random_uuid(),
  reference text not null unique default app.next_reference('INC'),
  driver_id uuid references public.drivers (id) on delete set null,
  vehicle_id uuid references public.vehicles (id) on delete set null,
  trip_id uuid references public.trips (id) on delete set null,
  shipment_id uuid references public.shipments (id) on delete set null,
  incident_type text not null check (incident_type in (
    'accident', 'breakdown', 'cargo_damage', 'road_closure', 'failed_delivery', 'customer_unavailable', 'unexpected_expense', 'other')),
  severity text not null default 'medium' check (severity in ('low', 'medium', 'high', 'critical')),
  description text not null check (length(btrim(description)) >= 3),
  lat double precision check (lat between -90 and 90),
  lng double precision check (lng between -180 and 180),
  photo_paths text[] not null default '{}',
  status text not null default 'reported' check (status in ('reported', 'acknowledged', 'investigating', 'resolved')),
  resolution_note text,
  resolved_by uuid references public.profiles (id) on delete set null,
  resolved_at timestamptz,
  occurred_at timestamptz not null default now(),
  client_id uuid unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index incidents_status_idx on public.incidents (status, occurred_at desc);
create index incidents_driver_idx on public.incidents (driver_id, occurred_at desc);
create trigger incidents_touch before update on public.incidents for each row execute function app.touch_updated_at();
create trigger audit_incidents after insert or update or delete on public.incidents for each row execute function app.audit_row();
alter table public.vehicle_maintenance add constraint maintenance_incident_fk foreign key (incident_id) references public.incidents (id) on delete set null;

create or replace function app.incident_notify() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_name text; v_veh text;
begin
  select p.full_name into v_name from public.drivers d join public.profiles p on p.id = d.profile_id where d.id = new.driver_id;
  select registration_number into v_veh from public.vehicles where id = new.vehicle_id;
  perform app.notify_roles(array['super_admin', 'operations_manager', 'dispatcher']::public.app_role[],
    case when new.incident_type = 'breakdown' then 'vehicle_breakdown' else 'incident_reported' end,
    initcap(replace(new.incident_type, '_', ' ')) || ' reported: ' || new.reference,
    coalesce(v_name, 'Driver') || coalesce(' · ' || v_veh, '') || ' — ' || left(new.description, 140),
    '/admin/incidents', case when new.severity in ('high', 'critical') or new.incident_type in ('accident', 'breakdown') then 'critical' else 'warning' end,
    jsonb_build_object('incident_id', new.id));
  return null;
end $$;
create trigger incident_notify after insert on public.incidents for each row execute function app.incident_notify();
