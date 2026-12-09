exports.shorthands = undefined;

exports.up = pgm => {
  pgm.sql(`
    ALTER TABLE public.rinovyx_commission_suspension_outbox
      ADD CONSTRAINT rinovyx_commission_suspension_outbox_attempt_limit
      CHECK (attempt_count <= max_attempts) NOT VALID;

    ALTER TABLE public.rinovyx_commission_suspension_outbox
      VALIDATE CONSTRAINT rinovyx_commission_suspension_outbox_attempt_limit;

    CREATE FUNCTION public.guard_rinovyx_commission_suspension_outbox_claim_due()
    RETURNS trigger LANGUAGE plpgsql
    SET search_path = pg_catalog, public
    AS $function$
    BEGIN
      IF OLD.state = 'pending' AND NEW.state = 'processing'
         AND NEW.next_attempt_at > clock_timestamp() THEN
        RAISE EXCEPTION 'Commission suspension outbox job is not due for claim'
          USING ERRCODE = '23514';
      END IF;
      RETURN NEW;
    END;
    $function$;

    CREATE TRIGGER rinovyx_commission_suspension_outbox_claim_due_guard
      BEFORE UPDATE ON public.rinovyx_commission_suspension_outbox
      FOR EACH ROW EXECUTE FUNCTION public.guard_rinovyx_commission_suspension_outbox_claim_due();

    REVOKE ALL ON FUNCTION public.guard_rinovyx_commission_suspension_outbox_claim_due() FROM PUBLIC;
  `);
};

exports.down = () => {
  throw new Error(
    'Migration 044 is forward-only: removing claim timing and attempt ceiling guards would weaken queue safety.'
  );
};
