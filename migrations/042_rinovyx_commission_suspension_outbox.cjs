exports.shorthands = undefined;

exports.up = pgm => {
  pgm.sql(`
    CREATE TABLE public.rinovyx_commission_suspension_outbox (
      job_id uuid PRIMARY KEY,
      tenant_id text NOT NULL,
      receipt_id uuid NOT NULL,
      job_type text NOT NULL DEFAULT 'evaluate_commission_suspension'
        CHECK (job_type = 'evaluate_commission_suspension'),
      due_at timestamptz NOT NULL,
      next_attempt_at timestamptz NOT NULL,
      state text NOT NULL DEFAULT 'pending'
        CHECK (state IN ('pending', 'processing', 'completed', 'cancelled', 'dead_letter')),
      attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
      max_attempts integer NOT NULL DEFAULT 12 CHECK (max_attempts BETWEEN 1 AND 50),
      locked_by text,
      locked_until timestamptz,
      last_error_code text,
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      completed_at timestamptz,
      CONSTRAINT rinovyx_commission_suspension_outbox_receipt_fk
        FOREIGN KEY (tenant_id, receipt_id)
        REFERENCES public.rinovyx_order_payment_receipts(tenant_id, receipt_id)
        ON DELETE RESTRICT,
      CONSTRAINT rinovyx_commission_suspension_outbox_event_unique
        UNIQUE (tenant_id, receipt_id, job_type),
      CONSTRAINT rinovyx_commission_suspension_outbox_lease_check
        CHECK ((state = 'processing') = (locked_by IS NOT NULL AND locked_until IS NOT NULL)),
      CONSTRAINT rinovyx_commission_suspension_outbox_completion_check
        CHECK ((state = 'completed') = (completed_at IS NOT NULL))
    );

    CREATE FUNCTION public.validate_rinovyx_commission_suspension_outbox()
    RETURNS trigger LANGUAGE plpgsql
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE receipt_time timestamptz;
    BEGIN
      SELECT received_at INTO receipt_time
        FROM public.rinovyx_order_payment_receipts
       WHERE tenant_id = NEW.tenant_id AND receipt_id = NEW.receipt_id;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Commission suspension outbox receipt does not exist'
          USING ERRCODE = '23503';
      END IF;
      IF NEW.due_at <> receipt_time + interval '24 hours'
         OR NEW.next_attempt_at <> NEW.due_at THEN
        RAISE EXCEPTION 'Commission suspension outbox due time must match receipt plus 24 hours'
          USING ERRCODE = '23514';
      END IF;
      RETURN NEW;
    END;
    $function$;

    CREATE TRIGGER rinovyx_commission_suspension_outbox_validate
      BEFORE INSERT ON public.rinovyx_commission_suspension_outbox
      FOR EACH ROW EXECUTE FUNCTION public.validate_rinovyx_commission_suspension_outbox();

    ALTER TABLE public.rinovyx_commission_suspension_outbox ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rinovyx_commission_suspension_outbox FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_commission_suspension_outbox_tenant_scope
      ON public.rinovyx_commission_suspension_outbox
      USING (tenant_id = current_setting('app.tenant_id', true))
      WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

    CREATE INDEX rinovyx_commission_suspension_outbox_pending_idx
      ON public.rinovyx_commission_suspension_outbox(next_attempt_at, due_at, created_at)
      WHERE state = 'pending';
    CREATE INDEX rinovyx_commission_suspension_outbox_lease_idx
      ON public.rinovyx_commission_suspension_outbox(locked_until)
      WHERE state = 'processing';

    GRANT INSERT ON public.rinovyx_commission_suspension_outbox TO infinyx_app;
    REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
      ON public.rinovyx_commission_suspension_outbox FROM infinyx_app;
    REVOKE ALL ON FUNCTION public.validate_rinovyx_commission_suspension_outbox() FROM PUBLIC;
  `);
};

exports.down = () => {
  throw new Error(
    'Migration 042 is forward-only: rolling back would erase durable commission-suspension evaluation work.'
  );
};
