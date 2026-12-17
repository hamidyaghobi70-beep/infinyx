exports.shorthands = undefined;

/**
 * Adds encrypted delivery address fields to storefront buyer contacts.
 * Plaintext address and postal code are never written to seller-visible rows.
 * Shipping disclosure uses explicit per-order consent; optional contact disclosure remains provenance-gated.
 */
exports.up = pgm => {
  pgm.sql(`
    ALTER TABLE public.orders
      ADD COLUMN buyer_shipping_details_shared_at timestamptz,
      ADD CONSTRAINT orders_shipping_details_consent_pair CHECK (
        buyer_shipping_details_shared_at IS NULL OR (
          order_origin = 'storefront'
          AND buyer_terms_version = 'storefront-direct-settlement-v1'
          AND buyer_terms_accepted_at IS NOT NULL
        )
      );

    CREATE FUNCTION public.rinovyx_set_storefront_shipping_details_consent()
    RETURNS trigger
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    BEGIN
      IF NEW.order_origin = 'storefront'
         AND NULLIF(current_setting('app.rinovyx_buyer_address_ciphertext', true), '') IS NOT NULL THEN
        NEW.buyer_shipping_details_shared_at := clock_timestamp();
      ELSE
        NEW.buyer_shipping_details_shared_at := NULL;
      END IF;
      RETURN NEW;
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.rinovyx_set_storefront_shipping_details_consent() FROM PUBLIC;

    CREATE TRIGGER a_rinovyx_set_storefront_shipping_details_consent
      BEFORE INSERT ON public.orders
      FOR EACH ROW
      EXECUTE FUNCTION public.rinovyx_set_storefront_shipping_details_consent();

    CREATE FUNCTION public.reject_rinovyx_buyer_shipping_details_consent_mutation()
    RETURNS trigger
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    BEGIN
      IF NEW.buyer_shipping_details_shared_at IS DISTINCT FROM OLD.buyer_shipping_details_shared_at THEN
        RAISE EXCEPTION 'Buyer shipping-details consent evidence is immutable' USING ERRCODE = '55000';
      END IF;
      RETURN NEW;
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.reject_rinovyx_buyer_shipping_details_consent_mutation() FROM PUBLIC;

    CREATE TRIGGER rinovyx_buyer_shipping_details_consent_immutable
      BEFORE UPDATE OF buyer_shipping_details_shared_at ON public.orders
      FOR EACH ROW
      EXECUTE FUNCTION public.reject_rinovyx_buyer_shipping_details_consent_mutation();

    ALTER TABLE public.rinovyx_private_buyer_contacts
      ADD COLUMN buyer_address_ciphertext text,
      ADD COLUMN buyer_postal_code_ciphertext text,
      ADD CONSTRAINT rinovyx_buyer_contact_address_ciphertext_shape CHECK (
        buyer_address_ciphertext IS NULL OR
        buyer_address_ciphertext ~ '^v1[.][A-Za-z0-9_-]{16}[.][A-Za-z0-9_-]{22}[.][A-Za-z0-9_-]+$'
      ),
      ADD CONSTRAINT rinovyx_buyer_contact_postal_ciphertext_shape CHECK (
        buyer_postal_code_ciphertext IS NULL OR
        buyer_postal_code_ciphertext ~ '^v1[.][A-Za-z0-9_-]{16}[.][A-Za-z0-9_-]{22}[.][A-Za-z0-9_-]+$'
      );

    CREATE OR REPLACE FUNCTION public.rinovyx_capture_private_website_buyer()
    RETURNS trigger
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    DECLARE
      encrypted_name text;
      encrypted_email text;
      encrypted_phone text;
      encrypted_notes text;
      encrypted_address text;
      encrypted_postal_code text;
    BEGIN
      IF NEW.source = 'website' THEN
        encrypted_name := NULLIF(current_setting('app.rinovyx_buyer_name_ciphertext', true), '');
        encrypted_email := NULLIF(current_setting('app.rinovyx_buyer_email_ciphertext', true), '');
        encrypted_phone := NULLIF(current_setting('app.rinovyx_buyer_phone_ciphertext', true), '');
        encrypted_notes := NULLIF(current_setting('app.rinovyx_buyer_notes_ciphertext', true), '');
        encrypted_address := NULLIF(current_setting('app.rinovyx_buyer_address_ciphertext', true), '');
        encrypted_postal_code := NULLIF(current_setting('app.rinovyx_buyer_postal_code_ciphertext', true), '');

        IF encrypted_name IS NULL
           OR encrypted_name !~ '^v1[.][A-Za-z0-9_-]{16}[.][A-Za-z0-9_-]{22}[.][A-Za-z0-9_-]+$'
           OR (encrypted_email IS NOT NULL AND encrypted_email !~ '^v1[.][A-Za-z0-9_-]{16}[.][A-Za-z0-9_-]{22}[.][A-Za-z0-9_-]+$')
           OR (encrypted_phone IS NOT NULL AND encrypted_phone !~ '^v1[.][A-Za-z0-9_-]{16}[.][A-Za-z0-9_-]{22}[.][A-Za-z0-9_-]+$')
           OR (encrypted_notes IS NOT NULL AND encrypted_notes !~ '^v1[.][A-Za-z0-9_-]{16}[.][A-Za-z0-9_-]{22}[.][A-Za-z0-9_-]*
           OR (encrypted_address IS NOT NULL AND encrypted_address !~ '^v1[.][A-Za-z0-9_-]{16}[.][A-Za-z0-9_-]{22}[.][A-Za-z0-9_-]+$')
           OR (encrypted_postal_code IS NOT NULL AND encrypted_postal_code !~ '^v1[.][A-Za-z0-9_-]{16}[.][A-Za-z0-9_-]{22}[.][A-Za-z0-9_-]+$')
           OR (encrypted_email IS NULL AND encrypted_phone IS NULL) THEN
          RAISE EXCEPTION 'Encrypted buyer contact envelope is missing or invalid' USING ERRCODE = '22023';
        END IF;

        INSERT INTO public.rinovyx_private_buyer_contacts
          (customer_id, tenant_id, buyer_name, buyer_email, buyer_phone, buyer_notes,
           buyer_name_ciphertext, buyer_email_ciphertext, buyer_phone_ciphertext, buyer_notes_ciphertext,
           buyer_address_ciphertext, buyer_postal_code_ciphertext)
        VALUES
          (NEW.customer_id, NEW.tenant_id, 'خریدار خصوصی', NULL, NULL, NULL,
           encrypted_name, encrypted_email, encrypted_phone, encrypted_notes,
           encrypted_address, encrypted_postal_code)
        ON CONFLICT (customer_id) DO NOTHING;

        UPDATE public.customers
           SET name = 'خریدار خصوصی',
               email = NULL,
               phone = NULL,
               notes = NULL,
               updated_at = clock_timestamp()
         WHERE customer_id = NEW.customer_id
           AND tenant_id = NEW.tenant_id;
      END IF;
      RETURN NULL;
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.rinovyx_capture_private_website_buyer() FROM PUBLIC;

    -- This SECURITY DEFINER adapter binds address ciphertext to the same
    -- customer insert performed by the original encrypted order writer.
    CREATE FUNCTION public.rinovyx_submit_encrypted_direct_settlement_order_intent(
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
      contact_sharing_accepted boolean
    )
    RETURNS jsonb
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    DECLARE
      order_result jsonb;
    BEGIN
      IF buyer_address IS NULL
         OR buyer_address !~ '^v1[.][A-Za-z0-9_-]{16}[.][A-Za-z0-9_-]{22}[.][A-Za-z0-9_-]+$'
         OR (buyer_postal_code IS NOT NULL AND
             buyer_postal_code !~ '^v1[.][A-Za-z0-9_-]{16}[.][A-Za-z0-9_-]{22}[.][A-Za-z0-9_-]+$')
         OR contact_sharing_accepted IS DISTINCT FROM true THEN
        RAISE EXCEPTION 'Encrypted buyer delivery address or consent is invalid' USING ERRCODE = '22023';
      END IF;

      PERFORM set_config('app.rinovyx_buyer_address_ciphertext', buyer_address, true);
      PERFORM set_config('app.rinovyx_buyer_postal_code_ciphertext', COALESCE(buyer_postal_code, ''), true);

      order_result := public.rinovyx_submit_encrypted_direct_settlement_order_intent(
        requested_slug, buyer_name, buyer_email, buyer_phone, buyer_notes,
        requested_items, request_idempotency_key, request_digest,
        buyer_terms_version, contact_sharing_accepted
      );

      PERFORM set_config('app.rinovyx_buyer_address_ciphertext', '', true);
      PERFORM set_config('app.rinovyx_buyer_postal_code_ciphertext', '', true);
      RETURN order_result;
    END;
    $function$;

    -- The legacy 10-argument writer and 11-argument attribution wrapper remain
    -- internal implementation details. Public application calls must use the
    -- new address-aware signatures.
    REVOKE ALL ON FUNCTION public.rinovyx_submit_encrypted_direct_settlement_order_intent(
      text, text, text, text, text, jsonb, text, text, text, boolean
    ) FROM PUBLIC, infinyx_app;
    REVOKE ALL ON FUNCTION public.rinovyx_submit_encrypted_direct_settlement_order_intent(
      text, text, text, text, text, jsonb, text, text, text, boolean, text
    ) FROM PUBLIC, infinyx_app;
    REVOKE ALL ON FUNCTION public.rinovyx_submit_direct_settlement_order_intent(
      text, text, text, text, text, jsonb, text, text, text, boolean
    ) FROM PUBLIC, infinyx_app;

    REVOKE ALL ON FUNCTION public.rinovyx_submit_encrypted_direct_settlement_order_intent(
      text, text, text, text, text, text, text, jsonb, text, text, text, boolean
    ) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_submit_encrypted_direct_settlement_order_intent(
      text, text, text, text, text, text, text, jsonb, text, text, text, boolean
    ) TO infinyx_app;

    CREATE OR REPLACE FUNCTION public.rinovyx_get_storefront_buyer_contact_ciphertext(
      requested_tenant_id text,
      requested_order_id uuid
    )
    RETURNS jsonb
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    DECLARE
      customer_identifier uuid;
      contact_row record;
    BEGIN
      IF requested_tenant_id IS NULL
         OR current_setting('app.tenant_id', true) IS DISTINCT FROM requested_tenant_id THEN
        RAISE EXCEPTION 'Buyer contact tenant context mismatch' USING ERRCODE = '42501';
      END IF;

      SELECT orders.customer_id
        INTO customer_identifier
        FROM public.orders
       WHERE orders.tenant_id = requested_tenant_id
         AND orders.order_id = requested_order_id
         AND orders.order_origin = 'storefront'
         AND orders.cancelled_at IS NULL
         AND orders.buyer_contact_shared_at IS NOT NULL
         AND orders.acquisition_class_snapshot = 'seller_owned_channel'
         AND orders.acquisition_actor_snapshot = 'seller'
         AND orders.acquisition_evidence_id_snapshot IS NOT NULL
         AND orders.acquisition_recorded_at_snapshot IS NOT NULL;
      IF NOT FOUND THEN
        RETURN NULL;
      END IF;

      SELECT buyer_name_ciphertext, buyer_phone_ciphertext
        INTO contact_row
        FROM public.rinovyx_private_buyer_contacts
       WHERE tenant_id = requested_tenant_id
         AND customer_id = customer_identifier;
      IF NOT FOUND THEN
        RETURN NULL;
      END IF;

      RETURN jsonb_build_object(
        'name', contact_row.buyer_name_ciphertext,
        'phone', contact_row.buyer_phone_ciphertext
      );
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.rinovyx_get_storefront_buyer_contact_ciphertext(text, uuid) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_get_storefront_buyer_contact_ciphertext(text, uuid) TO infinyx_app;

    CREATE FUNCTION public.rinovyx_get_storefront_buyer_shipping_details_ciphertext(
      requested_tenant_id text,
      requested_order_id uuid
    )
    RETURNS jsonb
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    DECLARE
      customer_identifier uuid;
      shipping_row record;
    BEGIN
      IF requested_tenant_id IS NULL
         OR current_setting('app.tenant_id', true) IS DISTINCT FROM requested_tenant_id THEN
        RAISE EXCEPTION 'Buyer shipping-details tenant context mismatch' USING ERRCODE = '42501';
      END IF;

      SELECT orders.customer_id
        INTO customer_identifier
        FROM public.orders
       WHERE orders.tenant_id = requested_tenant_id
         AND orders.order_id = requested_order_id
         AND orders.order_origin = 'storefront'
         AND orders.cancelled_at IS NULL
         AND orders.buyer_shipping_details_shared_at IS NOT NULL;
      IF NOT FOUND THEN
        RETURN NULL;
      END IF;

      SELECT buyer_name_ciphertext, buyer_phone_ciphertext,
             buyer_address_ciphertext, buyer_postal_code_ciphertext
        INTO shipping_row
        FROM public.rinovyx_private_buyer_contacts
       WHERE tenant_id = requested_tenant_id
         AND customer_id = customer_identifier;
      IF NOT FOUND THEN
        RETURN NULL;
      END IF;

      RETURN jsonb_build_object(
        'name', shipping_row.buyer_name_ciphertext,
        'phone', shipping_row.buyer_phone_ciphertext,
        'address', shipping_row.buyer_address_ciphertext,
        'postalCode', shipping_row.buyer_postal_code_ciphertext
      );
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.rinovyx_get_storefront_buyer_shipping_details_ciphertext(text, uuid) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_get_storefront_buyer_shipping_details_ciphertext(text, uuid) TO infinyx_app;

    CREATE FUNCTION public.rinovyx_submit_encrypted_direct_settlement_order_intent(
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
        buyer_address, buyer_postal_code, requested_items,
        request_idempotency_key, request_digest, buyer_terms_version,
        contact_sharing_accepted
      );

      PERFORM set_config('app.rinovyx_attribution_proof_digest', '', true);
      RETURN order_result;
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.rinovyx_submit_encrypted_direct_settlement_order_intent(
      text, text, text, text, text, text, text, jsonb, text, text, text, boolean, text
    ) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_submit_encrypted_direct_settlement_order_intent(
      text, text, text, text, text, text, text, jsonb, text, text, text, boolean, text
    ) TO infinyx_app;

    COMMENT ON TABLE public.rinovyx_private_buyer_contacts
      IS 'Storefront buyer contact and delivery fields are stored only as AES-256-GCM ciphertext; plaintext columns are fixed redaction placeholders.';

    COMMENT ON FUNCTION public.rinovyx_get_storefront_buyer_contact_ciphertext(text, uuid)
      IS 'Seller-authorized application path returns encrypted buyer contact envelopes only after explicit consent and verified seller-owned acquisition provenance.';

    COMMENT ON FUNCTION public.rinovyx_get_storefront_buyer_shipping_details_ciphertext(text, uuid)
      IS 'Seller-authorized application path returns only encrypted name, phone and delivery address after explicit per-order shipping consent; independent of marketing attribution provenance.';
  `);
};

