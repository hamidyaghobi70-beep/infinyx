exports.shorthands = undefined;

exports.up = pgm => {
  pgm.sql(`
    CREATE FUNCTION public.guard_rinovyx_commission_suspension_outbox_update()
    RETURNS trigger LANGUAGE plpgsql
    SET search_path = pg_catalog, public
    AS $function$
    BEGIN
      IF NEW.job_id IS DISTINCT FROM OLD.job_id
         OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
         OR NEW.receipt_id IS DISTINCT FROM OLD.receipt_id
         OR NEW.job_type IS DISTINCT FROM OLD.job_type
         OR NEW.due_at IS DISTINCT FROM OLD.due_at
         OR NEW.max_attempts IS DISTINCT FROM OLD.max_attempts
         OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'Commission suspension outbox job identity is immutable'
          USING ERRCODE = '23514';
      END IF;

      IF NEW.attempt_count < OLD.attempt_count
         OR NEW.attempt_count > NEW.max_attempts THEN
        RAISE EXCEPTION 'Commission suspension outbox attempt count is outside its permitted range'
          USING ERRCODE = '23514';
      END IF;

      IF NEW.next_attempt_at < NEW.due_at THEN
        RAISE EXCEPTION 'Commission suspension outbox next attempt cannot precede its due time'
          USING ERRCODE = '23514';
      END IF;

      IF OLD.state = 'pending' AND NEW.state = 'processing' THEN
        IF NEW.attempt_count <> OLD.attempt_count + 1
           OR OLD.attempt_count >= OLD.max_attempts THEN
          RAISE EXCEPTION 'Outbox claim must increment an available attempt'
            USING ERRCODE = '23514';
        END IF;
      ELSIF OLD.state = 'pending' AND NEW.state IN ('cancelled', 'dead_letter') THEN
        IF NEW.attempt_count <> OLD.attempt_count
           OR (NEW.state = 'dead_letter' AND OLD.attempt_count < OLD.max_attempts) THEN
          RAISE EXCEPTION 'Invalid pending outbox terminal transition'
            USING ERRCODE = '23514';
        END IF;
      ELSIF OLD.state = 'processing' AND NEW.state IN ('processing', 'pending', 'completed', 'cancelled', 'dead_letter') THEN
        IF NEW.attempt_count <> OLD.attempt_count THEN
          RAISE EXCEPTION 'Processing outbox attempt count cannot change outside claim'
            USING ERRCODE = '23514';
        END IF;
      ELSIF NEW.state IS DISTINCT FROM OLD.state THEN
        RAISE EXCEPTION 'Invalid commission suspension outbox state transition'
          USING ERRCODE = '23514';
      ELSIF NEW.attempt_count <> OLD.attempt_count THEN
        RAISE EXCEPTION 'Outbox attempt count may change only when a pending job is claimed'
          USING ERRCODE = '23514';
      END IF;

      NEW.updated_at := clock_timestamp();
      RETURN NEW;
    END;
    $function$;

    CREATE TRIGGER rinovyx_commission_suspension_outbox_update_guard
      BEFORE UPDATE ON public.rinovyx_commission_suspension_outbox
      FOR EACH ROW EXECUTE FUNCTION public.guard_rinovyx_commission_suspension_outbox_update();

    REVOKE ALL ON FUNCTION public.guard_rinovyx_commission_suspension_outbox_update() FROM PUBLIC;
  `);
};

exports.down = () => {
  throw new Error(
    'Migration 043 is forward-only: removing outbox lifecycle guards would weaken durable financial controls.'
  );
};
