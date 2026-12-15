exports.shorthands = undefined;

/**
 * Scoped API credentials for future external Agentic Marketing Engine clients.
 * Keys are random high-entropy bearer secrets; only SHA-256 digests are stored.
 * This migration does not expose a public route or create user sessions.
 */
exports.up = pgm => {
  pgm.sql(`
    CREATE TABLE public.rinovyx_agentic_api_keys (
      key_id varchar(24) PRIMARY KEY,
      tenant_id text NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
      key_hash bytea NOT NULL CHECK (octet_length(key_hash)=32),
      label varchar(80) NOT NULL,
      scopes text[] NOT NULL,
      created_by uuid NOT NULL,
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      expires_at timestamptz,
      revoked_at timestamptz,
      last_used_at timestamptz,
      CONSTRAINT rinovyx_agentic_api_key_id CHECK (key_id ~ '^[a-f0-9]{24}$'),
      CONSTRAINT rinovyx_agentic_api_key_label CHECK (length(trim(label)) BETWEEN 1 AND 80),
      CONSTRAINT rinovyx_agentic_api_key_scopes CHECK (
        cardinality(scopes) BETWEEN 1 AND 2 AND
        scopes <@ ARRAY['marketing.draft','marketing.performance.read']::text[] AND
        array_position(scopes,NULL) IS NULL
      ),
      CONSTRAINT rinovyx_agentic_api_key_expiry CHECK (
        expires_at IS NULL OR expires_at > created_at
      )
    );
    CREATE INDEX rinovyx_agentic_api_keys_tenant_idx
      ON public.rinovyx_agentic_api_keys(tenant_id,created_at DESC);
    ALTER TABLE public.rinovyx_agentic_api_keys ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rinovyx_agentic_api_keys FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_agentic_api_keys_tenant_scope
      ON public.rinovyx_agentic_api_keys
      USING (tenant_id IS NOT DISTINCT FROM NULLIF(current_setting('app.tenant_id',true),''))
      WITH CHECK (tenant_id IS NOT DISTINCT FROM NULLIF(current_setting('app.tenant_id',true),''));
    REVOKE ALL ON public.rinovyx_agentic_api_keys FROM PUBLIC, infinyx_app;

    CREATE TABLE public.rinovyx_agentic_api_key_events (
      event_id uuid PRIMARY KEY,
      tenant_id text NOT NULL,
      key_id varchar(24) NOT NULL,
      event_type varchar(16) NOT NULL CHECK (event_type IN ('CREATED','ROTATED','REVOKED')),
      actor_user_id uuid NOT NULL,
      related_key_id varchar(24),
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      FOREIGN KEY (key_id) REFERENCES public.rinovyx_agentic_api_keys(key_id) ON DELETE RESTRICT
    );
    CREATE INDEX rinovyx_agentic_api_key_events_tenant_idx
      ON public.rinovyx_agentic_api_key_events(tenant_id,created_at DESC);
    ALTER TABLE public.rinovyx_agentic_api_key_events ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rinovyx_agentic_api_key_events FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_agentic_api_key_events_tenant_scope
      ON public.rinovyx_agentic_api_key_events
      USING (tenant_id IS NOT DISTINCT FROM NULLIF(current_setting('app.tenant_id',true),''))
      WITH CHECK (tenant_id IS NOT DISTINCT FROM NULLIF(current_setting('app.tenant_id',true),''));
    CREATE FUNCTION public.reject_rinovyx_agentic_api_key_event_mutation()
    RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public
    AS $function$
    BEGIN
      RAISE EXCEPTION 'RINOVYX API key lifecycle events are append-only' USING ERRCODE='23514';
    END;
    $function$;
    CREATE TRIGGER rinovyx_agentic_api_key_events_append_only
      BEFORE UPDATE OR DELETE ON public.rinovyx_agentic_api_key_events
      FOR EACH ROW EXECUTE FUNCTION public.reject_rinovyx_agentic_api_key_event_mutation();
    REVOKE ALL ON FUNCTION public.reject_rinovyx_agentic_api_key_event_mutation() FROM PUBLIC, infinyx_app;
    REVOKE ALL ON public.rinovyx_agentic_api_key_events FROM PUBLIC, infinyx_app;

    CREATE FUNCTION public.rinovyx_agentic_api_key_create(
      requested_tenant_id text, requested_key_id varchar(24), requested_key_hash bytea,
      requested_label varchar(80), requested_scopes text[], requested_expires_at timestamptz,
      requested_actor uuid, requested_event_type varchar(16), requested_related_key_id varchar(24)
    ) RETURNS TABLE(key_id varchar(24),label varchar(80),scopes text[],created_at timestamptz,expires_at timestamptz)
    LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public SET row_security=off
    AS $function$
    DECLARE created public.rinovyx_agentic_api_keys%ROWTYPE;
    BEGIN
      IF current_setting('app.tenant_id',true) IS DISTINCT FROM requested_tenant_id OR
         current_setting('app.user_id',true) IS DISTINCT FROM requested_actor::text OR
         requested_key_hash IS NULL OR octet_length(requested_key_hash)<>32 OR
         requested_key_id !~ '^[a-f0-9]{24}$' THEN
        RAISE EXCEPTION 'Agentic API key revoke authorization invalid' USING ERRCODE='42501';$' OR
         requested_label IS NULL OR requested_label<>trim(requested_label) OR
         length(requested_label) NOT BETWEEN 1 AND 80 OR requested_label ~ '[[:cntrl:]]' OR
         requested_scopes IS NULL OR cardinality(requested_scopes) NOT BETWEEN 1 AND 2 OR
         array_position(requested_scopes,NULL) IS NOT NULL OR
         cardinality(requested_scopes) <> (SELECT count(DISTINCT item.scope) FROM unnest(requested_scopes) AS item(scope)) OR
         NOT (requested_scopes <@ ARRAY['marketing.draft','marketing.performance.read']::text[]) OR
         requested_actor IS NULL OR
         requested_expires_at IS NULL OR
         requested_expires_at < clock_timestamp() + interval '1 hour' OR
         requested_expires_at > clock_timestamp() + interval '365 days' OR
         requested_event_type IS NULL OR requested_event_type NOT IN ('CREATED','ROTATED') THEN
        RAISE EXCEPTION 'Agentic API key create authorization or input invalid' USING ERRCODE='42501';
      END IF;
      IF requested_event_type='ROTATED' AND
         (requested_related_key_id IS NULL OR requested_related_key_id=requested_key_id) THEN
        RAISE EXCEPTION 'API key rotation source invalid' USING ERRCODE='22023';
      END IF;
      IF requested_event_type='CREATED' AND requested_related_key_id IS NOT NULL THEN
        RAISE EXCEPTION 'API key creation relation invalid' USING ERRCODE='22023';
      END IF;
      IF requested_event_type='ROTATED' THEN
        UPDATE public.rinovyx_agentic_api_keys
           SET revoked_at=clock_timestamp()
         WHERE tenant_id=requested_tenant_id AND key_id=requested_related_key_id AND revoked_at IS NULL;
        IF NOT FOUND THEN RAISE EXCEPTION 'API key to rotate not found or revoked' USING ERRCODE='P0002'; END IF;
        INSERT INTO public.rinovyx_agentic_api_key_events(event_id,tenant_id,key_id,event_type,actor_user_id,related_key_id)
        VALUES(gen_random_uuid(),requested_tenant_id,requested_related_key_id,'REVOKED',requested_actor,requested_key_id);
      END IF;
      INSERT INTO public.rinovyx_agentic_api_keys(key_id,tenant_id,key_hash,label,scopes,created_by,expires_at)
      VALUES(requested_key_id,requested_tenant_id,requested_key_hash,requested_label,requested_scopes,requested_actor,requested_expires_at)
      RETURNING * INTO created;
      INSERT INTO public.rinovyx_agentic_api_key_events(event_id,tenant_id,key_id,event_type,actor_user_id,related_key_id)
      VALUES(gen_random_uuid(),requested_tenant_id,created.key_id,requested_event_type,requested_actor,requested_related_key_id);
      RETURN QUERY SELECT created.key_id,created.label,created.scopes,created.created_at,created.expires_at;
    END;
    $function$;

    CREATE FUNCTION public.rinovyx_agentic_api_key_revoke(
      requested_tenant_id text,requested_key_id varchar(24),requested_actor uuid
    ) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
    SET search_path=pg_catalog,public SET row_security=off
    AS $function$
    BEGIN
      IF current_setting('app.tenant_id',true) IS DISTINCT FROM requested_tenant_id OR
         current_setting('app.user_id',true) IS DISTINCT FROM requested_actor::text OR requested_actor IS NULL OR
         requested_key_id !~ '^[a-f0-9]{24}$' THEN
        RAISE EXCEPTION 'Agentic API key revoke authorization invalid' USING ERRCODE='42501';
      END IF;
      UPDATE public.rinovyx_agentic_api_keys SET revoked_at=clock_timestamp()
       WHERE tenant_id=requested_tenant_id AND key_id=requested_key_id AND revoked_at IS NULL;
      IF NOT FOUND THEN RETURN false; END IF;
      INSERT INTO public.rinovyx_agentic_api_key_events(event_id,tenant_id,key_id,event_type,actor_user_id)
      VALUES(gen_random_uuid(),requested_tenant_id,requested_key_id,'REVOKED',requested_actor);
      RETURN true;
    END;
    $function$;

    CREATE FUNCTION public.rinovyx_agentic_api_key_list(requested_tenant_id text)
    RETURNS TABLE(key_id varchar(24),label varchar(80),scopes text[],created_at timestamptz,
      expires_at timestamptz,revoked_at timestamptz,last_used_at timestamptz)
    LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public SET row_security=off
    AS $function$
    BEGIN
      IF current_setting('app.tenant_id',true) IS DISTINCT FROM requested_tenant_id OR
         NULLIF(current_setting('app.user_id',true),'') IS NULL THEN
        RAISE EXCEPTION 'Agentic API key list authorization invalid' USING ERRCODE='42501';
      END IF;
      RETURN QUERY SELECT k.key_id,k.label,k.scopes,k.created_at,k.expires_at,k.revoked_at,k.last_used_at
        FROM public.rinovyx_agentic_api_keys k
       WHERE k.tenant_id=requested_tenant_id ORDER BY k.created_at DESC;
    END;
    $function$;

    CREATE FUNCTION public.rinovyx_agentic_api_key_lookup(requested_key_id varchar(24))
    RETURNS TABLE(tenant_id text,key_hash bytea,scopes text[],expires_at timestamptz,revoked_at timestamptz)
    LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public SET row_security=off
    AS $function$
    BEGIN
      IF requested_key_id !~ '^[a-f0-9]{24}$' THEN RETURN; END IF;
      RETURN QUERY SELECT k.tenant_id,k.key_hash,k.scopes,k.expires_at,k.revoked_at
        FROM public.rinovyx_agentic_api_keys k WHERE k.key_id=requested_key_id;
    END;
    $function$;

    CREATE FUNCTION public.rinovyx_agentic_api_key_touch(
      requested_key_id varchar(24),requested_key_hash bytea
    ) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
    SET search_path=pg_catalog,public SET row_security=off
    AS $function$
    BEGIN
      UPDATE public.rinovyx_agentic_api_keys SET last_used_at=clock_timestamp()
       WHERE key_id=requested_key_id AND key_hash=requested_key_hash
         AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>clock_timestamp());
      RETURN FOUND;
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.rinovyx_agentic_api_key_create(text,varchar,bytea,varchar,text[],timestamptz,uuid,varchar,varchar) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.rinovyx_agentic_api_key_revoke(text,varchar,uuid) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.rinovyx_agentic_api_key_list(text) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.rinovyx_agentic_api_key_lookup(varchar) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.rinovyx_agentic_api_key_touch(varchar,bytea) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_agentic_api_key_create(text,varchar,bytea,varchar,text[],timestamptz,uuid,varchar,varchar) TO infinyx_app;
    GRANT EXECUTE ON FUNCTION public.rinovyx_agentic_api_key_revoke(text,varchar,uuid) TO infinyx_app;
    GRANT EXECUTE ON FUNCTION public.rinovyx_agentic_api_key_list(text) TO infinyx_app;
    GRANT EXECUTE ON FUNCTION public.rinovyx_agentic_api_key_lookup(varchar) TO infinyx_app;
    GRANT EXECUTE ON FUNCTION public.rinovyx_agentic_api_key_touch(varchar,bytea) TO infinyx_app;
  `);
};

