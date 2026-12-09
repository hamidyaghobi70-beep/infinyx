exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE public.rinovyx_order_payment_receipts (
      receipt_id uuid PRIMARY KEY,
      tenant_id text NOT NULL,
      order_id uuid NOT NULL,
      amount_minor_units bigint NOT NULL CHECK (amount_minor_units > 0),
      currency_code varchar(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
      currency_minor_unit_exponent smallint NOT NULL CHECK (currency_minor_unit_exponent BETWEEN 0 AND 3),
      assertion_type text NOT NULL DEFAULT 'seller_full_payment'
        CHECK (assertion_type = 'seller_full_payment'),
      received_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      recorded_by_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
      idempotency_key varchar(128) NOT NULL,
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      CONSTRAINT rinovyx_payment_receipt_order_fk
        FOREIGN KEY (tenant_id, order_id)
        REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
      CONSTRAINT rinovyx_payment_receipt_order_unique UNIQUE (tenant_id, order_id),
      CONSTRAINT rinovyx_payment_receipt_idempotency_unique UNIQUE (tenant_id, idempotency_key),
      CONSTRAINT rinovyx_payment_receipt_tenant_id_unique UNIQUE (tenant_id, receipt_id)
    );

    CREATE FUNCTION public.validate_rinovyx_order_payment_receipt()
    RETURNS trigger LANGUAGE plpgsql
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE order_row record;
    BEGIN
      SELECT status, total_minor_units, currency_code, currency_minor_unit_exponent
        INTO order_row
        FROM public.orders
       WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
       FOR UPDATE;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Payment receipt order does not exist'
          USING ERRCODE = '23503';
      END IF;
      IF order_row.status NOT IN ('confirmed', 'fulfilled') THEN
        RAISE EXCEPTION 'Payment receipt requires a confirmed or fulfilled order'
          USING ERRCODE = '23514';
      END IF;
      IF NEW.amount_minor_units <> order_row.total_minor_units
         OR NEW.currency_code <> order_row.currency_code
         OR NEW.currency_minor_unit_exponent <> order_row.currency_minor_unit_exponent THEN
        RAISE EXCEPTION 'Payment receipt must match the complete order total and currency'
          USING ERRCODE = '23514';
      END IF;
      RETURN NEW;
    END;
    $function$;

    CREATE TRIGGER rinovyx_order_payment_receipt_validate
      BEFORE INSERT ON public.rinovyx_order_payment_receipts
      FOR EACH ROW EXECUTE FUNCTION public.validate_rinovyx_order_payment_receipt();

    CREATE FUNCTION public.reject_rinovyx_order_payment_receipt_mutation()
    RETURNS trigger LANGUAGE plpgsql AS $function$
    BEGIN
      RAISE EXCEPTION 'RINOVYX order payment receipt events are immutable';
    END;
    $function$;

    CREATE TRIGGER rinovyx_order_payment_receipt_immutable
      BEFORE UPDATE OR DELETE ON public.rinovyx_order_payment_receipts
      FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_order_payment_receipt_mutation();

    ALTER TABLE public.rinovyx_order_payment_receipts ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rinovyx_order_payment_receipts FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_order_payment_receipts_tenant_scope
      ON public.rinovyx_order_payment_receipts
      USING (tenant_id = current_setting('app.tenant_id', true))
      WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

    CREATE INDEX rinovyx_order_payment_receipts_order_idx
      ON public.rinovyx_order_payment_receipts(tenant_id, order_id, received_at DESC);

    GRANT SELECT, INSERT ON public.rinovyx_order_payment_receipts TO infinyx_app;
    REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
      ON public.rinovyx_order_payment_receipts FROM infinyx_app;
    REVOKE ALL ON FUNCTION public.validate_rinovyx_order_payment_receipt() FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.reject_rinovyx_order_payment_receipt_mutation() FROM PUBLIC;
  `);
};

exports.down = () => {
  throw new Error(
    'Migration 041 is forward-only: rolling back would erase immutable customer-payment receipt evidence.'
  );
};
