exports.shorthands = undefined;

/**
 * Enforce financial-event chronology for manual V1 refunds.
 * A refund cannot predate verified receipt, and completion cannot predate
 * the matching refund initiation. Existing immutable history is not rewritten.
 */
exports.up = pgm => pgm.sql(`
  CREATE FUNCTION public.guard_rinovyx_deposit_refund_event_chronology()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    reference_at timestamptz;
  BEGIN
    IF current_setting('app.tenant_id', true) IS DISTINCT FROM NEW.tenant_id THEN
      RAISE EXCEPTION 'Deposit refund chronology tenant context mismatch'
        USING ERRCODE = '42501';
    END IF;

    -- Acquire the order lock before the existing ledger-validation trigger runs.
    -- The aaa_ trigger name makes PostgreSQL execute this BEFORE INSERT trigger
    -- ahead of rinovyx_deposit_ledger_event_validate, serializing concurrent
    -- refund initiations so each validator sees the previous committed event.
    PERFORM 1
      FROM public.orders
     WHERE tenant_id = NEW.tenant_id
       AND order_id = NEW.order_id
     FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Refund chronology guard requires an existing order'
        USING ERRCODE = '23503';
    END IF;

    IF NEW.event_type = 'refund_initiated' THEN
      SELECT occurred_at
        INTO reference_at
        FROM public.rinovyx_deposit_ledger_events
       WHERE tenant_id = NEW.tenant_id
         AND order_id = NEW.order_id
         AND event_type = 'deposit_verified'
       FOR SHARE;

      IF NOT FOUND OR NEW.occurred_at < reference_at THEN
        RAISE EXCEPTION 'Refund initiation cannot predate verified deposit receipt'
          USING ERRCODE = '23514';
      END IF;
    ELSIF NEW.event_type = 'refund_completed' THEN
      SELECT occurred_at
        INTO reference_at
        FROM public.rinovyx_deposit_ledger_events
       WHERE tenant_id = NEW.tenant_id
         AND order_id = NEW.order_id
         AND event_type = 'refund_initiated'
         AND refund_reference = NEW.refund_reference
       FOR SHARE;

      IF NOT FOUND OR NEW.occurred_at < reference_at THEN
        RAISE EXCEPTION 'Refund completion cannot predate its matching initiation'
          USING ERRCODE = '23514';
      END IF;
    END IF;

    RETURN NEW;
  END;
  $function$;

  REVOKE ALL ON FUNCTION public.guard_rinovyx_deposit_refund_event_chronology() FROM PUBLIC;

  CREATE TRIGGER aaa_rinovyx_deposit_refund_event_chronology
    BEFORE INSERT ON public.rinovyx_deposit_ledger_events
    FOR EACH ROW
    WHEN (NEW.event_type IN ('refund_initiated', 'refund_completed'))
    EXECUTE FUNCTION public.guard_rinovyx_deposit_refund_event_chronology();
`);

exports.down = () => {
  throw new Error('Migration 203 is forward-only: financial event chronology guards must not be silently removed.');
};
