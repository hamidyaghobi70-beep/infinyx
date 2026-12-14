exports.shorthands = undefined;

/**
 * Durable, anonymous buyer conversations bound to one published storefront
 * product. Raw credentials are never stored; all public access is mediated by
 * narrowly scoped SECURITY DEFINER functions.
 */
exports.up = pgm => {
  pgm.sql(`
    CREATE TABLE public.rinovyx_buyer_conversation_sessions (
      session_id uuid PRIMARY KEY,
      tenant_id text NOT NULL,
      product_id uuid NOT NULL,
      token_digest bytea NOT NULL UNIQUE,
      character_key varchar(5) NOT NULL,
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      last_activity_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      expires_at timestamptz NOT NULL,
      closed_at timestamptz,
      message_count integer NOT NULL DEFAULT 0,
      active_turn_id uuid,
      active_turn_started_at timestamptz,
      message_window_started_at timestamptz,
      message_window_count integer NOT NULL DEFAULT 0,
      CONSTRAINT rinovyx_buyer_session_digest_size
        CHECK (octet_length(token_digest) = 32),
      CONSTRAINT rinovyx_buyer_session_character
        CHECK (character_key IN ('hamid', 'hana')),
      CONSTRAINT rinovyx_buyer_session_expiry
        CHECK (expires_at > created_at AND expires_at <= created_at + interval '24 hours'),
      CONSTRAINT rinovyx_buyer_session_message_count
        CHECK (message_count BETWEEN 0 AND 80),
      CONSTRAINT rinovyx_buyer_session_message_window
        CHECK (message_window_count BETWEEN 0 AND 10),
      CONSTRAINT rinovyx_buyer_session_message_window_pair
        CHECK ((message_window_started_at IS NULL AND message_window_count = 0)
            OR (message_window_started_at IS NOT NULL AND message_window_count BETWEEN 1 AND 10)),
      CONSTRAINT rinovyx_buyer_session_active_turn_pair
        CHECK ((active_turn_id IS NULL AND active_turn_started_at IS NULL)
            OR (active_turn_id IS NOT NULL AND active_turn_started_at IS NOT NULL)),
      CONSTRAINT rinovyx_buyer_session_product_fk
        FOREIGN KEY (tenant_id, product_id)
        REFERENCES public.products (tenant_id, product_id) ON DELETE CASCADE,
      CONSTRAINT rinovyx_buyer_session_tenant_id
        FOREIGN KEY (tenant_id) REFERENCES public.tenants (id) ON DELETE CASCADE,
      CONSTRAINT rinovyx_buyer_session_tenant_session_uq
        UNIQUE (tenant_id, session_id)
    );

    CREATE INDEX rinovyx_buyer_sessions_active_expiry_idx
      ON public.rinovyx_buyer_conversation_sessions (expires_at)
      WHERE closed_at IS NULL;

    CREATE INDEX rinovyx_buyer_sessions_closed_retention_idx
      ON public.rinovyx_buyer_conversation_sessions (closed_at)
      WHERE closed_at IS NOT NULL;

    CREATE TABLE public.rinovyx_buyer_conversation_messages (
      message_id uuid PRIMARY KEY,
      tenant_id text NOT NULL,
      session_id uuid NOT NULL,
      sequence_number integer NOT NULL,
      role varchar(9) NOT NULL,
      content varchar(2000) NOT NULL,
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      CONSTRAINT rinovyx_buyer_message_sequence
        CHECK (sequence_number BETWEEN 1 AND 80),
      CONSTRAINT rinovyx_buyer_message_role
        CHECK (role IN ('buyer', 'assistant')),
      CONSTRAINT rinovyx_buyer_message_content
        CHECK (char_length(btrim(content)) BETWEEN 1 AND 2000),
      CONSTRAINT rinovyx_buyer_message_sequence_uq
        UNIQUE (session_id, sequence_number),
      CONSTRAINT rinovyx_buyer_message_tenant_session_fk
        FOREIGN KEY (tenant_id, session_id)
        REFERENCES public.rinovyx_buyer_conversation_sessions (tenant_id, session_id)
        ON DELETE CASCADE
    );

    CREATE INDEX rinovyx_buyer_messages_session_sequence_idx
      ON public.rinovyx_buyer_conversation_messages (session_id, sequence_number);

    ALTER TABLE public.rinovyx_buyer_conversation_sessions ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rinovyx_buyer_conversation_sessions FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_buyer_sessions_tenant_scope
      ON public.rinovyx_buyer_conversation_sessions
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

    ALTER TABLE public.rinovyx_buyer_conversation_messages ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rinovyx_buyer_conversation_messages FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_buyer_messages_tenant_scope
      ON public.rinovyx_buyer_conversation_messages
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

    REVOKE ALL ON public.rinovyx_buyer_conversation_sessions FROM PUBLIC, infinyx_app;
    REVOKE ALL ON public.rinovyx_buyer_conversation_messages FROM PUBLIC, infinyx_app;

    CREATE FUNCTION public.rinovyx_create_buyer_conversation_session(
      requested_slug text,
      requested_product_id uuid,
      requested_session_id uuid,
      requested_token_digest bytea,
      requested_character text
    )
    RETURNS TABLE (
      session_id uuid,
      character_key text,
      expires_at timestamptz,
      store_name text,
      product_name text,
      product_description text,
      product_category text,
      price_minor_units text,
      currency_code text
    )
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    DECLARE
      resolved_tenant_id text;
      resolved_store_name text;
      resolved_product_name text;
      resolved_product_description text;
      resolved_product_category text;
      resolved_price_minor_units text;
      resolved_currency_code text;
      issued_at timestamptz := clock_timestamp();
      normalized_character text;
    BEGIN
      normalized_character := lower(requested_character);
      IF requested_slug IS NULL
         OR requested_slug !~ '^[a-z0-9][a-z0-9-]{0,38}[a-z0-9]$'
         OR requested_product_id IS NULL
         OR requested_session_id IS NULL
         OR requested_token_digest IS NULL
         OR octet_length(requested_token_digest) <> 32
         OR normalized_character IS NULL
         OR normalized_character NOT IN ('hamid', 'hana') THEN
        RAISE EXCEPTION 'Invalid buyer conversation session request'
          USING ERRCODE = '22023';
      END IF;

      SELECT t.id, t.name, p.name, p.description, p.category_code,
             p.price_minor_units::text, t.currency_code
        INTO resolved_tenant_id, resolved_store_name, resolved_product_name,
             resolved_product_description, resolved_product_category,
             resolved_price_minor_units, resolved_currency_code
        FROM public.tenants t
        JOIN public.products p ON p.tenant_id = t.id
       WHERE t.storefront_slug = requested_slug
         AND t.storefront_status = 'published'
         AND p.product_id = requested_product_id
         AND p.archived_at IS NULL
         AND p.availability_status = 'active'
         AND (p.stock_quantity IS NULL OR p.stock_quantity > 0)
       FOR SHARE OF t, p;

      IF resolved_tenant_id IS NULL THEN
        RAISE EXCEPTION 'Public product unavailable'
          USING ERRCODE = 'P0002';
      END IF;

      -- Opportunistic retention cleanup: remove sessions and their cascaded
      -- messages 30 days after expiry or explicit closure. No buyer request
      -- can trigger deletion of a still-active or recently closed session.
      DELETE FROM public.rinovyx_buyer_conversation_sessions s
       WHERE (s.closed_at IS NOT NULL AND s.closed_at <= issued_at - interval '30 days')
          OR s.expires_at <= issued_at - interval '30 days';

      INSERT INTO public.rinovyx_buyer_conversation_sessions (
        session_id, tenant_id, product_id, token_digest, character_key,
        created_at, last_activity_at, expires_at
      ) VALUES (
        requested_session_id, resolved_tenant_id, requested_product_id,
        requested_token_digest, normalized_character,
        issued_at, issued_at, issued_at + interval '24 hours'
      );

      RETURN QUERY SELECT requested_session_id, normalized_character,
        issued_at + interval '24 hours', resolved_store_name,
        resolved_product_name, resolved_product_description,
        resolved_product_category, resolved_price_minor_units,
        resolved_currency_code;
    END;
    $function$;

    CREATE FUNCTION public.rinovyx_get_buyer_conversation_context(
      requested_session_id uuid,
      requested_token_digest bytea
    )
    RETURNS TABLE (
      character_key text,
      store_name text,
      product_name text,
      product_description text,
      product_category text,
      price_minor_units text,
      currency_code text
    )
    LANGUAGE sql
    STABLE
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
      SELECT s.character_key::text, t.name::text, p.name::text,
             p.description::text, p.category_code::text,
             p.price_minor_units::text, t.currency_code::text
        FROM public.rinovyx_buyer_conversation_sessions s
        JOIN public.tenants t ON t.id = s.tenant_id
        JOIN public.products p
          ON p.tenant_id = s.tenant_id AND p.product_id = s.product_id
       WHERE s.session_id = requested_session_id
         AND s.token_digest = requested_token_digest
         AND s.closed_at IS NULL
         AND s.expires_at > clock_timestamp()
         AND t.storefront_status = 'published'
         AND p.archived_at IS NULL
         AND p.availability_status = 'active'
         AND (p.stock_quantity IS NULL OR p.stock_quantity > 0)
       LIMIT 1;
    $function$;

    CREATE FUNCTION public.rinovyx_append_buyer_conversation_message(
      requested_session_id uuid,
      requested_token_digest bytea,
      requested_message_id uuid,
      requested_turn_id uuid,
      requested_role text,
      requested_content text
    )
    RETURNS TABLE (sequence_number integer, created_at timestamptz)
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    DECLARE
      session_row public.rinovyx_buyer_conversation_sessions%ROWTYPE;
      next_sequence integer;
      inserted_at timestamptz := clock_timestamp();
      normalized_role text := lower(requested_role);
    BEGIN
      IF requested_session_id IS NULL OR requested_token_digest IS NULL
         OR octet_length(requested_token_digest) <> 32
         OR requested_message_id IS NULL OR requested_turn_id IS NULL
         OR normalized_role IS NULL
         OR normalized_role NOT IN ('buyer', 'assistant')
         OR requested_content IS NULL
         OR char_length(btrim(requested_content)) NOT BETWEEN 1 AND 2000 THEN
        RAISE EXCEPTION 'Invalid buyer conversation message'
          USING ERRCODE = '22023';
      END IF;

      SELECT s.* INTO session_row
        FROM public.rinovyx_buyer_conversation_sessions s
        JOIN public.tenants t ON t.id = s.tenant_id
        JOIN public.products p
          ON p.tenant_id = s.tenant_id AND p.product_id = s.product_id
       WHERE s.session_id = requested_session_id
         AND s.token_digest = requested_token_digest
         AND s.closed_at IS NULL
         AND s.expires_at > inserted_at
         AND t.storefront_status = 'published'
         AND p.archived_at IS NULL
         AND p.availability_status = 'active'
         AND (p.stock_quantity IS NULL OR p.stock_quantity > 0)
       FOR UPDATE OF s, t, p;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'Buyer conversation session unavailable'
          USING ERRCODE = 'P0002';
      END IF;

      -- A buyer turn reserves two message slots so the assistant response
      -- can be persisted without leaving a half-written final turn.
      IF session_row.message_count >= 80
         OR (normalized_role = 'buyer' AND session_row.message_count >= 79) THEN
        RAISE EXCEPTION 'Buyer conversation message limit reached'
          USING ERRCODE = '54000';
      END IF;

      IF normalized_role = 'buyer' THEN
        IF session_row.active_turn_id IS NOT NULL
           AND session_row.active_turn_started_at > inserted_at - interval '30 seconds' THEN
          RAISE EXCEPTION 'Buyer conversation turn already in progress'
            USING ERRCODE = '55P03';
        END IF;
        IF session_row.message_window_started_at IS NOT NULL
           AND session_row.message_window_started_at > inserted_at - interval '60 seconds'
           AND session_row.message_window_count >= 10 THEN
          RAISE EXCEPTION 'Buyer conversation session rate limit reached'
            USING ERRCODE = 'P0001';
        END IF;
        UPDATE public.rinovyx_buyer_conversation_sessions
           SET active_turn_id = requested_turn_id,
               active_turn_started_at = inserted_at,
               message_window_started_at = CASE
                 WHEN message_window_started_at IS NULL
                   OR message_window_started_at <= inserted_at - interval '60 seconds'
                 THEN inserted_at ELSE message_window_started_at END,
               message_window_count = CASE
                 WHEN message_window_started_at IS NULL
                   OR message_window_started_at <= inserted_at - interval '60 seconds'
                 THEN 1 ELSE message_window_count + 1 END,
               message_count = message_count + 1,
               last_activity_at = inserted_at
         WHERE session_id = requested_session_id;
      ELSE
        IF session_row.active_turn_id IS DISTINCT FROM requested_turn_id
           OR session_row.active_turn_started_at < inserted_at - interval '30 seconds' THEN
          RAISE EXCEPTION 'Buyer conversation turn is no longer active'
            USING ERRCODE = '55P03';
        END IF;
        UPDATE public.rinovyx_buyer_conversation_sessions
           SET active_turn_id = NULL,
               active_turn_started_at = NULL,
               message_count = message_count + 1,
               last_activity_at = inserted_at
         WHERE session_id = requested_session_id;
      END IF;

      next_sequence := session_row.message_count + 1;
      INSERT INTO public.rinovyx_buyer_conversation_messages (
        message_id, tenant_id, session_id, sequence_number, role, content, created_at
      ) VALUES (
        requested_message_id, session_row.tenant_id, requested_session_id,
        next_sequence, normalized_role, btrim(requested_content), inserted_at
      );

      RETURN QUERY SELECT next_sequence, inserted_at;
    END;
    $function$;

    CREATE FUNCTION public.rinovyx_read_buyer_conversation_messages(
      requested_session_id uuid,
      requested_token_digest bytea
    )
    RETURNS TABLE (
      message_id uuid,
      sequence_number integer,
      role text,
      content text,
      created_at timestamptz
    )
    LANGUAGE sql
    STABLE
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
      SELECT m.message_id, m.sequence_number, m.role::text, m.content::text, m.created_at
        FROM public.rinovyx_buyer_conversation_messages m
        JOIN public.rinovyx_buyer_conversation_sessions s
          ON s.tenant_id = m.tenant_id AND s.session_id = m.session_id
       WHERE s.session_id = requested_session_id
         AND s.token_digest = requested_token_digest
         AND s.closed_at IS NULL
         AND s.expires_at > clock_timestamp()
       ORDER BY m.sequence_number ASC
       LIMIT 80;
    $function$;

    CREATE FUNCTION public.rinovyx_close_buyer_conversation_session(
      requested_session_id uuid,
      requested_token_digest bytea
    )
    RETURNS boolean
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    SET row_security = off
    AS $function$
    DECLARE
      affected integer;
    BEGIN
      IF requested_session_id IS NULL OR requested_token_digest IS NULL
         OR octet_length(requested_token_digest) <> 32 THEN
        RETURN false;
      END IF;
      UPDATE public.rinovyx_buyer_conversation_sessions
         SET closed_at = clock_timestamp(),
             active_turn_id = NULL,
             active_turn_started_at = NULL,
             last_activity_at = clock_timestamp()
       WHERE session_id = requested_session_id
         AND token_digest = requested_token_digest
         AND closed_at IS NULL;
      GET DIAGNOSTICS affected = ROW_COUNT;
      RETURN affected = 1;
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.rinovyx_create_buyer_conversation_session(text, uuid, uuid, bytea, text) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_create_buyer_conversation_session(text, uuid, uuid, bytea, text) TO infinyx_app;
    REVOKE ALL ON FUNCTION public.rinovyx_get_buyer_conversation_context(uuid, bytea) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_get_buyer_conversation_context(uuid, bytea) TO infinyx_app;
    REVOKE ALL ON FUNCTION public.rinovyx_append_buyer_conversation_message(uuid, bytea, uuid, uuid, text, text) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_append_buyer_conversation_message(uuid, bytea, uuid, uuid, text, text) TO infinyx_app;
    REVOKE ALL ON FUNCTION public.rinovyx_read_buyer_conversation_messages(uuid, bytea) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_read_buyer_conversation_messages(uuid, bytea) TO infinyx_app;
    REVOKE ALL ON FUNCTION public.rinovyx_close_buyer_conversation_session(uuid, bytea) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_close_buyer_conversation_session(uuid, bytea) TO infinyx_app;

  `);
};

exports.down = () => {
  throw new Error(
    'Migration 095 is forward-only to preserve anonymous buyer conversation evidence and session revocation history.'
  );
};
