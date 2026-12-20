/**
 * Close the NULL three-valued-logic gap in the delivery financial-release guard.
 *
 * A missing workflow row yields NULL state/deadline values. The previous
 * "NOT (auto_confirmed AND deadline elapsed)" predicate could therefore
 * evaluate to NULL and fail to raise. Explicit receipt evidence does not
 * waive the requirement for a persisted buyer_confirmed workflow.
 */
exports.up = pgm => pgm.sql(`
  CREATE OR REPLACE FUNCTION public.guard_rinovyx_delivery_confirmation_financial_release()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    workflow_state text;
    workflow_deadline timestamptz;
    target_order_origin text;
  BEGIN
    IF NEW.event_type <> 'platform_share_recognized' THEN
      RETURN NEW;
    END IF;

    SELECT order_origin
      INTO target_order_origin
      FROM public.orders
     WHERE tenant_id = NEW.tenant_id
       AND order_id = NEW.order_id
     FOR UPDATE;

    IF NOT FOUND OR target_order_origin <> 'storefront' THEN
      RETURN NEW;
    END IF;

    SELECT state, deadline_at
      INTO workflow_state, workflow_deadline
      FROM public.rinovyx_delivery_confirmation_workflows
     WHERE tenant_id = NEW.tenant_id
       AND order_id = NEW.order_id
     FOR UPDATE;

    IF workflow_state IS DISTINCT FROM 'buyer_confirmed'
       AND (
         workflow_state IS DISTINCT FROM 'auto_confirmed'
         OR workflow_deadline IS NULL
         OR workflow_deadline > NEW.occurred_at
       ) THEN
      RAISE EXCEPTION 'Platform share requires a persisted buyer-confirmed workflow or an elapsed two-hour no-objection deadline'
        USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
  END;
  $function$;
`);

exports.down = () => {
  throw new Error('Migration 125 is forward-only to preserve financial-release guard integrity.');
};
