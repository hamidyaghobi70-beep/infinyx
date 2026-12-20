exports.shorthands = undefined;

/**
 * Buyer-reported attestation that the remaining 93% merchandise amount was
 * paid directly to the seller. It is not bank/provider verification.
 *
 * The attestation is written only through the current buyer delivery-response
 * workflow and only alongside explicit buyer receipt confirmation.
 */
exports.up = pgm => pgm.sql(`
  ALTER TABLE public.orders
    ADD COLUMN buyer_payment_reported_at timestamptz,
    ADD CONSTRAINT orders_buyer_payment_attestation_requires_receipt
      CHECK (buyer_payment_reported_at IS NULL OR buyer_received_at IS NOT NULL);

  COMMENT ON COLUMN public.orders.buyer_payment_reported_at IS
    'Buyer-reported assertion that the remaining 93% merchandise amount was paid directly to the seller at handoff; not independently verified by RINOVYX or a bank/provider.';

  CREATE TABLE public.rinovyx_buyer_payment_attestations (
    attestation_id uuid PRIMARY KEY,
    tenant_id text NOT NULL,
    order_id uuid NOT NULL,
    token_hash bytea NOT NULL CHECK (octet_length(token_hash) = 32),
    attested_amount_minor_units bigint NOT NULL CHECK (attested_amount_minor_units > 0),
    currency_code varchar(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}
      CHECK (idempotency_key ~ '^[A-Za-z0-9._:-]{16,96}$'),
    attested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (tenant_id, order_id),
    UNIQUE (tenant_id, idempotency_key),
    FOREIGN KEY (tenant_id, order_id)
      REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT
  );

  ALTER TABLE public.rinovyx_buyer_payment_attestations ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_buyer_payment_attestations FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_buyer_payment_attestations_tenant_scope
    ON public.rinovyx_buyer_payment_attestations
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  REVOKE ALL ON public.rinovyx_buyer_payment_attestations FROM PUBLIC, infinyx_app;

  CREATE FUNCTION public.reject_rinovyx_buyer_payment_attestation_mutation()
  RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    RAISE EXCEPTION 'RINOVYX buyer payment attestation evidence is append-only'
      USING ERRCODE = '55000';
  END;
  $function$;

  CREATE TRIGGER rinovyx_buyer_payment_attestations_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_buyer_payment_attestations
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_buyer_payment_attestation_mutation();

  CREATE FUNCTION public.rinovyx_submit_buyer_delivery_response_with_payment_attestation(
    requested_token_hash bytea,
    requested_action text,
    requested_idempotency_key text,
    buyer_attests_direct_remainder_payment boolean
  )
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    outcome jsonb;
    token_row record;
    deposit_snapshot record;
    workflow_state text;
    inserted_count integer;
  BEGIN
    IF requested_action = 'confirm_receipt'
       AND buyer_attests_direct_remainder_payment IS DISTINCT FROM true THEN
      RETURN jsonb_build_object('status','payment_attestation_required');
    END IF;
    IF requested_action = 'object_delivery'
       AND buyer_attests_direct_remainder_payment IS DISTINCT FROM false THEN
      RAISE EXCEPTION 'Payment attestation is not accepted with an objection'
        USING ERRCODE = '22023';
    END IF;
    IF requested_action NOT IN ('confirm_receipt','object_delivery')
       OR requested_token_hash IS NULL OR octet_length(requested_token_hash) <> 32
       OR requested_idempotency_key IS NULL
       OR requested_idempotency_key !~ '^[A-Za-z0-9._:-]{16,96}$' THEN
      RAISE EXCEPTION 'Invalid buyer delivery response with payment attestation'
        USING ERRCODE = '22023';
    END IF;

    -- Reuse the current order-locking, deadline, objection, recovery and
    -- idempotency state machine. This wrapper and the nested function execute
    -- in the same transaction, so the attestation cannot be half-committed.
    outcome := public.rinovyx_submit_buyer_delivery_response(
      requested_token_hash, requested_action, requested_idempotency_key
    );

    -- Silence/auto-confirmation and objections never create payment evidence.
    IF outcome IS NULL OR outcome->>'status' IS DISTINCT FROM 'buyer_confirmed' THEN
      RETURN outcome;
    END IF;

    SELECT confirmation.tenant_id, confirmation.order_id, confirmation.confirmed_at
      INTO token_row
      FROM public.rinovyx_public_order_receipt_confirmations confirmation
     WHERE confirmation.token_hash = requested_token_hash
     FOR UPDATE;
    IF NOT FOUND OR token_row.confirmed_at IS NULL THEN
      RAISE EXCEPTION 'Explicit buyer receipt confirmation credential is missing'
        USING ERRCODE = '23514';
    END IF;

    SELECT workflow.state INTO workflow_state
      FROM public.rinovyx_delivery_confirmation_workflows workflow
     WHERE workflow.tenant_id = token_row.tenant_id
       AND workflow.order_id = token_row.order_id
     FOR UPDATE;
    IF workflow_state IS DISTINCT FROM 'buyer_confirmed' THEN
      RAISE EXCEPTION 'Payment attestation requires explicit buyer-confirmed workflow state'
        USING ERRCODE = '23514';
    END IF;

    SELECT snapshot.seller_remaining_minor_units, snapshot.currency_code,
           snapshot.currency_minor_unit_exponent
      INTO deposit_snapshot
      FROM public.rinovyx_deposit_order_snapshots snapshot
     WHERE snapshot.tenant_id = token_row.tenant_id
       AND snapshot.order_id = token_row.order_id
     FOR SHARE;
    IF NOT FOUND OR deposit_snapshot.seller_remaining_minor_units IS NULL
       OR deposit_snapshot.seller_remaining_minor_units < 1 THEN
      RAISE EXCEPTION 'Buyer payment attestation requires the immutable seller remainder snapshot'
        USING ERRCODE = '23514';
    END IF;

    INSERT INTO public.rinovyx_buyer_payment_attestations (
      attestation_id, tenant_id, order_id, token_hash,
      attested_amount_minor_units, currency_code, currency_minor_unit_exponent,
      idempotency_key, attested_at
    ) VALUES (
      gen_random_uuid(), token_row.tenant_id, token_row.order_id,
      requested_token_hash, deposit_snapshot.seller_remaining_minor_units,
      deposit_snapshot.currency_code, deposit_snapshot.currency_minor_unit_exponent,
      requested_idempotency_key, clock_timestamp()
    )
    ON CONFLICT (tenant_id, order_id) DO NOTHING;
    GET DIAGNOSTICS inserted_count = ROW_COUNT;

    IF inserted_count = 0 AND NOT EXISTS (
      SELECT 1
        FROM public.rinovyx_buyer_payment_attestations attestation
       WHERE attestation.tenant_id = token_row.tenant_id
         AND attestation.order_id = token_row.order_id
         AND attestation.token_hash = requested_token_hash
    ) THEN
      RAISE EXCEPTION 'Existing buyer payment attestation does not match this order credential'
        USING ERRCODE = '23514';
    END IF;

    UPDATE public.orders
       SET buyer_payment_reported_at = COALESCE(buyer_payment_reported_at, clock_timestamp()),
           updated_at = clock_timestamp()
     WHERE tenant_id = token_row.tenant_id
       AND order_id = token_row.order_id
       AND buyer_received_at IS NOT NULL;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Buyer payment attestation requires persisted receipt confirmation'
        USING ERRCODE = '23514';
    END IF;

    RETURN outcome;
  END;
  $function$;

  REVOKE ALL ON FUNCTION public.rinovyx_submit_buyer_delivery_response_with_payment_attestation(bytea,text,text,boolean)
    FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.rinovyx_submit_buyer_delivery_response_with_payment_attestation(bytea,text,text,boolean)
    TO infinyx_app;

  -- Force application traffic through the attestation-aware wrapper. The
  -- wrapper runs as its owner and can still invoke the original state machine.
  REVOKE ALL ON FUNCTION public.rinovyx_submit_buyer_delivery_response(bytea,text,text)
    FROM PUBLIC, infinyx_app;

  CREATE OR REPLACE FUNCTION public.guard_rinovyx_delivery_confirmation_financial_release()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    order_row record;
    workflow_state text;
  BEGIN
    IF NEW.event_type <> 'platform_share_recognized' THEN
      RETURN NEW;
    END IF;

    SELECT order_origin, buyer_payment_reported_at
      INTO order_row
      FROM public.orders
     WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
     FOR UPDATE;
    IF NOT FOUND OR order_row.order_origin <> 'storefront' THEN
      RETURN NEW;
    END IF;

    SELECT state INTO workflow_state
      FROM public.rinovyx_delivery_confirmation_workflows
     WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
     FOR UPDATE;

    IF workflow_state IS DISTINCT FROM 'buyer_confirmed' THEN
      RAISE EXCEPTION 'Platform share is held until explicit buyer delivery confirmation; operational auto-confirmation is not buyer consent'
        USING ERRCODE = '23514';
    END IF;

    IF order_row.buyer_payment_reported_at IS NULL OR NOT EXISTS (
      SELECT 1
        FROM public.rinovyx_buyer_payment_attestations attestation
       WHERE attestation.tenant_id = NEW.tenant_id
         AND attestation.order_id = NEW.order_id
    ) THEN
      RAISE EXCEPTION 'Platform share is held until the buyer explicitly attests to direct payment of the remaining merchandise amount'
        USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
  END;
  $function$;

  COMMENT ON FUNCTION public.guard_rinovyx_delivery_confirmation_financial_release() IS
    'Storefront platform-share recognition requires explicit buyer receipt confirmation and buyer-reported direct-payment attestation for the remaining merchandise amount; auto-confirmation is never consent and no bank verification is implied.';
`);