exports.down = () => {
  throw new Error('Migration 098 is forward-only to preserve API credential and revocation evidence.');
};
 THEN
        RAISE EXCEPTION 'Agentic API key revoke authorization invalid' USING ERRCODE='42501';
      END IF;
      UPDATE public.rinovyx_agentic_api_keys SET revoked_at=clock_timestamp()
       WHERE tenant_id=requested_tenant_id AND key_id=requested_key_id AND revoked_at IS NULL;
      IF NOT FOUND THEN RETURN false; END IF;
      INSERT INTO public.rinovyx_agentic_api_key_events(event_id,tenant_id,key_id,event_type,actor_user_id)
      VALUES(gen_random_uuid(),requested_tenant_id,requested_key_id,'REVOKED',requested_actor);
      RETURN true;
    END;
    $function$;

    CREATE FUNCTION public.rinovyx_agentic_api_key_list(requested_tenant_id text)
    RETURNS TABLE(key_id varchar(24),label varchar(80),scopes text[],created_at timestamptz,
      expires_at timestamptz,revoked_at timestamptz,last_used_at timestamptz)
    LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public SET row_security=off
    AS $function$
    BEGIN
      IF current_setting('app.tenant_id',true) IS DISTINCT FROM requested_tenant_id OR
         NULLIF(current_setting('app.user_id',true),'') IS NULL THEN
        RAISE EXCEPTION 'Agentic API key list authorization invalid' USING ERRCODE='42501';
      END IF;
      RETURN QUERY SELECT k.key_id,k.label,k.scopes,k.created_at,k.expires_at,k.revoked_at,k.last_used_at
        FROM public.rinovyx_agentic_api_keys k
       WHERE k.tenant_id=requested_tenant_id ORDER BY k.created_at DESC;
    END;
    $function$;

    CREATE FUNCTION public.rinovyx_agentic_api_key_lookup(requested_key_id varchar(24))
    RETURNS TABLE(tenant_id text,key_hash bytea,scopes text[],expires_at timestamptz,revoked_at timestamptz)
    LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public SET row_security=off
    AS $function$
    BEGIN
      IF requested_key_id !~ '^[a-f0-9]{24}$' THEN RETURN; END IF;
      RETURN QUERY SELECT k.tenant_id,k.key_hash,k.scopes,k.expires_at,k.revoked_at
        FROM public.rinovyx_agentic_api_keys k WHERE k.key_id=requested_key_id;
    END;
    $function$;

    CREATE FUNCTION public.rinovyx_agentic_api_key_touch(
      requested_key_id varchar(24),requested_key_hash bytea
    ) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
    SET search_path=pg_catalog,public SET row_security=off
    AS $function$
    BEGIN
      UPDATE public.rinovyx_agentic_api_keys SET last_used_at=clock_timestamp()
       WHERE key_id=requested_key_id AND key_hash=requested_key_hash
         AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>clock_timestamp());
      RETURN FOUND;
    END;
    $function$;

    REVOKE ALL ON FUNCTION public.rinovyx_agentic_api_key_create(text,varchar,bytea,varchar,text[],timestamptz,uuid,varchar,varchar) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.rinovyx_agentic_api_key_revoke(text,varchar,uuid) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.rinovyx_agentic_api_key_list(text) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.rinovyx_agentic_api_key_lookup(varchar) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.rinovyx_agentic_api_key_touch(varchar,bytea) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.rinovyx_agentic_api_key_create(text,varchar,bytea,varchar,text[],timestamptz,uuid,varchar,varchar) TO infinyx_app;
    GRANT EXECUTE ON FUNCTION public.rinovyx_agentic_api_key_revoke(text,varchar,uuid) TO infinyx_app;
    GRANT EXECUTE ON FUNCTION public.rinovyx_agentic_api_key_list(text) TO infinyx_app;
    GRANT EXECUTE ON FUNCTION public.rinovyx_agentic_api_key_lookup(varchar) TO infinyx_app;
    GRANT EXECUTE ON FUNCTION public.rinovyx_agentic_api_key_touch(varchar,bytea) TO infinyx_app;
  `);
};

exports.down = () => {
  throw new Error('Migration 098 is forward-only to preserve API credential and revocation evidence.');
};
