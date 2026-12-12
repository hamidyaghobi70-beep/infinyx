exports.shorthands = undefined;

/**
 * Buyer receipt confirmation for public storefront orders.
 * The buyer receives a one-time bearer link; seller fulfillment alone is not
 * sufficient for final commission eligibility.
 */
exports.up = pgm => {
  pgm.sql(`
    ALTER TABLE public.orders
      ADD COLUMN buyer_received_at timestamptz;

    CREATE TABLE public.rinovyx_public_order_receipt_confirmations (
      confirmation_id uuid PRIMARY KEY,
      tenant_id text NOT NULL,
      order_id uuid NOT NULL,
      token_hash bytea NOT NULL UNIQUE,
      expires_at timestamptz NOT NULL,
      confirmed_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      UNIQUE (tenant_id, order_id),
      CHECK (octet_length(token_hash) = 32),
      FOREIGN KEY (tenant_id, order_id)
        REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT
    );

    ALTER TABLE public.rinovyx_public_order_receipt_confirmations ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rinovyx_public_order_receipt_confirmations FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_public_order_receipt_confirmations_tenant_scope
      ON public.rinovyx_public_order_receipt_confirmations
      USING (tenant_id = current_setting('app.tenant_id', true))
      WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

    REVOKE ALL ON public.rinovyx_public_order_receipt_confirmations FROM PUBLIC;
    GRANT SELECT, INSERT, UPDATE ON public.rinovyx_public_order_receipt_confirmations TO infinyx_app;
    REVOKE DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.rinovyx_public_order_receipt_confirmations FROM infinyx_app;

    CREATE FUNCTION public.rinovyx_confirm_public_order_receipt(requested_token_hash bytea)
    RETURNS uuid
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    DECLARE
      confirmation_row record;
      updated_order uuid;
    BEGIN
      IF requested_token_hash IS NULL OR octet_length(requested_token_hash) <> 32 THEN
        RETURN NULL;
      END IF;

      SELECT confirmation_id, tenant_id, order_id, expires_at, confirmed_at
        INTO confirmation_row
        FROM public.rinovyx_public_order_receipt_confirmations
       WHERE token_hash = requested_token_hash
       FOR UPDATE;
      IF NOT FOUND OR confirmation_row.expires_at <= now() THEN
        RETURN NULL;
      END IF;
      IF confirmation_row.confirmed_at IS NOT NULL THEN
        RETURN confirmation_row.order_id;
      END IF;

      UPDATE public.orders
         SET buyer_received_at = now(), updated_at = now()
       WHERE tenant_id = confirmation_row.tenant_id
         AND order_id = confirmation_row.order_id
         AND status = 'fulfilled'
         AND buyer_received_at IS NULL
       RETURNING order_id INTO updated_order;
      IF updated_order IS NULL THEN
        RAISE EXCEPTION 'Seller has not marked the order as fulfilled'
          USING ERRCODE = '55000';
      END IF;

      UPDATE public.rinovyx_public_order_receipt_confirmations
         SET confirmed_at = now()
       WHERE confirmation_id = confirmation_row.confirmation_id;
      RETURN updated_order;
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.rinovyx_confirm_public_order_receipt(bytea) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_confirm_public_order_receipt(bytea) TO PUBLIC;

    COMMENT ON COLUMN public.orders.buyer_received_at IS
      'Buyer-confirmed receipt timestamp; required for storefront-origin commission eligibility.';
  `);
};

exports.down = () => {
  throw new Error('Migration 054 is forward-only to preserve buyer receipt confirmation evidence.');
};
