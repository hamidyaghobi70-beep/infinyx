exports.shorthands = undefined;

/**
 * Stores the seller's V1 preferred method for receiving the buyer-paid 93%
 * balance. Bank identifiers and holder name are ciphertext only. The table
 * intentionally contains no payout, wallet, or platform-transfer mechanism.
 */
exports.up = pgm => pgm.sql(`
  CREATE TABLE public.rinovyx_seller_receiving_details (
    tenant_id text PRIMARY KEY REFERENCES public.tenants(id) ON DELETE RESTRICT,
    receiving_method text NOT NULL,
    account_holder_name_ciphertext text,
    card_number_ciphertext text,
    iban_ciphertext text,
    card_last_four char(4),
    iban_last_four char(4),
    version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
    changed_by_user_id uuid NOT NULL,
    changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT rinovyx_seller_receiving_method_check CHECK (
      receiving_method IN ('cash_on_handoff','card_to_card','iban_transfer')
    ),
    CONSTRAINT rinovyx_seller_receiving_fields_check CHECK (
      (receiving_method = 'cash_on_handoff'
        AND account_holder_name_ciphertext IS NULL
        AND card_number_ciphertext IS NULL AND iban_ciphertext IS NULL
        AND card_last_four IS NULL AND iban_last_four IS NULL)
      OR
      (receiving_method = 'card_to_card'
        AND account_holder_name_ciphertext IS NOT NULL
        AND card_number_ciphertext IS NOT NULL AND iban_ciphertext IS NULL
        AND card_last_four ~ '^[0-9]{4}$' AND iban_last_four IS NULL)
      OR
      (receiving_method = 'iban_transfer'
        AND account_holder_name_ciphertext IS NOT NULL
        AND card_number_ciphertext IS NULL AND iban_ciphertext IS NOT NULL
        AND card_last_four IS NULL AND iban_last_four ~ '^[0-9]{4}$')
    ),
    CONSTRAINT rinovyx_seller_receiving_ciphertext_shape CHECK (
      (account_holder_name_ciphertext IS NULL OR account_holder_name_ciphertext ~ '^v1[.][A-Za-z0-9_-]{16}[.][A-Za-z0-9_-]{22}[.][A-Za-z0-9_-]+$')
      AND (card_number_ciphertext IS NULL OR card_number_ciphertext ~ '^v1[.][A-Za-z0-9_-]{16}[.][A-Za-z0-9_-]{22}[.][A-Za-z0-9_-]+$')
      AND (iban_ciphertext IS NULL OR iban_ciphertext ~ '^v1[.][A-Za-z0-9_-]{16}[.][A-Za-z0-9_-]{22}[.][A-Za-z0-9_-]+$')
    )
  );

  CREATE TABLE public.rinovyx_seller_receiving_detail_events (
    event_id uuid PRIMARY KEY,
    tenant_id text NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
    actor_user_id uuid NOT NULL,
    action_code text NOT NULL CHECK (action_code IN ('created','updated')),
    receiving_method text NOT NULL CHECK (
      receiving_method IN ('cash_on_handoff','card_to_card','iban_transfer')
    ),
    version bigint NOT NULL CHECK (version > 0),
    changed_fields text[] NOT NULL CHECK (cardinality(changed_fields) BETWEEN 1 AND 3),
    occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
  );

  CREATE INDEX rinovyx_seller_receiving_events_tenant_time_idx
    ON public.rinovyx_seller_receiving_detail_events (tenant_id, occurred_at DESC);

  CREATE FUNCTION public.reject_rinovyx_seller_receiving_event_mutation()
  RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    RAISE EXCEPTION 'Seller receiving-detail audit evidence is append-only'
      USING ERRCODE = '55000';
  END;
  $function$;

  CREATE TRIGGER rinovyx_seller_receiving_events_append_only
    BEFORE UPDATE OR DELETE ON public.rinovyx_seller_receiving_detail_events
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_seller_receiving_event_mutation();

  CREATE TRIGGER rinovyx_seller_receiving_events_no_truncate
    BEFORE TRUNCATE ON public.rinovyx_seller_receiving_detail_events
    FOR EACH STATEMENT EXECUTE FUNCTION public.reject_rinovyx_seller_receiving_event_mutation();

  REVOKE ALL ON TABLE public.rinovyx_seller_receiving_details FROM PUBLIC;
  REVOKE ALL ON TABLE public.rinovyx_seller_receiving_detail_events FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.reject_rinovyx_seller_receiving_event_mutation() FROM PUBLIC, infinyx_app;

  ALTER TABLE public.rinovyx_seller_receiving_details ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_seller_receiving_details FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_seller_receiving_tenant_scope
    ON public.rinovyx_seller_receiving_details
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  ALTER TABLE public.rinovyx_seller_receiving_detail_events ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_seller_receiving_detail_events FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_seller_receiving_events_tenant_scope
    ON public.rinovyx_seller_receiving_detail_events
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  GRANT SELECT, INSERT, UPDATE ON public.rinovyx_seller_receiving_details TO infinyx_app;
  GRANT SELECT, INSERT ON public.rinovyx_seller_receiving_detail_events TO infinyx_app;
`);

exports.down = pgm => pgm.sql(`
  DO $preflight$
  BEGIN
    IF EXISTS (SELECT 1 FROM public.rinovyx_seller_receiving_details)
       OR EXISTS (SELECT 1 FROM public.rinovyx_seller_receiving_detail_events) THEN
      RAISE EXCEPTION 'Refusing to remove seller receiving details or audit evidence';
    END IF;
  END;
  $preflight$;
  REVOKE ALL ON TABLE public.rinovyx_seller_receiving_details FROM infinyx_app, PUBLIC;
  REVOKE ALL ON TABLE public.rinovyx_seller_receiving_detail_events FROM infinyx_app, PUBLIC;
  REVOKE ALL ON FUNCTION public.reject_rinovyx_seller_receiving_event_mutation() FROM infinyx_app, PUBLIC;
  DROP TABLE public.rinovyx_seller_receiving_detail_events;
  DROP TABLE public.rinovyx_seller_receiving_details;
  DROP FUNCTION public.reject_rinovyx_seller_receiving_event_mutation();
`);
