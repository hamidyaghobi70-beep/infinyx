exports.shorthands = undefined;

/** Database-enforced immutability for review content and its evidence trail. */
exports.up = pgm => {
  pgm.sql(`
    CREATE FUNCTION public.rinovyx_guard_review_evidence_mutation()
    RETURNS trigger
    LANGUAGE plpgsql
    SET search_path = pg_catalog, public
    AS $function$
    BEGIN
      IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'RINOVYX review evidence cannot be deleted' USING ERRCODE = '55000';
      END IF;

      IF TG_TABLE_NAME = 'rinovyx_store_reviews' THEN
        IF (to_jsonb(NEW) - 'moderation_state' - 'published_at')
           IS DISTINCT FROM
           (to_jsonb(OLD) - 'moderation_state' - 'published_at') THEN
          RAISE EXCEPTION 'RINOVYX review content and order binding are immutable'
            USING ERRCODE = '55000';
        END IF;
        RETURN NEW;
      END IF;

      RAISE EXCEPTION 'RINOVYX review evidence is append-only' USING ERRCODE = '55000';
    END;
    $function$;

    CREATE TRIGGER rinovyx_store_reviews_immutable_evidence
      BEFORE UPDATE OR DELETE ON public.rinovyx_store_reviews
      FOR EACH ROW EXECUTE FUNCTION public.rinovyx_guard_review_evidence_mutation();

    CREATE TRIGGER rinovyx_store_review_responses_append_only
      BEFORE UPDATE OR DELETE ON public.rinovyx_store_review_responses
      FOR EACH ROW EXECUTE FUNCTION public.rinovyx_guard_review_evidence_mutation();

    CREATE TRIGGER rinovyx_store_review_reports_append_only
      BEFORE UPDATE OR DELETE ON public.rinovyx_store_review_reports
      FOR EACH ROW EXECUTE FUNCTION public.rinovyx_guard_review_evidence_mutation();

    CREATE TRIGGER rinovyx_store_review_events_append_only
      BEFORE UPDATE OR DELETE ON public.rinovyx_store_review_events
      FOR EACH ROW EXECUTE FUNCTION public.rinovyx_guard_review_evidence_mutation();
  `);
};

exports.down = () => {
  throw new Error('Migration 109 is forward-only to preserve immutable review evidence.');
};
