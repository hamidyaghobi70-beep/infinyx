exports.shorthands = undefined;

exports.up = pgm => {
  pgm.sql(`
    DO $buyer_executor_role$
    BEGIN
      IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'infinyx_rinovyx_buyer_executor') THEN
        RAISE EXCEPTION 'RINOVYX buyer executor role already exists; refusing to adopt unknown privileges';
      END IF;
      CREATE ROLE infinyx_rinovyx_buyer_executor
        NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
    END;
    $buyer_executor_role$;

    GRANT USAGE, CREATE ON SCHEMA public TO infinyx_rinovyx_buyer_executor;
    GRANT SELECT ON public.rinovyx_buyer_checkouts,
      public.rinovyx_seller_payment_instructions TO infinyx_rinovyx_buyer_executor;
    GRANT UPDATE (payment_status, updated_at) ON public.rinovyx_buyer_checkouts TO infinyx_rinovyx_buyer_executor;
    GRANT SELECT ON public.rinovyx_buyer_payment_receipts TO infinyx_rinovyx_buyer_executor;
    GRANT INSERT ON public.rinovyx_buyer_payment_receipts,
      public.rinovyx_buyer_payment_review_events TO infinyx_rinovyx_buyer_executor;
    CREATE UNIQUE INDEX rinovyx_buyer_receipt_checkout_digest_unique
      ON public.rinovyx_buyer_payment_receipts(tenant_id, checkout_id, sha256)
      WHERE upload_state = 'clean';
    CREATE UNIQUE INDEX rinovyx_one_active_buyer_receipt_per_checkout
      ON public.rinovyx_buyer_payment_receipts(tenant_id, checkout_id)
      WHERE review_state IN ('submitted','under_review','verified','disputed','reversed');

    ALTER FUNCTION public.rinovyx_buyer_checkout_status(bytea)
      OWNER TO infinyx_rinovyx_buyer_executor;

    CREATE FUNCTION public.rinovyx_buyer_record_clean_receipt(
      p_token_hash bytea,
      p_receipt_id uuid,
      p_object_key varchar,
      p_sha256 char(64),
      p_detected_mime varchar,
      p_byte_size bigint,
      p_correlation_id uuid
    ) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE checkout_row record;
      existing_receipt uuid;
      existing_sha256 char(64);
      inserted_receipt uuid;
    BEGIN
      IF p_token_hash IS NULL OR octet_length(p_token_hash) <> 32
         OR p_receipt_id IS NULL
         OR p_object_key !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
         OR p_sha256 !~ '^[a-f0-9]{64}$'
         OR p_detected_mime NOT IN ('image/jpeg','image/png','application/pdf')
         OR p_byte_size NOT BETWEEN 1 AND 10485760
         OR p_correlation_id IS NULL THEN
        RAISE EXCEPTION 'Invalid buyer receipt metadata' USING ERRCODE = '22023';
      END IF;

      SELECT c.checkout_id, c.tenant_id, c.payment_status
        INTO checkout_row
        FROM public.rinovyx_buyer_checkouts c
       WHERE c.buyer_access_token_hash = p_token_hash
         AND c.buyer_access_revoked_at IS NULL
         AND c.buyer_access_expires_at > clock_timestamp()
       FOR UPDATE;
      IF NOT FOUND THEN
        RETURN jsonb_build_object('kind','not_found');
      END IF;
      IF checkout_row.payment_status = 'rejected' THEN
        UPDATE public.rinovyx_buyer_checkouts
           SET payment_status = 'awaiting_payment', updated_at = clock_timestamp()
         WHERE checkout_id = checkout_row.checkout_id;
        checkout_row.payment_status := 'awaiting_payment';
      END IF;
      IF checkout_row.payment_status NOT IN ('awaiting_payment','receipt_submitted') THEN
        RETURN jsonb_build_object('kind','not_found');
      END IF;

      SELECT receipt_id, sha256 INTO existing_receipt, existing_sha256
        FROM public.rinovyx_buyer_payment_receipts
       WHERE tenant_id = checkout_row.tenant_id
         AND checkout_id = checkout_row.checkout_id
         AND review_state IN ('submitted','under_review','verified','disputed','reversed')
       LIMIT 1;
      IF FOUND THEN
        IF existing_sha256 = p_sha256 THEN
          RETURN jsonb_build_object('kind','duplicate','receiptId',existing_receipt);
        END IF;
        RETURN jsonb_build_object('kind','already_submitted','receiptId',existing_receipt);
      END IF;

      INSERT INTO public.rinovyx_buyer_payment_receipts
        (receipt_id, tenant_id, checkout_id, object_key, sha256,
         detected_mime, byte_size, upload_state, review_state)
      VALUES
        (p_receipt_id, checkout_row.tenant_id, checkout_row.checkout_id,
         p_object_key, p_sha256, p_detected_mime, p_byte_size, 'clean', 'submitted')
      ON CONFLICT (tenant_id, checkout_id, sha256) WHERE upload_state = 'clean'
      DO NOTHING
      RETURNING receipt_id INTO inserted_receipt;
      IF inserted_receipt IS NULL THEN
        SELECT receipt_id INTO existing_receipt
          FROM public.rinovyx_buyer_payment_receipts
         WHERE tenant_id = checkout_row.tenant_id
           AND checkout_id = checkout_row.checkout_id
           AND sha256 = p_sha256 AND upload_state = 'clean'
         LIMIT 1;
        RETURN jsonb_build_object('kind','duplicate','receiptId',existing_receipt);
      END IF;

      UPDATE public.rinovyx_buyer_checkouts
         SET payment_status = 'receipt_submitted', updated_at = clock_timestamp()
       WHERE checkout_id = checkout_row.checkout_id;

      INSERT INTO public.rinovyx_buyer_payment_review_events
        (review_event_id, tenant_id, checkout_id, receipt_id, actor_user_id,
         actor_kind, action, evidence_reference, correlation_id)
      VALUES
        (gen_random_uuid(), checkout_row.tenant_id, checkout_row.checkout_id,
         p_receipt_id, NULL, 'buyer', 'received', p_object_key, p_correlation_id),
        (gen_random_uuid(), checkout_row.tenant_id, checkout_row.checkout_id,
         p_receipt_id, NULL, 'system', 'scan_clean', p_object_key, p_correlation_id);

      RETURN jsonb_build_object(
        'kind','recorded',
        'checkoutId',checkout_row.checkout_id,
        'receiptId',p_receipt_id,
        'paymentStatus','receipt_submitted'
      );
    END;
    $function$;

    ALTER FUNCTION public.rinovyx_buyer_record_clean_receipt(bytea,uuid,varchar,char,varchar,bigint,uuid)
      OWNER TO infinyx_rinovyx_buyer_executor;
    REVOKE CREATE ON SCHEMA public FROM infinyx_rinovyx_buyer_executor;
    REVOKE ALL ON FUNCTION public.rinovyx_buyer_record_clean_receipt(bytea,uuid,varchar,char,varchar,bigint,uuid) FROM PUBLIC;
    -- Fail closed: application callers cannot assert that receipt bytes passed an independent scan.
    -- A dedicated verifier identity and independently checked scan attestation are not provisioned here.
    REVOKE ALL ON FUNCTION public.rinovyx_buyer_record_clean_receipt(bytea,uuid,varchar,char,varchar,bigint,uuid) FROM infinyx_app;

    REVOKE INSERT ON public.rinovyx_buyer_payment_receipts,
      public.rinovyx_buyer_payment_review_events FROM infinyx_app;
  `);
};

exports.down = () => {
  throw new Error('Migration 049 is forward-only; buyer payment evidence and capability history must not be destructively rolled back.');
};
