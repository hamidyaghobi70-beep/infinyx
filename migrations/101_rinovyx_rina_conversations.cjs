exports.shorthands = undefined;

/**
 * Tenant- and user-scoped Rina conversation/task memory.
 * Conversation payloads contain bounded chat text only; no cross-tenant lookup is possible.
 */
exports.up = pgm => {
  pgm.sql(`
    CREATE TABLE public.rinovyx_rina_conversations (
      tenant_id text NOT NULL,
      user_id uuid NOT NULL,
      conversation_id uuid NOT NULL,
      revision integer NOT NULL DEFAULT 0,
      messages jsonb NOT NULL DEFAULT '[]'::jsonb,
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      CONSTRAINT rinovyx_rina_conversations_pk
        PRIMARY KEY (tenant_id, user_id, conversation_id),
      CONSTRAINT rinovyx_rina_conversations_revision
        CHECK (revision >= 0),
      CONSTRAINT rinovyx_rina_conversations_messages_array
        CHECK (jsonb_typeof(messages) = 'array'),
      CONSTRAINT rinovyx_rina_conversations_messages_size
        CHECK (octet_length(messages::text) <= 131072)
    );

    CREATE INDEX rinovyx_rina_conversations_user_updated_idx
      ON public.rinovyx_rina_conversations (tenant_id, user_id, updated_at DESC);

    ALTER TABLE public.rinovyx_rina_conversations ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rinovyx_rina_conversations FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_rina_conversations_owner_scope
      ON public.rinovyx_rina_conversations
      USING (
        tenant_id IS NOT DISTINCT FROM NULLIF(current_setting('app.tenant_id', true), '')
        AND user_id::text IS NOT DISTINCT FROM NULLIF(current_setting('app.user_id', true), '')
      )
      WITH CHECK (
        tenant_id IS NOT DISTINCT FROM NULLIF(current_setting('app.tenant_id', true), '')
        AND user_id::text IS NOT DISTINCT FROM NULLIF(current_setting('app.user_id', true), '')
      );

    REVOKE ALL ON public.rinovyx_rina_conversations FROM PUBLIC;
    GRANT SELECT, INSERT, UPDATE
      ON public.rinovyx_rina_conversations TO infinyx_app;
  `);
};

exports.down = pgm => {
  pgm.sql(`
    REVOKE ALL ON public.rinovyx_rina_conversations FROM infinyx_app;
    DROP TABLE public.rinovyx_rina_conversations;
  `);
};
