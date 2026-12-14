exports.shorthands = undefined;

exports.up = pgm => {
  pgm.sql(`
    ALTER TABLE public.rac_tasks
      ADD CONSTRAINT rac_tasks_tenant_task_unique UNIQUE (tenant_id, task_id),
      ADD CONSTRAINT rac_tasks_version_safe_integer CHECK (version <= 9007199254740991);

    CREATE TABLE public.rac_task_events (
      event_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      tenant_id text NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
      task_id uuid NOT NULL,
      task_version bigint NOT NULL CHECK (task_version BETWEEN 0 AND 9007199254740991),
      event_type text NOT NULL CHECK (event_type IN (
        'enqueued','leased','started','lease_requeued','retry_scheduled',
        'cancel_requested','succeeded','failed','cancelled','dead_letter',
        'reconciliation_required'
      )),
      actor_type text NOT NULL CHECK (actor_type IN ('user','worker','system')),
      actor_id text NOT NULL CHECK (actor_id ~ '^[A-Za-z0-9._:-]{1,128}$'),
      error_code text CHECK (error_code IS NULL OR error_code ~ '^[A-Z][A-Z0-9_]{0,63}$'),
      occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      CONSTRAINT rac_task_events_task_version_unique UNIQUE (tenant_id, task_id, task_version),
      CONSTRAINT rac_task_events_task_fk
        FOREIGN KEY (tenant_id, task_id)
        REFERENCES public.rac_tasks (tenant_id, task_id)
        ON DELETE RESTRICT
    );

    CREATE INDEX rac_task_events_timeline_idx
      ON public.rac_task_events (tenant_id, task_id, task_version);

    ALTER TABLE public.rac_task_events ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.rac_task_events FORCE ROW LEVEL SECURITY;
    CREATE POLICY rac_task_events_tenant_isolation ON public.rac_task_events
      USING (tenant_id = current_setting('app.tenant_id', true))
      WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

    REVOKE ALL ON TABLE public.rac_task_events FROM PUBLIC;
    GRANT SELECT, INSERT ON TABLE public.rac_task_events TO infinyx_app;

    CREATE FUNCTION public.reject_rac_task_event_mutation()
    RETURNS trigger
    LANGUAGE plpgsql
    SET search_path = pg_catalog, public
    AS $function$
    BEGIN
      RAISE EXCEPTION 'RAC task events are append-only' USING ERRCODE = '23514';
    END;
    $function$;

    CREATE TRIGGER rac_task_events_append_only
      BEFORE UPDATE OR DELETE ON public.rac_task_events
      FOR EACH ROW EXECUTE FUNCTION public.reject_rac_task_event_mutation();

    CREATE FUNCTION public.record_rac_task_event()
    RETURNS trigger
    LANGUAGE plpgsql
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE
      event_kind text;
      event_actor_type text;
      event_actor_id text;
      event_error_code text;
      event_worker_id text;
    BEGIN
      IF TG_OP = 'INSERT' THEN
        event_kind := 'enqueued';
      ELSE
        event_kind := CASE NEW.status
          WHEN 'leased' THEN 'leased'
          WHEN 'running' THEN 'started'
          WHEN 'queued' THEN 'lease_requeued'
          WHEN 'retry_wait' THEN 'retry_scheduled'
          WHEN 'cancel_requested' THEN 'cancel_requested'
          WHEN 'succeeded' THEN 'succeeded'
          WHEN 'failed' THEN 'failed'
          WHEN 'cancelled' THEN 'cancelled'
          WHEN 'dead_letter' THEN 'dead_letter'
          WHEN 'reconciliation_required' THEN 'reconciliation_required'
          ELSE NULL
        END;
      END IF;

      IF event_kind IS NULL THEN
        RAISE EXCEPTION 'Unsupported RAC task event transition' USING ERRCODE = '23514';
      END IF;

      IF TG_OP = 'UPDATE' THEN
        event_worker_id := COALESCE(NEW.worker_id, OLD.worker_id);
      ELSE
        event_worker_id := NEW.worker_id;
      END IF;

      IF NULLIF(current_setting('app.user_id', true), '') IS NOT NULL THEN
        event_actor_type := 'user';
        event_actor_id := current_setting('app.user_id', true);
      ELSIF event_worker_id IS NOT NULL THEN
        event_actor_type := 'worker';
        event_actor_id := event_worker_id;
      ELSE
        event_actor_type := 'system';
        event_actor_id := 'core';
      END IF;

      event_error_code := NEW.last_error_code;

      INSERT INTO public.rac_task_events
        (tenant_id, task_id, task_version, event_type, actor_type, actor_id, error_code)
      VALUES
        (NEW.tenant_id, NEW.task_id, NEW.version, event_kind,
         event_actor_type, event_actor_id, event_error_code);

      RETURN NEW;
    END;
    $function$;

    CREATE TRIGGER rac_tasks_record_event
      AFTER INSERT OR UPDATE ON public.rac_tasks
      FOR EACH ROW EXECUTE FUNCTION public.record_rac_task_event();
  `);
};

exports.down = () => {
  throw new Error('Migration 096 is forward-only: removing the append-only RAC task audit stream would destroy operational evidence.');
};
