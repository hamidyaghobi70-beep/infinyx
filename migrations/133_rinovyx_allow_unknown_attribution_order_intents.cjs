exports.shorthands = undefined;

/**
 * Allows valid storefront order intents to retain unknown provenance when
 * seller-social attribution evidence is absent or unavailable.
 *
 * Only a valid, active, unconsumed, tenant-bound seller_social proof elevates
 * acquisition provenance. The immutable order snapshot and buyer-contact
 * disclosure gates remain unchanged and fail closed.
 */
exports.up = pgm => pgm.sql(`
  CREATE OR REPLACE FUNCTION public.rinovyx_apply_storefront_attribution_before_order_snapshot()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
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

    IF current_user = session_user
       OR current_setting('app.rinovyx_order_intent_authorized', true) IS DISTINCT FROM 'v1' THEN
      RAISE EXCEPTION 'Storefront orders must use the trusted encrypted order-intent writer'
        USING ERRCODE = '42501';
    END IF;

    IF NEW.customer_id IS NULL THEN
      RAISE EXCEPTION 'A storefront order must be bound to a customer'
        USING ERRCODE = '42501';
    END IF;

    requested_digest := NULLIF(current_setting('app.rinovyx_attribution_proof_digest', true), '');
    IF requested_digest IS NULL OR requested_digest !~ '^[a-f0-9]{64}$' THEN
      RETURN NEW;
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
      RETURN NEW;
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

  COMMENT ON FUNCTION public.rinovyx_apply_storefront_attribution_before_order_snapshot()
    IS 'Valid seller_social proof records seller-owned provenance; absent or unavailable proof leaves provenance unknown. Buyer-contact disclosure remains independently gated.';
`);

exports.down = pgm => pgm.sql(`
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

  COMMENT ON FUNCTION public.rinovyx_apply_storefront_attribution_before_order_snapshot()
    IS 'Every direct storefront order requires an unexpired, single-use seller_social referral proof; missing or invalid proof aborts order creation.';
`);
