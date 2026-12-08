exports.shorthands = undefined;

exports.up = pgm => {
  pgm.sql(`
    CREATE TABLE rinovyx_seller_payment_instructions (
      payment_instruction_id uuid PRIMARY KEY,
      tenant_id text NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
      version integer NOT NULL CHECK (version > 0),
      beneficiary_name varchar(160) NOT NULL,
      iban varchar(34) NOT NULL,
      bank_name varchar(120),
      status varchar(16) NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending','verified','rejected','disabled')),
      submitted_by_user_id uuid NOT NULL,
      reviewed_by_user_id uuid,
      reviewed_at timestamptz,
      review_reason varchar(500),
      created_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE (tenant_id, version),
      UNIQUE (tenant_id, payment_instruction_id),
      CHECK (iban ~ '^IR[0-9]{24}$'),
      CHECK (beneficiary_name = btrim(beneficiary_name) AND char_length(beneficiary_name) BETWEEN 2 AND 160),
      CHECK (bank_name IS NULL OR (bank_name = btrim(bank_name) AND char_length(bank_name) BETWEEN 2 AND 120)),
      CHECK ((status IN ('verified','rejected') AND reviewed_by_user_id IS NOT NULL AND reviewed_at IS NOT NULL)
          OR (status IN ('pending','disabled') AND reviewed_by_user_id IS NULL AND reviewed_at IS NULL))
    );

    CREATE UNIQUE INDEX rinovyx_one_verified_payment_instruction
      ON rinovyx_seller_payment_instructions(tenant_id)
      WHERE status = 'verified';

    CREATE FUNCTION guard_rinovyx_seller_payment_instruction()
    RETURNS trigger LANGUAGE plpgsql AS $function$
    BEGIN
      IF TG_OP = 'UPDATE' THEN
        IF (NEW.tenant_id, NEW.version, NEW.beneficiary_name, NEW.iban, NEW.bank_name,
            NEW.submitted_by_user_id, NEW.created_at)
           IS DISTINCT FROM
           (OLD.tenant_id, OLD.version, OLD.beneficiary_name, OLD.iban, OLD.bank_name,
            OLD.submitted_by_user_id, OLD.created_at) THEN
          RAISE EXCEPTION 'Seller payment instruction details are immutable; submit a new version';
        END IF;
        IF NOT (
          (OLD.status = 'pending' AND NEW.status IN ('verified','rejected','disabled'))
          OR (OLD.status = 'verified' AND NEW.status = 'disabled')
          OR (OLD.status = NEW.status)
        ) THEN
          RAISE EXCEPTION 'Invalid seller payment instruction state transition';
        END IF;
        IF OLD.status IN ('verified','rejected','disabled')
           AND NEW.status = OLD.status
           AND (NEW.reviewed_by_user_id, NEW.reviewed_at, NEW.review_reason)
               IS DISTINCT FROM
               (OLD.reviewed_by_user_id, OLD.reviewed_at, OLD.review_reason) THEN
          RAISE EXCEPTION 'Reviewed payment instruction history is immutable';
        END IF;
      ELSIF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Seller payment instruction history is retained';
      END IF;
      RETURN NEW;
    END;
    $function$;
    CREATE TRIGGER rinovyx_seller_payment_instruction_guard
      BEFORE UPDATE OR DELETE ON rinovyx_seller_payment_instructions
      FOR EACH ROW EXECUTE FUNCTION guard_rinovyx_seller_payment_instruction();

    CREATE TABLE rinovyx_buyer_disclosure_versions (
      disclosure_version integer PRIMARY KEY CHECK (disclosure_version > 0),
      locale varchar(12) NOT NULL,
      content text NOT NULL,
      content_sha256 char(64) NOT NULL CHECK (content_sha256 ~ '^[a-f0-9]{64}$'),
      active boolean NOT NULL DEFAULT false,
      created_at timestamptz NOT NULL DEFAULT now(),
      activated_at timestamptz,
      CHECK (char_length(content) BETWEEN 100 AND 12000),
      CHECK ((active AND activated_at IS NOT NULL) OR (NOT active))
    );

    INSERT INTO rinovyx_buyer_disclosure_versions
      (disclosure_version, locale, content, content_sha256, active, activated_at)
    VALUES
      (1, 'fa-IR',
       'مهم — پیش از تأیید نهایی سفارش. لطفاً مشخصات کالا، تعداد، مبلغ نهایی، هزینه ارسال و شرایط تحویل و مرجوعی را بررسی کنید. پرداخت این سفارش فقط باید به حسابی انجام شود که در دستور پرداخت همین سفارش در RINOVYX نمایش داده می‌شود. پس از پرداخت، بازگشت به RINOVYX و بارگذاری رسید برای همین سفارش الزامی است. ارسال رسید به‌تنهایی به معنی تأیید پرداخت نیست. واحد مالی مستقل RINOVYX اطلاعات پرداخت را بررسی می‌کند و تا زمان تأیید این بررسی، پرداخت شما در وضعیت «در انتظار بررسی» باقی می‌ماند. نتیجه بررسی و در صورت رد رسید، دلیل آن در صفحه سفارش اعلام می‌شود. اگر مبلغ یا مقصد پرداخت با اطلاعات سفارش مطابقت ندارد، پرداخت را انجام ندهید و از پشتیبانی پیگیری کنید.',
       '2630ad15df27162697b0d9d90406d36bbbf50c4a7a20c5c19d7dbfef31a1bcee', false, NULL);

    CREATE TABLE rinovyx_buyer_checkouts (
      checkout_id uuid PRIMARY KEY,
      tenant_id text NOT NULL,
      order_id uuid NOT NULL,
      buyer_access_token_hash bytea NOT NULL CHECK (octet_length(buyer_access_token_hash) = 32),
      buyer_name varchar(160) NOT NULL,
      buyer_phone varchar(32) NOT NULL,
      buyer_email varchar(254),
      disclosure_version integer NOT NULL REFERENCES rinovyx_buyer_disclosure_versions(disclosure_version) ON DELETE RESTRICT,
      disclosure_content_sha256 char(64) NOT NULL,
      order_summary jsonb NOT NULL,
      order_summary_sha256 char(64) NOT NULL CHECK (order_summary_sha256 ~ '^[a-f0-9]{64}$'),
      acknowledged_at timestamptz NOT NULL,
      payment_instruction_id uuid NOT NULL,
      payment_instruction_version integer NOT NULL,
      payment_status varchar(24) NOT NULL DEFAULT 'awaiting_payment'
        CHECK (payment_status IN ('awaiting_payment','receipt_submitted','under_finance_review','verified','rejected','disputed','reversed')),
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE (tenant_id, checkout_id),
      UNIQUE (tenant_id, order_id),
      FOREIGN KEY (tenant_id, order_id) REFERENCES orders(tenant_id, order_id) ON DELETE RESTRICT,
      FOREIGN KEY (tenant_id, payment_instruction_id)
        REFERENCES rinovyx_seller_payment_instructions(tenant_id, payment_instruction_id) ON DELETE RESTRICT,
      CHECK (buyer_name = btrim(buyer_name) AND char_length(buyer_name) BETWEEN 2 AND 160),
      CHECK (buyer_phone = btrim(buyer_phone) AND char_length(buyer_phone) BETWEEN 7 AND 32),
      CHECK (buyer_email IS NULL OR (buyer_email = btrim(buyer_email) AND char_length(buyer_email) BETWEEN 3 AND 254)),
      CHECK (jsonb_typeof(order_summary) = 'object'),
      CHECK (payment_instruction_version > 0)
    );

    CREATE TABLE rinovyx_buyer_payment_receipts (
      receipt_id uuid PRIMARY KEY,
      tenant_id text NOT NULL,
      checkout_id uuid NOT NULL,
      object_key varchar(512) NOT NULL,
      sha256 char(64) NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
      detected_mime varchar(80) NOT NULL,
      byte_size bigint NOT NULL CHECK (byte_size BETWEEN 1 AND 10485760),
      upload_state varchar(16) NOT NULL DEFAULT 'quarantined'
        CHECK (upload_state IN ('quarantined','clean','rejected')),
      review_state varchar(20) NOT NULL DEFAULT 'submitted'
        CHECK (review_state IN ('submitted','under_review','verified','rejected','disputed','reversed')),
      submitted_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE (tenant_id, receipt_id),
      FOREIGN KEY (tenant_id, checkout_id)
        REFERENCES rinovyx_buyer_checkouts(tenant_id, checkout_id) ON DELETE RESTRICT
    );

    CREATE INDEX rinovyx_buyer_receipt_queue_idx
      ON rinovyx_buyer_payment_receipts(review_state, submitted_at)
      WHERE upload_state = 'clean';

    CREATE TABLE rinovyx_buyer_payment_review_events (
      review_event_id uuid PRIMARY KEY,
      tenant_id text NOT NULL,
      checkout_id uuid NOT NULL,
      receipt_id uuid,
      actor_user_id uuid NOT NULL,
      action varchar(20) NOT NULL
        CHECK (action IN ('received','quarantined','scan_clean','scan_rejected','review_started','verified','rejected','disputed','reversed','replacement_submitted')),
      reason_code varchar(64),
      explanation varchar(1000),
      evidence_reference varchar(512),
      correlation_id uuid NOT NULL,
      occurred_at timestamptz NOT NULL DEFAULT now(),
      FOREIGN KEY (tenant_id, checkout_id)
        REFERENCES rinovyx_buyer_checkouts(tenant_id, checkout_id) ON DELETE RESTRICT,
      FOREIGN KEY (tenant_id, receipt_id)
        REFERENCES rinovyx_buyer_payment_receipts(tenant_id, receipt_id) ON DELETE RESTRICT
    );

    CREATE FUNCTION reject_rinovyx_buyer_finance_history_mutation()
    RETURNS trigger LANGUAGE plpgsql AS $function$
    BEGIN
      RAISE EXCEPTION 'RINOVYX buyer payment evidence and review history are immutable';
    END;
    $function$;

    CREATE TRIGGER rinovyx_buyer_receipts_immutable
      BEFORE UPDATE OR DELETE ON rinovyx_buyer_payment_receipts
      FOR EACH ROW EXECUTE FUNCTION reject_rinovyx_buyer_finance_history_mutation();
    CREATE TRIGGER rinovyx_buyer_review_events_immutable
      BEFORE UPDATE OR DELETE ON rinovyx_buyer_payment_review_events
      FOR EACH ROW EXECUTE FUNCTION reject_rinovyx_buyer_finance_history_mutation();

    CREATE FUNCTION guard_rinovyx_buyer_checkout_snapshot()
    RETURNS trigger LANGUAGE plpgsql AS $function$
    BEGIN
      IF (NEW.tenant_id, NEW.order_id, NEW.buyer_access_token_hash, NEW.buyer_name,
          NEW.buyer_phone, NEW.buyer_email, NEW.disclosure_version,
          NEW.disclosure_content_sha256, NEW.order_summary, NEW.order_summary_sha256,
          NEW.acknowledged_at, NEW.payment_instruction_id, NEW.payment_instruction_version)
         IS DISTINCT FROM
         (OLD.tenant_id, OLD.order_id, OLD.buyer_access_token_hash, OLD.buyer_name,
          OLD.buyer_phone, OLD.buyer_email, OLD.disclosure_version,
          OLD.disclosure_content_sha256, OLD.order_summary, OLD.order_summary_sha256,
          OLD.acknowledged_at, OLD.payment_instruction_id, OLD.payment_instruction_version) THEN
        RAISE EXCEPTION 'Buyer checkout terms and acknowledgement snapshot are immutable';
      END IF;
      IF OLD.payment_status IN ('verified','reversed') AND NEW.payment_status <> OLD.payment_status THEN
        RAISE EXCEPTION 'Verified or reversed buyer payment requires a separately audited corrective flow';
      END IF;
      RETURN NEW;
    END;
    $function$;
    CREATE TRIGGER rinovyx_buyer_checkout_snapshot_guard
      BEFORE UPDATE ON rinovyx_buyer_checkouts
      FOR EACH ROW EXECUTE FUNCTION guard_rinovyx_buyer_checkout_snapshot();

    DO $rls$
    DECLARE table_name text;
    BEGIN
      FOREACH table_name IN ARRAY ARRAY[
        'rinovyx_seller_payment_instructions',
        'rinovyx_buyer_checkouts',
        'rinovyx_buyer_payment_receipts',
        'rinovyx_buyer_payment_review_events'
      ] LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', table_name);
        EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', table_name);
        EXECUTE format(
          'CREATE POLICY %I ON %I USING (tenant_id = current_setting(''app.tenant_id'', true)) WITH CHECK (tenant_id = current_setting(''app.tenant_id'', true))',
          table_name || '_tenant_scope', table_name
        );
      END LOOP;
    END;
    $rls$;

    ALTER TABLE rinovyx_buyer_disclosure_versions ENABLE ROW LEVEL SECURITY;
    ALTER TABLE rinovyx_buyer_disclosure_versions FORCE ROW LEVEL SECURITY;
    CREATE POLICY rinovyx_buyer_disclosure_public_read
      ON rinovyx_buyer_disclosure_versions FOR SELECT USING (active = true);

    GRANT SELECT ON rinovyx_buyer_disclosure_versions TO infinyx_app;
    GRANT SELECT, INSERT, UPDATE ON rinovyx_seller_payment_instructions,
      rinovyx_buyer_checkouts, rinovyx_buyer_payment_receipts,
      rinovyx_buyer_payment_review_events TO infinyx_app;
    GRANT SELECT ON rinovyx_seller_payment_instructions,
      rinovyx_buyer_checkouts, rinovyx_buyer_payment_receipts,
      rinovyx_buyer_payment_review_events TO infinyx_platform_finance_executor;

    INSERT INTO public.platform_role_permissions(role_key, permission_key) VALUES
      ('platform_finance_viewer', 'platform.finance.buyer_payment.read'),
      ('platform_finance_verifier', 'platform.finance.buyer_payment.read'),
      ('platform_finance_verifier', 'platform.finance.buyer_payment.verify'),
      ('platform_finance_reviewer', 'platform.finance.buyer_payment.read'),
      ('platform_finance_reviewer', 'platform.finance.buyer_payment.reject')
    ON CONFLICT DO NOTHING;

    REVOKE ALL ON FUNCTION guard_rinovyx_seller_payment_instruction() FROM PUBLIC;
    REVOKE ALL ON FUNCTION reject_rinovyx_buyer_finance_history_mutation() FROM PUBLIC;
    REVOKE ALL ON FUNCTION guard_rinovyx_buyer_checkout_snapshot() FROM PUBLIC;
  `);
};

exports.down = () => {
  throw new Error(
    'Migration 046 is forward-only: rolling back would destroy buyer acknowledgements, payment evidence and finance review history.'
  );
};
