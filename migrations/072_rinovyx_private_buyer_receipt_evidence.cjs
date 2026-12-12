exports.shorthands = undefined;

/**
 * Private buyer receipt evidence metadata.
 *
 * The application may record evidence only after it has verified a completed
 * upload to private object storage. The seller runtime role receives no table
 * access; a narrow SECURITY DEFINER function binds evidence to an unexpired
 * buyer order token and a confirmed/fulfilled storefront order.
 */
exports.up = pgm => {
  pgm.sql(`
    CREATE TABLE public.rinovyx_private_buyer_receipt_evidence (
      evidence_id uuid PRIMARY KEY,
      tenant_id text NOT NULL,
      order_id uuid NOT NULL,
      object_key varchar(256) NOT NULL UNIQUE,
      content_type varchar(64) NOT NULL,
      byte_size bigint NOT NULL,
      sha256 bytea NOT NULL,
      evidence_status varchar(16) NOT NULL DEFAULT 'submitted',
      submitted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      CONSTRAINT rinovyx_private_buyer_receipt_order_fk
        FOREIGN KEY (tenant_id, order_id)
        REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT,
      CONSTRAINT rinovyx_private_buyer_receipt_type
        CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
      CONSTRAINT rinovyx_private_buyer_receipt_size
        CHECK (byte_size BETWEEN 1 AND 5242880),
      CONSTRAINT rinovyx_private_buyer_receipt_hash
        CHECK (octet_length(sha256) = 32),
      CONSTRAINT rinovyx_private_buyer_receipt_status
        CHECK (evidence_status IN ('submitted', 'verified', 'rejected'))
    );

    CREATE INDEX rinovyx_private_buyer_receipt_order_idx
      ON public.rinovyx_private_buyer_receipt_evidence (tenant_id, order_id, submitted_at DESC);

    CREATE TABLE public.rinovyx_private_buyer_receipt_evidence_history (
      event_id uuid PRIMARY KEY,
      evidence_id uuid NOT NULL
        REFERENCES public.rinovyx_private_buyer_receipt_evidence(evidence_id) ON DELETE RESTRICT,
      tenant_id text NOT NULL,
      order_id uuid NOT NULL,
      event_type varchar(16) NOT NULL,
      actor_type varchar(16) NOT NULL,
      occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      CONSTRAINT rinovyx_private_buyer_receipt_history_type
        CHECK (event_type IN ('submitted', 'verified', 'rejected')),
      CONSTRAINT rinovyx_private_buyer_receipt_history_actor
        CHECK (actor_type IN ('buyer', 'system', 'finance'))
    );

    CREATE INDEX rinovyx_private_buyer_receipt_history_order_idx
      ON public.rinovyx_private_buyer_receipt_evidence_history (tenant_id, order_id, occurred_at);

    ALTER TABLE public.rinovyx_private_buyer_receipt_evidence ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rinovyx_private_buyer_receipt_evidence FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_private_buyer_receipt_evidence_tenant_scope
      ON public.rinovyx_private_buyer_receipt_evidence
      USING (tenant_id IS NOT DISTINCT FROM NULLIF(current_setting('app.tenant_id', true), ''))
      WITH CHECK (tenant_id IS NOT DISTINCT FROM NULLIF(current_setting('app.tenant_id', true), ''));

    ALTER TABLE public.rinovyx_private_buyer_receipt_evidence_history ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rinovyx_private_buyer_receipt_evidence_history FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_private_buyer_receipt_history_tenant_scope
      ON public.rinovyx_private_buyer_receipt_evidence_history
      USING (tenant_id IS NOT DISTINCT FROM NULLIF(current_setting('app.tenant_id', true), ''))
      WITH CHECK (tenant_id IS NOT DISTINCT FROM NULLIF(current_setting('app.tenant_id', true), ''));

    REVOKE ALL ON public.rinovyx_private_buyer_receipt_evidence FROM PUBLIC, infinyx_app;
    REVOKE ALL ON public.rinovyx_private_buyer_receipt_evidence_history FROM PUBLIC, infinyx_app;

    CREATE FUNCTION public.rinovyx_record_buyer_receipt_evidence(
      requested_token_hash bytea,
      requested_object_key text,
      requested_content_type text,
      requested_byte_size bigint,
      requested_sha256 bytea
    )
    RETURNS uuid
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    DECLARE
      target_tenant_id text;
      target_order_id uuid;
      new_evidence_id uuid := gen_random_uuid();
    BEGIN
      IF requested_token_hash IS NULL OR octet_length(requested_token_hash) <> 32
         OR requested_content_type IS NULL
         OR requested_content_type NOT IN ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')
         OR requested_byte_size IS NULL OR requested_byte_size NOT BETWEEN 1 AND 5242880
         OR requested_sha256 IS NULL OR octet_length(requested_sha256) <> 32
         OR requested_object_key IS NULL OR length(requested_object_key) > 256 THEN
        RAISE EXCEPTION 'Invalid buyer receipt evidence metadata' USING ERRCODE = '22023';
      END IF;

      SELECT confirmation.tenant_id, confirmation.order_id
        INTO target_tenant_id, target_order_id
        FROM public.rinovyx_public_order_receipt_confirmations confirmation
        JOIN public.orders orders
          ON orders.tenant_id = confirmation.tenant_id
         AND orders.order_id = confirmation.order_id
       WHERE confirmation.token_hash = requested_token_hash
         AND confirmation.expires_at > clock_timestamp()
         AND orders.order_origin = 'storefront'
         AND orders.status IN ('confirmed', 'fulfilled')
       FOR UPDATE OF orders;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'Buyer receipt authorization is invalid or order is not payable'
          USING ERRCODE = '42501';
      END IF;

      IF requested_object_key !~ (
        '^buyer-receipts/' || target_order_id::text ||
        '/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
      ) THEN
        RAISE EXCEPTION 'Buyer receipt object key is not bound to the authorized order'
          USING ERRCODE = '22023';
      END IF;

      INSERT INTO public.rinovyx_private_buyer_receipt_evidence
        (evidence_id, tenant_id, order_id, object_key, content_type, byte_size, sha256)
      VALUES
        (new_evidence_id, target_tenant_id, target_order_id, requested_object_key,
         requested_content_type, requested_byte_size, requested_sha256);

      INSERT INTO public.rinovyx_private_buyer_receipt_evidence_history
        (event_id, evidence_id, tenant_id, order_id, event_type, actor_type)
      VALUES
        (gen_random_uuid(), new_evidence_id, target_tenant_id, target_order_id, 'submitted', 'buyer');

      RETURN new_evidence_id;
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.rinovyx_record_buyer_receipt_evidence(bytea, text, text, bigint, bytea) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_record_buyer_receipt_evidence(bytea, text, text, bigint, bytea) TO infinyx_app;
  `);
};

exports.down = () => {
  throw new Error('Migration 072 is forward-only to preserve private buyer receipt evidence and audit history.');
};
