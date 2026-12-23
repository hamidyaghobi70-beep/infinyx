exports.shorthands = undefined;

/**
 * Adds a durable, tenant-bound 30-day seller-social attribution touch.
 *
 * The 30-minute proof remains a separate single-use order-intent credential.
 * A host-only opaque browser cookie carries only a random visitor token; the
 * database stores its SHA-256 digest and the server-issued referral event.
 */
exports.up = pgm => pgm.sql(`
  CREATE TABLE public.rinovyx_storefront_attribution_touches (
    touch_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id text NOT NULL,
    link_id uuid NOT NULL,
    visitor_digest_hex varchar(64) NOT NULL
      CHECK (visitor_digest_hex ~ '^[a-f0-9]{64}$'),
    channel varchar(24) NOT NULL DEFAULT 'seller_social'
      CHECK (channel = 'seller_social'),
    issued_at timestamptz NOT NULL,
    expires_at timestamptz NOT NULL,
    CONSTRAINT rinovyx_storefront_attribution_touch_window
      CHECK (expires_at = issued_at + interval '30 days'),
    CONSTRAINT rinovyx_storefront_attribution_touch_link_fk
      FOREIGN KEY (tenant_id, link_id)
      REFERENCES public.rinovyx_growth_links(tenant_id, link_id)
      ON DELETE RESTRICT
  );

  CREATE INDEX rinovyx_storefront_attribution_touch_lookup_idx
    ON public.rinovyx_storefront_attribution_touches
      (tenant_id, visitor_digest_hex, issued_at DESC, touch_id DESC)
    INCLUDE (link_id, expires_at);

  ALTER TABLE public.rinovyx_storefront_attribution_touches ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.rinovyx_storefront_attribution_touches FORCE ROW LEVEL SECURITY;
  CREATE POLICY rinovyx_storefront_attribution_touch_tenant_scope
    ON public.rinovyx_storefront_attribution_touches
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

  REVOKE ALL ON public.rinovyx_storefront_attribution_touches FROM PUBLIC, infinyx_app;

  CREATE FUNCTION public.rinovyx_reject_storefront_attribution_touch_mutation()
  RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $function$
  BEGIN
    RAISE EXCEPTION 'Storefront attribution touch evidence is immutable'
      USING ERRCODE = '55000';
  END;
  $function$;

  REVOKE ALL ON FUNCTION public.rinovyx_reject_storefront_attribution_touch_mutation()
    FROM PUBLIC, infinyx_app;

  CREATE TRIGGER rinovyx_storefront_attribution_touch_immutable
    BEFORE UPDATE OR DELETE ON public.rinovyx_storefront_attribution_touches
    FOR EACH ROW
    EXECUTE FUNCTION public.rinovyx_reject_storefront_attribution_touch_mutation();

  CREATE FUNCTION public.rinovyx_issue_storefront_attribution_proof_with_continuity(
    requested_slug text,
    requested_link_code varchar(24),
    requested_proof_digest_hex text,
    requested_visitor_digest_hex text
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
    issued_at timestamptz;
  BEGIN
    IF requested_slug IS NULL OR requested_slug !~ '^[a-z0-9][a-z0-9-]{0,38}[a-z0-9]$'
       OR requested_link_code IS NULL OR requested_link_code !~ '^[A-F0-9]{16,24}$'
       OR requested_proof_digest_hex IS NULL
       OR requested_proof_digest_hex !~ '^[a-f0-9]{64}$'
       OR requested_visitor_digest_hex IS NULL
       OR requested_visitor_digest_hex !~ '^[a-f0-9]{64}$' THEN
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

    IF resolved_tenant_id IS NULL THEN
      RETURN false;
    END IF;

    issued_at := clock_timestamp();

    INSERT INTO public.rinovyx_storefront_attribution_proofs
      (proof_digest_hex, tenant_id, link_id, issued_at, expires_at)
    VALUES
      (requested_proof_digest_hex, resolved_tenant_id, resolved_link_id,
       issued_at, issued_at + interval '30 minutes')
    ON CONFLICT (proof_digest_hex) DO NOTHING;

    IF NOT FOUND THEN
      RETURN false;
    END IF;

    INSERT INTO public.rinovyx_storefront_attribution_touches
      (tenant_id, link_id, visitor_digest_hex, channel, issued_at, expires_at)
    VALUES
      (resolved_tenant_id, resolved_link_id, requested_visitor_digest_hex,
       'seller_social', issued_at, issued_at + interval '30 days');

    RETURN true;
  END;
  $function$;

  REVOKE ALL ON FUNCTION public.rinovyx_issue_storefront_attribution_proof_with_continuity(
    text, varchar, text, text
  ) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.rinovyx_issue_storefront_attribution_proof_with_continuity(
    text, varchar, text, text
  ) TO infinyx_app;

  REVOKE ALL ON FUNCTION public.rinovyx_issue_storefront_attribution_proof(text, varchar, text)
    FROM PUBLIC, infinyx_app;

  CREATE OR REPLACE FUNCTION public.rinovyx_apply_storefront_attribution_before_order_snapshot()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, public
  SET row_security = off
  AS $function$
  DECLARE
    requested_digest text;
    requested_visitor_digest text;
    proof_row record;
    touch_row record;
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
    IF requested_digest IS NOT NULL AND requested_digest ~ '^[a-f0-9]{64}$' THEN
      SELECT proof.link_id, proof.issued_at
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

      IF FOUND THEN
        UPDATE public.customers
           SET acquisition_class = 'seller_owned_channel',
               acquisition_channel = 'other',
               acquisition_evidence_id = proof_row.link_id,
               acquisition_recorded_at = proof_row.issued_at,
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
      END IF;
    END IF;

    requested_visitor_digest :=
      NULLIF(current_setting('app.rinovyx_attribution_visitor_digest', true), '');
    IF requested_visitor_digest IS NULL
       OR requested_visitor_digest !~ '^[a-f0-9]{64}$' THEN
      RETURN NEW;
    END IF;

    SELECT touch.link_id, touch.issued_at
      INTO touch_row
      FROM public.rinovyx_storefront_attribution_touches touch
     WHERE touch.tenant_id = NEW.tenant_id
       AND touch.visitor_digest_hex = requested_visitor_digest
       AND touch.channel = 'seller_social'
       AND touch.expires_at > clock_timestamp()
     ORDER BY touch.issued_at DESC, touch.touch_id DESC
     LIMIT 1;

    IF NOT FOUND THEN
      RETURN NEW;
    END IF;

    UPDATE public.customers
       SET acquisition_class = 'seller_owned_channel',
           acquisition_channel = 'other',
           acquisition_evidence_id = touch_row.link_id,
           acquisition_recorded_at = touch_row.issued_at,
           acquisition_actor = 'seller',
           updated_at = clock_timestamp()
     WHERE tenant_id = NEW.tenant_id
       AND customer_id = NEW.customer_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Attribution continuity customer binding failed' USING ERRCODE = '23503';
    END IF;

    RETURN NEW;
  END;
  $function$;

  COMMENT ON FUNCTION public.rinovyx_apply_storefront_attribution_before_order_snapshot()
    IS 'Consumes a 30-minute single-use seller-social proof when present; otherwise uses the latest server-recorded tenant-bound seller-social landing touch within 30 days. Missing or unavailable evidence leaves provenance unknown; contact disclosure remains independently gated.';

  CREATE FUNCTION public.rinovyx_submit_encrypted_deposit_order_intent_with_attribution_continuity(
    requested_slug text,
    buyer_name text,
    buyer_email text,
    buyer_phone text,
    buyer_notes text,
    buyer_address text,
    buyer_postal_code text,
    requested_items jsonb,
    request_idempotency_key text,
    request_digest text,
    buyer_terms_version text,
    contact_sharing_accepted boolean,
    requested_attribution_proof_digest text,
    requested_visitor_digest_hex text
  )
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, public
  AS $function$
  DECLARE
    order_result jsonb;
  BEGIN
    PERFORM set_config(
      'app.rinovyx_attribution_visitor_digest',
      CASE
        WHEN requested_visitor_digest_hex ~ '^[a-f0-9]{64}$'
        THEN requested_visitor_digest_hex
        ELSE ''
      END,
      true
    );

    order_result := public.rinovyx_submit_encrypted_deposit_order_intent(
      requested_slug, buyer_name, buyer_email, buyer_phone, buyer_notes,
      buyer_address, buyer_postal_code, requested_items, request_idempotency_key,
      request_digest, buyer_terms_version, contact_sharing_accepted,
      requested_attribution_proof_digest
    );

    PERFORM set_config('app.rinovyx_attribution_visitor_digest', '', true);
    RETURN order_result;
  END;
  $function$;

  REVOKE ALL ON FUNCTION public.rinovyx_submit_encrypted_deposit_order_intent_with_attribution_continuity(
    text, text, text, text, text, text, text, jsonb, text, text, text, boolean, text, text
  ) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.rinovyx_submit_encrypted_deposit_order_intent_with_attribution_continuity(
    text, text, text, text, text, text, text, jsonb, text, text, text, boolean, text, text
  ) TO infinyx_app;

  COMMENT ON FUNCTION public.rinovyx_submit_encrypted_deposit_order_intent_with_attribution_continuity(
    text, text, text, text, text, text, text, jsonb, text, text, text, boolean, text, text
  ) IS 'Sets the opaque visitor digest for a tenant-bound 30-day attribution lookup, then delegates order creation and optional 30-minute proof consumption to the existing encrypted order writer.';
`);

exports.down = () => {
  throw new Error('Migration 160 is forward-only: 30-day attribution touch evidence and immutable order provenance must not be removed.');
};