exports.down = () => {
  throw new Error('Migration 121 is forward-only to preserve buyer payment-attestation and financial-control evidence.');
};
),
    currency_minor_unit_exponent smallint NOT NULL CHECK (currency_minor_unit_exponent BETWEEN 0 AND 3),
    idempotency_key varchar(96) NOT NULL
      CHECK (idempotency_key ~ '^[A-Za-z0-9._:-]{16,96}$'),
    attested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (tenant_id, order_id),
    UNIQUE (tenant_id, idempotency_key),
    FOREIGN KEY (tenant_id, order_id)
      REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT
  );

  ALTER TABLE public.rinovyx_buyer_payment_attestations ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_buyer_payment_attestations FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_buyer_payment_attestations_tenant_scope
    ON public.rinovyx_buyer_payment_attestations
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  REVOKE ALL ON public.rinovyx_buyer_payment_attestations FROM PUBLIC, infinyx_app;

  CREATE FUNCTION public.reject_rinovyx_buyer_payment_attestation_mutation()
  RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    RAISE EXCEPTION 'RINOVYX buyer payment attestation evidence is append-only'
      USING ERRCODE = '55000';
  END;
  $function$;

  CREATE TRIGGER rinovyx_buyer_payment_attestations_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_buyer_payment_attestations
    FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_buyer_payment_attestation_mutation();

  CREATE FUNCTION public.rinovyx_submit_buyer_delivery_response_with_payment_attestation(
    requested_token_hash bytea,
    requested_action text,
    requested_idempotency_key text,
    buyer_attests_direct_remainder_payment boolean
  )
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    outcome jsonb;
    token_row record;
    workflow_state text;
    inserted_count integer;
  BEGIN
    IF requested_action = 'confirm_receipt'
       AND buyer_attests_direct_remainder_payment IS DISTINCT FROM true THEN
      RETURN jsonb_build_object('status','payment_attestation_required');
    END IF;
    IF requested_action = 'object_delivery'
       AND buyer_attests_direct_remainder_payment IS DISTINCT FROM false THEN
      RAISE EXCEPTION 'Payment attestation is not accepted with an objection'
        USING ERRCODE = '22023';
    END IF;
    IF requested_action NOT IN ('confirm_receipt','object_delivery')
       OR requested_token_hash IS NULL OR octet_length(requested_token_hash) <> 32
       OR requested_idempotency_key IS NULL
       OR requested_idempotency_key !~ '^[A-Za-z0-9._:-]{16,96}$' THEN
      RAISE EXCEPTION 'Invalid buyer delivery response with payment attestation'
        USING ERRCODE = '22023';
    END IF;

    -- Reuse the current order-locking, deadline, objection, recovery and
    -- idempotency state machine. This wrapper and the nested function execute
    -- in the same transaction, so the attestation cannot be half-committed.
    outcome := public.rinovyx_submit_buyer_delivery_response(
      requested_token_hash, requested_action, requested_idempotency_key
    );

    -- Silence/auto-confirmation and objections never create payment evidence.
    IF outcome IS NULL OR outcome->>'status' IS DISTINCT FROM 'buyer_confirmed' THEN
      RETURN outcome;
    END IF;

    SELECT confirmation.tenant_id, confirmation.order_id, confirmation.confirmed_at
      INTO token_row
      FROM public.rinovyx_public_order_receipt_confirmations confirmation
     WHERE confirmation.token_hash = requested_token_hash
     FOR UPDATE;
    IF NOT FOUND OR token_row.confirmed_at IS NULL THEN
      RAISE EXCEPTION 'Explicit buyer receipt confirmation credential is missing'
        USING ERRCODE = '23514';
    END IF;

    SELECT workflow.state INTO workflow_state
      FROM public.rinovyx_delivery_confirmation_workflows workflow
     WHERE workflow.tenant_id = token_row.tenant_id
       AND workflow.order_id = token_row.order_id
     FOR UPDATE;
    IF workflow_state IS DISTINCT FROM 'buyer_confirmed' THEN
      RAISE EXCEPTION 'Payment attestation requires explicit buyer-confirmed workflow state'
        USING ERRCODE = '23514';
    END IF;

    INSERT INTO public.rinovyx_buyer_payment_attestations (
      attestation_id, tenant_id, order_id, token_hash, idempotency_key, attested_at
    ) VALUES (
      gen_random_uuid(), token_row.tenant_id, token_row.order_id,
      requested_token_hash, requested_idempotency_key, clock_timestamp()
    )
    ON CONFLICT (tenant_id, order_id) DO NOTHING;
    GET DIAGNOSTICS inserted_count = ROW_COUNT;

    IF inserted_count = 0 AND NOT EXISTS (
      SELECT 1
        FROM public.rinovyx_buyer_payment_attestations attestation
       WHERE attestation.tenant_id = token_row.tenant_id
         AND attestation.order_id = token_row.order_id
         AND attestation.token_hash = requested_token_hash
    ) THEN
      RAISE EXCEPTION 'Existing buyer payment attestation does not match this order credential'
        USING ERRCODE = '23514';
    END IF;

    UPDATE public.orders
       SET buyer_payment_reported_at = COALESCE(buyer_payment_reported_at, clock_timestamp()),
           updated_at = clock_timestamp()
     WHERE tenant_id = token_row.tenant_id
       AND order_id = token_row.order_id
       AND buyer_received_at IS NOT NULL;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Buyer payment attestation requires persisted receipt confirmation'
        USING ERRCODE = '23514';
    END IF;

    RETURN outcome;
  END;
  $function$;

  REVOKE ALL ON FUNCTION public.rinovyx_submit_buyer_delivery_response_with_payment_attestation(bytea,text,text,boolean)
    FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.rinovyx_submit_buyer_delivery_response_with_payment_attestation(bytea,text,text,boolean)
    TO infinyx_app;

  -- Force application traffic through the attestation-aware wrapper. The
  -- wrapper runs as its owner and can still invoke the original state machine.
  REVOKE ALL ON FUNCTION public.rinovyx_submit_buyer_delivery_response(bytea,text,text)
    FROM PUBLIC, infinyx_app;

  CREATE OR REPLACE FUNCTION public.guard_rinovyx_delivery_confirmation_financial_release()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    order_row record;
    workflow_state text;
  BEGIN
    IF NEW.event_type <> 'platform_share_recognized' THEN
      RETURN NEW;
    END IF;

    SELECT order_origin, buyer_payment_reported_at
      INTO order_row
      FROM public.orders
     WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
     FOR UPDATE;
    IF NOT FOUND OR order_row.order_origin <> 'storefront' THEN
      RETURN NEW;
    END IF;

    SELECT state INTO workflow_state
      FROM public.rinovyx_delivery_confirmation_workflows
     WHERE tenant_id = NEW.tenant_id AND order_id = NEW.order_id
     FOR UPDATE;

    IF workflow_state IS DISTINCT FROM 'buyer_confirmed' THEN
      RAISE EXCEPTION 'Platform share is held until explicit buyer delivery confirmation; operational auto-confirmation is not buyer consent'
        USING ERRCODE = '23514';
    END IF;

    IF order_row.buyer_payment_reported_at IS NULL OR NOT EXISTS (
      SELECT 1
        FROM public.rinovyx_buyer_payment_attestations attestation
       WHERE attestation.tenant_id = NEW.tenant_id
         AND attestation.order_id = NEW.order_id
    ) THEN
      RAISE EXCEPTION 'Platform share is held until the buyer explicitly attests to direct payment of the remaining merchandise amount'
        USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
  END;
  $function$;

  COMMENT ON FUNCTION public.guard_rinovyx_delivery_confirmation_financial_release() IS
    'Storefront platform-share recognition requires explicit buyer receipt confirmation and buyer-reported direct-payment attestation for the remaining merchandise amount; auto-confirmation is never consent and no bank verification is implied.';
`);

exports.down = () => {
  throw new Error('Migration 121 is forward-only to preserve buyer payment-attestation and financial-control evidence.');
};