exports.down = () => {
  throw new Error('Migration 100 is forward-only to preserve encrypted buyer delivery address evidence.');
};
)
           OR (encrypted_address IS NOT NULL AND encrypted_address !~ '^v1[.][A-Za-z0-9_-]{16}[.][A-Za-z0-9_-]{22}[.][A-Za-z0-9_-]+$')
           OR (encrypted_postal_code IS NOT NULL AND encrypted_postal_code !~ '^v1[.][A-Za-z0-9_-]{16}[.][A-Za-z0-9_-]{22}[.][A-Za-z0-9_-]+$')
           OR (encrypted_email IS NULL AND encrypted_phone IS NULL) THEN
          RAISE EXCEPTION 'Encrypted buyer contact envelope is missing or invalid' USING ERRCODE = '22023';
        END IF;

        INSERT INTO public.rinovyx_private_buyer_contacts
          (customer_id, tenant_id, buyer_name, buyer_email, buyer_phone, buyer_notes,
           buyer_name_ciphertext, buyer_email_ciphertext, buyer_phone_ciphertext, buyer_notes_ciphertext,
           buyer_address_ciphertext, buyer_postal_code_ciphertext)
        VALUES
          (NEW.customer_id, NEW.tenant_id, 'خریدار خصوصی', NULL, NULL, NULL,
           encrypted_name, encrypted_email, encrypted_phone, encrypted_notes,
           encrypted_address, encrypted_postal_code)
        ON CONFLICT (customer_id) DO NOTHING;

        UPDATE public.customers
           SET name = 'خریدار خصوصی',
               email = NULL,
               phone = NULL,
               notes = NULL,
               updated_at = clock_timestamp()
         WHERE customer_id = NEW.customer_id
           AND tenant_id = NEW.tenant_id;
      END IF;
      RETURN NULL;
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.rinovyx_capture_private_website_buyer() FROM PUBLIC;

    -- This SECURITY DEFINER adapter binds address ciphertext to the same
    -- customer insert performed by the original encrypted order writer.
    CREATE FUNCTION public.rinovyx_submit_encrypted_direct_settlement_order_intent(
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
      contact_sharing_accepted boolean
    )
    RETURNS jsonb
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    DECLARE
      order_result jsonb;
    BEGIN
      IF buyer_address IS NULL
         OR buyer_address !~ '^v1[.][A-Za-z0-9_-]{16}[.][A-Za-z0-9_-]{22}[.][A-Za-z0-9_-]+$'
         OR (buyer_postal_code IS NOT NULL AND
             buyer_postal_code !~ '^v1[.][A-Za-z0-9_-]{16}[.][A-Za-z0-9_-]{22}[.][A-Za-z0-9_-]+$')
         OR contact_sharing_accepted IS DISTINCT FROM true THEN
        RAISE EXCEPTION 'Encrypted buyer delivery address or consent is invalid' USING ERRCODE = '22023';
      END IF;

      PERFORM set_config('app.rinovyx_buyer_address_ciphertext', buyer_address, true);
      PERFORM set_config('app.rinovyx_buyer_postal_code_ciphertext', COALESCE(buyer_postal_code, ''), true);

      order_result := public.rinovyx_submit_encrypted_direct_settlement_order_intent(
        requested_slug, buyer_name, buyer_email, buyer_phone, buyer_notes,
        requested_items, request_idempotency_key, request_digest,
        buyer_terms_version, contact_sharing_accepted
      );

      PERFORM set_config('app.rinovyx_buyer_address_ciphertext', '', true);
      PERFORM set_config('app.rinovyx_buyer_postal_code_ciphertext', '', true);
      RETURN order_result;
    END;
    $function$;

    -- The legacy 10-argument writer and 11-argument attribution wrapper remain
    -- internal implementation details. Public application calls must use the
    -- new address-aware signatures.
    REVOKE ALL ON FUNCTION public.rinovyx_submit_encrypted_direct_settlement_order_intent(
      text, text, text, text, text, jsonb, text, text, text, boolean
    ) FROM PUBLIC, infinyx_app;
    REVOKE ALL ON FUNCTION public.rinovyx_submit_encrypted_direct_settlement_order_intent(
      text, text, text, text, text, jsonb, text, text, text, boolean, text
    ) FROM PUBLIC, infinyx_app;
    REVOKE ALL ON FUNCTION public.rinovyx_submit_direct_settlement_order_intent(
      text, text, text, text, text, jsonb, text, text, text, boolean
    ) FROM PUBLIC, infinyx_app;

    REVOKE ALL ON FUNCTION public.rinovyx_submit_encrypted_direct_settlement_order_intent(
      text, text, text, text, text, text, text, jsonb, text, text, text, boolean
    ) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_submit_encrypted_direct_settlement_order_intent(
      text, text, text, text, text, text, text, jsonb, text, text, text, boolean
    ) TO infinyx_app;

    CREATE OR REPLACE FUNCTION public.rinovyx_get_storefront_buyer_contact_ciphertext(
      requested_tenant_id text,
      requested_order_id uuid
    )
    RETURNS jsonb
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    DECLARE
      customer_identifier uuid;
      contact_row record;
    BEGIN
      IF requested_tenant_id IS NULL
         OR current_setting('app.tenant_id', true) IS DISTINCT FROM requested_tenant_id THEN
        RAISE EXCEPTION 'Buyer contact tenant context mismatch' USING ERRCODE = '42501';
      END IF;

      SELECT orders.customer_id
        INTO customer_identifier
        FROM public.orders
       WHERE orders.tenant_id = requested_tenant_id
         AND orders.order_id = requested_order_id
         AND orders.order_origin = 'storefront'
         AND orders.cancelled_at IS NULL
         AND orders.buyer_contact_shared_at IS NOT NULL
         AND orders.acquisition_class_snapshot = 'seller_owned_channel'
         AND orders.acquisition_actor_snapshot = 'seller'
         AND orders.acquisition_evidence_id_snapshot IS NOT NULL
         AND orders.acquisition_recorded_at_snapshot IS NOT NULL;
      IF NOT FOUND THEN
        RETURN NULL;
      END IF;

      SELECT buyer_name_ciphertext, buyer_phone_ciphertext
        INTO contact_row
        FROM public.rinovyx_private_buyer_contacts
       WHERE tenant_id = requested_tenant_id
         AND customer_id = customer_identifier;
      IF NOT FOUND THEN
        RETURN NULL;
      END IF;

      RETURN jsonb_build_object(
        'name', contact_row.buyer_name_ciphertext,
        'phone', contact_row.buyer_phone_ciphertext
      );
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.rinovyx_get_storefront_buyer_contact_ciphertext(text, uuid) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_get_storefront_buyer_contact_ciphertext(text, uuid) TO infinyx_app;

    CREATE FUNCTION public.rinovyx_get_storefront_buyer_shipping_details_ciphertext(
      requested_tenant_id text,
      requested_order_id uuid
    )
    RETURNS jsonb
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    DECLARE
      customer_identifier uuid;
      shipping_row record;
    BEGIN
      IF requested_tenant_id IS NULL
         OR current_setting('app.tenant_id', true) IS DISTINCT FROM requested_tenant_id THEN
        RAISE EXCEPTION 'Buyer shipping-details tenant context mismatch' USING ERRCODE = '42501';
      END IF;

      SELECT orders.customer_id
        INTO customer_identifier
        FROM public.orders
       WHERE orders.tenant_id = requested_tenant_id
         AND orders.order_id = requested_order_id
         AND orders.order_origin = 'storefront'
         AND orders.cancelled_at IS NULL
         AND orders.buyer_shipping_details_shared_at IS NOT NULL;
      IF NOT FOUND THEN
        RETURN NULL;
      END IF;

      SELECT buyer_name_ciphertext, buyer_phone_ciphertext,
             buyer_address_ciphertext, buyer_postal_code_ciphertext
        INTO shipping_row
        FROM public.rinovyx_private_buyer_contacts
       WHERE tenant_id = requested_tenant_id
         AND customer_id = customer_identifier;
      IF NOT FOUND THEN
        RETURN NULL;
      END IF;

      RETURN jsonb_build_object(
        'name', shipping_row.buyer_name_ciphertext,
        'phone', shipping_row.buyer_phone_ciphertext,
        'address', shipping_row.buyer_address_ciphertext,
        'postalCode', shipping_row.buyer_postal_code_ciphertext
      );
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.rinovyx_get_storefront_buyer_shipping_details_ciphertext(text, uuid) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_get_storefront_buyer_shipping_details_ciphertext(text, uuid) TO infinyx_app;

    CREATE FUNCTION public.rinovyx_submit_encrypted_direct_settlement_order_intent(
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
        buyer_address, buyer_postal_code, requested_items,
        request_idempotency_key, request_digest, buyer_terms_version,
        contact_sharing_accepted
      );

      PERFORM set_config('app.rinovyx_attribution_proof_digest', '', true);
      RETURN order_result;
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.rinovyx_submit_encrypted_direct_settlement_order_intent(
      text, text, text, text, text, text, text, jsonb, text, text, text, boolean, text
    ) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_submit_encrypted_direct_settlement_order_intent(
      text, text, text, text, text, text, text, jsonb, text, text, text, boolean, text
    ) TO infinyx_app;

    COMMENT ON TABLE public.rinovyx_private_buyer_contacts
      IS 'Storefront buyer contact and delivery fields are stored only as AES-256-GCM ciphertext; plaintext columns are fixed redaction placeholders.';

    COMMENT ON FUNCTION public.rinovyx_get_storefront_buyer_contact_ciphertext(text, uuid)
      IS 'Seller-authorized application path returns encrypted buyer contact envelopes only after explicit consent and verified seller-owned acquisition provenance.';

    COMMENT ON FUNCTION public.rinovyx_get_storefront_buyer_shipping_details_ciphertext(text, uuid)
      IS 'Seller-authorized application path returns only encrypted name, phone and delivery address after explicit per-order shipping consent; independent of marketing attribution provenance.';
  `);
};

exports.down = () => {
  throw new Error('Migration 100 is forward-only to preserve encrypted buyer delivery address evidence.');
};
)
           OR (encrypted_address IS NOT NULL AND encrypted_address !~ '^v1[.][A-Za-z0-9_-]{16}[.][A-Za-z0-9_-]{22}[.][A-Za-z0-9_-]+$')
           OR (encrypted_postal_code IS NOT NULL AND encrypted_postal_code !~ '^v1[.][A-Za-z0-9_-]{16}[.][A-Za-z0-9_-]{22}[.][A-Za-z0-9_-]+$')
           OR (encrypted_email IS NULL AND encrypted_phone IS NULL) THEN
          RAISE EXCEPTION 'Encrypted buyer contact envelope is missing or invalid' USING ERRCODE = '22023';
        END IF;

        INSERT INTO public.rinovyx_private_buyer_contacts
          (customer_id, tenant_id, buyer_name, buyer_email, buyer_phone, buyer_notes,
           buyer_name_ciphertext, buyer_email_ciphertext, buyer_phone_ciphertext, buyer_notes_ciphertext,
           buyer_address_ciphertext, buyer_postal_code_ciphertext)
        VALUES
          (NEW.customer_id, NEW.tenant_id, 'خریدار خصوصی', NULL, NULL, NULL,
           encrypted_name, encrypted_email, encrypted_phone, encrypted_notes,
           encrypted_address, encrypted_postal_code)
        ON CONFLICT (customer_id) DO NOTHING;

        UPDATE public.customers
           SET name = 'خریدار خصوصی',
               email = NULL,
               phone = NULL,
               notes = NULL,
               updated_at = clock_timestamp()
         WHERE customer_id = NEW.customer_id
           AND tenant_id = NEW.tenant_id;
      END IF;
      RETURN NULL;
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.rinovyx_capture_private_website_buyer() FROM PUBLIC;

    -- This SECURITY DEFINER adapter binds address ciphertext to the same
    -- customer insert performed by the original encrypted order writer.
    CREATE FUNCTION public.rinovyx_submit_encrypted_direct_settlement_order_intent(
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
      contact_sharing_accepted boolean
    )
    RETURNS jsonb
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    DECLARE
      order_result jsonb;
    BEGIN
      IF buyer_address IS NULL
         OR buyer_address !~ '^v1[.][A-Za-z0-9_-]{16}[.][A-Za-z0-9_-]{22}[.][A-Za-z0-9_-]+$'
         OR (buyer_postal_code IS NOT NULL AND
             buyer_postal_code !~ '^v1[.][A-Za-z0-9_-]{16}[.][A-Za-z0-9_-]{22}[.][A-Za-z0-9_-]+$')
         OR contact_sharing_accepted IS DISTINCT FROM true THEN
        RAISE EXCEPTION 'Encrypted buyer delivery address or consent is invalid' USING ERRCODE = '22023';
      END IF;

      PERFORM set_config('app.rinovyx_buyer_address_ciphertext', buyer_address, true);
      PERFORM set_config('app.rinovyx_buyer_postal_code_ciphertext', COALESCE(buyer_postal_code, ''), true);

      order_result := public.rinovyx_submit_encrypted_direct_settlement_order_intent(
        requested_slug, buyer_name, buyer_email, buyer_phone, buyer_notes,
        requested_items, request_idempotency_key, request_digest,
        buyer_terms_version, contact_sharing_accepted
      );

      PERFORM set_config('app.rinovyx_buyer_address_ciphertext', '', true);
      PERFORM set_config('app.rinovyx_buyer_postal_code_ciphertext', '', true);
      RETURN order_result;
    END;
    $function$;

    -- The legacy 10-argument writer and 11-argument attribution wrapper remain
    -- internal implementation details. Public application calls must use the
    -- new address-aware signatures.
    REVOKE ALL ON FUNCTION public.rinovyx_submit_encrypted_direct_settlement_order_intent(
      text, text, text, text, text, jsonb, text, text, text, boolean
    ) FROM PUBLIC, infinyx_app;
    REVOKE ALL ON FUNCTION public.rinovyx_submit_encrypted_direct_settlement_order_intent(
      text, text, text, text, text, jsonb, text, text, text, boolean, text
    ) FROM PUBLIC, infinyx_app;
    REVOKE ALL ON FUNCTION public.rinovyx_submit_direct_settlement_order_intent(
      text, text, text, text, text, jsonb, text, text, text, boolean
    ) FROM PUBLIC, infinyx_app;

    REVOKE ALL ON FUNCTION public.rinovyx_submit_encrypted_direct_settlement_order_intent(
      text, text, text, text, text, text, text, jsonb, text, text, text, boolean
    ) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_submit_encrypted_direct_settlement_order_intent(
      text, text, text, text, text, text, text, jsonb, text, text, text, boolean
    ) TO infinyx_app;

    CREATE OR REPLACE FUNCTION public.rinovyx_get_storefront_buyer_contact_ciphertext(
      requested_tenant_id text,
      requested_order_id uuid
    )
    RETURNS jsonb
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    DECLARE
      customer_identifier uuid;
      contact_row record;
    BEGIN
      IF requested_tenant_id IS NULL
         OR current_setting('app.tenant_id', true) IS DISTINCT FROM requested_tenant_id THEN
        RAISE EXCEPTION 'Buyer contact tenant context mismatch' USING ERRCODE = '42501';
      END IF;

      SELECT orders.customer_id
        INTO customer_identifier
        FROM public.orders
       WHERE orders.tenant_id = requested_tenant_id
         AND orders.order_id = requested_order_id
         AND orders.order_origin = 'storefront'
         AND orders.cancelled_at IS NULL
         AND orders.buyer_contact_shared_at IS NOT NULL
         AND orders.acquisition_class_snapshot = 'seller_owned_channel'
         AND orders.acquisition_actor_snapshot = 'seller'
         AND orders.acquisition_evidence_id_snapshot IS NOT NULL
         AND orders.acquisition_recorded_at_snapshot IS NOT NULL;
      IF NOT FOUND THEN
        RETURN NULL;
      END IF;

      SELECT buyer_name_ciphertext, buyer_phone_ciphertext
        INTO contact_row
        FROM public.rinovyx_private_buyer_contacts
       WHERE tenant_id = requested_tenant_id
         AND customer_id = customer_identifier;
      IF NOT FOUND THEN
        RETURN NULL;
      END IF;

      RETURN jsonb_build_object(
        'name', contact_row.buyer_name_ciphertext,
        'phone', contact_row.buyer_phone_ciphertext
      );
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.rinovyx_get_storefront_buyer_contact_ciphertext(text, uuid) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_get_storefront_buyer_contact_ciphertext(text, uuid) TO infinyx_app;

    CREATE FUNCTION public.rinovyx_get_storefront_buyer_shipping_details_ciphertext(
      requested_tenant_id text,
      requested_order_id uuid
    )
    RETURNS jsonb
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    DECLARE
      customer_identifier uuid;
      shipping_row record;
    BEGIN
      IF requested_tenant_id IS NULL
         OR current_setting('app.tenant_id', true) IS DISTINCT FROM requested_tenant_id THEN
        RAISE EXCEPTION 'Buyer shipping-details tenant context mismatch' USING ERRCODE = '42501';
      END IF;

      SELECT orders.customer_id
        INTO customer_identifier
        FROM public.orders
       WHERE orders.tenant_id = requested_tenant_id
         AND orders.order_id = requested_order_id
         AND orders.order_origin = 'storefront'
         AND orders.cancelled_at IS NULL
         AND orders.buyer_shipping_details_shared_at IS NOT NULL;
      IF NOT FOUND THEN
        RETURN NULL;
      END IF;

      SELECT buyer_name_ciphertext, buyer_phone_ciphertext,
             buyer_address_ciphertext, buyer_postal_code_ciphertext
        INTO shipping_row
        FROM public.rinovyx_private_buyer_contacts
       WHERE tenant_id = requested_tenant_id
         AND customer_id = customer_identifier;
      IF NOT FOUND THEN
        RETURN NULL;
      END IF;

      RETURN jsonb_build_object(
        'name', shipping_row.buyer_name_ciphertext,
        'phone', shipping_row.buyer_phone_ciphertext,
        'address', shipping_row.buyer_address_ciphertext,
        'postalCode', shipping_row.buyer_postal_code_ciphertext
      );
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.rinovyx_get_storefront_buyer_shipping_details_ciphertext(text, uuid) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_get_storefront_buyer_shipping_details_ciphertext(text, uuid) TO infinyx_app;

    CREATE FUNCTION public.rinovyx_submit_encrypted_direct_settlement_order_intent(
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
        buyer_address, buyer_postal_code, requested_items,
        request_idempotency_key, request_digest, buyer_terms_version,
        contact_sharing_accepted
      );

      PERFORM set_config('app.rinovyx_attribution_proof_digest', '', true);
      RETURN order_result;
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.rinovyx_submit_encrypted_direct_settlement_order_intent(
      text, text, text, text, text, text, text, jsonb, text, text, text, boolean, text
    ) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_submit_encrypted_direct_settlement_order_intent(
      text, text, text, text, text, text, text, jsonb, text, text, text, boolean, text
    ) TO infinyx_app;

    COMMENT ON TABLE public.rinovyx_private_buyer_contacts
      IS 'Storefront buyer contact and delivery fields are stored only as AES-256-GCM ciphertext; plaintext columns are fixed redaction placeholders.';

    COMMENT ON FUNCTION public.rinovyx_get_storefront_buyer_contact_ciphertext(text, uuid)
      IS 'Seller-authorized application path returns encrypted buyer contact envelopes only after explicit consent and verified seller-owned acquisition provenance.';

    COMMENT ON FUNCTION public.rinovyx_get_storefront_buyer_shipping_details_ciphertext(text, uuid)
      IS 'Seller-authorized application path returns only encrypted name, phone and delivery address after explicit per-order shipping consent; independent of marketing attribution provenance.';
  `);
};

