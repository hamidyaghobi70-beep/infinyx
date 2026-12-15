exports.shorthands = undefined;

/**
 * Durable metadata for internal agent task lifecycles. No prompts, generated
 * content, credentials, tool arguments, or provider payloads are stored here.
 */
exports.up = pgm => {
  pgm.sql(`
    CREATE TABLE public.rinovyx_agent_task_records (
      tenant_id text NOT NULL,
      agent_id text NOT NULL
        CHECK (agent_id IN ('hana', 'hamid', 'rina')),
      task_id varchar(128) NOT NULL
        CHECK (task_id ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'),
      status text NOT NULL
        CHECK (status IN ('running', 'completed', 'cancelled', 'timed_out', 'rejected', 'error')),
      execution_state text NOT NULL
        CHECK (execution_state IN ('running', 'unresolved', 'settled')),
      started_at bigint NOT NULL
        CHECK (started_at BETWEEN 0 AND 9007199254740991),
      finished_at bigint
        CHECK (finished_at IS NULL OR finished_at BETWEEN started_at AND 9007199254740991),
      reason varchar(512)
        CHECK (reason IS NULL OR reason !~ '[[:cntrl:]]'),
      revision bigint NOT NULL DEFAULT 1
        CHECK (revision BETWEEN 1 AND 9007199254740991),
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      PRIMARY KEY (tenant_id, agent_id, task_id),
      CONSTRAINT rinovyx_agent_task_records_tenant_fk
        FOREIGN KEY (tenant_id)
        REFERENCES public.tenants(id) ON DELETE CASCADE
    );

    CREATE INDEX rinovyx_agent_task_records_tenant_updated_idx
      ON public.rinovyx_agent_task_records (tenant_id, updated_at DESC);

    ALTER TABLE public.rinovyx_agent_task_records ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rinovyx_agent_task_records FORCE ROW LEVEL SECURITY;

    CREATE POLICY rinovyx_agent_task_records_tenant_scope
      ON public.rinovyx_agent_task_records
      USING (
        tenant_id IS NOT DISTINCT FROM NULLIF(current_setting('app.tenant_id', true), '')
      )
      WITH CHECK (
        tenant_id IS NOT DISTINCT FROM NULLIF(current_setting('app.tenant_id', true), '')
      );

    REVOKE ALL ON public.rinovyx_agent_task_records FROM PUBLIC;
    GRANT SELECT, INSERT, UPDATE
      ON public.rinovyx_agent_task_records TO infinyx_app;
    REVOKE DELETE, TRUNCATE, REFERENCES, TRIGGER
      ON public.rinovyx_agent_task_records FROM infinyx_app;

    COMMENT ON TABLE public.rinovyx_agent_task_records IS
      'Tenant- and persona-scoped agent task lifecycle metadata only; never prompts, outputs, credentials, or tool arguments.';
  `);
};

exports.down = () => {
  throw new Error(
    'Migration 095 is forward-only to preserve durable agent execution evidence and recovery state.'
  );
};
