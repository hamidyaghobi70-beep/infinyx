exports.shorthands = undefined;

/**
 * Trusted, single-use seller referral proof for storefront order attribution.
 * Invalid or absent proofs leave acquisition provenance unknown. The existing
 * buyer-contact gate (migration 083) remains unchanged and fail-closed.
 */
exports.up = pgm => {
  pgm.sql(`
    CREATE TABLE public.rinovyx_storefront_attribution_proofs (
      proof_digest_hex varchar(64) PRIMARY KEY
        CHECK (proof_digest_hex ~ '^[a-f0-9]{64}$'),
      tenant_id text NOT NULL,
      link_id uuid NOT NULL,
      issued_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      expires_at timestamptz NOT NULL,
      consumed_at timestamptz,
      consumed_order_id uuid,
      CONSTRAINT rinovyx_storefront_attribution_proof_expiry
        CHECK (expires_at > issued_at AND expires_at <= issued_at + interval '30 minutes'),
      CONSTRAINT rinovyx_storefront_attribution_proof_consumption
        CHECK ((consumed_at IS NULL AND consumed_order_id IS NULL)
            OR (consumed_at IS NOT NULL AND consumed_order_id IS NOT NULL)),
      CONSTRAINT rinovyx_storefront_attribution_proof_link_fk
        FOREIGN KEY (tenant_id, link_id)
        REFERENCES public.rinovyx_growth_links(tenant_id, link_id) ON DELETE RESTRICT,
      CONSTRAINT rinovyx_storefront_attribution_proof_order_fk
        FOREIGN KEY (tenant_id, consumed_order_id)
        REFERENCES public.orders(tenant_id, order_id)
        ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED
    );

    CREATE INDEX rinovyx_storefront_attribution_proofs_expiry_idx
      ON public.rinovyx_storefront_attribution_proofs(expires_at)
      WHERE consumed_at IS NULL;

    ALTER TABLE public.rinovyx_storefront_attribution_proofs ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rinovyx_storefront_attribution_proofs FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_storefront_attribution_proofs_tenant_scope
      ON public.rinovyx_storefront_attribution_proofs
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

    REVOKE ALL ON public.rinovyx_storefront_attribution_proofs FROM PUBLIC, infinyx_app;

    CREATE FUNCTION public.rinovyx_issue_storefront_attribution_proof(
      requested_slug text,
      requested_link_code varchar(24),
      requested_proof_digest_hex text
    )
    RETURNS boolean
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    DECLARE
      resolved_tenant_id text;
      resolved_link_id uuid;
    BEGIN
      IF requested_slug IS NULL OR requested_slug !~ '^[a-z0-9][a-z0-9-]{0,38}[a-z0-9]$'
         OR requested_link_code IS NULL OR requested_link_code !~ '^[A-F0-9]{16,24}$'
         OR requested_proof_digest_hex IS NULL
         OR requested_proof_digest_hex !~ '^[a-f0-9]{64}$' THEN
        RETURN false;
      END IF;

      SELECT tenant.id, growth_link.link_id
        INTO resolved_tenant_id, resolved_link_id
        FROM public.tenants tenant
        JOIN public.rinovyx_growth_links growth_link
          ON growth_link.tenant_id = tenant.id
       WHERE tenant.storefront_slug = requested_slug
         AND tenant.storefront_status = 'published'
         AND growth_link.link_code = requested_link_code
         AND growth_link.disabled_at IS NULL
         AND (growth_link.expires_at IS NULL OR growth_link.expires_at > clock_timestamp())
         AND growth_link.channel IN ('seller_social','customer_referral','seller_referral','partner','offline_qr')
       FOR SHARE OF tenant, growth_link;

      IF resolved_tenant_id IS NULL THEN RETURN false; END IF;

      INSERT INTO public.rinovyx_storefront_attribution_proofs
        (proof_digest_hex, tenant_id, link_id, issued_at, expires_at)
      SELECT requested_proof_digest_hex, resolved_tenant_id, resolved_link_id,
             issued_at, issued_at + interval '30 minutes'
        FROM (SELECT clock_timestamp() AS issued_at) AS issuance
      ON CONFLICT (proof_digest_hex) DO NOTHING;

      RETURN FOUND;
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.rinovyx_issue_storefront_attribution_proof(text, varchar, text) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_issue_storefront_attribution_proof(text, varchar, text) TO infinyx_app;

    -- Seller-entered CRM campaign codes are assertions, not proof of referral arrival.
    -- Keep the old API callable, but it can no longer elevate acquisition provenance.
    CREATE OR REPLACE FUNCTION public.rinovyx_record_seller_campaign_acquisition(
      requested_tenant_id text,
      requested_customer_id uuid,
      requested_campaign_id uuid
    )
    RETURNS boolean
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    BEGIN
      RETURN false;
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.rinovyx_record_seller_campaign_acquisition(text, uuid, uuid) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_record_seller_campaign_acquisition(text, uuid, uuid) TO infinyx_app;

    -- This trigger runs alphabetically before the existing order-provenance
    -- snapshot trigger. It validates and consumes the proof before that snapshot
    -- is taken. The deferred FK permits the order id to be recorded here.
    CREATE FUNCTION public.rinovyx_apply_storefront_attribution_before_order_snapshot()
    RETURNS trigger
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    DECLARE
      requested_digest text;
      proof_row record;
    BEGIN
      IF NEW.order_origin IS DISTINCT FROM 'storefront' OR NEW.customer_id IS NULL THEN
        RETURN NEW;
      END IF;

      requested_digest := NULLIF(current_setting('app.rinovyx_attribution_proof_digest', true), '');
      IF requested_digest IS NULL OR requested_digest !~ '^[a-f0-9]{64}$' THEN
        RETURN NEW;
      END IF;

      SELECT proof.link_id, growth_link.channel
        INTO proof_row
        FROM public.rinovyx_storefront_attribution_proofs proof
        JOIN public.rinovyx_growth_links growth_link
          ON growth_link.tenant_id = proof.tenant_id
         AND growth_link.link_id = proof.link_id
       WHERE proof.proof_digest_hex = requested_digest
         AND proof.tenant_id = NEW.tenant_id
         AND proof.consumed_at IS NULL
         AND proof.expires_at > clock_timestamp()
         AND growth_link.disabled_at IS NULL
         AND (growth_link.expires_at IS NULL OR growth_link.expires_at > clock_timestamp())
         AND growth_link.channel IN ('seller_social','customer_referral','seller_referral','partner','offline_qr')
       FOR UPDATE OF proof, growth_link;

      IF NOT FOUND THEN
        RETURN NEW;
      END IF;

      UPDATE public.customers
         SET acquisition_class = 'seller_owned_channel',
             acquisition_channel = CASE proof_row.channel
               WHEN 'customer_referral' THEN 'referral'
               WHEN 'seller_referral' THEN 'referral'
               WHEN 'offline_qr' THEN 'offline'
               ELSE 'other'
             END,
             acquisition_evidence_id = proof_row.link_id,
             acquisition_recorded_at = clock_timestamp(),
             acquisition_actor = 'seller',
             updated_at = clock_timestamp()
       WHERE tenant_id = NEW.tenant_id
         AND customer_id = NEW.customer_id;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'Attribution proof customer binding failed' USING ERRCODE = '23503';
      END IF;

      UPDATE public.rinovyx_storefront_attribution_proofs
         SET consumed_at = clock_timestamp(),
             consumed_order_id = NEW.order_id
       WHERE proof_digest_hex = requested_digest
         AND tenant_id = NEW.tenant_id
         AND consumed_at IS NULL
         AND consumed_order_id IS NULL;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'Attribution proof was concurrently consumed' USING ERRCODE = '23505';
      END IF;

      RETURN NEW;
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.rinovyx_apply_storefront_attribution_before_order_snapshot() FROM PUBLIC, infinyx_app;

    CREATE TRIGGER a_rinovyx_storefront_attribution_before_order_snapshot
      BEFORE INSERT ON public.orders
      FOR EACH ROW
      EXECUTE FUNCTION public.rinovyx_apply_storefront_attribution_before_order_snapshot();

    -- Deferred order-total validation runs after the SECURITY DEFINER writer
    -- returns to the application role. It must read the committed-in-transaction
    -- order and item snapshots under a tightly scoped definer context.
    ALTER FUNCTION public.validate_order_item_totals() SECURITY DEFINER;
    ALTER FUNCTION public.validate_order_item_totals() SET search_path = pg_catalog, public;
    ALTER FUNCTION public.validate_order_item_totals() SET row_security = off;
    REVOKE ALL ON FUNCTION public.validate_order_item_totals() FROM PUBLIC, infinyx_app;

    -- The public application path must use this wrapper. It sets a transaction-
    -- local digest, delegates to the existing encrypted order writer, and clears
    -- the setting. The BEFORE INSERT trigger above performs proof consumption
    -- and customer provenance before the immutable order snapshot trigger runs.
    CREATE FUNCTION public.rinovyx_submit_encrypted_direct_settlement_order_intent(
      requested_slug text,
      buyer_name text,
      buyer_email text,
      buyer_phone text,
      buyer_notes text,
      requested_items jsonb,
      request_idempotency_key text,
      request_digest text,
      buyer_terms_version text,
      contact_sharing_accepted boolean,
      requested_attribution_proof_digest text
    )
    RETURNS jsonb
    LANGUAGE plpgsql
    SECURITY INVOKER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    DECLARE
      order_result jsonb;
    BEGIN
      PERFORM set_config(
        'app.rinovyx_attribution_proof_digest',
        CASE
          WHEN requested_attribution_proof_digest ~ '^[a-f0-9]{64}$'
          THEN requested_attribution_proof_digest
          ELSE ''
        END,
        true
      );

      order_result := public.rinovyx_submit_encrypted_direct_settlement_order_intent(
        requested_slug, buyer_name, buyer_email, buyer_phone, buyer_notes,
        requested_items, request_idempotency_key, request_digest,
        buyer_terms_version, contact_sharing_accepted
      );

      PERFORM set_config('app.rinovyx_attribution_proof_digest', '', true);
      RETURN order_result;
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.rinovyx_submit_encrypted_direct_settlement_order_intent(
      text, text, text, text, text, jsonb, text, text, text, boolean
    ) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_submit_encrypted_direct_settlement_order_intent(
      text, text, text, text, text, jsonb, text, text, text, boolean
    ) TO infinyx_app;
    -- The wrapper is SECURITY DEFINER; grant its migration-time owner the
    -- ability to delegate to the underlying encrypted writer.
    GRANT EXECUTE ON FUNCTION public.rinovyx_submit_encrypted_direct_settlement_order_intent(
      text, text, text, text, text, jsonb, text, text, text, boolean
    ) TO CURRENT_USER;
    REVOKE ALL ON FUNCTION public.rinovyx_submit_encrypted_direct_settlement_order_intent(
      text, text, text, text, text, jsonb, text, text, text, boolean, text
    ) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_submit_encrypted_direct_settlement_order_intent(
      text, text, text, text, text, jsonb, text, text, text, boolean, text
    ) TO infinyx_app;
  `);
};

exports.down = () => {
  throw new Error('Migration 084 is forward-only to preserve consumed referral attribution evidence and immutable order provenance.');
};
