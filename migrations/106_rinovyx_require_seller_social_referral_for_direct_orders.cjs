exports.shorthands = undefined;

/**
 * Direct seller order requests require a valid, single-use seller_social link.
 * Marketplace, plain storefront and unknown-origin visitors may browse but
 * cannot submit a direct-contact order request. Buyer contact disclosure stays
 * independently gated by the immutable acquisition snapshot.
 */
exports.up = pgm => {
  pgm.sql(`
    CREATE OR REPLACE FUNCTION public.rinovyx_issue_storefront_attribution_proof(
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
         AND growth_link.channel = 'seller_social'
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

    CREATE OR REPLACE FUNCTION public.rinovyx_apply_storefront_attribution_before_order_snapshot()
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
      IF NEW.order_origin IS DISTINCT FROM 'storefront' THEN
        RETURN NEW;
      END IF;

      IF NEW.customer_id IS NULL THEN
        RAISE EXCEPTION 'A storefront order must be bound to a customer and seller-social referral'
          USING ERRCODE = '42501';
      END IF;

      requested_digest := NULLIF(current_setting('app.rinovyx_attribution_proof_digest', true), '');
      IF requested_digest IS NULL OR requested_digest !~ '^[a-f0-9]{64}$' THEN
        RAISE EXCEPTION 'A valid seller-social storefront referral is required'
          USING ERRCODE = '42501';
      END IF;

      SELECT proof.link_id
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
         AND growth_link.channel = 'seller_social'
       FOR UPDATE OF proof, growth_link;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'Seller-social storefront referral is invalid, expired or already used'
          USING ERRCODE = '42501';
      END IF;

      UPDATE public.customers
         SET acquisition_class = 'seller_owned_channel',
             acquisition_channel = 'other',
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
    COMMENT ON FUNCTION public.rinovyx_apply_storefront_attribution_before_order_snapshot()
      IS 'Every direct storefront order requires an unexpired, single-use seller_social referral proof; missing or invalid proof aborts order creation.';
  `);
};

exports.down = () => {
  throw new Error('Migration 101 is forward-only: weakening the seller-referral order gate would re-enable direct buyer-contact requests from unknown acquisition sources.');
};
