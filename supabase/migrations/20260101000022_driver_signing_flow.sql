-- 0022  Make the driver's paperwork impossible to get stuck on.
--
--  1. The dispatch note AND the cargo manifest are issued automatically the moment the driver ACCEPTS a run (dispatch no longer has
--     to remember to click "Issue dispatch note" / create a manifest by hand; the button still works for runs where it has not happened yet).
--  2. The cargo manifest is signed by the driver. Signing it also records the cargo acknowledgement, so one signature does both.
--  3. A driver can ask for their own dispatch note (ensure_dispatch_note) — used by the app for runs accepted before this change.
--
-- Rollback (manual): drop trigger documents_manifest_needs_signature on public.documents; drop function app.manifest_needs_signature();
--   drop function public.ensure_dispatch_note(uuid); drop function app.issue_dispatch_note(uuid);
--   re-apply the previous bodies of public.create_dispatch_note, public.respond_assignment (0020) and public.driver_sign_document (0021).
--   update public.documents set requires_driver_signature = false where doc_type = 'cargo_manifest';

-- ---- 1. issuing a dispatch note, without the dispatcher-only check ----------------------------------------------------------
create function app.issue_dispatch_note(p_assignment uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare a public.assignments%rowtype; v_doc uuid; v_trip uuid;
begin
  select * into a from public.assignments where id = p_assignment;
  if not found or a.status not in ('planned', 'confirmed') then raise exception 'Assignment is not open for dispatch' using errcode = '55000'; end if;
  select id into v_trip from public.trips where assignment_id = p_assignment;
  -- The cargo manifest travels with the dispatch note (unless dispatch already made one by hand).
  if not exists (select 1 from public.documents where assignment_id = p_assignment and doc_type = 'cargo_manifest' and status <> 'void') then
    perform app.create_doc('cargo_manifest', 'MAN', 'Cargo manifest', app.build_assignment_content(p_assignment, 'cargo_manifest'), 'issued',
                           null, p_assignment, v_trip, a.driver_id, null, null, true, false);
  end if;
  select document_id into v_doc from public.dispatch_notes where assignment_id = p_assignment;
  if found then return v_doc; end if;
  v_doc := app.create_doc('dispatch_note', 'DSP', 'Dispatch note', app.build_assignment_content(p_assignment, 'dispatch_note'), 'issued',
                          null, p_assignment, v_trip, a.driver_id, null, null, true, false);
  insert into public.dispatch_notes (document_id, assignment_id) values (v_doc, p_assignment);
  perform app.notify_user(app.driver_user(a.driver_id), 'document_awaiting_signature', 'Dispatch note awaiting your signature',
    'Review the dispatch note and sign it to confirm you accept the load.', '/driver/documents', 'info', jsonb_build_object('document_id', v_doc));
  return v_doc;
end $$;
revoke execute on function app.issue_dispatch_note(uuid) from public, anon, authenticated;

create or replace function public.create_dispatch_note(p_assignment uuid) returns uuid
language plpgsql security definer set search_path = public as $$
begin
  /* org-guard */ perform app.require_row('assignments', p_assignment, 'dispatch');
  if not app.can_dispatch() then raise exception 'Not authorised' using errcode = '42501'; end if;
  if exists (select 1 from public.dispatch_notes where assignment_id = p_assignment) then
    raise exception 'A dispatch note already exists for this assignment; revise it instead' using errcode = '23505';
  end if;
  return app.issue_dispatch_note(p_assignment);
end $$;

-- A driver asks for the dispatch note of a run they have accepted (idempotent).
create function public.ensure_dispatch_note(p_assignment uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_driver uuid := app.current_driver_id(); a public.assignments%rowtype;
begin
  /* org-guard */ perform app.use_org(app.my_driver_org());
  select * into a from public.assignments where id = p_assignment;
  if v_driver is null or not found or a.driver_id <> v_driver then raise exception 'Assignment not found' using errcode = '42501'; end if;
  if a.driver_response <> 'accepted' then raise exception 'Accept the run first' using errcode = '55000'; end if;
  return app.issue_dispatch_note(p_assignment);
end $$;
revoke execute on function public.ensure_dispatch_note(uuid) from public, anon;
grant execute on function public.ensure_dispatch_note(uuid) to authenticated, service_role;

-- Accepting a run now also issues its dispatch note.
select app._patch_function('public.respond_assignment(uuid,boolean,text)', jsonb_build_array(
  jsonb_build_array($e$  perform app.audit_event(case when p_accept$e$,
                    $e$  if p_accept then perform app.issue_dispatch_note(p_assignment); end if;
  perform app.audit_event(case when p_accept$e$),
  jsonb_build_array($e$' accepted the run. You can now issue the dispatch note.'$e$,
                    $e$' accepted the run. Their dispatch note has been issued for signing.'$e$)));

-- ---- 2. the cargo manifest is signed by the driver ---------------------------------------------------------------------------
create function app.manifest_needs_signature() returns trigger language plpgsql as $$
begin
  if new.doc_type = 'cargo_manifest' then new.requires_driver_signature := true; end if;
  return new;
end $$;
create trigger documents_manifest_needs_signature before insert on public.documents
  for each row execute function app.manifest_needs_signature();
update public.documents set requires_driver_signature = true where doc_type = 'cargo_manifest' and status = 'issued' and not requires_driver_signature;

select app._patch_function('public.driver_sign_document(uuid,text,text,double precision,double precision,uuid)', jsonb_build_array(
  jsonb_build_array($e$  update public.documents set status = 'submitted' where id = doc.id;$e$,
                    $e$  -- A signed cargo manifest needs no review (status "signed") and also records the driver's cargo acknowledgement.
  update public.documents set status = case when doc.doc_type = 'cargo_manifest' then 'signed' else 'submitted' end where id = doc.id;
  if doc.doc_type = 'cargo_manifest' and doc.assignment_id is not null
     and not exists (select 1 from public.cargo_acknowledgements ca where ca.assignment_id = doc.assignment_id and ca.snapshot_hash = app.cargo_hash(doc.assignment_id)) then
    insert into public.cargo_acknowledgements (assignment_id, driver_id, snapshot_hash, notes)
    values (doc.assignment_id, v_driver, app.cargo_hash(doc.assignment_id), 'Signed the cargo manifest');
  end if;$e$),
  jsonb_build_array($e$doc.reference || ' signed and submitted for review'$e$,
                    $e$doc.reference || case when doc.doc_type = 'cargo_manifest' then ' signed by the driver' else ' signed and submitted for review' end$e$)));
