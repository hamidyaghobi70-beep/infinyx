exports.shorthands = undefined;

/**
 * Read-only, token-scoped review eligibility for the buyer's recoverable order
 * status page. This mirrors the authoritative submit function's eligibility
 * predicates so the UI can safely restore the review form after a page reload.
 */
exports.up = pgm => pgm.sql(`
  DO $preflight$
  BEGIN
    IF to_regprocedure('public.rinovyx_get_public_order_review_eligibility(bytea)') IS NOT NULL THEN
      RAISE EXCEPTION 'RINOVYX public review eligibility function already exists';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_roles
       WHERE rolname = 'infinyx_rinovyx_review_executor'
         AND rolcanlogin = false
         AND rolbypassrls = true
    ) THEN
      RAISE EXCEPTION 'RINOVYX isolated review executor role is missing or unsafe';
    END IF;
  END;
  $preflight$;

  CREATE FUNCTION public.rinovyx_get_public_order_review_eligibility(
    requested_token_hash bytea
  ) RETURNS boolean
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE eligible boolean := false;
  BEGIN
    IF requested_token_hash IS NULL OR octet_length(requested_token_hash) <> 32 THEN
      RETURN false;
    END IF;

    SELECT EXISTS (
      SELECT 1
        FROM public.rinovyx_public_order_receipt_confirmations confirmation
        JOIN public.orders orders
          ON orders.tenant_id = confirmation.tenant_id
         AND orders.order_id = confirmation.order_id
        JOIN public.rinovyx_delivery_confirmation_workflows workflow
          ON workflow.tenant_id = confirmation.tenant_id
         AND workflow.order_id = confirmation.order_id
       WHERE confirmation.token_hash = requested_token_hash
         AND confirmation.expires_at > clock_timestamp()
         AND confirmation.confirmed_at IS NOT NULL
         AND orders.order_origin = 'storefront'
         AND orders.status IN ('confirmed','fulfilled')
         AND orders.buyer_received_at IS NOT NULL
         AND workflow.state = 'buyer_confirmed'
         AND NOT EXISTS (
           SELECT 1
             FROM public.rinovyx_order_reviews review
            WHERE review.tenant_id = confirmation.tenant_id
              AND review.order_id = confirmation.order_id
         )
         AND NOT EXISTS (
           SELECT 1
             FROM public.rinovyx_public_order_cases cases
            WHERE cases.tenant_id = confirmation.tenant_id
              AND cases.order_id = confirmation.order_id
              AND cases.state IN ('open','responded')
         )
         AND NOT EXISTS (
           SELECT 1
             FROM public.rinovyx_deposit_ledger_events initiated
            WHERE initiated.tenant_id = confirmation.tenant_id
              AND initiated.order_id = confirmation.order_id
              AND initiated.event_type = 'refund_initiated'
              AND NOT EXISTS (
                SELECT 1
                  FROM public.rinovyx_deposit_ledger_events completed
                 WHERE completed.tenant_id = initiated.tenant_id
                   AND completed.order_id = initiated.order_id
                   AND completed.event_type = 'refund_completed'
                   AND completed.refund_reference = initiated.refund_reference
              )
         )
    ) INTO eligible;

    RETURN COALESCE(eligible, false);
  END;
  $function$;

  -- PostgreSQL requires CREATE on the containing schema when transferring ownership.
  GRANT CREATE ON SCHEMA public TO infinyx_rinovyx_review_executor;
  GRANT infinyx_rinovyx_review_executor TO CURRENT_USER WITH SET TRUE, INHERIT FALSE;
  ALTER FUNCTION public.rinovyx_get_public_order_review_eligibility(bytea)
    OWNER TO infinyx_rinovyx_review_executor;
  SET LOCAL ROLE infinyx_rinovyx_review_executor;
  REVOKE ALL ON FUNCTION public.rinovyx_get_public_order_review_eligibility(bytea) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.rinovyx_get_public_order_review_eligibility(bytea)
    TO infinyx_app;

  COMMENT ON FUNCTION public.rinovyx_get_public_order_review_eligibility(bytea) IS
    'Read-only token-scoped UI eligibility matching the authoritative order-review submission predicates; buyer_confirmed only, never auto_confirmed.';
  RESET ROLE;
  REVOKE CREATE ON SCHEMA public FROM infinyx_rinovyx_review_executor;
  REVOKE SET OPTION FOR infinyx_rinovyx_review_executor FROM CURRENT_USER;
`);

exports.down = () => {
  throw new Error('Migration 171 is forward-only to preserve the review eligibility security boundary.');
};
