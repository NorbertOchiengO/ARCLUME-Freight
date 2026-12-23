-- 0021  The recipient must inspect the shipment before signing for it.
--
-- submit_delivery now requires, for every delivery that is not "failed", a recipient_checks object:
--   { "inspected": true,            -- the recipient looked over the shipment, packages and seals
--     "condition_checked": true,    -- the recipient confirmed the condition shown (cargo_condition)
--     "goods_match": true|false,    -- the goods are the ones that were ordered / listed
--     "items": [ {"id": "<cargo item id>", "ok": true|false}, … ] }
-- If goods_match is false the driver must explain in remarks. The checks are stored on the delivery note, copied into the
-- immutable document version (content.delivery.recipient_checks) and therefore printed on the PDF next to the signature.
--
-- Rollback (manual): re-apply the previous body of public.submit_delivery from 0013, then
--   alter table public.delivery_notes drop column recipient_checks;

alter table public.delivery_notes add column recipient_checks jsonb;

select app._patch_function('public.submit_delivery(jsonb)', jsonb_build_array(
  jsonb_build_array($e$  v_verified text;$e$,
                    $e$  v_verified text;
  v_checks jsonb := p -> 'recipient_checks';$e$),
  jsonb_build_array($e$    -- Recipient acknowledgement: signature, or the one-time delivery code held by the customer$e$,
                    $e$    -- Recipient inspection comes first: they check the goods, their condition and whether they match the order.
    if v_checks is null or jsonb_typeof(v_checks) <> 'object' then
      raise exception 'The recipient must inspect the shipment before signing' using errcode = '23514';
    end if;
    if coalesce(v_checks ->> 'inspected', '') <> 'true' then
      raise exception 'The recipient must confirm they have inspected the shipment' using errcode = '23514';
    end if;
    if coalesce(v_checks ->> 'condition_checked', '') <> 'true' then
      raise exception 'The recipient must confirm the condition of the goods' using errcode = '23514';
    end if;
    if coalesce(v_checks ->> 'goods_match', '') not in ('true', 'false') then
      raise exception 'Confirm whether the goods match what was ordered' using errcode = '23514';
    end if;
    if v_checks ->> 'goods_match' = 'false' and nullif(btrim(coalesce(p ->> 'remarks', '')), '') is null then
      raise exception 'Describe in the remarks what does not match the order' using errcode = '23514';
    end if;
    if v_checks ? 'items' and jsonb_typeof(v_checks -> 'items') <> 'array' then
      raise exception 'Invalid item checks' using errcode = '22023';
    end if;
    v_checks := jsonb_build_object('inspected', true, 'condition_checked', true, 'goods_match', (v_checks ->> 'goods_match')::boolean,
                                   'items', coalesce(v_checks -> 'items', '[]'::jsonb), 'checked_at', now());
    -- Recipient acknowledgement: signature, or the one-time delivery code held by the customer$e$),
  jsonb_build_array($e$evidence_paths = v_evidence, recipient_signature_path = v_sigpath,$e$,
                    $e$evidence_paths = v_evidence, recipient_checks = v_checks, recipient_signature_path = v_sigpath,$e$),
  jsonb_build_array($e$'recipient_verified_by', v_verified,$e$,
                    $e$'recipient_checks', v_checks, 'recipient_verified_by', v_verified,$e$)));
