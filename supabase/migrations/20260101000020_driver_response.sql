-- 0020  Driver accepts or declines a run (Phase 2 follow-up, requested after testing).
--
-- Flow:  dispatcher plans the run  ->  driver ACCEPTS or DECLINES  ->  (accepted) dispatcher issues the dispatch note
--        ->  driver signs it  ->  dispatch approves  ->  driver starts the journey.
-- A declined run stays "planned" so nothing is lost: dispatch sees the reason, then reassigns the driver (which resets the
-- response to pending) or cancels the run. Nothing is cancelled automatically.
--
-- Rollback (manual, run only if nothing depends on it):
--   drop trigger assignments_reset_driver_response on public.assignments;
--   drop function app.reset_driver_response(); drop function public.respond_assignment(uuid, boolean, text);
--   alter table public.assignments drop column driver_response, drop column driver_responded_at, drop column driver_decline_reason;
--   -- and re-apply the previous bodies of public.driver_sign_document, public.driver_bundle and app.dispatch_checks from 0013/0018.

alter table public.assignments
  add column driver_response text not null default 'pending' check (driver_response in ('pending', 'accepted', 'declined')),
  add column driver_responded_at timestamptz,
  add column driver_decline_reason text;

-- Runs that already got past planning, or whose dispatch note the driver already signed, were accepted in practice.
update public.assignments a set driver_response = 'accepted', driver_responded_at = coalesce(a.updated_at, now())
 where a.status in ('confirmed', 'active', 'completed')
    or exists (select 1 from public.dispatch_notes dn where dn.assignment_id = a.id and dn.driver_signed_at is not null);

-- A different driver means a fresh question.
create function app.reset_driver_response() returns trigger language plpgsql as $$
begin
  if new.driver_id is distinct from old.driver_id then
    new.driver_response := 'pending'; new.driver_responded_at := null; new.driver_decline_reason := null;
  end if;
  return new;
end $$;
create trigger assignments_reset_driver_response before update of driver_id on public.assignments
  for each row execute function app.reset_driver_response();

create function public.respond_assignment(p_assignment uuid, p_accept boolean, p_reason text default null) returns void
language plpgsql security definer set search_path = public as $$
declare v_driver uuid := app.current_driver_id(); a public.assignments%rowtype;
begin
  /* org-guard */ perform app.use_org(app.my_driver_org());
  if v_driver is null then raise exception 'Only drivers can respond to a run' using errcode = '42501'; end if;
  if p_accept is null then raise exception 'Accept or decline' using errcode = '22023'; end if;
  select * into a from public.assignments where id = p_assignment for update;
  if not found or a.driver_id <> v_driver then raise exception 'Assignment not found' using errcode = '42501'; end if;
  if a.status not in ('planned', 'confirmed') then raise exception 'This run has already started or finished' using errcode = '55000'; end if;
  if exists (select 1 from public.dispatch_notes where assignment_id = p_assignment and confirmed_at is not null) then
    raise exception 'Dispatch has already confirmed this run — contact dispatch to change it' using errcode = '55000';
  end if;
  if not p_accept and (p_reason is null or length(btrim(p_reason)) < 3) then
    raise exception 'Tell dispatch why you are declining' using errcode = '23514';
  end if;
  update public.assignments
     set driver_response = case when p_accept then 'accepted' else 'declined' end, driver_responded_at = now(),
         driver_decline_reason = case when p_accept then null else btrim(p_reason) end
   where id = p_assignment;
  perform app.audit_event(case when p_accept then 'driver_accept_run' else 'driver_decline_run' end, 'assignments', p_assignment::text, null,
                          case when p_accept then null else btrim(p_reason) end);
  perform app.notify_roles(array['super_admin', 'operations_manager', 'dispatcher']::public.app_role[],
    case when p_accept then 'run_accepted' else 'run_declined' end,
    case when p_accept then a.reference || ' accepted by driver' else a.reference || ' declined by driver' end,
    app.driver_name(v_driver) || case when p_accept then ' accepted the run. You can now issue the dispatch note.' else ' declined: ' || left(btrim(p_reason), 200) end,
    '/admin/dispatch', case when p_accept then 'info' else 'warning' end, jsonb_build_object('assignment_id', p_assignment));
end $$;

-- The driver cannot sign the dispatch note until the run is accepted.
select app._patch_function('public.driver_sign_document(uuid,text,text,double precision,double precision,uuid)', jsonb_build_array(jsonb_build_array(
  $e$if doc.doc_type = 'delivery_note' then$e$,
  $e$if doc.doc_type = 'dispatch_note' and not exists (select 1 from public.assignments x where x.id = doc.assignment_id and x.driver_response = 'accepted') then
    raise exception 'Accept the run before signing the dispatch note' using errcode = '55000';
  end if;
  if doc.doc_type = 'delivery_note' then$e$)));

-- The driver app needs to know the response.
select app._patch_function('public.driver_bundle()', jsonb_build_array(jsonb_build_array(
  $e$'instructions', a.delivery_instructions,$e$,
  $e$'instructions', a.delivery_instructions, 'driver_response', a.driver_response, 'driver_decline_reason', a.driver_decline_reason,$e$)));

-- Dispatch sees it in the pre-dispatch checks.
select app._patch_function('app.dispatch_checks(uuid)', jsonb_build_array(jsonb_build_array(
  $e$return v_out;$e$,
  $e$v_out := v_out || jsonb_build_array(jsonb_build_object('code', 'driver_accepted',
    'ok', a.driver_response = 'accepted', 'message', 'Driver has accepted the run'));
  return v_out;$e$)));

revoke execute on function public.respond_assignment(uuid, boolean, text) from public, anon;
grant execute on function public.respond_assignment(uuid, boolean, text) to authenticated, service_role;
