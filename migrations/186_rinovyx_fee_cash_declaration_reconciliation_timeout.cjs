exports.shorthands = undefined;

/**
 * Flags unresolved buyer cash-remainder declarations for finance reconciliation.
 * After 24 hours a pending declaration moves to exception, but its wallet
 * reservation remains held and the declaration stays in the finance queue.
 * No cash is collected, refunded, or released by this worker.
 */
exports.up = pgm => pgm.sql(`
DO $preflight$
BEGIN
  IF to_regclass('public.rinovyx_buyer_fee_checkouts') IS NULL
     OR to_regclass('public.rinovyx_buyer_fee_checkout_events') IS NULL
     OR to_regclass('public.rinovyx_buyer_fee_cash_declarations') IS NULL
     OR to_regprocedure('public.platform_review_buyer_fee_cash_declaration(uuid,text,text)') IS NULL
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='infinyx_rinovyx_fee_checkout_executor')
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='rinovyx_financial_worker') THEN
    RAISE EXCEPTION 'RINOVYX cash declaration reconciliation prerequisites are missing';
  END IF;
  IF to_regprocedure('public.rinovyx_flag_stale_buyer_fee_cash_checkouts(integer)') IS NOT NULL THEN
    RAISE EXCEPTION 'RINOVYX stale cash declaration reconciliation function already exists';
  END IF;
END;
$preflight$;

GRANT infinyx_rinovyx_fee_checkout_executor TO CURRENT_USER WITH SET TRUE, INHERIT FALSE;
GRANT CREATE ON SCHEMA public TO infinyx_rinovyx_fee_checkout_executor;
SET LOCAL ROLE infinyx_rinovyx_fee_checkout_executor;
DO $review_function$
DECLARE
  definition text;
  old_guard text := 'IF declaration_row.status<>''pending'' OR checkout_row.state<>''cash_fee_declared'' THEN';
  new_guard text := 'IF declaration_row.status<>''pending'' OR checkout_row.state NOT IN (''cash_fee_declared'',''exception'') THEN';
  old_event_state text := E'    ''cash_fee_declared'',next_checkout_state,';
  new_event_state text := E'    checkout_row.state,next_checkout_state,';
BEGIN
  definition := pg_catalog.pg_get_functiondef(
    'public.platform_review_buyer_fee_cash_declaration(uuid,text,text)'::regprocedure
  );
  IF pg_catalog.strpos(definition,old_guard)=0
     OR pg_catalog.strpos(definition,old_event_state)=0 THEN
    RAISE EXCEPTION 'Could not locate finance review state guard for stale cash declaration recovery';
  END IF;
  definition := pg_catalog.replace(definition,old_guard,new_guard);
  definition := pg_catalog.replace(definition,old_event_state,new_event_state);
  EXECUTE definition;
END;
$review_function$;
RESET ROLE;

CREATE FUNCTION public.rinovyx_flag_stale_buyer_fee_cash_checkouts(
  requested_limit integer DEFAULT 100
) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public SET row_security=off
AS $function$
DECLARE
  candidate record;
  order_row record;
  checkout_row record;
  now_at timestamptz:=clock_timestamp();
  processed_count integer:=0;
BEGIN
  IF requested_limit IS NULL OR requested_limit NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION 'Invalid stale fee cash reconciliation batch size' USING ERRCODE='22023';
  END IF;

  FOR candidate IN
    SELECT declaration.checkout_id,declaration.declaration_id,
           declaration.tenant_id,declaration.order_id,declaration.declared_at
      FROM public.rinovyx_buyer_fee_cash_declarations declaration
      JOIN public.rinovyx_buyer_fee_checkouts checkout
        ON checkout.checkout_id=declaration.checkout_id
     WHERE declaration.status='pending'
       AND declaration.declared_at<=now_at-interval '24 hours'
       AND checkout.state='cash_fee_declared'
     ORDER BY declaration.declared_at,declaration.declaration_id
     LIMIT requested_limit
  LOOP
    -- Match the shared order -> checkout lock order used by capture,
    -- cancellation, and finance review.
    SELECT order_id INTO order_row
      FROM public.orders
     WHERE tenant_id=candidate.tenant_id AND order_id=candidate.order_id
     FOR UPDATE;
    IF NOT FOUND THEN
      CONTINUE;
    END IF;

    SELECT checkout_id,state,buyer_user_id,tenant_id,order_id
      INTO checkout_row
      FROM public.rinovyx_buyer_fee_checkouts
     WHERE checkout_id=candidate.checkout_id
     FOR UPDATE;
    IF NOT FOUND OR checkout_row.state<>'cash_fee_declared'
       OR NOT EXISTS (
         SELECT 1 FROM public.rinovyx_buyer_fee_cash_declarations declaration
          WHERE declaration.declaration_id=candidate.declaration_id
            AND declaration.checkout_id=checkout_row.checkout_id
            AND declaration.status='pending'
            AND declaration.declared_at<=now_at-interval '24 hours'
       ) THEN
      CONTINUE;
    END IF;

    UPDATE public.rinovyx_buyer_fee_checkouts
       SET state='exception',updated_at=now_at
     WHERE checkout_id=checkout_row.checkout_id AND state='cash_fee_declared';

    INSERT INTO public.rinovyx_buyer_fee_checkout_events(
      checkout_id,tenant_id,order_id,buyer_user_id,event_type,previous_state,next_state,
      idempotency_key,actor_type,source_reference,occurred_at
    ) VALUES (
      checkout_row.checkout_id,checkout_row.tenant_id,checkout_row.order_id,
      checkout_row.buyer_user_id,'exception','cash_fee_declared','exception',
      'fee-cash-timeout:'||checkout_row.checkout_id::text,
      'system',candidate.declaration_id::text,now_at
    );
    processed_count:=processed_count+1;
  END LOOP;
  RETURN processed_count;
END;
$function$;

ALTER FUNCTION public.rinovyx_flag_stale_buyer_fee_cash_checkouts(integer)
  OWNER TO infinyx_rinovyx_fee_checkout_executor;
SET LOCAL ROLE infinyx_rinovyx_fee_checkout_executor;
REVOKE ALL ON FUNCTION public.rinovyx_flag_stale_buyer_fee_cash_checkouts(integer)
  FROM PUBLIC,infinyx_app,infinyx_rinovyx_wallet_executor;
GRANT EXECUTE ON FUNCTION public.rinovyx_flag_stale_buyer_fee_cash_checkouts(integer)
  TO rinovyx_financial_worker;

COMMENT ON FUNCTION public.rinovyx_flag_stale_buyer_fee_cash_checkouts(integer) IS
  'After 24 hours, flags a pending buyer fee cash declaration for finance reconciliation. It retains any wallet reservation and never auto-verifies, rejects, refunds, or releases cash/credit.';
COMMENT ON FUNCTION public.platform_review_buyer_fee_cash_declaration(uuid,text,text) IS
  'Platform finance review command. A stale exception remains reviewable; verify or reject records the actual previous checkout state and does not auto-release held credit.';
  RESET ROLE;
REVOKE CREATE ON SCHEMA public FROM infinyx_rinovyx_fee_checkout_executor;
  REVOKE SET OPTION FOR infinyx_rinovyx_fee_checkout_executor FROM CURRENT_USER;
`);

exports.down = () => {
  throw new Error('Migration 186 is forward-only to preserve cash declaration reconciliation evidence.');
};