exports.down = () => {
  throw new Error('Migration 100 is forward-only to preserve encrypted buyer delivery address evidence.');
};
)
           OR (encrypted_address IS NOT NULL AND encrypted_address !~ '^v1[.][A-Za-z0-9_-]{16}[.][A-Za-z0-9_-]{22}[.][A-Za-z0-9_-]+$')
           OR (encrypted_postal_code IS NOT NULL AND encrypted_postal_code !~ '^v1[.][A-Za-z0-9_-]{16}[.][A-Za-z0-9_-]{22}[.][A-Za-z0-9_-]+$')
           OR (encrypted_email IS NULL AND encrypted_phone IS NULL) THEN
          RAISE EXCEPTION 'Encrypted buyer contact envelope is missing or invalid' USING ERRCODE = '22023';
        END IF;

        INSERT INTO public.rinovyx_private_buyer_contacts
          (customer_id, tenant_id, buyer_name, buyer_email, buyer_phone, buyer_notes,
           buyer_name_ciphertext, buyer_email_ciphertext, buyer_phone_ciphertext, buyer_notes_ciphertext,
           buyer_address_ciphertext, buyer_postal_code_ciphertext)
        VALUES
          (NEW.customer_id, NEW.tenant_id, 'خریدار خصوصی', NULL, NULL, NULL,
           encrypted_name, encrypted_email, encrypted_phone, encrypted_notes,
           encrypted_address, encrypted_postal_code)
        ON CONFLICT (customer_id) DO NOTHING;

        UPDATE public.customers
           SET name = 'خریدار خصوصی',
               email = NULL,
               phone = NULL,
               notes = NULL,
               updated_at = clock_timestamp()
         WHERE customer_id = NEW.customer_id
           AND tenant_id = NEW.tenant_id;
      END IF;
      RETURN NULL;
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.rinovyx_capture_private_website_buyer() FROM PUBLIC;

    -- This SECURITY DEFINER adapter binds address ciphertext to the same
    -- customer insert performed by the original encrypted order writer.
    CREATE FUNCTION public.rinovyx_submit_encrypted_direct_settlement_order_intent(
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
      contact_sharing_accepted boolean
    )
    RETURNS jsonb
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    DECLARE
      order_result jsonb;
    BEGIN
      IF buyer_address IS NULL
         OR buyer_address !~ '^v1[.][A-Za-z0-9_-]{16}[.][A-Za-z0-9_-]{22}[.][A-Za-z0-9_-]+$'
         OR (buyer_postal_code IS NOT NULL AND
             buyer_postal_code !~ '^v1[.][A-Za-z0-9_-]{16}[.][A-Za-z0-9_-]{22}[.][A-Za-z0-9_-]+$')
         OR contact_sharing_accepted IS DISTINCT FROM true THEN
        RAISE EXCEPTION 'Encrypted buyer delivery address or consent is invalid' USING ERRCODE = '22023';
      END IF;

      PERFORM set_config('app.rinovyx_buyer_address_ciphertext', buyer_address, true);
      PERFORM set_config('app.rinovyx_buyer_postal_code_ciphertext', COALESCE(buyer_postal_code, ''), true);

      order_result := public.rinovyx_submit_encrypted_direct_settlement_order_intent(
        requested_slug, buyer_name, buyer_email, buyer_phone, buyer_notes,
        requested_items, request_idempotency_key, request_digest,
        buyer_terms_version, contact_sharing_accepted
      );

      PERFORM set_config('app.rinovyx_buyer_address_ciphertext', '', true);
      PERFORM set_config('app.rinovyx_buyer_postal_code_ciphertext', '', true);
      RETURN order_result;
    END;
    $function$;

    -- The legacy 10-argument writer and 11-argument attribution wrapper remain
    -- internal implementation details. Public application calls must use the
    -- new address-aware signatures.
    REVOKE ALL ON FUNCTION public.rinovyx_submit_encrypted_direct_settlement_order_intent(
      text, text, text, text, text, jsonb, text, text, text, boolean
    ) FROM PUBLIC, infinyx_app;
    REVOKE ALL ON FUNCTION public.rinovyx_submit_encrypted_direct_settlement_order_intent(
      text, text, text, text, text, jsonb, text, text, text, boolean, text
    ) FROM PUBLIC, infinyx_app;
    REVOKE ALL ON FUNCTION public.rinovyx_submit_direct_settlement_order_intent(
      text, text, text, text, text, jsonb, text, text, text, boolean
    ) FROM PUBLIC, infinyx_app;

    REVOKE ALL ON FUNCTION public.rinovyx_submit_encrypted_direct_settlement_order_intent(
      text, text, text, text, text, text, text, jsonb, text, text, text, boolean
    ) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_submit_encrypted_direct_settlement_order_intent(
      text, text, text, text, text, text, text, jsonb, text, text, text, boolean
    ) TO infinyx_app;

    CREATE OR REPLACE FUNCTION public.rinovyx_get_storefront_buyer_contact_ciphertext(
      requested_tenant_id text,
      requested_order_id uuid
    )
    RETURNS jsonb
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    DECLARE
      customer_identifier uuid;
      contact_row record;
    BEGIN
      IF requested_tenant_id IS NULL
         OR current_setting('app.tenant_id', true) IS DISTINCT FROM requested_tenant_id THEN
        RAISE EXCEPTION 'Buyer contact tenant context mismatch' USING ERRCODE = '42501';
      END IF;

      SELECT orders.customer_id
        INTO customer_identifier
        FROM public.orders
       WHERE orders.tenant_id = requested_tenant_id
         AND orders.order_id = requested_order_id
         AND orders.order_origin = 'storefront'
         AND orders.cancelled_at IS NULL
         AND orders.buyer_contact_shared_at IS NOT NULL
         AND orders.acquisition_class_snapshot = 'seller_owned_channel'
         AND orders.acquisition_actor_snapshot = 'seller'
         AND orders.acquisition_evidence_id_snapshot IS NOT NULL
         AND orders.acquisition_recorded_at_snapshot IS NOT NULL;
      IF NOT FOUND THEN
        RETURN NULL;
      END IF;

      SELECT buyer_name_ciphertext, buyer_phone_ciphertext
        INTO contact_row
        FROM public.rinovyx_private_buyer_contacts
       WHERE tenant_id = requested_tenant_id
         AND customer_id = customer_identifier;
      IF NOT FOUND THEN
        RETURN NULL;
      END IF;

      RETURN jsonb_build_object(
        'name', contact_row.buyer_name_ciphertext,
        'phone', contact_row.buyer_phone_ciphertext
      );
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.rinovyx_get_storefront_buyer_contact_ciphertext(text, uuid) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_get_storefront_buyer_contact_ciphertext(text, uuid) TO infinyx_app;

    CREATE FUNCTION public.rinovyx_get_storefront_buyer_shipping_details_ciphertext(
      requested_tenant_id text,
      requested_order_id uuid
    )
    RETURNS jsonb
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    DECLARE
      customer_identifier uuid;
      shipping_row record;
    BEGIN
      IF requested_tenant_id IS NULL
         OR current_setting('app.tenant_id', true) IS DISTINCT FROM requested_tenant_id THEN
        RAISE EXCEPTION 'Buyer shipping-details tenant context mismatch' USING ERRCODE = '42501';
      END IF;

      SELECT orders.customer_id
        INTO customer_identifier
        FROM public.orders
       WHERE orders.tenant_id = requested_tenant_id
         AND orders.order_id = requested_order_id
         AND orders.order_origin = 'storefront'
         AND orders.cancelled_at IS NULL
         AND orders.buyer_shipping_details_shared_at IS NOT NULL;
      IF NOT FOUND THEN
        RETURN NULL;
      END IF;

      SELECT buyer_name_ciphertext, buyer_phone_ciphertext,
             buyer_address_ciphertext, buyer_postal_code_ciphertext
        INTO shipping_row
        FROM public.rinovyx_private_buyer_contacts
       WHERE tenant_id = requested_tenant_id
         AND customer_id = customer_identifier;
      IF NOT FOUND THEN
        RETURN NULL;
      END IF;

      RETURN jsonb_build_object(
        'name', shipping_row.buyer_name_ciphertext,
        'phone', shipping_row.buyer_phone_ciphertext,
        'address', shipping_row.buyer_address_ciphertext,
        'postalCode', shipping_row.buyer_postal_code_ciphertext
      );
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.rinovyx_get_storefront_buyer_shipping_details_ciphertext(text, uuid) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_get_storefront_buyer_shipping_details_ciphertext(text, uuid) TO infinyx_app;

    CREATE FUNCTION public.rinovyx_submit_encrypted_direct_settlement_order_intent(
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
        buyer_address, buyer_postal_code, requested_items,
        request_idempotency_key, request_digest, buyer_terms_version,
        contact_sharing_accepted
      );

      PERFORM set_config('app.rinovyx_attribution_proof_digest', '', true);
      RETURN order_result;
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.rinovyx_submit_encrypted_direct_settlement_order_intent(
      text, text, text, text, text, text, text, jsonb, text, text, text, boolean, text
    ) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_submit_encrypted_direct_settlement_order_intent(
      text, text, text, text, text, text, text, jsonb, text, text, text, boolean, text
    ) TO infinyx_app;

    COMMENT ON TABLE public.rinovyx_private_buyer_contacts
      IS 'Storefront buyer contact and delivery fields are stored only as AES-256-GCM ciphertext; plaintext columns are fixed redaction placeholders.';

    COMMENT ON FUNCTION public.rinovyx_get_storefront_buyer_contact_ciphertext(text, uuid)
      IS 'Seller-authorized application path returns encrypted buyer contact envelopes only after explicit consent and verified seller-owned acquisition provenance.';

    COMMENT ON FUNCTION public.rinovyx_get_storefront_buyer_shipping_details_ciphertext(text, uuid)
      IS 'Seller-authorized application path returns only encrypted name, phone and delivery address after explicit per-order shipping consent; independent of marketing attribution provenance.';
  `);
};

exports.down = () => {
  throw new Error('Migration 100 is forward-only to preserve encrypted buyer delivery address evidence.');
};
