-- ============================================================================
-- ARCLUME Freight LMS — 0016 tax per invoice line + eTIMS record fields (Phase 2, part 2 of 5)
--
-- invoice_items.tax_code references the region's tax_codes (standard / zero_rated / exempt).
--   * 'standard' lines use the INVOICE's vat_rate (live while the invoice is a draft; frozen once issued by the existing guard).
--     This keeps every existing invoice's totals identical: backfilled lines are all 'standard'.
--   * any other code stores its rate on the line (tax_rate), copied from tax_codes when the line is written.
--   * invoice VAT = round( sum(line_total * effective_rate) / 100, 2 )  — ONE rounding for the invoice, which for an
--     all-standard invoice equals the old round(subtotal * rate / 100, 2).
-- invoices gain optional eTIMS record fields (a person records what KRA's system produced; no integration). They are
-- accepted only when the organisation's region has features.etims, and only before the invoice is issued, so they are
-- part of the issued, hashed snapshot and printed on the PDF.
--
-- ROLLBACK: needs the pre-migration backup (functions are replaced). Additive parts:
--   alter table public.invoice_items drop column tax_code, drop column tax_rate;
--   alter table public.invoices drop column etims_invoice_no, drop column etims_qr_data, drop column etims_recorded_at;
-- ============================================================================

alter table public.invoice_items
  add column tax_code text not null default 'standard',
  add column tax_rate numeric(5, 2) check (tax_rate is null or (tax_rate >= 0 and tax_rate <= 100));

alter table public.invoices
  add column etims_invoice_no text,
  add column etims_qr_data text,
  add column etims_recorded_at timestamptz;

create function app.effective_line_rate(p_invoice_rate numeric, p_code text, p_line_rate numeric) returns numeric
language sql immutable as $$ select case when p_code = 'standard' then coalesce(p_invoice_rate, 0) else coalesce(p_line_rate, 0) end $$;

-- Validate the code against the invoice's region and snapshot the rate for non-standard codes.
create function app.invoice_item_tax() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_org uuid; v_region text; tc public.tax_codes%rowtype;
begin
  select org_id into v_org from public.invoices where id = new.invoice_id;
  v_region := app.org_region(v_org);
  new.tax_code := coalesce(nullif(new.tax_code, ''), 'standard');
  select * into tc from public.tax_codes where region_code = v_region and code = new.tax_code;
  if tc.code is null then raise exception 'Unknown tax code "%" for this organisation''s region', new.tax_code using errcode = '23514'; end if;
  new.tax_rate := case when tc.kind = 'standard' then null else tc.rate end;
  return new;
end $$;
create trigger invoice_items_tax before insert or update of tax_code, invoice_id on public.invoice_items
  for each row execute function app.invoice_item_tax();

create or replace function app.invoice_recalc(p_invoice uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_sub numeric(14, 2); v_rate numeric(5, 2); v_vat numeric(14, 2);
begin
  select vat_rate into v_rate from public.invoices where id = p_invoice;
  select coalesce(sum(line_total), 0),
         round(coalesce(sum(line_total * app.effective_line_rate(v_rate, tax_code, tax_rate)), 0) / 100, 2)
    into v_sub, v_vat from public.invoice_items where invoice_id = p_invoice;
  update public.invoices set subtotal = v_sub, vat_amount = v_vat, total = v_sub + v_vat where id = p_invoice;
end $$;

create or replace function app.invoice_vat_recalc() returns trigger
language plpgsql as $$
begin
  -- the invoice rate changed (draft): recompute from the lines, since only 'standard' lines follow it
  new.vat_amount := round(coalesce((select sum(line_total * app.effective_line_rate(new.vat_rate, tax_code, tax_rate))
                                      from public.invoice_items where invoice_id = new.id), 0) / 100, 2);
  new.total := new.subtotal + new.vat_amount;
  return new;
end $$;

-- eTIMS fields: only where the region enables them, only before issue.
create function app.invoice_etims_guard() returns trigger
language plpgsql set search_path = public as $$
begin
  if (new.etims_invoice_no is not null or new.etims_qr_data is not null)
     and (tg_op = 'INSERT' or new.etims_invoice_no is distinct from old.etims_invoice_no or new.etims_qr_data is distinct from old.etims_qr_data) then
    if not coalesce((select (r.features ->> 'etims')::boolean from public.region_profiles r where r.code = app.org_region(new.org_id)), false) then
      raise exception 'eTIMS details are not enabled for this organisation''s region' using errcode = '23514';
    end if;
    if tg_op = 'UPDATE' and old.status in ('issued', 'partially_paid', 'paid', 'void') then
      raise exception 'eTIMS details must be recorded before the invoice is issued' using errcode = '23514';
    end if;
    new.etims_recorded_at := now();
  end if;
  return new;
end $$;
create trigger invoices_etims before insert or update on public.invoices for each row execute function app.invoice_etims_guard();

create function public.record_etims_data(p_invoice uuid, p_invoice_no text, p_qr_data text) returns void
language plpgsql security definer set search_path = public as $$
begin
  /* org-guard */ perform app.require_row('invoices', p_invoice, 'finance');
  perform app.use_org((select org_id from public.invoices where id = p_invoice));
  if not app.can_finance() then raise exception 'Only finance staff can record eTIMS details' using errcode = '42501'; end if;
  update public.invoices set etims_invoice_no = nullif(btrim(p_invoice_no), ''), etims_qr_data = nullif(btrim(p_qr_data), '') where id = p_invoice;
  perform app.audit_event('etims_recorded', 'invoices', p_invoice::text, jsonb_build_object('etims_invoice_no', nullif(btrim(p_invoice_no), '')));
end $$;
revoke all on function public.record_etims_data(uuid, text, text) from public, anon;
grant execute on function public.record_etims_data(uuid, text, text) to authenticated;

-- Writers of invoice lines: carry tax_code through create_invoice.
select app._patch_function('public.create_invoice(uuid,uuid,text,jsonb,numeric,text)', jsonb_build_array(
  jsonb_build_array('insert into public.invoice_items (invoice_id, kind, description, quantity, weight_kg, unit_price, sort_order)',
                    'insert into public.invoice_items (invoice_id, kind, description, quantity, weight_kg, unit_price, sort_order, tax_code)'),
  jsonb_build_array($e$coalesce((it ->> 'unit_price')::numeric, 0), v_i);$e$,
                    $e$coalesce((it ->> 'unit_price')::numeric, 0), v_i, coalesce(nullif(it ->> 'tax_code', ''), 'standard'));$e$)));

-- Issued snapshot: add region labels, per-line tax code and eTIMS data (new issues only; old versions are immutable).
select app._patch_function('app.invoice_issue_internal(uuid,text)', jsonb_build_array(
  jsonb_build_array($e$'vat_rate', inv.vat_rate, 'vat_amount', inv.vat_amount,$e$,
    $e$'vat_rate', inv.vat_rate, 'vat_amount', inv.vat_amount, 'etims_invoice_no', inv.etims_invoice_no, 'etims_qr_data', inv.etims_qr_data,
       'region', (select jsonb_build_object('code', r.code, 'locale', r.locale, 'currency_code', r.currency_code, 'currency_symbol', r.currency_symbol, 'tax_label', r.tax_label,
                    'etims', coalesce((r.features ->> 'etims')::boolean, false)) from public.region_profiles r where r.code = app.org_region(inv.org_id)),$e$),
  jsonb_build_array($e$'unit_price', unit_price, 'line_total', line_total)$e$,
                    $e$'unit_price', unit_price, 'line_total', line_total, 'tax_code', tax_code)$e$)));
