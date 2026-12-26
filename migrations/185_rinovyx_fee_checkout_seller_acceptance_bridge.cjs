exports.shorthands = undefined;

/**
 * Bridges a completed RINOVYX fee checkout into the existing seller order
 * acceptance and two-hour delivery-notice workflow without fabricating a
 * deposit_verified or platform_share_recognized event.
 */
exports.up = pgm => pgm.sql(`
DO $preflight$
BEGIN
  IF to_regclass('public.rinovyx_buyer_fee_checkouts') IS NULL
     OR to_regclass('public.rinovyx_buyer_fee_checkout_events') IS NULL
     OR to_regclass('public.rinovyx_deposit_ledger_events') IS NULL
     OR to_regclass('public.tenant_memberships') IS NULL
     OR to_regprocedure('public.rinovyx_create_buyer_fee_checkout(uuid,bigint,bytea,text)') IS NULL
     OR to_regprocedure('public.validate_rinovyx_deposit_ledger_event()') IS NULL
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='infinyx_rinovyx_fee_checkout_executor') THEN
    RAISE EXCEPTION 'RINOVYX seller acceptance bridge prerequisites are missing';
  END IF;
  IF to_regprocedure('public.rinovyx_record_seller_fee_checkout_acceptance(uuid)') IS NOT NULL
     OR to_regprocedure('public.rinovyx_get_fee_checkout_order_gate(uuid)') IS NOT NULL THEN
    RAISE EXCEPTION 'RINOVYX seller fee checkout acceptance function already exists';
  END IF;
  IF EXISTS (
    SELECT 1
      FROM public.rinovyx_buyer_fee_checkouts
     WHERE state IN ('created','wallet_reserved','cash_fee_declared','cash_fee_verified','wallet_captured','completed','exception')
     GROUP BY tenant_id,order_id,buyer_user_id
    HAVING count(*)>1
  ) THEN
    RAISE EXCEPTION 'Multiple active or completed fee checkouts exist for one buyer order; reconcile before seller acceptance bridge';
  END IF;
END;
$preflight$;

ALTER TABLE public.rinovyx_buyer_fee_checkout_events
  DROP CONSTRAINT rinovyx_buyer_fee_checkout_events_event_type_check,
  DROP CONSTRAINT rinovyx_buyer_fee_checkout_events_actor_type_check,
  ADD CONSTRAINT rinovyx_buyer_fee_checkout_events_event_type_check
    CHECK (event_type IN (
      'created','wallet_reserved','cash_fee_declared','cash_fee_verified',
      'wallet_captured','completed','cancelled','expired','exception',
      'seller_accepted'
    )),
  ADD CONSTRAINT rinovyx_buyer_fee_checkout_events_actor_type_check
    CHECK (actor_type IN ('buyer','finance','system','seller'));

DROP INDEX public.rinovyx_buyer_fee_checkout_one_active_order;
CREATE UNIQUE INDEX rinovyx_buyer_fee_checkout_one_active_order
  ON public.rinovyx_buyer_fee_checkouts(buyer_user_id,tenant_id,order_id)
  WHERE state IN (
    'created','wallet_reserved','cash_fee_declared','cash_fee_verified',
    'wallet_captured','completed','exception'
  );

GRANT infinyx_rinovyx_fee_checkout_executor TO CURRENT_USER WITH SET TRUE, INHERIT FALSE;
GRANT CREATE ON SCHEMA public TO infinyx_rinovyx_fee_checkout_executor;
SET LOCAL ROLE infinyx_rinovyx_fee_checkout_executor;
DO $checkout_function$
DECLARE
  definition text;
  old_fragment text := 'AND state IN (''created'',''wallet_reserved'',''cash_fee_declared'','
    || E'\n' || '                   ''cash_fee_verified'',''wallet_captured'',''exception'')';
  new_fragment text := 'AND state IN (''created'',''wallet_reserved'',''cash_fee_declared'','
    || E'\n' || '                   ''cash_fee_verified'',''wallet_captured'',''completed'',''exception'')';
BEGIN
  definition := pg_catalog.pg_get_functiondef(
    'public.rinovyx_create_buyer_fee_checkout(uuid,bigint,bytea,text)'::regprocedure
  );
  IF pg_catalog.strpos(definition,old_fragment)=0 THEN
    RAISE EXCEPTION 'Could not locate fee checkout active-state guard for completed checkout protection';
  END IF;
  definition := pg_catalog.replace(definition,old_fragment,new_fragment);
  EXECUTE definition;
END;
$checkout_function$;
RESET ROLE;

GRANT SELECT (tenant_id,internal_user_id,status,role)
  ON public.tenant_memberships TO infinyx_rinovyx_fee_checkout_executor;
GRANT SELECT (event_id,tenant_id,order_id,event_type,actor_type,actor_user_id)
  ON public.rinovyx_deposit_ledger_events TO infinyx_rinovyx_fee_checkout_executor;
GRANT SELECT (tenant_id,internal_user_id,status,role)
  ON public.tenant_memberships TO infinyx_rinovyx_fee_checkout_executor;
GRANT INSERT ON public.rinovyx_deposit_ledger_events
  TO infinyx_rinovyx_fee_checkout_executor;

CREATE FUNCTION public.rinovyx_get_fee_checkout_order_gate(
  requested_order_id uuid
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public SET row_security=off
AS $function$
DECLARE
  actor uuid;
  tenant_key text;
  checkout_row record;
BEGIN
  BEGIN
    actor:=NULLIF(current_setting('app.user_id',true),'')::uuid;
    tenant_key:=NULLIF(current_setting('app.tenant_id',true),'');
  EXCEPTION WHEN invalid_text_representation THEN
    RAISE EXCEPTION 'Authenticated seller context required' USING ERRCODE='42501';
  END;
  IF actor IS NULL OR tenant_key IS NULL OR requested_order_id IS NULL THEN
    RAISE EXCEPTION 'Authenticated seller and order are required' USING ERRCODE='42501';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.tenant_memberships membership
     WHERE membership.tenant_id=tenant_key
       AND membership.internal_user_id=actor
       AND membership.status='active'
       AND membership.role IN ('owner','admin','manager','editor')
  ) THEN
    RAISE EXCEPTION 'Seller order access denied' USING ERRCODE='42501';
  END IF;
  SELECT checkout_id,state,completed_at
    INTO checkout_row
    FROM public.rinovyx_buyer_fee_checkouts
   WHERE tenant_id=tenant_key AND order_id=requested_order_id
     AND state IN ('created','wallet_reserved','cash_fee_declared',
                   'cash_fee_verified','wallet_captured','completed','exception')
   ORDER BY created_at DESC,checkout_id DESC
   LIMIT 1
   FOR SHARE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('kind','none');
  END IF;
  IF checkout_row.state='completed' AND checkout_row.completed_at IS NOT NULL THEN
    RETURN jsonb_build_object('kind','completed','checkoutId',checkout_row.checkout_id);
  END IF;
  RETURN jsonb_build_object('kind','active','state',checkout_row.state);
END;
$function$;
ALTER FUNCTION public.rinovyx_get_fee_checkout_order_gate(uuid)
  OWNER TO infinyx_rinovyx_fee_checkout_executor;
SET LOCAL ROLE infinyx_rinovyx_fee_checkout_executor;
REVOKE ALL ON FUNCTION public.rinovyx_get_fee_checkout_order_gate(uuid)
  FROM PUBLIC,infinyx_rinovyx_wallet_executor;
GRANT EXECUTE ON FUNCTION public.rinovyx_get_fee_checkout_order_gate(uuid)
  TO infinyx_app;
RESET ROLE;

CREATE FUNCTION public.rinovyx_record_seller_fee_checkout_acceptance(
  requested_order_id uuid
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public SET row_security=off
AS $function$
DECLARE
  actor uuid;
  tenant_key text;
  order_row record;
  checkout_row record;
  existing_event record;
  now_at timestamptz:=clock_timestamp();
BEGIN
  BEGIN
    actor:=NULLIF(current_setting('app.user_id',true),'')::uuid;
    tenant_key:=NULLIF(current_setting('app.tenant_id',true),'');
  EXCEPTION WHEN invalid_text_representation THEN
    RAISE EXCEPTION 'Authenticated seller context required' USING ERRCODE='42501';
  END;
  IF actor IS NULL OR tenant_key IS NULL OR requested_order_id IS NULL THEN
    RAISE EXCEPTION 'Authenticated seller and order are required' USING ERRCODE='42501';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(tenant_key||':'||requested_order_id::text,0)
  );
  SELECT status,cancelled_at,order_origin
    INTO order_row
    FROM public.orders
   WHERE tenant_id=tenant_key AND order_id=requested_order_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('kind','not_found');
  END IF;
  IF order_row.order_origin IS DISTINCT FROM 'storefront'
     OR order_row.status NOT IN ('draft','confirmed')
     OR order_row.cancelled_at IS NOT NULL THEN
    RETURN jsonb_build_object('kind','order_not_eligible');
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.tenant_memberships membership
     WHERE membership.tenant_id=tenant_key
       AND membership.internal_user_id=actor
       AND membership.status='active'
       AND membership.role IN ('owner','admin','manager','editor')
  ) THEN
    RAISE EXCEPTION 'Seller order acceptance permission denied' USING ERRCODE='42501';
  END IF;

  SELECT checkout_id,buyer_user_id,state,completed_at
    INTO checkout_row
    FROM public.rinovyx_buyer_fee_checkouts
   WHERE tenant_id=tenant_key AND order_id=requested_order_id
     AND state='completed' AND completed_at IS NOT NULL
   ORDER BY completed_at DESC,checkout_id DESC
   LIMIT 1
   FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('kind','fee_checkout_not_completed');
  END IF;
  IF checkout_row.buyer_user_id=actor THEN
    RAISE EXCEPTION 'Buyer cannot accept their own seller order' USING ERRCODE='42501';
  END IF;

  SELECT event_id,actor_user_id
    INTO existing_event
    FROM public.rinovyx_deposit_ledger_events
   WHERE tenant_id=tenant_key AND order_id=requested_order_id
     AND event_type='seller_accepted';
  IF FOUND THEN
    IF existing_event.actor_user_id=actor THEN
      RETURN jsonb_build_object('kind','already_accepted','checkoutId',checkout_row.checkout_id);
    END IF;
    RAISE EXCEPTION 'Seller acceptance already exists for this order' USING ERRCODE='23505';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.rinovyx_deposit_ledger_events
     WHERE tenant_id=tenant_key AND order_id=requested_order_id
       AND event_type='seller_rejected'
  ) THEN
    RETURN jsonb_build_object('kind','seller_rejected');
  END IF;
  IF order_row.status='confirmed' THEN
    RETURN jsonb_build_object('kind','acceptance_missing_for_confirmed_order');
  END IF;

  now_at:=clock_timestamp();
  INSERT INTO public.rinovyx_buyer_fee_checkout_events(
    checkout_id,tenant_id,order_id,buyer_user_id,event_type,previous_state,next_state,
    idempotency_key,actor_type,actor_user_id,source_reference,occurred_at
  ) VALUES (
    checkout_row.checkout_id,tenant_key,requested_order_id,checkout_row.buyer_user_id,
    'seller_accepted','completed','completed',
    'fee-checkout-seller-accepted:'||checkout_row.checkout_id::text,
    'seller',actor,checkout_row.checkout_id::text,now_at
  );
  INSERT INTO public.rinovyx_deposit_ledger_events(
    event_id,tenant_id,order_id,event_type,idempotency_key,
    actor_type,actor_user_id,occurred_at
  ) VALUES (
    gen_random_uuid(),tenant_key,requested_order_id,'seller_accepted',
    'fee-checkout-seller-accepted:'||checkout_row.checkout_id::text,
    'seller',actor,now_at
  );
  RETURN jsonb_build_object('kind','accepted','checkoutId',checkout_row.checkout_id);
END;
$function$;

ALTER FUNCTION public.rinovyx_record_seller_fee_checkout_acceptance(uuid)
  OWNER TO infinyx_rinovyx_fee_checkout_executor;
SET LOCAL ROLE infinyx_rinovyx_fee_checkout_executor;
REVOKE ALL ON FUNCTION public.rinovyx_record_seller_fee_checkout_acceptance(uuid)
  FROM PUBLIC,infinyx_rinovyx_wallet_executor;
GRANT EXECUTE ON FUNCTION public.rinovyx_record_seller_fee_checkout_acceptance(uuid)
  TO infinyx_app;
RESET ROLE;

DO $seller_confirmation_guard$
DECLARE
  definition text;
  old_guard text := E'AND (\n           EXISTS (';
  new_guard text := 'AND NOT EXISTS (SELECT 1 FROM public.rinovyx_buyer_fee_checkouts checkout WHERE checkout.tenant_id = NEW.tenant_id AND checkout.order_id = NEW.order_id AND checkout.state = ''completed'' AND checkout.completed_at IS NOT NULL)'
    || E'\n         AND (\n           EXISTS (';
BEGIN
  definition := pg_catalog.pg_get_functiondef(
    'public.require_verified_deposit_before_storefront_confirmation()'::regprocedure
  );
  IF pg_catalog.strpos(definition,old_guard)=0 THEN
    RAISE EXCEPTION 'Could not locate legacy seller confirmation deposit guard';
  END IF;
  definition := pg_catalog.replace(definition,old_guard,new_guard);
  EXECUTE definition;
END;
$seller_confirmation_guard$;

SET LOCAL ROLE infinyx_rinovyx_fee_checkout_executor;
CREATE FUNCTION public.require_fee_checkout_seller_acceptance_before_confirmation()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public SET row_security=off
AS $function$
BEGIN
  IF NEW.status='confirmed' AND OLD.status IS DISTINCT FROM NEW.status
     AND EXISTS (
       SELECT 1 FROM public.rinovyx_buyer_fee_checkouts checkout
        WHERE checkout.tenant_id=NEW.tenant_id AND checkout.order_id=NEW.order_id
          AND checkout.state='completed' AND checkout.completed_at IS NOT NULL
     )
     AND NOT EXISTS (
       SELECT 1
         FROM public.rinovyx_buyer_fee_checkouts checkout
         JOIN public.rinovyx_buyer_fee_checkout_events checkout_event
           ON checkout_event.checkout_id=checkout.checkout_id
        WHERE checkout.tenant_id=NEW.tenant_id AND checkout.order_id=NEW.order_id
          AND checkout.state='completed' AND checkout.completed_at IS NOT NULL
          AND checkout_event.event_type='seller_accepted'
          AND checkout_event.next_state='completed'
          AND checkout_event.actor_type='seller'
          AND checkout_event.actor_user_id IS NOT NULL
          AND EXISTS (
            SELECT 1 FROM public.rinovyx_deposit_ledger_events ledger_event
             WHERE ledger_event.tenant_id=checkout.tenant_id
               AND ledger_event.order_id=checkout.order_id
               AND ledger_event.event_type='seller_accepted'
               AND ledger_event.actor_type='seller'
               AND ledger_event.actor_user_id=checkout_event.actor_user_id
          )
     ) THEN
    RAISE EXCEPTION 'Completed RINOVYX fee checkout requires an audited seller acceptance before order confirmation'
      USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.require_fee_checkout_seller_acceptance_before_confirmation()
  FROM PUBLIC,infinyx_app;
GRANT EXECUTE ON FUNCTION public.require_fee_checkout_seller_acceptance_before_confirmation() TO SESSION_USER;
RESET ROLE;
CREATE TRIGGER rinovyx_require_fee_checkout_seller_acceptance_before_confirmation
  BEFORE UPDATE OF status ON public.orders
  FOR EACH ROW
  EXECUTE FUNCTION public.require_fee_checkout_seller_acceptance_before_confirmation();
SET LOCAL ROLE infinyx_rinovyx_fee_checkout_executor;
REVOKE EXECUTE ON FUNCTION public.require_fee_checkout_seller_acceptance_before_confirmation() FROM SESSION_USER;
RESET ROLE;

DO $validator$
DECLARE
  definition text;
  branch_position integer;
  branch_text text;
  guard_position integer;
  old_guard text := 'IF NOT FOUND OR EXISTS (';
  new_guard text := 'IF (NOT FOUND AND NOT EXISTS (SELECT 1 FROM public.rinovyx_buyer_fee_checkouts checkout WHERE checkout.tenant_id=NEW.tenant_id AND checkout.order_id=NEW.order_id AND checkout.state=''completed'' AND checkout.completed_at IS NOT NULL)) OR EXISTS (';
BEGIN
  definition := pg_catalog.pg_get_functiondef(
    'public.validate_rinovyx_deposit_ledger_event()'::regprocedure
  );
  branch_position := pg_catalog.strpos(definition,'ELSIF NEW.event_type = ''seller_accepted'' THEN');
  IF branch_position=0 THEN
    RAISE EXCEPTION 'Could not locate seller acceptance validation branch';
  END IF;
  branch_text := pg_catalog.substr(definition,branch_position);
  guard_position := pg_catalog.strpos(branch_text,old_guard);
  IF guard_position=0 THEN
    RAISE EXCEPTION 'Could not locate seller acceptance deposit verification guard';
  END IF;
  branch_text := pg_catalog.substr(branch_text,1,guard_position-1)
    || new_guard
    || pg_catalog.substr(branch_text,guard_position+pg_catalog.length(old_guard));
  definition := pg_catalog.substr(definition,1,branch_position-1)||branch_text;
  EXECUTE definition;
END;
$validator$;

SET LOCAL ROLE infinyx_rinovyx_fee_checkout_executor;
COMMENT ON FUNCTION public.rinovyx_record_seller_fee_checkout_acceptance(uuid) IS
  'Records only the seller operational acceptance after an immutable completed buyer fee checkout. It creates no deposit_verified or platform_share_recognized event and performs no seller settlement.';
RESET ROLE;
  REVOKE CREATE ON SCHEMA public FROM infinyx_rinovyx_fee_checkout_executor;
  REVOKE SET OPTION FOR infinyx_rinovyx_fee_checkout_executor FROM CURRENT_USER;
`);

exports.down = () => {
  throw new Error('Migration 185 is forward-only to preserve seller acceptance and fee checkout lifecycle evidence.');
};
