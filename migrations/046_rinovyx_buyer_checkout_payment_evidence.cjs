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
      submitted_by_user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      reviewed_by_user_id uuid REFERENCES users(id) ON DELETE RESTRICT,
      reviewed_at timestamptz,
      review_reason varchar(500),
      created_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE (tenant_id, version),
      UNIQUE (tenant_id, payment_instruction_id),
      UNIQUE (tenant_id, payment_instruction_id, version),
      CHECK (iban ~ '^IR[0-9]{24}      CHECK (beneficiary_name = btrim(beneficiary_name) AND char_length(beneficiary_name) BETWEEN 2 AND 160),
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
      disclosure_content_sha256 char(64) NOT NULL CHECK (disclosure_content_sha256 ~ '^[a-f0-9]{64}      order_summary jsonb NOT NULL,
      order_summary_sha256 char(64) NOT NULL CHECK (order_summary_sha256 ~ '^[a-f0-9]{64}$'),
      acknowledged_at timestamptz NOT NULL,
      payment_instruction_id uuid NOT NULL,
      payment_instruction_version integer NOT NULL,
      payment_status varchar(24) NOT NULL DEFAULT 'awaiting_payment'
        CHECK (payment_status IN ('awaiting_payment','receipt_submitted','under_finance_review','verified','rejected','disputed','reversed')),
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE (tenant_id, checkout_id),
      UNIQUE (buyer_access_token_hash),
      UNIQUE (tenant_id, order_id),
      FOREIGN KEY (tenant_id, order_id) REFERENCES orders(tenant_id, order_id) ON DELETE RESTRICT,
      FOREIGN KEY (tenant_id, payment_instruction_id, payment_instruction_version)
        REFERENCES rinovyx_seller_payment_instructions(tenant_id, payment_instruction_id, version) ON DELETE RESTRICT,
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
      UNIQUE (object_key),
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
    GRANT SELECT, INSERT ON rinovyx_seller_payment_instructions,
      rinovyx_buyer_checkouts, rinovyx_buyer_payment_receipts,
      rinovyx_buyer_payment_review_events TO infinyx_app;
    GRANT SELECT ON rinovyx_seller_payment_instructions,
      rinovyx_buyer_checkouts, rinovyx_buyer_payment_receipts,
      rinovyx_buyer_payment_review_events TO infinyx_platform_finance_executor;
    GRANT UPDATE (status, reviewed_by_user_id, reviewed_at, review_reason)
      ON rinovyx_seller_payment_instructions TO infinyx_platform_finance_executor;

    INSERT INTO public.platform_role_permissions(role_key, permission_key) VALUES
      ('platform_finance_viewer', 'platform.finance.buyer.payment.read'),
      ('platform_finance_verifier', 'platform.finance.buyer.payment.read'),
      ('platform_finance_verifier', 'platform.finance.buyer.payment.verify'),
      ('platform_finance_reviewer', 'platform.finance.buyer.payment.read'),
      ('platform_finance_reviewer', 'platform.finance.buyer.payment.reject')
    ON CONFLICT DO NOTHING;

    CREATE OR REPLACE FUNCTION public.platform_record_authorization_denial(
      p_actor_user_id uuid, p_permission text, p_reason_code text
    )
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    BEGIN
      IF p_actor_user_id IS NULL
         OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
         OR p_permission NOT IN (
           'platform.finance.settlement.read','platform.finance.payment.read',
           'platform.finance.payment.verify','platform.finance.payment.reject',
           'platform.finance.buyer.payment.read','platform.finance.buyer.payment.verify',
           'platform.finance.buyer.payment.reject',
           'platform.access.manage','platform.security.audit.read'
         )
         OR p_reason_code NOT IN ('account_inactive','permission_missing','policy_rejected') THEN
        RAISE EXCEPTION 'Invalid platform authorization denial audit record' USING ERRCODE = '22023';
      END IF;
      INSERT INTO public.security_audit_events
        (event_id,event_type,outcome,correlation_id,actor_user_id,tenant_id,
         resource_type,resource_id,reason_code,occurred_at)
      VALUES
        (gen_random_uuid(),'authorization.denied','denied',gen_random_uuid(),
         p_actor_user_id,NULL,'platform.authorization',p_permission,p_reason_code,clock_timestamp());
    END;
    $function$;

    CREATE FUNCTION public.platform_list_seller_payment_instructions(p_actor_user_id uuid)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE result jsonb;
    BEGIN
      IF p_actor_user_id IS NULL
         OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
         OR NOT EXISTS (
           SELECT 1 FROM public.platform_staff_accounts staff
           JOIN public.platform_staff_role_assignments assignment
             ON assignment.user_id=staff.user_id AND assignment.revoked_at IS NULL
           JOIN public.platform_role_permissions permission ON permission.role_key=assignment.role_key
           WHERE staff.user_id=p_actor_user_id AND staff.status='active'
             AND EXISTS (SELECT 1 FROM public.user_account_security account
                          WHERE account.user_id=p_actor_user_id AND account.status='active')
             AND permission.permission_key='platform.finance.buyer.payment.read'
         ) THEN
        RAISE EXCEPTION 'Platform permission denied' USING ERRCODE='42501';
      END IF;
      SELECT COALESCE(jsonb_agg(item ORDER BY created_at ASC), '[]'::jsonb)
        INTO result
        FROM (
          SELECT jsonb_build_object(
            'paymentInstructionId', payment_instruction_id,
            'tenantId', tenant_id, 'version', version,
            'beneficiaryName', beneficiary_name, 'ibanMasked',
            left(iban,4) || repeat('*',16) || right(iban,4),
            'bankName', bank_name, 'status', status, 'createdAt', created_at
          ) AS item, created_at
          FROM public.rinovyx_seller_payment_instructions
          WHERE status='pending'
          ORDER BY created_at ASC LIMIT 500
        ) pending;
      RETURN result;
    END;
    $function$;

    CREATE FUNCTION public.platform_review_seller_payment_instruction(
      p_actor_user_id uuid, p_payment_instruction_id uuid,
      p_decision text, p_reason text DEFAULT NULL
    )
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE target record;
      required_permission text;
    BEGIN
      required_permission := CASE p_decision
        WHEN 'verify' THEN 'platform.finance.buyer.payment.verify'
        WHEN 'reject' THEN 'platform.finance.buyer.payment.reject'
        ELSE NULL END;
      IF required_permission IS NULL OR p_actor_user_id IS NULL
         OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
         OR NOT EXISTS (
           SELECT 1 FROM public.platform_staff_accounts staff
           JOIN public.platform_staff_role_assignments assignment
             ON assignment.user_id=staff.user_id AND assignment.revoked_at IS NULL
           JOIN public.platform_role_permissions permission ON permission.role_key=assignment.role_key
           WHERE staff.user_id=p_actor_user_id AND staff.status='active'
             AND EXISTS (SELECT 1 FROM public.user_account_security account
                          WHERE account.user_id=p_actor_user_id AND account.status='active')
             AND permission.permission_key=required_permission
         ) THEN
        RAISE EXCEPTION 'Platform permission denied' USING ERRCODE='42501';
      END IF;
      IF p_decision='reject' AND (p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 3 AND 500
         OR p_reason ~ '[[:cntrl:]]') THEN
        RAISE EXCEPTION 'Invalid review reason' USING ERRCODE='22023';
      END IF;

      SELECT * INTO target FROM public.rinovyx_seller_payment_instructions
       WHERE payment_instruction_id=p_payment_instruction_id FOR UPDATE;
      IF NOT FOUND THEN RETURN jsonb_build_object('kind','not_found'); END IF;
      IF target.status <> 'pending' THEN
        RETURN jsonb_build_object('kind','not_pending','status',target.status);
      END IF;

      IF p_decision='verify' THEN
        UPDATE public.rinovyx_seller_payment_instructions
           SET status='disabled', reviewed_by_user_id=NULL, reviewed_at=NULL
         WHERE tenant_id=target.tenant_id AND status='verified';
      END IF;

      UPDATE public.rinovyx_seller_payment_instructions
         SET status=CASE WHEN p_decision='verify' THEN 'verified' ELSE 'rejected' END,
             reviewed_by_user_id=p_actor_user_id,
             reviewed_at=clock_timestamp(),
             review_reason=CASE WHEN p_decision='reject' THEN btrim(p_reason) ELSE NULL END
       WHERE payment_instruction_id=p_payment_instruction_id AND status='pending';

      INSERT INTO public.security_audit_events
        (event_id,event_type,outcome,correlation_id,actor_user_id,tenant_id,
         resource_type,resource_id,reason_code,occurred_at)
      VALUES
        (gen_random_uuid(),'privileged.action','succeeded',gen_random_uuid(),
         p_actor_user_id,NULL,'platform.finance.seller_payment_instruction',
         p_payment_instruction_id::text,p_decision,clock_timestamp());
      RETURN jsonb_build_object('kind',p_decision);
    END;
    $function$;

    ALTER FUNCTION public.platform_list_seller_payment_instructions(uuid)
      OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.platform_review_seller_payment_instruction(uuid,uuid,text,text)
      OWNER TO infinyx_platform_finance_executor;
    GRANT EXECUTE ON FUNCTION public.platform_list_seller_payment_instructions(uuid) TO infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_review_seller_payment_instruction(uuid,uuid,text,text) TO infinyx_app;
    REVOKE ALL ON FUNCTION public.platform_list_seller_payment_instructions(uuid) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.platform_review_seller_payment_instruction(uuid,uuid,text,text) FROM PUBLIC;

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
 AND mod((substring(iban, 5) || '1827' || substring(iban, 3, 2))::numeric, 97) = 1),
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
    GRANT SELECT, INSERT ON rinovyx_seller_payment_instructions,
      rinovyx_buyer_checkouts, rinovyx_buyer_payment_receipts,
      rinovyx_buyer_payment_review_events TO infinyx_app;
    GRANT SELECT ON rinovyx_seller_payment_instructions,
      rinovyx_buyer_checkouts, rinovyx_buyer_payment_receipts,
      rinovyx_buyer_payment_review_events TO infinyx_platform_finance_executor;
    GRANT UPDATE (status, reviewed_by_user_id, reviewed_at, review_reason)
      ON rinovyx_seller_payment_instructions TO infinyx_platform_finance_executor;

    INSERT INTO public.platform_role_permissions(role_key, permission_key) VALUES
      ('platform_finance_viewer', 'platform.finance.buyer.payment.read'),
      ('platform_finance_verifier', 'platform.finance.buyer.payment.read'),
      ('platform_finance_verifier', 'platform.finance.buyer.payment.verify'),
      ('platform_finance_reviewer', 'platform.finance.buyer.payment.read'),
      ('platform_finance_reviewer', 'platform.finance.buyer.payment.reject')
    ON CONFLICT DO NOTHING;

    CREATE OR REPLACE FUNCTION public.platform_record_authorization_denial(
      p_actor_user_id uuid, p_permission text, p_reason_code text
    )
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    BEGIN
      IF p_actor_user_id IS NULL
         OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
         OR p_permission NOT IN (
           'platform.finance.settlement.read','platform.finance.payment.read',
           'platform.finance.payment.verify','platform.finance.payment.reject',
           'platform.finance.buyer.payment.read','platform.finance.buyer.payment.verify',
           'platform.finance.buyer.payment.reject',
           'platform.access.manage','platform.security.audit.read'
         )
         OR p_reason_code NOT IN ('account_inactive','permission_missing','policy_rejected') THEN
        RAISE EXCEPTION 'Invalid platform authorization denial audit record' USING ERRCODE = '22023';
      END IF;
      INSERT INTO public.security_audit_events
        (event_id,event_type,outcome,correlation_id,actor_user_id,tenant_id,
         resource_type,resource_id,reason_code,occurred_at)
      VALUES
        (gen_random_uuid(),'authorization.denied','denied',gen_random_uuid(),
         p_actor_user_id,NULL,'platform.authorization',p_permission,p_reason_code,clock_timestamp());
    END;
    $function$;

    CREATE FUNCTION public.platform_list_seller_payment_instructions(p_actor_user_id uuid)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE result jsonb;
    BEGIN
      IF p_actor_user_id IS NULL
         OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
         OR NOT EXISTS (
           SELECT 1 FROM public.platform_staff_accounts staff
           JOIN public.platform_staff_role_assignments assignment
             ON assignment.user_id=staff.user_id AND assignment.revoked_at IS NULL
           JOIN public.platform_role_permissions permission ON permission.role_key=assignment.role_key
           WHERE staff.user_id=p_actor_user_id AND staff.status='active'
             AND EXISTS (SELECT 1 FROM public.user_account_security account
                          WHERE account.user_id=p_actor_user_id AND account.status='active')
             AND permission.permission_key='platform.finance.buyer.payment.read'
         ) THEN
        RAISE EXCEPTION 'Platform permission denied' USING ERRCODE='42501';
      END IF;
      SELECT COALESCE(jsonb_agg(item ORDER BY created_at ASC), '[]'::jsonb)
        INTO result
        FROM (
          SELECT jsonb_build_object(
            'paymentInstructionId', payment_instruction_id,
            'tenantId', tenant_id, 'version', version,
            'beneficiaryName', beneficiary_name, 'ibanMasked',
            left(iban,4) || repeat('*',16) || right(iban,4),
            'bankName', bank_name, 'status', status, 'createdAt', created_at
          ) AS item, created_at
          FROM public.rinovyx_seller_payment_instructions
          WHERE status='pending'
          ORDER BY created_at ASC LIMIT 500
        ) pending;
      RETURN result;
    END;
    $function$;

    CREATE FUNCTION public.platform_review_seller_payment_instruction(
      p_actor_user_id uuid, p_payment_instruction_id uuid,
      p_decision text, p_reason text DEFAULT NULL
    )
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE target record;
      required_permission text;
    BEGIN
      required_permission := CASE p_decision
        WHEN 'verify' THEN 'platform.finance.buyer.payment.verify'
        WHEN 'reject' THEN 'platform.finance.buyer.payment.reject'
        ELSE NULL END;
      IF required_permission IS NULL OR p_actor_user_id IS NULL
         OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
         OR NOT EXISTS (
           SELECT 1 FROM public.platform_staff_accounts staff
           JOIN public.platform_staff_role_assignments assignment
             ON assignment.user_id=staff.user_id AND assignment.revoked_at IS NULL
           JOIN public.platform_role_permissions permission ON permission.role_key=assignment.role_key
           WHERE staff.user_id=p_actor_user_id AND staff.status='active'
             AND EXISTS (SELECT 1 FROM public.user_account_security account
                          WHERE account.user_id=p_actor_user_id AND account.status='active')
             AND permission.permission_key=required_permission
         ) THEN
        RAISE EXCEPTION 'Platform permission denied' USING ERRCODE='42501';
      END IF;
      IF p_decision='reject' AND (p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 3 AND 500
         OR p_reason ~ '[[:cntrl:]]') THEN
        RAISE EXCEPTION 'Invalid review reason' USING ERRCODE='22023';
      END IF;

      SELECT * INTO target FROM public.rinovyx_seller_payment_instructions
       WHERE payment_instruction_id=p_payment_instruction_id FOR UPDATE;
      IF NOT FOUND THEN RETURN jsonb_build_object('kind','not_found'); END IF;
      IF target.status <> 'pending' THEN
        RETURN jsonb_build_object('kind','not_pending','status',target.status);
      END IF;

      IF p_decision='verify' THEN
        UPDATE public.rinovyx_seller_payment_instructions
           SET status='disabled', reviewed_by_user_id=NULL, reviewed_at=NULL
         WHERE tenant_id=target.tenant_id AND status='verified';
      END IF;

      UPDATE public.rinovyx_seller_payment_instructions
         SET status=CASE WHEN p_decision='verify' THEN 'verified' ELSE 'rejected' END,
             reviewed_by_user_id=p_actor_user_id,
             reviewed_at=clock_timestamp(),
             review_reason=CASE WHEN p_decision='reject' THEN btrim(p_reason) ELSE NULL END
       WHERE payment_instruction_id=p_payment_instruction_id AND status='pending';

      INSERT INTO public.security_audit_events
        (event_id,event_type,outcome,correlation_id,actor_user_id,tenant_id,
         resource_type,resource_id,reason_code,occurred_at)
      VALUES
        (gen_random_uuid(),'privileged.action','succeeded',gen_random_uuid(),
         p_actor_user_id,NULL,'platform.finance.seller_payment_instruction',
         p_payment_instruction_id::text,p_decision,clock_timestamp());
      RETURN jsonb_build_object('kind',p_decision);
    END;
    $function$;

    ALTER FUNCTION public.platform_list_seller_payment_instructions(uuid)
      OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.platform_review_seller_payment_instruction(uuid,uuid,text,text)
      OWNER TO infinyx_platform_finance_executor;
    GRANT EXECUTE ON FUNCTION public.platform_list_seller_payment_instructions(uuid) TO infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_review_seller_payment_instruction(uuid,uuid,text,text) TO infinyx_app;
    REVOKE ALL ON FUNCTION public.platform_list_seller_payment_instructions(uuid) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.platform_review_seller_payment_instruction(uuid,uuid,text,text) FROM PUBLIC;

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
),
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
    GRANT SELECT, INSERT ON rinovyx_seller_payment_instructions,
      rinovyx_buyer_checkouts, rinovyx_buyer_payment_receipts,
      rinovyx_buyer_payment_review_events TO infinyx_app;
    GRANT SELECT ON rinovyx_seller_payment_instructions,
      rinovyx_buyer_checkouts, rinovyx_buyer_payment_receipts,
      rinovyx_buyer_payment_review_events TO infinyx_platform_finance_executor;
    GRANT UPDATE (status, reviewed_by_user_id, reviewed_at, review_reason)
      ON rinovyx_seller_payment_instructions TO infinyx_platform_finance_executor;

    INSERT INTO public.platform_role_permissions(role_key, permission_key) VALUES
      ('platform_finance_viewer', 'platform.finance.buyer.payment.read'),
      ('platform_finance_verifier', 'platform.finance.buyer.payment.read'),
      ('platform_finance_verifier', 'platform.finance.buyer.payment.verify'),
      ('platform_finance_reviewer', 'platform.finance.buyer.payment.read'),
      ('platform_finance_reviewer', 'platform.finance.buyer.payment.reject')
    ON CONFLICT DO NOTHING;

    CREATE OR REPLACE FUNCTION public.platform_record_authorization_denial(
      p_actor_user_id uuid, p_permission text, p_reason_code text
    )
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    BEGIN
      IF p_actor_user_id IS NULL
         OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
         OR p_permission NOT IN (
           'platform.finance.settlement.read','platform.finance.payment.read',
           'platform.finance.payment.verify','platform.finance.payment.reject',
           'platform.finance.buyer.payment.read','platform.finance.buyer.payment.verify',
           'platform.finance.buyer.payment.reject',
           'platform.access.manage','platform.security.audit.read'
         )
         OR p_reason_code NOT IN ('account_inactive','permission_missing','policy_rejected') THEN
        RAISE EXCEPTION 'Invalid platform authorization denial audit record' USING ERRCODE = '22023';
      END IF;
      INSERT INTO public.security_audit_events
        (event_id,event_type,outcome,correlation_id,actor_user_id,tenant_id,
         resource_type,resource_id,reason_code,occurred_at)
      VALUES
        (gen_random_uuid(),'authorization.denied','denied',gen_random_uuid(),
         p_actor_user_id,NULL,'platform.authorization',p_permission,p_reason_code,clock_timestamp());
    END;
    $function$;

    CREATE FUNCTION public.platform_list_seller_payment_instructions(p_actor_user_id uuid)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE result jsonb;
    BEGIN
      IF p_actor_user_id IS NULL
         OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
         OR NOT EXISTS (
           SELECT 1 FROM public.platform_staff_accounts staff
           JOIN public.platform_staff_role_assignments assignment
             ON assignment.user_id=staff.user_id AND assignment.revoked_at IS NULL
           JOIN public.platform_role_permissions permission ON permission.role_key=assignment.role_key
           WHERE staff.user_id=p_actor_user_id AND staff.status='active'
             AND EXISTS (SELECT 1 FROM public.user_account_security account
                          WHERE account.user_id=p_actor_user_id AND account.status='active')
             AND permission.permission_key='platform.finance.buyer.payment.read'
         ) THEN
        RAISE EXCEPTION 'Platform permission denied' USING ERRCODE='42501';
      END IF;
      SELECT COALESCE(jsonb_agg(item ORDER BY created_at ASC), '[]'::jsonb)
        INTO result
        FROM (
          SELECT jsonb_build_object(
            'paymentInstructionId', payment_instruction_id,
            'tenantId', tenant_id, 'version', version,
            'beneficiaryName', beneficiary_name, 'ibanMasked',
            left(iban,4) || repeat('*',16) || right(iban,4),
            'bankName', bank_name, 'status', status, 'createdAt', created_at
          ) AS item, created_at
          FROM public.rinovyx_seller_payment_instructions
          WHERE status='pending'
          ORDER BY created_at ASC LIMIT 500
        ) pending;
      RETURN result;
    END;
    $function$;

    CREATE FUNCTION public.platform_review_seller_payment_instruction(
      p_actor_user_id uuid, p_payment_instruction_id uuid,
      p_decision text, p_reason text DEFAULT NULL
    )
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE target record;
      required_permission text;
    BEGIN
      required_permission := CASE p_decision
        WHEN 'verify' THEN 'platform.finance.buyer.payment.verify'
        WHEN 'reject' THEN 'platform.finance.buyer.payment.reject'
        ELSE NULL END;
      IF required_permission IS NULL OR p_actor_user_id IS NULL
         OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
         OR NOT EXISTS (
           SELECT 1 FROM public.platform_staff_accounts staff
           JOIN public.platform_staff_role_assignments assignment
             ON assignment.user_id=staff.user_id AND assignment.revoked_at IS NULL
           JOIN public.platform_role_permissions permission ON permission.role_key=assignment.role_key
           WHERE staff.user_id=p_actor_user_id AND staff.status='active'
             AND EXISTS (SELECT 1 FROM public.user_account_security account
                          WHERE account.user_id=p_actor_user_id AND account.status='active')
             AND permission.permission_key=required_permission
         ) THEN
        RAISE EXCEPTION 'Platform permission denied' USING ERRCODE='42501';
      END IF;
      IF p_decision='reject' AND (p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 3 AND 500
         OR p_reason ~ '[[:cntrl:]]') THEN
        RAISE EXCEPTION 'Invalid review reason' USING ERRCODE='22023';
      END IF;

      SELECT * INTO target FROM public.rinovyx_seller_payment_instructions
       WHERE payment_instruction_id=p_payment_instruction_id FOR UPDATE;
      IF NOT FOUND THEN RETURN jsonb_build_object('kind','not_found'); END IF;
      IF target.status <> 'pending' THEN
        RETURN jsonb_build_object('kind','not_pending','status',target.status);
      END IF;

      IF p_decision='verify' THEN
        UPDATE public.rinovyx_seller_payment_instructions
           SET status='disabled', reviewed_by_user_id=NULL, reviewed_at=NULL
         WHERE tenant_id=target.tenant_id AND status='verified';
      END IF;

      UPDATE public.rinovyx_seller_payment_instructions
         SET status=CASE WHEN p_decision='verify' THEN 'verified' ELSE 'rejected' END,
             reviewed_by_user_id=p_actor_user_id,
             reviewed_at=clock_timestamp(),
             review_reason=CASE WHEN p_decision='reject' THEN btrim(p_reason) ELSE NULL END
       WHERE payment_instruction_id=p_payment_instruction_id AND status='pending';

      INSERT INTO public.security_audit_events
        (event_id,event_type,outcome,correlation_id,actor_user_id,tenant_id,
         resource_type,resource_id,reason_code,occurred_at)
      VALUES
        (gen_random_uuid(),'privileged.action','succeeded',gen_random_uuid(),
         p_actor_user_id,NULL,'platform.finance.seller_payment_instruction',
         p_payment_instruction_id::text,p_decision,clock_timestamp());
      RETURN jsonb_build_object('kind',p_decision);
    END;
    $function$;

    ALTER FUNCTION public.platform_list_seller_payment_instructions(uuid)
      OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.platform_review_seller_payment_instruction(uuid,uuid,text,text)
      OWNER TO infinyx_platform_finance_executor;
    GRANT EXECUTE ON FUNCTION public.platform_list_seller_payment_instructions(uuid) TO infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_review_seller_payment_instruction(uuid,uuid,text,text) TO infinyx_app;
    REVOKE ALL ON FUNCTION public.platform_list_seller_payment_instructions(uuid) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.platform_review_seller_payment_instruction(uuid,uuid,text,text) FROM PUBLIC;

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
 AND mod((substring(iban, 5) || '1827' || substring(iban, 3, 2))::numeric, 97) = 1),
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
    GRANT SELECT, INSERT ON rinovyx_seller_payment_instructions,
      rinovyx_buyer_checkouts, rinovyx_buyer_payment_receipts,
      rinovyx_buyer_payment_review_events TO infinyx_app;
    GRANT SELECT ON rinovyx_seller_payment_instructions,
      rinovyx_buyer_checkouts, rinovyx_buyer_payment_receipts,
      rinovyx_buyer_payment_review_events TO infinyx_platform_finance_executor;
    GRANT UPDATE (status, reviewed_by_user_id, reviewed_at, review_reason)
      ON rinovyx_seller_payment_instructions TO infinyx_platform_finance_executor;

    INSERT INTO public.platform_role_permissions(role_key, permission_key) VALUES
      ('platform_finance_viewer', 'platform.finance.buyer.payment.read'),
      ('platform_finance_verifier', 'platform.finance.buyer.payment.read'),
      ('platform_finance_verifier', 'platform.finance.buyer.payment.verify'),
      ('platform_finance_reviewer', 'platform.finance.buyer.payment.read'),
      ('platform_finance_reviewer', 'platform.finance.buyer.payment.reject')
    ON CONFLICT DO NOTHING;

    CREATE OR REPLACE FUNCTION public.platform_record_authorization_denial(
      p_actor_user_id uuid, p_permission text, p_reason_code text
    )
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    BEGIN
      IF p_actor_user_id IS NULL
         OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
         OR p_permission NOT IN (
           'platform.finance.settlement.read','platform.finance.payment.read',
           'platform.finance.payment.verify','platform.finance.payment.reject',
           'platform.finance.buyer.payment.read','platform.finance.buyer.payment.verify',
           'platform.finance.buyer.payment.reject',
           'platform.access.manage','platform.security.audit.read'
         )
         OR p_reason_code NOT IN ('account_inactive','permission_missing','policy_rejected') THEN
        RAISE EXCEPTION 'Invalid platform authorization denial audit record' USING ERRCODE = '22023';
      END IF;
      INSERT INTO public.security_audit_events
        (event_id,event_type,outcome,correlation_id,actor_user_id,tenant_id,
         resource_type,resource_id,reason_code,occurred_at)
      VALUES
        (gen_random_uuid(),'authorization.denied','denied',gen_random_uuid(),
         p_actor_user_id,NULL,'platform.authorization',p_permission,p_reason_code,clock_timestamp());
    END;
    $function$;

    CREATE FUNCTION public.platform_list_seller_payment_instructions(p_actor_user_id uuid)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE result jsonb;
    BEGIN
      IF p_actor_user_id IS NULL
         OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
         OR NOT EXISTS (
           SELECT 1 FROM public.platform_staff_accounts staff
           JOIN public.platform_staff_role_assignments assignment
             ON assignment.user_id=staff.user_id AND assignment.revoked_at IS NULL
           JOIN public.platform_role_permissions permission ON permission.role_key=assignment.role_key
           WHERE staff.user_id=p_actor_user_id AND staff.status='active'
             AND EXISTS (SELECT 1 FROM public.user_account_security account
                          WHERE account.user_id=p_actor_user_id AND account.status='active')
             AND permission.permission_key='platform.finance.buyer.payment.read'
         ) THEN
        RAISE EXCEPTION 'Platform permission denied' USING ERRCODE='42501';
      END IF;
      SELECT COALESCE(jsonb_agg(item ORDER BY created_at ASC), '[]'::jsonb)
        INTO result
        FROM (
          SELECT jsonb_build_object(
            'paymentInstructionId', payment_instruction_id,
            'tenantId', tenant_id, 'version', version,
            'beneficiaryName', beneficiary_name, 'ibanMasked',
            left(iban,4) || repeat('*',16) || right(iban,4),
            'bankName', bank_name, 'status', status, 'createdAt', created_at
          ) AS item, created_at
          FROM public.rinovyx_seller_payment_instructions
          WHERE status='pending'
          ORDER BY created_at ASC LIMIT 500
        ) pending;
      RETURN result;
    END;
    $function$;

    CREATE FUNCTION public.platform_review_seller_payment_instruction(
      p_actor_user_id uuid, p_payment_instruction_id uuid,
      p_decision text, p_reason text DEFAULT NULL
    )
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE target record;
      required_permission text;
    BEGIN
      required_permission := CASE p_decision
        WHEN 'verify' THEN 'platform.finance.buyer.payment.verify'
        WHEN 'reject' THEN 'platform.finance.buyer.payment.reject'
        ELSE NULL END;
      IF required_permission IS NULL OR p_actor_user_id IS NULL
         OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
         OR NOT EXISTS (
           SELECT 1 FROM public.platform_staff_accounts staff
           JOIN public.platform_staff_role_assignments assignment
             ON assignment.user_id=staff.user_id AND assignment.revoked_at IS NULL
           JOIN public.platform_role_permissions permission ON permission.role_key=assignment.role_key
           WHERE staff.user_id=p_actor_user_id AND staff.status='active'
             AND EXISTS (SELECT 1 FROM public.user_account_security account
                          WHERE account.user_id=p_actor_user_id AND account.status='active')
             AND permission.permission_key=required_permission
         ) THEN
        RAISE EXCEPTION 'Platform permission denied' USING ERRCODE='42501';
      END IF;
      IF p_decision='reject' AND (p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 3 AND 500
         OR p_reason ~ '[[:cntrl:]]') THEN
        RAISE EXCEPTION 'Invalid review reason' USING ERRCODE='22023';
      END IF;

      SELECT * INTO target FROM public.rinovyx_seller_payment_instructions
       WHERE payment_instruction_id=p_payment_instruction_id FOR UPDATE;
      IF NOT FOUND THEN RETURN jsonb_build_object('kind','not_found'); END IF;
      IF target.status <> 'pending' THEN
        RETURN jsonb_build_object('kind','not_pending','status',target.status);
      END IF;

      IF p_decision='verify' THEN
        UPDATE public.rinovyx_seller_payment_instructions
           SET status='disabled', reviewed_by_user_id=NULL, reviewed_at=NULL
         WHERE tenant_id=target.tenant_id AND status='verified';
      END IF;

      UPDATE public.rinovyx_seller_payment_instructions
         SET status=CASE WHEN p_decision='verify' THEN 'verified' ELSE 'rejected' END,
             reviewed_by_user_id=p_actor_user_id,
             reviewed_at=clock_timestamp(),
             review_reason=CASE WHEN p_decision='reject' THEN btrim(p_reason) ELSE NULL END
       WHERE payment_instruction_id=p_payment_instruction_id AND status='pending';

      INSERT INTO public.security_audit_events
        (event_id,event_type,outcome,correlation_id,actor_user_id,tenant_id,
         resource_type,resource_id,reason_code,occurred_at)
      VALUES
        (gen_random_uuid(),'privileged.action','succeeded',gen_random_uuid(),
         p_actor_user_id,NULL,'platform.finance.seller_payment_instruction',
         p_payment_instruction_id::text,p_decision,clock_timestamp());
      RETURN jsonb_build_object('kind',p_decision);
    END;
    $function$;

    ALTER FUNCTION public.platform_list_seller_payment_instructions(uuid)
      OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.platform_review_seller_payment_instruction(uuid,uuid,text,text)
      OWNER TO infinyx_platform_finance_executor;
    GRANT EXECUTE ON FUNCTION public.platform_list_seller_payment_instructions(uuid) TO infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_review_seller_payment_instruction(uuid,uuid,text,text) TO infinyx_app;
    REVOKE ALL ON FUNCTION public.platform_list_seller_payment_instructions(uuid) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.platform_review_seller_payment_instruction(uuid,uuid,text,text) FROM PUBLIC;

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
 AND mod((substring(iban, 5) || '1827' || substring(iban, 3, 2))::numeric, 97) = 1),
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
      disclosure_content_sha256 char(64) NOT NULL CHECK (disclosure_content_sha256 ~ '^[a-f0-9]{64}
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
      UNIQUE (buyer_access_token_hash),
      UNIQUE (tenant_id, order_id),
      FOREIGN KEY (tenant_id, order_id) REFERENCES orders(tenant_id, order_id) ON DELETE RESTRICT,
      FOREIGN KEY (tenant_id, payment_instruction_id, payment_instruction_version)
        REFERENCES rinovyx_seller_payment_instructions(tenant_id, payment_instruction_id, version) ON DELETE RESTRICT,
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
      UNIQUE (object_key),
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
    GRANT SELECT, INSERT ON rinovyx_seller_payment_instructions,
      rinovyx_buyer_checkouts, rinovyx_buyer_payment_receipts,
      rinovyx_buyer_payment_review_events TO infinyx_app;
    GRANT SELECT ON rinovyx_seller_payment_instructions,
      rinovyx_buyer_checkouts, rinovyx_buyer_payment_receipts,
      rinovyx_buyer_payment_review_events TO infinyx_platform_finance_executor;
    GRANT UPDATE (status, reviewed_by_user_id, reviewed_at, review_reason)
      ON rinovyx_seller_payment_instructions TO infinyx_platform_finance_executor;

    INSERT INTO public.platform_role_permissions(role_key, permission_key) VALUES
      ('platform_finance_viewer', 'platform.finance.buyer.payment.read'),
      ('platform_finance_verifier', 'platform.finance.buyer.payment.read'),
      ('platform_finance_verifier', 'platform.finance.buyer.payment.verify'),
      ('platform_finance_reviewer', 'platform.finance.buyer.payment.read'),
      ('platform_finance_reviewer', 'platform.finance.buyer.payment.reject')
    ON CONFLICT DO NOTHING;

    CREATE OR REPLACE FUNCTION public.platform_record_authorization_denial(
      p_actor_user_id uuid, p_permission text, p_reason_code text
    )
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    BEGIN
      IF p_actor_user_id IS NULL
         OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
         OR p_permission NOT IN (
           'platform.finance.settlement.read','platform.finance.payment.read',
           'platform.finance.payment.verify','platform.finance.payment.reject',
           'platform.finance.buyer.payment.read','platform.finance.buyer.payment.verify',
           'platform.finance.buyer.payment.reject',
           'platform.access.manage','platform.security.audit.read'
         )
         OR p_reason_code NOT IN ('account_inactive','permission_missing','policy_rejected') THEN
        RAISE EXCEPTION 'Invalid platform authorization denial audit record' USING ERRCODE = '22023';
      END IF;
      INSERT INTO public.security_audit_events
        (event_id,event_type,outcome,correlation_id,actor_user_id,tenant_id,
         resource_type,resource_id,reason_code,occurred_at)
      VALUES
        (gen_random_uuid(),'authorization.denied','denied',gen_random_uuid(),
         p_actor_user_id,NULL,'platform.authorization',p_permission,p_reason_code,clock_timestamp());
    END;
    $function$;

    CREATE FUNCTION public.platform_list_seller_payment_instructions(p_actor_user_id uuid)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE result jsonb;
    BEGIN
      IF p_actor_user_id IS NULL
         OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
         OR NOT EXISTS (
           SELECT 1 FROM public.platform_staff_accounts staff
           JOIN public.platform_staff_role_assignments assignment
             ON assignment.user_id=staff.user_id AND assignment.revoked_at IS NULL
           JOIN public.platform_role_permissions permission ON permission.role_key=assignment.role_key
           WHERE staff.user_id=p_actor_user_id AND staff.status='active'
             AND EXISTS (SELECT 1 FROM public.user_account_security account
                          WHERE account.user_id=p_actor_user_id AND account.status='active')
             AND permission.permission_key='platform.finance.buyer.payment.read'
         ) THEN
        RAISE EXCEPTION 'Platform permission denied' USING ERRCODE='42501';
      END IF;
      SELECT COALESCE(jsonb_agg(item ORDER BY created_at ASC), '[]'::jsonb)
        INTO result
        FROM (
          SELECT jsonb_build_object(
            'paymentInstructionId', payment_instruction_id,
            'tenantId', tenant_id, 'version', version,
            'beneficiaryName', beneficiary_name, 'ibanMasked',
            left(iban,4) || repeat('*',16) || right(iban,4),
            'bankName', bank_name, 'status', status, 'createdAt', created_at
          ) AS item, created_at
          FROM public.rinovyx_seller_payment_instructions
          WHERE status='pending'
          ORDER BY created_at ASC LIMIT 500
        ) pending;
      RETURN result;
    END;
    $function$;

    CREATE FUNCTION public.platform_review_seller_payment_instruction(
      p_actor_user_id uuid, p_payment_instruction_id uuid,
      p_decision text, p_reason text DEFAULT NULL
    )
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE target record;
      required_permission text;
    BEGIN
      required_permission := CASE p_decision
        WHEN 'verify' THEN 'platform.finance.buyer.payment.verify'
        WHEN 'reject' THEN 'platform.finance.buyer.payment.reject'
        ELSE NULL END;
      IF required_permission IS NULL OR p_actor_user_id IS NULL
         OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
         OR NOT EXISTS (
           SELECT 1 FROM public.platform_staff_accounts staff
           JOIN public.platform_staff_role_assignments assignment
             ON assignment.user_id=staff.user_id AND assignment.revoked_at IS NULL
           JOIN public.platform_role_permissions permission ON permission.role_key=assignment.role_key
           WHERE staff.user_id=p_actor_user_id AND staff.status='active'
             AND EXISTS (SELECT 1 FROM public.user_account_security account
                          WHERE account.user_id=p_actor_user_id AND account.status='active')
             AND permission.permission_key=required_permission
         ) THEN
        RAISE EXCEPTION 'Platform permission denied' USING ERRCODE='42501';
      END IF;
      IF p_decision='reject' AND (p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 3 AND 500
         OR p_reason ~ '[[:cntrl:]]') THEN
        RAISE EXCEPTION 'Invalid review reason' USING ERRCODE='22023';
      END IF;

      SELECT * INTO target FROM public.rinovyx_seller_payment_instructions
       WHERE payment_instruction_id=p_payment_instruction_id FOR UPDATE;
      IF NOT FOUND THEN RETURN jsonb_build_object('kind','not_found'); END IF;
      IF target.status <> 'pending' THEN
        RETURN jsonb_build_object('kind','not_pending','status',target.status);
      END IF;

      IF p_decision='verify' THEN
        UPDATE public.rinovyx_seller_payment_instructions
           SET status='disabled', reviewed_by_user_id=NULL, reviewed_at=NULL
         WHERE tenant_id=target.tenant_id AND status='verified';
      END IF;

      UPDATE public.rinovyx_seller_payment_instructions
         SET status=CASE WHEN p_decision='verify' THEN 'verified' ELSE 'rejected' END,
             reviewed_by_user_id=p_actor_user_id,
             reviewed_at=clock_timestamp(),
             review_reason=CASE WHEN p_decision='reject' THEN btrim(p_reason) ELSE NULL END
       WHERE payment_instruction_id=p_payment_instruction_id AND status='pending';

      INSERT INTO public.security_audit_events
        (event_id,event_type,outcome,correlation_id,actor_user_id,tenant_id,
         resource_type,resource_id,reason_code,occurred_at)
      VALUES
        (gen_random_uuid(),'privileged.action','succeeded',gen_random_uuid(),
         p_actor_user_id,NULL,'platform.finance.seller_payment_instruction',
         p_payment_instruction_id::text,p_decision,clock_timestamp());
      RETURN jsonb_build_object('kind',p_decision);
    END;
    $function$;

    ALTER FUNCTION public.platform_list_seller_payment_instructions(uuid)
      OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.platform_review_seller_payment_instruction(uuid,uuid,text,text)
      OWNER TO infinyx_platform_finance_executor;
    GRANT EXECUTE ON FUNCTION public.platform_list_seller_payment_instructions(uuid) TO infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_review_seller_payment_instruction(uuid,uuid,text,text) TO infinyx_app;
    REVOKE ALL ON FUNCTION public.platform_list_seller_payment_instructions(uuid) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.platform_review_seller_payment_instruction(uuid,uuid,text,text) FROM PUBLIC;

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
 AND mod((substring(iban, 5) || '1827' || substring(iban, 3, 2))::numeric, 97) = 1),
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
    GRANT SELECT, INSERT ON rinovyx_seller_payment_instructions,
      rinovyx_buyer_checkouts, rinovyx_buyer_payment_receipts,
      rinovyx_buyer_payment_review_events TO infinyx_app;
    GRANT SELECT ON rinovyx_seller_payment_instructions,
      rinovyx_buyer_checkouts, rinovyx_buyer_payment_receipts,
      rinovyx_buyer_payment_review_events TO infinyx_platform_finance_executor;
    GRANT UPDATE (status, reviewed_by_user_id, reviewed_at, review_reason)
      ON rinovyx_seller_payment_instructions TO infinyx_platform_finance_executor;

    INSERT INTO public.platform_role_permissions(role_key, permission_key) VALUES
      ('platform_finance_viewer', 'platform.finance.buyer.payment.read'),
      ('platform_finance_verifier', 'platform.finance.buyer.payment.read'),
      ('platform_finance_verifier', 'platform.finance.buyer.payment.verify'),
      ('platform_finance_reviewer', 'platform.finance.buyer.payment.read'),
      ('platform_finance_reviewer', 'platform.finance.buyer.payment.reject')
    ON CONFLICT DO NOTHING;

    CREATE OR REPLACE FUNCTION public.platform_record_authorization_denial(
      p_actor_user_id uuid, p_permission text, p_reason_code text
    )
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    BEGIN
      IF p_actor_user_id IS NULL
         OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
         OR p_permission NOT IN (
           'platform.finance.settlement.read','platform.finance.payment.read',
           'platform.finance.payment.verify','platform.finance.payment.reject',
           'platform.finance.buyer.payment.read','platform.finance.buyer.payment.verify',
           'platform.finance.buyer.payment.reject',
           'platform.access.manage','platform.security.audit.read'
         )
         OR p_reason_code NOT IN ('account_inactive','permission_missing','policy_rejected') THEN
        RAISE EXCEPTION 'Invalid platform authorization denial audit record' USING ERRCODE = '22023';
      END IF;
      INSERT INTO public.security_audit_events
        (event_id,event_type,outcome,correlation_id,actor_user_id,tenant_id,
         resource_type,resource_id,reason_code,occurred_at)
      VALUES
        (gen_random_uuid(),'authorization.denied','denied',gen_random_uuid(),
         p_actor_user_id,NULL,'platform.authorization',p_permission,p_reason_code,clock_timestamp());
    END;
    $function$;

    CREATE FUNCTION public.platform_list_seller_payment_instructions(p_actor_user_id uuid)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE result jsonb;
    BEGIN
      IF p_actor_user_id IS NULL
         OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
         OR NOT EXISTS (
           SELECT 1 FROM public.platform_staff_accounts staff
           JOIN public.platform_staff_role_assignments assignment
             ON assignment.user_id=staff.user_id AND assignment.revoked_at IS NULL
           JOIN public.platform_role_permissions permission ON permission.role_key=assignment.role_key
           WHERE staff.user_id=p_actor_user_id AND staff.status='active'
             AND EXISTS (SELECT 1 FROM public.user_account_security account
                          WHERE account.user_id=p_actor_user_id AND account.status='active')
             AND permission.permission_key='platform.finance.buyer.payment.read'
         ) THEN
        RAISE EXCEPTION 'Platform permission denied' USING ERRCODE='42501';
      END IF;
      SELECT COALESCE(jsonb_agg(item ORDER BY created_at ASC), '[]'::jsonb)
        INTO result
        FROM (
          SELECT jsonb_build_object(
            'paymentInstructionId', payment_instruction_id,
            'tenantId', tenant_id, 'version', version,
            'beneficiaryName', beneficiary_name, 'ibanMasked',
            left(iban,4) || repeat('*',16) || right(iban,4),
            'bankName', bank_name, 'status', status, 'createdAt', created_at
          ) AS item, created_at
          FROM public.rinovyx_seller_payment_instructions
          WHERE status='pending'
          ORDER BY created_at ASC LIMIT 500
        ) pending;
      RETURN result;
    END;
    $function$;

    CREATE FUNCTION public.platform_review_seller_payment_instruction(
      p_actor_user_id uuid, p_payment_instruction_id uuid,
      p_decision text, p_reason text DEFAULT NULL
    )
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE target record;
      required_permission text;
    BEGIN
      required_permission := CASE p_decision
        WHEN 'verify' THEN 'platform.finance.buyer.payment.verify'
        WHEN 'reject' THEN 'platform.finance.buyer.payment.reject'
        ELSE NULL END;
      IF required_permission IS NULL OR p_actor_user_id IS NULL
         OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
         OR NOT EXISTS (
           SELECT 1 FROM public.platform_staff_accounts staff
           JOIN public.platform_staff_role_assignments assignment
             ON assignment.user_id=staff.user_id AND assignment.revoked_at IS NULL
           JOIN public.platform_role_permissions permission ON permission.role_key=assignment.role_key
           WHERE staff.user_id=p_actor_user_id AND staff.status='active'
             AND EXISTS (SELECT 1 FROM public.user_account_security account
                          WHERE account.user_id=p_actor_user_id AND account.status='active')
             AND permission.permission_key=required_permission
         ) THEN
        RAISE EXCEPTION 'Platform permission denied' USING ERRCODE='42501';
      END IF;
      IF p_decision='reject' AND (p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 3 AND 500
         OR p_reason ~ '[[:cntrl:]]') THEN
        RAISE EXCEPTION 'Invalid review reason' USING ERRCODE='22023';
      END IF;

      SELECT * INTO target FROM public.rinovyx_seller_payment_instructions
       WHERE payment_instruction_id=p_payment_instruction_id FOR UPDATE;
      IF NOT FOUND THEN RETURN jsonb_build_object('kind','not_found'); END IF;
      IF target.status <> 'pending' THEN
        RETURN jsonb_build_object('kind','not_pending','status',target.status);
      END IF;

      IF p_decision='verify' THEN
        UPDATE public.rinovyx_seller_payment_instructions
           SET status='disabled', reviewed_by_user_id=NULL, reviewed_at=NULL
         WHERE tenant_id=target.tenant_id AND status='verified';
      END IF;

      UPDATE public.rinovyx_seller_payment_instructions
         SET status=CASE WHEN p_decision='verify' THEN 'verified' ELSE 'rejected' END,
             reviewed_by_user_id=p_actor_user_id,
             reviewed_at=clock_timestamp(),
             review_reason=CASE WHEN p_decision='reject' THEN btrim(p_reason) ELSE NULL END
       WHERE payment_instruction_id=p_payment_instruction_id AND status='pending';

      INSERT INTO public.security_audit_events
        (event_id,event_type,outcome,correlation_id,actor_user_id,tenant_id,
         resource_type,resource_id,reason_code,occurred_at)
      VALUES
        (gen_random_uuid(),'privileged.action','succeeded',gen_random_uuid(),
         p_actor_user_id,NULL,'platform.finance.seller_payment_instruction',
         p_payment_instruction_id::text,p_decision,clock_timestamp());
      RETURN jsonb_build_object('kind',p_decision);
    END;
    $function$;

    ALTER FUNCTION public.platform_list_seller_payment_instructions(uuid)
      OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.platform_review_seller_payment_instruction(uuid,uuid,text,text)
      OWNER TO infinyx_platform_finance_executor;
    GRANT EXECUTE ON FUNCTION public.platform_list_seller_payment_instructions(uuid) TO infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_review_seller_payment_instruction(uuid,uuid,text,text) TO infinyx_app;
    REVOKE ALL ON FUNCTION public.platform_list_seller_payment_instructions(uuid) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.platform_review_seller_payment_instruction(uuid,uuid,text,text) FROM PUBLIC;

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
),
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
    GRANT SELECT, INSERT ON rinovyx_seller_payment_instructions,
      rinovyx_buyer_checkouts, rinovyx_buyer_payment_receipts,
      rinovyx_buyer_payment_review_events TO infinyx_app;
    GRANT SELECT ON rinovyx_seller_payment_instructions,
      rinovyx_buyer_checkouts, rinovyx_buyer_payment_receipts,
      rinovyx_buyer_payment_review_events TO infinyx_platform_finance_executor;
    GRANT UPDATE (status, reviewed_by_user_id, reviewed_at, review_reason)
      ON rinovyx_seller_payment_instructions TO infinyx_platform_finance_executor;

    INSERT INTO public.platform_role_permissions(role_key, permission_key) VALUES
      ('platform_finance_viewer', 'platform.finance.buyer.payment.read'),
      ('platform_finance_verifier', 'platform.finance.buyer.payment.read'),
      ('platform_finance_verifier', 'platform.finance.buyer.payment.verify'),
      ('platform_finance_reviewer', 'platform.finance.buyer.payment.read'),
      ('platform_finance_reviewer', 'platform.finance.buyer.payment.reject')
    ON CONFLICT DO NOTHING;

    CREATE OR REPLACE FUNCTION public.platform_record_authorization_denial(
      p_actor_user_id uuid, p_permission text, p_reason_code text
    )
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    BEGIN
      IF p_actor_user_id IS NULL
         OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
         OR p_permission NOT IN (
           'platform.finance.settlement.read','platform.finance.payment.read',
           'platform.finance.payment.verify','platform.finance.payment.reject',
           'platform.finance.buyer.payment.read','platform.finance.buyer.payment.verify',
           'platform.finance.buyer.payment.reject',
           'platform.access.manage','platform.security.audit.read'
         )
         OR p_reason_code NOT IN ('account_inactive','permission_missing','policy_rejected') THEN
        RAISE EXCEPTION 'Invalid platform authorization denial audit record' USING ERRCODE = '22023';
      END IF;
      INSERT INTO public.security_audit_events
        (event_id,event_type,outcome,correlation_id,actor_user_id,tenant_id,
         resource_type,resource_id,reason_code,occurred_at)
      VALUES
        (gen_random_uuid(),'authorization.denied','denied',gen_random_uuid(),
         p_actor_user_id,NULL,'platform.authorization',p_permission,p_reason_code,clock_timestamp());
    END;
    $function$;

    CREATE FUNCTION public.platform_list_seller_payment_instructions(p_actor_user_id uuid)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE result jsonb;
    BEGIN
      IF p_actor_user_id IS NULL
         OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
         OR NOT EXISTS (
           SELECT 1 FROM public.platform_staff_accounts staff
           JOIN public.platform_staff_role_assignments assignment
             ON assignment.user_id=staff.user_id AND assignment.revoked_at IS NULL
           JOIN public.platform_role_permissions permission ON permission.role_key=assignment.role_key
           WHERE staff.user_id=p_actor_user_id AND staff.status='active'
             AND EXISTS (SELECT 1 FROM public.user_account_security account
                          WHERE account.user_id=p_actor_user_id AND account.status='active')
             AND permission.permission_key='platform.finance.buyer.payment.read'
         ) THEN
        RAISE EXCEPTION 'Platform permission denied' USING ERRCODE='42501';
      END IF;
      SELECT COALESCE(jsonb_agg(item ORDER BY created_at ASC), '[]'::jsonb)
        INTO result
        FROM (
          SELECT jsonb_build_object(
            'paymentInstructionId', payment_instruction_id,
            'tenantId', tenant_id, 'version', version,
            'beneficiaryName', beneficiary_name, 'ibanMasked',
            left(iban,4) || repeat('*',16) || right(iban,4),
            'bankName', bank_name, 'status', status, 'createdAt', created_at
          ) AS item, created_at
          FROM public.rinovyx_seller_payment_instructions
          WHERE status='pending'
          ORDER BY created_at ASC LIMIT 500
        ) pending;
      RETURN result;
    END;
    $function$;

    CREATE FUNCTION public.platform_review_seller_payment_instruction(
      p_actor_user_id uuid, p_payment_instruction_id uuid,
      p_decision text, p_reason text DEFAULT NULL
    )
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE target record;
      required_permission text;
    BEGIN
      required_permission := CASE p_decision
        WHEN 'verify' THEN 'platform.finance.buyer.payment.verify'
        WHEN 'reject' THEN 'platform.finance.buyer.payment.reject'
        ELSE NULL END;
      IF required_permission IS NULL OR p_actor_user_id IS NULL
         OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
         OR NOT EXISTS (
           SELECT 1 FROM public.platform_staff_accounts staff
           JOIN public.platform_staff_role_assignments assignment
             ON assignment.user_id=staff.user_id AND assignment.revoked_at IS NULL
           JOIN public.platform_role_permissions permission ON permission.role_key=assignment.role_key
           WHERE staff.user_id=p_actor_user_id AND staff.status='active'
             AND EXISTS (SELECT 1 FROM public.user_account_security account
                          WHERE account.user_id=p_actor_user_id AND account.status='active')
             AND permission.permission_key=required_permission
         ) THEN
        RAISE EXCEPTION 'Platform permission denied' USING ERRCODE='42501';
      END IF;
      IF p_decision='reject' AND (p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 3 AND 500
         OR p_reason ~ '[[:cntrl:]]') THEN
        RAISE EXCEPTION 'Invalid review reason' USING ERRCODE='22023';
      END IF;

      SELECT * INTO target FROM public.rinovyx_seller_payment_instructions
       WHERE payment_instruction_id=p_payment_instruction_id FOR UPDATE;
      IF NOT FOUND THEN RETURN jsonb_build_object('kind','not_found'); END IF;
      IF target.status <> 'pending' THEN
        RETURN jsonb_build_object('kind','not_pending','status',target.status);
      END IF;

      IF p_decision='verify' THEN
        UPDATE public.rinovyx_seller_payment_instructions
           SET status='disabled', reviewed_by_user_id=NULL, reviewed_at=NULL
         WHERE tenant_id=target.tenant_id AND status='verified';
      END IF;

      UPDATE public.rinovyx_seller_payment_instructions
         SET status=CASE WHEN p_decision='verify' THEN 'verified' ELSE 'rejected' END,
             reviewed_by_user_id=p_actor_user_id,
             reviewed_at=clock_timestamp(),
             review_reason=CASE WHEN p_decision='reject' THEN btrim(p_reason) ELSE NULL END
       WHERE payment_instruction_id=p_payment_instruction_id AND status='pending';

      INSERT INTO public.security_audit_events
        (event_id,event_type,outcome,correlation_id,actor_user_id,tenant_id,
         resource_type,resource_id,reason_code,occurred_at)
      VALUES
        (gen_random_uuid(),'privileged.action','succeeded',gen_random_uuid(),
         p_actor_user_id,NULL,'platform.finance.seller_payment_instruction',
         p_payment_instruction_id::text,p_decision,clock_timestamp());
      RETURN jsonb_build_object('kind',p_decision);
    END;
    $function$;

    ALTER FUNCTION public.platform_list_seller_payment_instructions(uuid)
      OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.platform_review_seller_payment_instruction(uuid,uuid,text,text)
      OWNER TO infinyx_platform_finance_executor;
    GRANT EXECUTE ON FUNCTION public.platform_list_seller_payment_instructions(uuid) TO infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_review_seller_payment_instruction(uuid,uuid,text,text) TO infinyx_app;
    REVOKE ALL ON FUNCTION public.platform_list_seller_payment_instructions(uuid) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.platform_review_seller_payment_instruction(uuid,uuid,text,text) FROM PUBLIC;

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
 AND mod((substring(iban, 5) || '1827' || substring(iban, 3, 2))::numeric, 97) = 1),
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
    GRANT SELECT, INSERT ON rinovyx_seller_payment_instructions,
      rinovyx_buyer_checkouts, rinovyx_buyer_payment_receipts,
      rinovyx_buyer_payment_review_events TO infinyx_app;
    GRANT SELECT ON rinovyx_seller_payment_instructions,
      rinovyx_buyer_checkouts, rinovyx_buyer_payment_receipts,
      rinovyx_buyer_payment_review_events TO infinyx_platform_finance_executor;
    GRANT UPDATE (status, reviewed_by_user_id, reviewed_at, review_reason)
      ON rinovyx_seller_payment_instructions TO infinyx_platform_finance_executor;

    INSERT INTO public.platform_role_permissions(role_key, permission_key) VALUES
      ('platform_finance_viewer', 'platform.finance.buyer.payment.read'),
      ('platform_finance_verifier', 'platform.finance.buyer.payment.read'),
      ('platform_finance_verifier', 'platform.finance.buyer.payment.verify'),
      ('platform_finance_reviewer', 'platform.finance.buyer.payment.read'),
      ('platform_finance_reviewer', 'platform.finance.buyer.payment.reject')
    ON CONFLICT DO NOTHING;

    CREATE OR REPLACE FUNCTION public.platform_record_authorization_denial(
      p_actor_user_id uuid, p_permission text, p_reason_code text
    )
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    BEGIN
      IF p_actor_user_id IS NULL
         OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
         OR p_permission NOT IN (
           'platform.finance.settlement.read','platform.finance.payment.read',
           'platform.finance.payment.verify','platform.finance.payment.reject',
           'platform.finance.buyer.payment.read','platform.finance.buyer.payment.verify',
           'platform.finance.buyer.payment.reject',
           'platform.access.manage','platform.security.audit.read'
         )
         OR p_reason_code NOT IN ('account_inactive','permission_missing','policy_rejected') THEN
        RAISE EXCEPTION 'Invalid platform authorization denial audit record' USING ERRCODE = '22023';
      END IF;
      INSERT INTO public.security_audit_events
        (event_id,event_type,outcome,correlation_id,actor_user_id,tenant_id,
         resource_type,resource_id,reason_code,occurred_at)
      VALUES
        (gen_random_uuid(),'authorization.denied','denied',gen_random_uuid(),
         p_actor_user_id,NULL,'platform.authorization',p_permission,p_reason_code,clock_timestamp());
    END;
    $function$;

    CREATE FUNCTION public.platform_list_seller_payment_instructions(p_actor_user_id uuid)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE result jsonb;
    BEGIN
      IF p_actor_user_id IS NULL
         OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
         OR NOT EXISTS (
           SELECT 1 FROM public.platform_staff_accounts staff
           JOIN public.platform_staff_role_assignments assignment
             ON assignment.user_id=staff.user_id AND assignment.revoked_at IS NULL
           JOIN public.platform_role_permissions permission ON permission.role_key=assignment.role_key
           WHERE staff.user_id=p_actor_user_id AND staff.status='active'
             AND EXISTS (SELECT 1 FROM public.user_account_security account
                          WHERE account.user_id=p_actor_user_id AND account.status='active')
             AND permission.permission_key='platform.finance.buyer.payment.read'
         ) THEN
        RAISE EXCEPTION 'Platform permission denied' USING ERRCODE='42501';
      END IF;
      SELECT COALESCE(jsonb_agg(item ORDER BY created_at ASC), '[]'::jsonb)
        INTO result
        FROM (
          SELECT jsonb_build_object(
            'paymentInstructionId', payment_instruction_id,
            'tenantId', tenant_id, 'version', version,
            'beneficiaryName', beneficiary_name, 'ibanMasked',
            left(iban,4) || repeat('*',16) || right(iban,4),
            'bankName', bank_name, 'status', status, 'createdAt', created_at
          ) AS item, created_at
          FROM public.rinovyx_seller_payment_instructions
          WHERE status='pending'
          ORDER BY created_at ASC LIMIT 500
        ) pending;
      RETURN result;
    END;
    $function$;

    CREATE FUNCTION public.platform_review_seller_payment_instruction(
      p_actor_user_id uuid, p_payment_instruction_id uuid,
      p_decision text, p_reason text DEFAULT NULL
    )
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE target record;
      required_permission text;
    BEGIN
      required_permission := CASE p_decision
        WHEN 'verify' THEN 'platform.finance.buyer.payment.verify'
        WHEN 'reject' THEN 'platform.finance.buyer.payment.reject'
        ELSE NULL END;
      IF required_permission IS NULL OR p_actor_user_id IS NULL
         OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
         OR NOT EXISTS (
           SELECT 1 FROM public.platform_staff_accounts staff
           JOIN public.platform_staff_role_assignments assignment
             ON assignment.user_id=staff.user_id AND assignment.revoked_at IS NULL
           JOIN public.platform_role_permissions permission ON permission.role_key=assignment.role_key
           WHERE staff.user_id=p_actor_user_id AND staff.status='active'
             AND EXISTS (SELECT 1 FROM public.user_account_security account
                          WHERE account.user_id=p_actor_user_id AND account.status='active')
             AND permission.permission_key=required_permission
         ) THEN
        RAISE EXCEPTION 'Platform permission denied' USING ERRCODE='42501';
      END IF;
      IF p_decision='reject' AND (p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 3 AND 500
         OR p_reason ~ '[[:cntrl:]]') THEN
        RAISE EXCEPTION 'Invalid review reason' USING ERRCODE='22023';
      END IF;

      SELECT * INTO target FROM public.rinovyx_seller_payment_instructions
       WHERE payment_instruction_id=p_payment_instruction_id FOR UPDATE;
      IF NOT FOUND THEN RETURN jsonb_build_object('kind','not_found'); END IF;
      IF target.status <> 'pending' THEN
        RETURN jsonb_build_object('kind','not_pending','status',target.status);
      END IF;

      IF p_decision='verify' THEN
        UPDATE public.rinovyx_seller_payment_instructions
           SET status='disabled', reviewed_by_user_id=NULL, reviewed_at=NULL
         WHERE tenant_id=target.tenant_id AND status='verified';
      END IF;

      UPDATE public.rinovyx_seller_payment_instructions
         SET status=CASE WHEN p_decision='verify' THEN 'verified' ELSE 'rejected' END,
             reviewed_by_user_id=p_actor_user_id,
             reviewed_at=clock_timestamp(),
             review_reason=CASE WHEN p_decision='reject' THEN btrim(p_reason) ELSE NULL END
       WHERE payment_instruction_id=p_payment_instruction_id AND status='pending';

      INSERT INTO public.security_audit_events
        (event_id,event_type,outcome,correlation_id,actor_user_id,tenant_id,
         resource_type,resource_id,reason_code,occurred_at)
      VALUES
        (gen_random_uuid(),'privileged.action','succeeded',gen_random_uuid(),
         p_actor_user_id,NULL,'platform.finance.seller_payment_instruction',
         p_payment_instruction_id::text,p_decision,clock_timestamp());
      RETURN jsonb_build_object('kind',p_decision);
    END;
    $function$;

    ALTER FUNCTION public.platform_list_seller_payment_instructions(uuid)
      OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.platform_review_seller_payment_instruction(uuid,uuid,text,text)
      OWNER TO infinyx_platform_finance_executor;
    GRANT EXECUTE ON FUNCTION public.platform_list_seller_payment_instructions(uuid) TO infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_review_seller_payment_instruction(uuid,uuid,text,text) TO infinyx_app;
    REVOKE ALL ON FUNCTION public.platform_list_seller_payment_instructions(uuid) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.platform_review_seller_payment_instruction(uuid,uuid,text,text) FROM PUBLIC;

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
),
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
      UNIQUE (buyer_access_token_hash),
      UNIQUE (tenant_id, order_id),
      FOREIGN KEY (tenant_id, order_id) REFERENCES orders(tenant_id, order_id) ON DELETE RESTRICT,
      FOREIGN KEY (tenant_id, payment_instruction_id, payment_instruction_version)
        REFERENCES rinovyx_seller_payment_instructions(tenant_id, payment_instruction_id, version) ON DELETE RESTRICT,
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
      UNIQUE (object_key),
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
    GRANT SELECT, INSERT ON rinovyx_seller_payment_instructions,
      rinovyx_buyer_checkouts, rinovyx_buyer_payment_receipts,
      rinovyx_buyer_payment_review_events TO infinyx_app;
    GRANT SELECT ON rinovyx_seller_payment_instructions,
      rinovyx_buyer_checkouts, rinovyx_buyer_payment_receipts,
      rinovyx_buyer_payment_review_events TO infinyx_platform_finance_executor;
    GRANT UPDATE (status, reviewed_by_user_id, reviewed_at, review_reason)
      ON rinovyx_seller_payment_instructions TO infinyx_platform_finance_executor;

    INSERT INTO public.platform_role_permissions(role_key, permission_key) VALUES
      ('platform_finance_viewer', 'platform.finance.buyer.payment.read'),
      ('platform_finance_verifier', 'platform.finance.buyer.payment.read'),
      ('platform_finance_verifier', 'platform.finance.buyer.payment.verify'),
      ('platform_finance_reviewer', 'platform.finance.buyer.payment.read'),
      ('platform_finance_reviewer', 'platform.finance.buyer.payment.reject')
    ON CONFLICT DO NOTHING;

    CREATE OR REPLACE FUNCTION public.platform_record_authorization_denial(
      p_actor_user_id uuid, p_permission text, p_reason_code text
    )
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    BEGIN
      IF p_actor_user_id IS NULL
         OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
         OR p_permission NOT IN (
           'platform.finance.settlement.read','platform.finance.payment.read',
           'platform.finance.payment.verify','platform.finance.payment.reject',
           'platform.finance.buyer.payment.read','platform.finance.buyer.payment.verify',
           'platform.finance.buyer.payment.reject',
           'platform.access.manage','platform.security.audit.read'
         )
         OR p_reason_code NOT IN ('account_inactive','permission_missing','policy_rejected') THEN
        RAISE EXCEPTION 'Invalid platform authorization denial audit record' USING ERRCODE = '22023';
      END IF;
      INSERT INTO public.security_audit_events
        (event_id,event_type,outcome,correlation_id,actor_user_id,tenant_id,
         resource_type,resource_id,reason_code,occurred_at)
      VALUES
        (gen_random_uuid(),'authorization.denied','denied',gen_random_uuid(),
         p_actor_user_id,NULL,'platform.authorization',p_permission,p_reason_code,clock_timestamp());
    END;
    $function$;

    CREATE FUNCTION public.platform_list_seller_payment_instructions(p_actor_user_id uuid)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE result jsonb;
    BEGIN
      IF p_actor_user_id IS NULL
         OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
         OR NOT EXISTS (
           SELECT 1 FROM public.platform_staff_accounts staff
           JOIN public.platform_staff_role_assignments assignment
             ON assignment.user_id=staff.user_id AND assignment.revoked_at IS NULL
           JOIN public.platform_role_permissions permission ON permission.role_key=assignment.role_key
           WHERE staff.user_id=p_actor_user_id AND staff.status='active'
             AND EXISTS (SELECT 1 FROM public.user_account_security account
                          WHERE account.user_id=p_actor_user_id AND account.status='active')
             AND permission.permission_key='platform.finance.buyer.payment.read'
         ) THEN
        RAISE EXCEPTION 'Platform permission denied' USING ERRCODE='42501';
      END IF;
      SELECT COALESCE(jsonb_agg(item ORDER BY created_at ASC), '[]'::jsonb)
        INTO result
        FROM (
          SELECT jsonb_build_object(
            'paymentInstructionId', payment_instruction_id,
            'tenantId', tenant_id, 'version', version,
            'beneficiaryName', beneficiary_name, 'ibanMasked',
            left(iban,4) || repeat('*',16) || right(iban,4),
            'bankName', bank_name, 'status', status, 'createdAt', created_at
          ) AS item, created_at
          FROM public.rinovyx_seller_payment_instructions
          WHERE status='pending'
          ORDER BY created_at ASC LIMIT 500
        ) pending;
      RETURN result;
    END;
    $function$;

    CREATE FUNCTION public.platform_review_seller_payment_instruction(
      p_actor_user_id uuid, p_payment_instruction_id uuid,
      p_decision text, p_reason text DEFAULT NULL
    )
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE target record;
      required_permission text;
    BEGIN
      required_permission := CASE p_decision
        WHEN 'verify' THEN 'platform.finance.buyer.payment.verify'
        WHEN 'reject' THEN 'platform.finance.buyer.payment.reject'
        ELSE NULL END;
      IF required_permission IS NULL OR p_actor_user_id IS NULL
         OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
         OR NOT EXISTS (
           SELECT 1 FROM public.platform_staff_accounts staff
           JOIN public.platform_staff_role_assignments assignment
             ON assignment.user_id=staff.user_id AND assignment.revoked_at IS NULL
           JOIN public.platform_role_permissions permission ON permission.role_key=assignment.role_key
           WHERE staff.user_id=p_actor_user_id AND staff.status='active'
             AND EXISTS (SELECT 1 FROM public.user_account_security account
                          WHERE account.user_id=p_actor_user_id AND account.status='active')
             AND permission.permission_key=required_permission
         ) THEN
        RAISE EXCEPTION 'Platform permission denied' USING ERRCODE='42501';
      END IF;
      IF p_decision='reject' AND (p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 3 AND 500
         OR p_reason ~ '[[:cntrl:]]') THEN
        RAISE EXCEPTION 'Invalid review reason' USING ERRCODE='22023';
      END IF;

      SELECT * INTO target FROM public.rinovyx_seller_payment_instructions
       WHERE payment_instruction_id=p_payment_instruction_id FOR UPDATE;
      IF NOT FOUND THEN RETURN jsonb_build_object('kind','not_found'); END IF;
      IF target.status <> 'pending' THEN
        RETURN jsonb_build_object('kind','not_pending','status',target.status);
      END IF;

      IF p_decision='verify' THEN
        UPDATE public.rinovyx_seller_payment_instructions
           SET status='disabled', reviewed_by_user_id=NULL, reviewed_at=NULL
         WHERE tenant_id=target.tenant_id AND status='verified';
      END IF;

      UPDATE public.rinovyx_seller_payment_instructions
         SET status=CASE WHEN p_decision='verify' THEN 'verified' ELSE 'rejected' END,
             reviewed_by_user_id=p_actor_user_id,
             reviewed_at=clock_timestamp(),
             review_reason=CASE WHEN p_decision='reject' THEN btrim(p_reason) ELSE NULL END
       WHERE payment_instruction_id=p_payment_instruction_id AND status='pending';

      INSERT INTO public.security_audit_events
        (event_id,event_type,outcome,correlation_id,actor_user_id,tenant_id,
         resource_type,resource_id,reason_code,occurred_at)
      VALUES
        (gen_random_uuid(),'privileged.action','succeeded',gen_random_uuid(),
         p_actor_user_id,NULL,'platform.finance.seller_payment_instruction',
         p_payment_instruction_id::text,p_decision,clock_timestamp());
      RETURN jsonb_build_object('kind',p_decision);
    END;
    $function$;

    ALTER FUNCTION public.platform_list_seller_payment_instructions(uuid)
      OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.platform_review_seller_payment_instruction(uuid,uuid,text,text)
      OWNER TO infinyx_platform_finance_executor;
    GRANT EXECUTE ON FUNCTION public.platform_list_seller_payment_instructions(uuid) TO infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_review_seller_payment_instruction(uuid,uuid,text,text) TO infinyx_app;
    REVOKE ALL ON FUNCTION public.platform_list_seller_payment_instructions(uuid) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.platform_review_seller_payment_instruction(uuid,uuid,text,text) FROM PUBLIC;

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
 AND mod((substring(iban, 5) || '1827' || substring(iban, 3, 2))::numeric, 97) = 1),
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
    GRANT SELECT, INSERT ON rinovyx_seller_payment_instructions,
      rinovyx_buyer_checkouts, rinovyx_buyer_payment_receipts,
      rinovyx_buyer_payment_review_events TO infinyx_app;
    GRANT SELECT ON rinovyx_seller_payment_instructions,
      rinovyx_buyer_checkouts, rinovyx_buyer_payment_receipts,
      rinovyx_buyer_payment_review_events TO infinyx_platform_finance_executor;
    GRANT UPDATE (status, reviewed_by_user_id, reviewed_at, review_reason)
      ON rinovyx_seller_payment_instructions TO infinyx_platform_finance_executor;

    INSERT INTO public.platform_role_permissions(role_key, permission_key) VALUES
      ('platform_finance_viewer', 'platform.finance.buyer.payment.read'),
      ('platform_finance_verifier', 'platform.finance.buyer.payment.read'),
      ('platform_finance_verifier', 'platform.finance.buyer.payment.verify'),
      ('platform_finance_reviewer', 'platform.finance.buyer.payment.read'),
      ('platform_finance_reviewer', 'platform.finance.buyer.payment.reject')
    ON CONFLICT DO NOTHING;

    CREATE OR REPLACE FUNCTION public.platform_record_authorization_denial(
      p_actor_user_id uuid, p_permission text, p_reason_code text
    )
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    BEGIN
      IF p_actor_user_id IS NULL
         OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
         OR p_permission NOT IN (
           'platform.finance.settlement.read','platform.finance.payment.read',
           'platform.finance.payment.verify','platform.finance.payment.reject',
           'platform.finance.buyer.payment.read','platform.finance.buyer.payment.verify',
           'platform.finance.buyer.payment.reject',
           'platform.access.manage','platform.security.audit.read'
         )
         OR p_reason_code NOT IN ('account_inactive','permission_missing','policy_rejected') THEN
        RAISE EXCEPTION 'Invalid platform authorization denial audit record' USING ERRCODE = '22023';
      END IF;
      INSERT INTO public.security_audit_events
        (event_id,event_type,outcome,correlation_id,actor_user_id,tenant_id,
         resource_type,resource_id,reason_code,occurred_at)
      VALUES
        (gen_random_uuid(),'authorization.denied','denied',gen_random_uuid(),
         p_actor_user_id,NULL,'platform.authorization',p_permission,p_reason_code,clock_timestamp());
    END;
    $function$;

    CREATE FUNCTION public.platform_list_seller_payment_instructions(p_actor_user_id uuid)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE result jsonb;
    BEGIN
      IF p_actor_user_id IS NULL
         OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
         OR NOT EXISTS (
           SELECT 1 FROM public.platform_staff_accounts staff
           JOIN public.platform_staff_role_assignments assignment
             ON assignment.user_id=staff.user_id AND assignment.revoked_at IS NULL
           JOIN public.platform_role_permissions permission ON permission.role_key=assignment.role_key
           WHERE staff.user_id=p_actor_user_id AND staff.status='active'
             AND EXISTS (SELECT 1 FROM public.user_account_security account
                          WHERE account.user_id=p_actor_user_id AND account.status='active')
             AND permission.permission_key='platform.finance.buyer.payment.read'
         ) THEN
        RAISE EXCEPTION 'Platform permission denied' USING ERRCODE='42501';
      END IF;
      SELECT COALESCE(jsonb_agg(item ORDER BY created_at ASC), '[]'::jsonb)
        INTO result
        FROM (
          SELECT jsonb_build_object(
            'paymentInstructionId', payment_instruction_id,
            'tenantId', tenant_id, 'version', version,
            'beneficiaryName', beneficiary_name, 'ibanMasked',
            left(iban,4) || repeat('*',16) || right(iban,4),
            'bankName', bank_name, 'status', status, 'createdAt', created_at
          ) AS item, created_at
          FROM public.rinovyx_seller_payment_instructions
          WHERE status='pending'
          ORDER BY created_at ASC LIMIT 500
        ) pending;
      RETURN result;
    END;
    $function$;

    CREATE FUNCTION public.platform_review_seller_payment_instruction(
      p_actor_user_id uuid, p_payment_instruction_id uuid,
      p_decision text, p_reason text DEFAULT NULL
    )
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE target record;
      required_permission text;
    BEGIN
      required_permission := CASE p_decision
        WHEN 'verify' THEN 'platform.finance.buyer.payment.verify'
        WHEN 'reject' THEN 'platform.finance.buyer.payment.reject'
        ELSE NULL END;
      IF required_permission IS NULL OR p_actor_user_id IS NULL
         OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
         OR NOT EXISTS (
           SELECT 1 FROM public.platform_staff_accounts staff
           JOIN public.platform_staff_role_assignments assignment
             ON assignment.user_id=staff.user_id AND assignment.revoked_at IS NULL
           JOIN public.platform_role_permissions permission ON permission.role_key=assignment.role_key
           WHERE staff.user_id=p_actor_user_id AND staff.status='active'
             AND EXISTS (SELECT 1 FROM public.user_account_security account
                          WHERE account.user_id=p_actor_user_id AND account.status='active')
             AND permission.permission_key=required_permission
         ) THEN
        RAISE EXCEPTION 'Platform permission denied' USING ERRCODE='42501';
      END IF;
      IF p_decision='reject' AND (p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 3 AND 500
         OR p_reason ~ '[[:cntrl:]]') THEN
        RAISE EXCEPTION 'Invalid review reason' USING ERRCODE='22023';
      END IF;

      SELECT * INTO target FROM public.rinovyx_seller_payment_instructions
       WHERE payment_instruction_id=p_payment_instruction_id FOR UPDATE;
      IF NOT FOUND THEN RETURN jsonb_build_object('kind','not_found'); END IF;
      IF target.status <> 'pending' THEN
        RETURN jsonb_build_object('kind','not_pending','status',target.status);
      END IF;

      IF p_decision='verify' THEN
        UPDATE public.rinovyx_seller_payment_instructions
           SET status='disabled', reviewed_by_user_id=NULL, reviewed_at=NULL
         WHERE tenant_id=target.tenant_id AND status='verified';
      END IF;

      UPDATE public.rinovyx_seller_payment_instructions
         SET status=CASE WHEN p_decision='verify' THEN 'verified' ELSE 'rejected' END,
             reviewed_by_user_id=p_actor_user_id,
             reviewed_at=clock_timestamp(),
             review_reason=CASE WHEN p_decision='reject' THEN btrim(p_reason) ELSE NULL END
       WHERE payment_instruction_id=p_payment_instruction_id AND status='pending';

      INSERT INTO public.security_audit_events
        (event_id,event_type,outcome,correlation_id,actor_user_id,tenant_id,
         resource_type,resource_id,reason_code,occurred_at)
      VALUES
        (gen_random_uuid(),'privileged.action','succeeded',gen_random_uuid(),
         p_actor_user_id,NULL,'platform.finance.seller_payment_instruction',
         p_payment_instruction_id::text,p_decision,clock_timestamp());
      RETURN jsonb_build_object('kind',p_decision);
    END;
    $function$;

    ALTER FUNCTION public.platform_list_seller_payment_instructions(uuid)
      OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.platform_review_seller_payment_instruction(uuid,uuid,text,text)
      OWNER TO infinyx_platform_finance_executor;
    GRANT EXECUTE ON FUNCTION public.platform_list_seller_payment_instructions(uuid) TO infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_review_seller_payment_instruction(uuid,uuid,text,text) TO infinyx_app;
    REVOKE ALL ON FUNCTION public.platform_list_seller_payment_instructions(uuid) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.platform_review_seller_payment_instruction(uuid,uuid,text,text) FROM PUBLIC;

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
),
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
    GRANT SELECT, INSERT ON rinovyx_seller_payment_instructions,
      rinovyx_buyer_checkouts, rinovyx_buyer_payment_receipts,
      rinovyx_buyer_payment_review_events TO infinyx_app;
    GRANT SELECT ON rinovyx_seller_payment_instructions,
      rinovyx_buyer_checkouts, rinovyx_buyer_payment_receipts,
      rinovyx_buyer_payment_review_events TO infinyx_platform_finance_executor;
    GRANT UPDATE (status, reviewed_by_user_id, reviewed_at, review_reason)
      ON rinovyx_seller_payment_instructions TO infinyx_platform_finance_executor;

    INSERT INTO public.platform_role_permissions(role_key, permission_key) VALUES
      ('platform_finance_viewer', 'platform.finance.buyer.payment.read'),
      ('platform_finance_verifier', 'platform.finance.buyer.payment.read'),
      ('platform_finance_verifier', 'platform.finance.buyer.payment.verify'),
      ('platform_finance_reviewer', 'platform.finance.buyer.payment.read'),
      ('platform_finance_reviewer', 'platform.finance.buyer.payment.reject')
    ON CONFLICT DO NOTHING;

    CREATE OR REPLACE FUNCTION public.platform_record_authorization_denial(
      p_actor_user_id uuid, p_permission text, p_reason_code text
    )
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    BEGIN
      IF p_actor_user_id IS NULL
         OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
         OR p_permission NOT IN (
           'platform.finance.settlement.read','platform.finance.payment.read',
           'platform.finance.payment.verify','platform.finance.payment.reject',
           'platform.finance.buyer.payment.read','platform.finance.buyer.payment.verify',
           'platform.finance.buyer.payment.reject',
           'platform.access.manage','platform.security.audit.read'
         )
         OR p_reason_code NOT IN ('account_inactive','permission_missing','policy_rejected') THEN
        RAISE EXCEPTION 'Invalid platform authorization denial audit record' USING ERRCODE = '22023';
      END IF;
      INSERT INTO public.security_audit_events
        (event_id,event_type,outcome,correlation_id,actor_user_id,tenant_id,
         resource_type,resource_id,reason_code,occurred_at)
      VALUES
        (gen_random_uuid(),'authorization.denied','denied',gen_random_uuid(),
         p_actor_user_id,NULL,'platform.authorization',p_permission,p_reason_code,clock_timestamp());
    END;
    $function$;

    CREATE FUNCTION public.platform_list_seller_payment_instructions(p_actor_user_id uuid)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE result jsonb;
    BEGIN
      IF p_actor_user_id IS NULL
         OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
         OR NOT EXISTS (
           SELECT 1 FROM public.platform_staff_accounts staff
           JOIN public.platform_staff_role_assignments assignment
             ON assignment.user_id=staff.user_id AND assignment.revoked_at IS NULL
           JOIN public.platform_role_permissions permission ON permission.role_key=assignment.role_key
           WHERE staff.user_id=p_actor_user_id AND staff.status='active'
             AND EXISTS (SELECT 1 FROM public.user_account_security account
                          WHERE account.user_id=p_actor_user_id AND account.status='active')
             AND permission.permission_key='platform.finance.buyer.payment.read'
         ) THEN
        RAISE EXCEPTION 'Platform permission denied' USING ERRCODE='42501';
      END IF;
      SELECT COALESCE(jsonb_agg(item ORDER BY created_at ASC), '[]'::jsonb)
        INTO result
        FROM (
          SELECT jsonb_build_object(
            'paymentInstructionId', payment_instruction_id,
            'tenantId', tenant_id, 'version', version,
            'beneficiaryName', beneficiary_name, 'ibanMasked',
            left(iban,4) || repeat('*',16) || right(iban,4),
            'bankName', bank_name, 'status', status, 'createdAt', created_at
          ) AS item, created_at
          FROM public.rinovyx_seller_payment_instructions
          WHERE status='pending'
          ORDER BY created_at ASC LIMIT 500
        ) pending;
      RETURN result;
    END;
    $function$;

    CREATE FUNCTION public.platform_review_seller_payment_instruction(
      p_actor_user_id uuid, p_payment_instruction_id uuid,
      p_decision text, p_reason text DEFAULT NULL
    )
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE target record;
      required_permission text;
    BEGIN
      required_permission := CASE p_decision
        WHEN 'verify' THEN 'platform.finance.buyer.payment.verify'
        WHEN 'reject' THEN 'platform.finance.buyer.payment.reject'
        ELSE NULL END;
      IF required_permission IS NULL OR p_actor_user_id IS NULL
         OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
         OR NOT EXISTS (
           SELECT 1 FROM public.platform_staff_accounts staff
           JOIN public.platform_staff_role_assignments assignment
             ON assignment.user_id=staff.user_id AND assignment.revoked_at IS NULL
           JOIN public.platform_role_permissions permission ON permission.role_key=assignment.role_key
           WHERE staff.user_id=p_actor_user_id AND staff.status='active'
             AND EXISTS (SELECT 1 FROM public.user_account_security account
                          WHERE account.user_id=p_actor_user_id AND account.status='active')
             AND permission.permission_key=required_permission
         ) THEN
        RAISE EXCEPTION 'Platform permission denied' USING ERRCODE='42501';
      END IF;
      IF p_decision='reject' AND (p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 3 AND 500
         OR p_reason ~ '[[:cntrl:]]') THEN
        RAISE EXCEPTION 'Invalid review reason' USING ERRCODE='22023';
      END IF;

      SELECT * INTO target FROM public.rinovyx_seller_payment_instructions
       WHERE payment_instruction_id=p_payment_instruction_id FOR UPDATE;
      IF NOT FOUND THEN RETURN jsonb_build_object('kind','not_found'); END IF;
      IF target.status <> 'pending' THEN
        RETURN jsonb_build_object('kind','not_pending','status',target.status);
      END IF;

      IF p_decision='verify' THEN
        UPDATE public.rinovyx_seller_payment_instructions
           SET status='disabled', reviewed_by_user_id=NULL, reviewed_at=NULL
         WHERE tenant_id=target.tenant_id AND status='verified';
      END IF;

      UPDATE public.rinovyx_seller_payment_instructions
         SET status=CASE WHEN p_decision='verify' THEN 'verified' ELSE 'rejected' END,
             reviewed_by_user_id=p_actor_user_id,
             reviewed_at=clock_timestamp(),
             review_reason=CASE WHEN p_decision='reject' THEN btrim(p_reason) ELSE NULL END
       WHERE payment_instruction_id=p_payment_instruction_id AND status='pending';

      INSERT INTO public.security_audit_events
        (event_id,event_type,outcome,correlation_id,actor_user_id,tenant_id,
         resource_type,resource_id,reason_code,occurred_at)
      VALUES
        (gen_random_uuid(),'privileged.action','succeeded',gen_random_uuid(),
         p_actor_user_id,NULL,'platform.finance.seller_payment_instruction',
         p_payment_instruction_id::text,p_decision,clock_timestamp());
      RETURN jsonb_build_object('kind',p_decision);
    END;
    $function$;

    ALTER FUNCTION public.platform_list_seller_payment_instructions(uuid)
      OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.platform_review_seller_payment_instruction(uuid,uuid,text,text)
      OWNER TO infinyx_platform_finance_executor;
    GRANT EXECUTE ON FUNCTION public.platform_list_seller_payment_instructions(uuid) TO infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_review_seller_payment_instruction(uuid,uuid,text,text) TO infinyx_app;
    REVOKE ALL ON FUNCTION public.platform_list_seller_payment_instructions(uuid) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.platform_review_seller_payment_instruction(uuid,uuid,text,text) FROM PUBLIC;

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
 AND mod((substring(iban, 5) || '1827' || substring(iban, 3, 2))::numeric, 97) = 1),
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
    GRANT SELECT, INSERT ON rinovyx_seller_payment_instructions,
      rinovyx_buyer_checkouts, rinovyx_buyer_payment_receipts,
      rinovyx_buyer_payment_review_events TO infinyx_app;
    GRANT SELECT ON rinovyx_seller_payment_instructions,
      rinovyx_buyer_checkouts, rinovyx_buyer_payment_receipts,
      rinovyx_buyer_payment_review_events TO infinyx_platform_finance_executor;
    GRANT UPDATE (status, reviewed_by_user_id, reviewed_at, review_reason)
      ON rinovyx_seller_payment_instructions TO infinyx_platform_finance_executor;

    INSERT INTO public.platform_role_permissions(role_key, permission_key) VALUES
      ('platform_finance_viewer', 'platform.finance.buyer.payment.read'),
      ('platform_finance_verifier', 'platform.finance.buyer.payment.read'),
      ('platform_finance_verifier', 'platform.finance.buyer.payment.verify'),
      ('platform_finance_reviewer', 'platform.finance.buyer.payment.read'),
      ('platform_finance_reviewer', 'platform.finance.buyer.payment.reject')
    ON CONFLICT DO NOTHING;

    CREATE OR REPLACE FUNCTION public.platform_record_authorization_denial(
      p_actor_user_id uuid, p_permission text, p_reason_code text
    )
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    BEGIN
      IF p_actor_user_id IS NULL
         OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
         OR p_permission NOT IN (
           'platform.finance.settlement.read','platform.finance.payment.read',
           'platform.finance.payment.verify','platform.finance.payment.reject',
           'platform.finance.buyer.payment.read','platform.finance.buyer.payment.verify',
           'platform.finance.buyer.payment.reject',
           'platform.access.manage','platform.security.audit.read'
         )
         OR p_reason_code NOT IN ('account_inactive','permission_missing','policy_rejected') THEN
        RAISE EXCEPTION 'Invalid platform authorization denial audit record' USING ERRCODE = '22023';
      END IF;
      INSERT INTO public.security_audit_events
        (event_id,event_type,outcome,correlation_id,actor_user_id,tenant_id,
         resource_type,resource_id,reason_code,occurred_at)
      VALUES
        (gen_random_uuid(),'authorization.denied','denied',gen_random_uuid(),
         p_actor_user_id,NULL,'platform.authorization',p_permission,p_reason_code,clock_timestamp());
    END;
    $function$;

    CREATE FUNCTION public.platform_list_seller_payment_instructions(p_actor_user_id uuid)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE result jsonb;
    BEGIN
      IF p_actor_user_id IS NULL
         OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
         OR NOT EXISTS (
           SELECT 1 FROM public.platform_staff_accounts staff
           JOIN public.platform_staff_role_assignments assignment
             ON assignment.user_id=staff.user_id AND assignment.revoked_at IS NULL
           JOIN public.platform_role_permissions permission ON permission.role_key=assignment.role_key
           WHERE staff.user_id=p_actor_user_id AND staff.status='active'
             AND EXISTS (SELECT 1 FROM public.user_account_security account
                          WHERE account.user_id=p_actor_user_id AND account.status='active')
             AND permission.permission_key='platform.finance.buyer.payment.read'
         ) THEN
        RAISE EXCEPTION 'Platform permission denied' USING ERRCODE='42501';
      END IF;
      SELECT COALESCE(jsonb_agg(item ORDER BY created_at ASC), '[]'::jsonb)
        INTO result
        FROM (
          SELECT jsonb_build_object(
            'paymentInstructionId', payment_instruction_id,
            'tenantId', tenant_id, 'version', version,
            'beneficiaryName', beneficiary_name, 'ibanMasked',
            left(iban,4) || repeat('*',16) || right(iban,4),
            'bankName', bank_name, 'status', status, 'createdAt', created_at
          ) AS item, created_at
          FROM public.rinovyx_seller_payment_instructions
          WHERE status='pending'
          ORDER BY created_at ASC LIMIT 500
        ) pending;
      RETURN result;
    END;
    $function$;

    CREATE FUNCTION public.platform_review_seller_payment_instruction(
      p_actor_user_id uuid, p_payment_instruction_id uuid,
      p_decision text, p_reason text DEFAULT NULL
    )
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE target record;
      required_permission text;
    BEGIN
      required_permission := CASE p_decision
        WHEN 'verify' THEN 'platform.finance.buyer.payment.verify'
        WHEN 'reject' THEN 'platform.finance.buyer.payment.reject'
        ELSE NULL END;
      IF required_permission IS NULL OR p_actor_user_id IS NULL
         OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
         OR NOT EXISTS (
           SELECT 1 FROM public.platform_staff_accounts staff
           JOIN public.platform_staff_role_assignments assignment
             ON assignment.user_id=staff.user_id AND assignment.revoked_at IS NULL
           JOIN public.platform_role_permissions permission ON permission.role_key=assignment.role_key
           WHERE staff.user_id=p_actor_user_id AND staff.status='active'
             AND EXISTS (SELECT 1 FROM public.user_account_security account
                          WHERE account.user_id=p_actor_user_id AND account.status='active')
             AND permission.permission_key=required_permission
         ) THEN
        RAISE EXCEPTION 'Platform permission denied' USING ERRCODE='42501';
      END IF;
      IF p_decision='reject' AND (p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 3 AND 500
         OR p_reason ~ '[[:cntrl:]]') THEN
        RAISE EXCEPTION 'Invalid review reason' USING ERRCODE='22023';
      END IF;

      SELECT * INTO target FROM public.rinovyx_seller_payment_instructions
       WHERE payment_instruction_id=p_payment_instruction_id FOR UPDATE;
      IF NOT FOUND THEN RETURN jsonb_build_object('kind','not_found'); END IF;
      IF target.status <> 'pending' THEN
        RETURN jsonb_build_object('kind','not_pending','status',target.status);
      END IF;

      IF p_decision='verify' THEN
        UPDATE public.rinovyx_seller_payment_instructions
           SET status='disabled', reviewed_by_user_id=NULL, reviewed_at=NULL
         WHERE tenant_id=target.tenant_id AND status='verified';
      END IF;

      UPDATE public.rinovyx_seller_payment_instructions
         SET status=CASE WHEN p_decision='verify' THEN 'verified' ELSE 'rejected' END,
             reviewed_by_user_id=p_actor_user_id,
             reviewed_at=clock_timestamp(),
             review_reason=CASE WHEN p_decision='reject' THEN btrim(p_reason) ELSE NULL END
       WHERE payment_instruction_id=p_payment_instruction_id AND status='pending';

      INSERT INTO public.security_audit_events
        (event_id,event_type,outcome,correlation_id,actor_user_id,tenant_id,
         resource_type,resource_id,reason_code,occurred_at)
      VALUES
        (gen_random_uuid(),'privileged.action','succeeded',gen_random_uuid(),
         p_actor_user_id,NULL,'platform.finance.seller_payment_instruction',
         p_payment_instruction_id::text,p_decision,clock_timestamp());
      RETURN jsonb_build_object('kind',p_decision);
    END;
    $function$;

    ALTER FUNCTION public.platform_list_seller_payment_instructions(uuid)
      OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.platform_review_seller_payment_instruction(uuid,uuid,text,text)
      OWNER TO infinyx_platform_finance_executor;
    GRANT EXECUTE ON FUNCTION public.platform_list_seller_payment_instructions(uuid) TO infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_review_seller_payment_instruction(uuid,uuid,text,text) TO infinyx_app;
    REVOKE ALL ON FUNCTION public.platform_list_seller_payment_instructions(uuid) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.platform_review_seller_payment_instruction(uuid,uuid,text,text) FROM PUBLIC;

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
 AND mod((substring(iban, 5) || '1827' || substring(iban, 3, 2))::numeric, 97) = 1),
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
      disclosure_content_sha256 char(64) NOT NULL CHECK (disclosure_content_sha256 ~ '^[a-f0-9]{64}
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
      UNIQUE (buyer_access_token_hash),
      UNIQUE (tenant_id, order_id),
      FOREIGN KEY (tenant_id, order_id) REFERENCES orders(tenant_id, order_id) ON DELETE RESTRICT,
      FOREIGN KEY (tenant_id, payment_instruction_id, payment_instruction_version)
        REFERENCES rinovyx_seller_payment_instructions(tenant_id, payment_instruction_id, version) ON DELETE RESTRICT,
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
      UNIQUE (object_key),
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
    GRANT SELECT, INSERT ON rinovyx_seller_payment_instructions,
      rinovyx_buyer_checkouts, rinovyx_buyer_payment_receipts,
      rinovyx_buyer_payment_review_events TO infinyx_app;
    GRANT SELECT ON rinovyx_seller_payment_instructions,
      rinovyx_buyer_checkouts, rinovyx_buyer_payment_receipts,
      rinovyx_buyer_payment_review_events TO infinyx_platform_finance_executor;
    GRANT UPDATE (status, reviewed_by_user_id, reviewed_at, review_reason)
      ON rinovyx_seller_payment_instructions TO infinyx_platform_finance_executor;

    INSERT INTO public.platform_role_permissions(role_key, permission_key) VALUES
      ('platform_finance_viewer', 'platform.finance.buyer.payment.read'),
      ('platform_finance_verifier', 'platform.finance.buyer.payment.read'),
      ('platform_finance_verifier', 'platform.finance.buyer.payment.verify'),
      ('platform_finance_reviewer', 'platform.finance.buyer.payment.read'),
      ('platform_finance_reviewer', 'platform.finance.buyer.payment.reject')
    ON CONFLICT DO NOTHING;

    CREATE OR REPLACE FUNCTION public.platform_record_authorization_denial(
      p_actor_user_id uuid, p_permission text, p_reason_code text
    )
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    BEGIN
      IF p_actor_user_id IS NULL
         OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
         OR p_permission NOT IN (
           'platform.finance.settlement.read','platform.finance.payment.read',
           'platform.finance.payment.verify','platform.finance.payment.reject',
           'platform.finance.buyer.payment.read','platform.finance.buyer.payment.verify',
           'platform.finance.buyer.payment.reject',
           'platform.access.manage','platform.security.audit.read'
         )
         OR p_reason_code NOT IN ('account_inactive','permission_missing','policy_rejected') THEN
        RAISE EXCEPTION 'Invalid platform authorization denial audit record' USING ERRCODE = '22023';
      END IF;
      INSERT INTO public.security_audit_events
        (event_id,event_type,outcome,correlation_id,actor_user_id,tenant_id,
         resource_type,resource_id,reason_code,occurred_at)
      VALUES
        (gen_random_uuid(),'authorization.denied','denied',gen_random_uuid(),
         p_actor_user_id,NULL,'platform.authorization',p_permission,p_reason_code,clock_timestamp());
    END;
    $function$;

    CREATE FUNCTION public.platform_list_seller_payment_instructions(p_actor_user_id uuid)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE result jsonb;
    BEGIN
      IF p_actor_user_id IS NULL
         OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
         OR NOT EXISTS (
           SELECT 1 FROM public.platform_staff_accounts staff
           JOIN public.platform_staff_role_assignments assignment
             ON assignment.user_id=staff.user_id AND assignment.revoked_at IS NULL
           JOIN public.platform_role_permissions permission ON permission.role_key=assignment.role_key
           WHERE staff.user_id=p_actor_user_id AND staff.status='active'
             AND EXISTS (SELECT 1 FROM public.user_account_security account
                          WHERE account.user_id=p_actor_user_id AND account.status='active')
             AND permission.permission_key='platform.finance.buyer.payment.read'
         ) THEN
        RAISE EXCEPTION 'Platform permission denied' USING ERRCODE='42501';
      END IF;
      SELECT COALESCE(jsonb_agg(item ORDER BY created_at ASC), '[]'::jsonb)
        INTO result
        FROM (
          SELECT jsonb_build_object(
            'paymentInstructionId', payment_instruction_id,
            'tenantId', tenant_id, 'version', version,
            'beneficiaryName', beneficiary_name, 'ibanMasked',
            left(iban,4) || repeat('*',16) || right(iban,4),
            'bankName', bank_name, 'status', status, 'createdAt', created_at
          ) AS item, created_at
          FROM public.rinovyx_seller_payment_instructions
          WHERE status='pending'
          ORDER BY created_at ASC LIMIT 500
        ) pending;
      RETURN result;
    END;
    $function$;

    CREATE FUNCTION public.platform_review_seller_payment_instruction(
      p_actor_user_id uuid, p_payment_instruction_id uuid,
      p_decision text, p_reason text DEFAULT NULL
    )
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE target record;
      required_permission text;
    BEGIN
      required_permission := CASE p_decision
        WHEN 'verify' THEN 'platform.finance.buyer.payment.verify'
        WHEN 'reject' THEN 'platform.finance.buyer.payment.reject'
        ELSE NULL END;
      IF required_permission IS NULL OR p_actor_user_id IS NULL
         OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
         OR NOT EXISTS (
           SELECT 1 FROM public.platform_staff_accounts staff
           JOIN public.platform_staff_role_assignments assignment
             ON assignment.user_id=staff.user_id AND assignment.revoked_at IS NULL
           JOIN public.platform_role_permissions permission ON permission.role_key=assignment.role_key
           WHERE staff.user_id=p_actor_user_id AND staff.status='active'
             AND EXISTS (SELECT 1 FROM public.user_account_security account
                          WHERE account.user_id=p_actor_user_id AND account.status='active')
             AND permission.permission_key=required_permission
         ) THEN
        RAISE EXCEPTION 'Platform permission denied' USING ERRCODE='42501';
      END IF;
      IF p_decision='reject' AND (p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 3 AND 500
         OR p_reason ~ '[[:cntrl:]]') THEN
        RAISE EXCEPTION 'Invalid review reason' USING ERRCODE='22023';
      END IF;

      SELECT * INTO target FROM public.rinovyx_seller_payment_instructions
       WHERE payment_instruction_id=p_payment_instruction_id FOR UPDATE;
      IF NOT FOUND THEN RETURN jsonb_build_object('kind','not_found'); END IF;
      IF target.status <> 'pending' THEN
        RETURN jsonb_build_object('kind','not_pending','status',target.status);
      END IF;

      IF p_decision='verify' THEN
        UPDATE public.rinovyx_seller_payment_instructions
           SET status='disabled', reviewed_by_user_id=NULL, reviewed_at=NULL
         WHERE tenant_id=target.tenant_id AND status='verified';
      END IF;

      UPDATE public.rinovyx_seller_payment_instructions
         SET status=CASE WHEN p_decision='verify' THEN 'verified' ELSE 'rejected' END,
             reviewed_by_user_id=p_actor_user_id,
             reviewed_at=clock_timestamp(),
             review_reason=CASE WHEN p_decision='reject' THEN btrim(p_reason) ELSE NULL END
       WHERE payment_instruction_id=p_payment_instruction_id AND status='pending';

      INSERT INTO public.security_audit_events
        (event_id,event_type,outcome,correlation_id,actor_user_id,tenant_id,
         resource_type,resource_id,reason_code,occurred_at)
      VALUES
        (gen_random_uuid(),'privileged.action','succeeded',gen_random_uuid(),
         p_actor_user_id,NULL,'platform.finance.seller_payment_instruction',
         p_payment_instruction_id::text,p_decision,clock_timestamp());
      RETURN jsonb_build_object('kind',p_decision);
    END;
    $function$;

    ALTER FUNCTION public.platform_list_seller_payment_instructions(uuid)
      OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.platform_review_seller_payment_instruction(uuid,uuid,text,text)
      OWNER TO infinyx_platform_finance_executor;
    GRANT EXECUTE ON FUNCTION public.platform_list_seller_payment_instructions(uuid) TO infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_review_seller_payment_instruction(uuid,uuid,text,text) TO infinyx_app;
    REVOKE ALL ON FUNCTION public.platform_list_seller_payment_instructions(uuid) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.platform_review_seller_payment_instruction(uuid,uuid,text,text) FROM PUBLIC;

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
 AND mod((substring(iban, 5) || '1827' || substring(iban, 3, 2))::numeric, 97) = 1),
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
    GRANT SELECT, INSERT ON rinovyx_seller_payment_instructions,
      rinovyx_buyer_checkouts, rinovyx_buyer_payment_receipts,
      rinovyx_buyer_payment_review_events TO infinyx_app;
    GRANT SELECT ON rinovyx_seller_payment_instructions,
      rinovyx_buyer_checkouts, rinovyx_buyer_payment_receipts,
      rinovyx_buyer_payment_review_events TO infinyx_platform_finance_executor;
    GRANT UPDATE (status, reviewed_by_user_id, reviewed_at, review_reason)
      ON rinovyx_seller_payment_instructions TO infinyx_platform_finance_executor;

    INSERT INTO public.platform_role_permissions(role_key, permission_key) VALUES
      ('platform_finance_viewer', 'platform.finance.buyer.payment.read'),
      ('platform_finance_verifier', 'platform.finance.buyer.payment.read'),
      ('platform_finance_verifier', 'platform.finance.buyer.payment.verify'),
      ('platform_finance_reviewer', 'platform.finance.buyer.payment.read'),
      ('platform_finance_reviewer', 'platform.finance.buyer.payment.reject')
    ON CONFLICT DO NOTHING;

    CREATE OR REPLACE FUNCTION public.platform_record_authorization_denial(
      p_actor_user_id uuid, p_permission text, p_reason_code text
    )
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    BEGIN
      IF p_actor_user_id IS NULL
         OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
         OR p_permission NOT IN (
           'platform.finance.settlement.read','platform.finance.payment.read',
           'platform.finance.payment.verify','platform.finance.payment.reject',
           'platform.finance.buyer.payment.read','platform.finance.buyer.payment.verify',
           'platform.finance.buyer.payment.reject',
           'platform.access.manage','platform.security.audit.read'
         )
         OR p_reason_code NOT IN ('account_inactive','permission_missing','policy_rejected') THEN
        RAISE EXCEPTION 'Invalid platform authorization denial audit record' USING ERRCODE = '22023';
      END IF;
      INSERT INTO public.security_audit_events
        (event_id,event_type,outcome,correlation_id,actor_user_id,tenant_id,
         resource_type,resource_id,reason_code,occurred_at)
      VALUES
        (gen_random_uuid(),'authorization.denied','denied',gen_random_uuid(),
         p_actor_user_id,NULL,'platform.authorization',p_permission,p_reason_code,clock_timestamp());
    END;
    $function$;

    CREATE FUNCTION public.platform_list_seller_payment_instructions(p_actor_user_id uuid)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE result jsonb;
    BEGIN
      IF p_actor_user_id IS NULL
         OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
         OR NOT EXISTS (
           SELECT 1 FROM public.platform_staff_accounts staff
           JOIN public.platform_staff_role_assignments assignment
             ON assignment.user_id=staff.user_id AND assignment.revoked_at IS NULL
           JOIN public.platform_role_permissions permission ON permission.role_key=assignment.role_key
           WHERE staff.user_id=p_actor_user_id AND staff.status='active'
             AND EXISTS (SELECT 1 FROM public.user_account_security account
                          WHERE account.user_id=p_actor_user_id AND account.status='active')
             AND permission.permission_key='platform.finance.buyer.payment.read'
         ) THEN
        RAISE EXCEPTION 'Platform permission denied' USING ERRCODE='42501';
      END IF;
      SELECT COALESCE(jsonb_agg(item ORDER BY created_at ASC), '[]'::jsonb)
        INTO result
        FROM (
          SELECT jsonb_build_object(
            'paymentInstructionId', payment_instruction_id,
            'tenantId', tenant_id, 'version', version,
            'beneficiaryName', beneficiary_name, 'ibanMasked',
            left(iban,4) || repeat('*',16) || right(iban,4),
            'bankName', bank_name, 'status', status, 'createdAt', created_at
          ) AS item, created_at
          FROM public.rinovyx_seller_payment_instructions
          WHERE status='pending'
          ORDER BY created_at ASC LIMIT 500
        ) pending;
      RETURN result;
    END;
    $function$;

    CREATE FUNCTION public.platform_review_seller_payment_instruction(
      p_actor_user_id uuid, p_payment_instruction_id uuid,
      p_decision text, p_reason text DEFAULT NULL
    )
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE target record;
      required_permission text;
    BEGIN
      required_permission := CASE p_decision
        WHEN 'verify' THEN 'platform.finance.buyer.payment.verify'
        WHEN 'reject' THEN 'platform.finance.buyer.payment.reject'
        ELSE NULL END;
      IF required_permission IS NULL OR p_actor_user_id IS NULL
         OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
         OR NOT EXISTS (
           SELECT 1 FROM public.platform_staff_accounts staff
           JOIN public.platform_staff_role_assignments assignment
             ON assignment.user_id=staff.user_id AND assignment.revoked_at IS NULL
           JOIN public.platform_role_permissions permission ON permission.role_key=assignment.role_key
           WHERE staff.user_id=p_actor_user_id AND staff.status='active'
             AND EXISTS (SELECT 1 FROM public.user_account_security account
                          WHERE account.user_id=p_actor_user_id AND account.status='active')
             AND permission.permission_key=required_permission
         ) THEN
        RAISE EXCEPTION 'Platform permission denied' USING ERRCODE='42501';
      END IF;
      IF p_decision='reject' AND (p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 3 AND 500
         OR p_reason ~ '[[:cntrl:]]') THEN
        RAISE EXCEPTION 'Invalid review reason' USING ERRCODE='22023';
      END IF;

      SELECT * INTO target FROM public.rinovyx_seller_payment_instructions
       WHERE payment_instruction_id=p_payment_instruction_id FOR UPDATE;
      IF NOT FOUND THEN RETURN jsonb_build_object('kind','not_found'); END IF;
      IF target.status <> 'pending' THEN
        RETURN jsonb_build_object('kind','not_pending','status',target.status);
      END IF;

      IF p_decision='verify' THEN
        UPDATE public.rinovyx_seller_payment_instructions
           SET status='disabled', reviewed_by_user_id=NULL, reviewed_at=NULL
         WHERE tenant_id=target.tenant_id AND status='verified';
      END IF;

      UPDATE public.rinovyx_seller_payment_instructions
         SET status=CASE WHEN p_decision='verify' THEN 'verified' ELSE 'rejected' END,
             reviewed_by_user_id=p_actor_user_id,
             reviewed_at=clock_timestamp(),
             review_reason=CASE WHEN p_decision='reject' THEN btrim(p_reason) ELSE NULL END
       WHERE payment_instruction_id=p_payment_instruction_id AND status='pending';

      INSERT INTO public.security_audit_events
        (event_id,event_type,outcome,correlation_id,actor_user_id,tenant_id,
         resource_type,resource_id,reason_code,occurred_at)
      VALUES
        (gen_random_uuid(),'privileged.action','succeeded',gen_random_uuid(),
         p_actor_user_id,NULL,'platform.finance.seller_payment_instruction',
         p_payment_instruction_id::text,p_decision,clock_timestamp());
      RETURN jsonb_build_object('kind',p_decision);
    END;
    $function$;

    ALTER FUNCTION public.platform_list_seller_payment_instructions(uuid)
      OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.platform_review_seller_payment_instruction(uuid,uuid,text,text)
      OWNER TO infinyx_platform_finance_executor;
    GRANT EXECUTE ON FUNCTION public.platform_list_seller_payment_instructions(uuid) TO infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_review_seller_payment_instruction(uuid,uuid,text,text) TO infinyx_app;
    REVOKE ALL ON FUNCTION public.platform_list_seller_payment_instructions(uuid) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.platform_review_seller_payment_instruction(uuid,uuid,text,text) FROM PUBLIC;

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
),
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
    GRANT SELECT, INSERT ON rinovyx_seller_payment_instructions,
      rinovyx_buyer_checkouts, rinovyx_buyer_payment_receipts,
      rinovyx_buyer_payment_review_events TO infinyx_app;
    GRANT SELECT ON rinovyx_seller_payment_instructions,
      rinovyx_buyer_checkouts, rinovyx_buyer_payment_receipts,
      rinovyx_buyer_payment_review_events TO infinyx_platform_finance_executor;
    GRANT UPDATE (status, reviewed_by_user_id, reviewed_at, review_reason)
      ON rinovyx_seller_payment_instructions TO infinyx_platform_finance_executor;

    INSERT INTO public.platform_role_permissions(role_key, permission_key) VALUES
      ('platform_finance_viewer', 'platform.finance.buyer.payment.read'),
      ('platform_finance_verifier', 'platform.finance.buyer.payment.read'),
      ('platform_finance_verifier', 'platform.finance.buyer.payment.verify'),
      ('platform_finance_reviewer', 'platform.finance.buyer.payment.read'),
      ('platform_finance_reviewer', 'platform.finance.buyer.payment.reject')
    ON CONFLICT DO NOTHING;

    CREATE OR REPLACE FUNCTION public.platform_record_authorization_denial(
      p_actor_user_id uuid, p_permission text, p_reason_code text
    )
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    BEGIN
      IF p_actor_user_id IS NULL
         OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
         OR p_permission NOT IN (
           'platform.finance.settlement.read','platform.finance.payment.read',
           'platform.finance.payment.verify','platform.finance.payment.reject',
           'platform.finance.buyer.payment.read','platform.finance.buyer.payment.verify',
           'platform.finance.buyer.payment.reject',
           'platform.access.manage','platform.security.audit.read'
         )
         OR p_reason_code NOT IN ('account_inactive','permission_missing','policy_rejected') THEN
        RAISE EXCEPTION 'Invalid platform authorization denial audit record' USING ERRCODE = '22023';
      END IF;
      INSERT INTO public.security_audit_events
        (event_id,event_type,outcome,correlation_id,actor_user_id,tenant_id,
         resource_type,resource_id,reason_code,occurred_at)
      VALUES
        (gen_random_uuid(),'authorization.denied','denied',gen_random_uuid(),
         p_actor_user_id,NULL,'platform.authorization',p_permission,p_reason_code,clock_timestamp());
    END;
    $function$;

    CREATE FUNCTION public.platform_list_seller_payment_instructions(p_actor_user_id uuid)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE result jsonb;
    BEGIN
      IF p_actor_user_id IS NULL
         OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
         OR NOT EXISTS (
           SELECT 1 FROM public.platform_staff_accounts staff
           JOIN public.platform_staff_role_assignments assignment
             ON assignment.user_id=staff.user_id AND assignment.revoked_at IS NULL
           JOIN public.platform_role_permissions permission ON permission.role_key=assignment.role_key
           WHERE staff.user_id=p_actor_user_id AND staff.status='active'
             AND EXISTS (SELECT 1 FROM public.user_account_security account
                          WHERE account.user_id=p_actor_user_id AND account.status='active')
             AND permission.permission_key='platform.finance.buyer.payment.read'
         ) THEN
        RAISE EXCEPTION 'Platform permission denied' USING ERRCODE='42501';
      END IF;
      SELECT COALESCE(jsonb_agg(item ORDER BY created_at ASC), '[]'::jsonb)
        INTO result
        FROM (
          SELECT jsonb_build_object(
            'paymentInstructionId', payment_instruction_id,
            'tenantId', tenant_id, 'version', version,
            'beneficiaryName', beneficiary_name, 'ibanMasked',
            left(iban,4) || repeat('*',16) || right(iban,4),
            'bankName', bank_name, 'status', status, 'createdAt', created_at
          ) AS item, created_at
          FROM public.rinovyx_seller_payment_instructions
          WHERE status='pending'
          ORDER BY created_at ASC LIMIT 500
        ) pending;
      RETURN result;
    END;
    $function$;

    CREATE FUNCTION public.platform_review_seller_payment_instruction(
      p_actor_user_id uuid, p_payment_instruction_id uuid,
      p_decision text, p_reason text DEFAULT NULL
    )
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE target record;
      required_permission text;
    BEGIN
      required_permission := CASE p_decision
        WHEN 'verify' THEN 'platform.finance.buyer.payment.verify'
        WHEN 'reject' THEN 'platform.finance.buyer.payment.reject'
        ELSE NULL END;
      IF required_permission IS NULL OR p_actor_user_id IS NULL
         OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
         OR NOT EXISTS (
           SELECT 1 FROM public.platform_staff_accounts staff
           JOIN public.platform_staff_role_assignments assignment
             ON assignment.user_id=staff.user_id AND assignment.revoked_at IS NULL
           JOIN public.platform_role_permissions permission ON permission.role_key=assignment.role_key
           WHERE staff.user_id=p_actor_user_id AND staff.status='active'
             AND EXISTS (SELECT 1 FROM public.user_account_security account
                          WHERE account.user_id=p_actor_user_id AND account.status='active')
             AND permission.permission_key=required_permission
         ) THEN
        RAISE EXCEPTION 'Platform permission denied' USING ERRCODE='42501';
      END IF;
      IF p_decision='reject' AND (p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 3 AND 500
         OR p_reason ~ '[[:cntrl:]]') THEN
        RAISE EXCEPTION 'Invalid review reason' USING ERRCODE='22023';
      END IF;

      SELECT * INTO target FROM public.rinovyx_seller_payment_instructions
       WHERE payment_instruction_id=p_payment_instruction_id FOR UPDATE;
      IF NOT FOUND THEN RETURN jsonb_build_object('kind','not_found'); END IF;
      IF target.status <> 'pending' THEN
        RETURN jsonb_build_object('kind','not_pending','status',target.status);
      END IF;

      IF p_decision='verify' THEN
        UPDATE public.rinovyx_seller_payment_instructions
           SET status='disabled', reviewed_by_user_id=NULL, reviewed_at=NULL
         WHERE tenant_id=target.tenant_id AND status='verified';
      END IF;

      UPDATE public.rinovyx_seller_payment_instructions
         SET status=CASE WHEN p_decision='verify' THEN 'verified' ELSE 'rejected' END,
             reviewed_by_user_id=p_actor_user_id,
             reviewed_at=clock_timestamp(),
             review_reason=CASE WHEN p_decision='reject' THEN btrim(p_reason) ELSE NULL END
       WHERE payment_instruction_id=p_payment_instruction_id AND status='pending';

      INSERT INTO public.security_audit_events
        (event_id,event_type,outcome,correlation_id,actor_user_id,tenant_id,
         resource_type,resource_id,reason_code,occurred_at)
      VALUES
        (gen_random_uuid(),'privileged.action','succeeded',gen_random_uuid(),
         p_actor_user_id,NULL,'platform.finance.seller_payment_instruction',
         p_payment_instruction_id::text,p_decision,clock_timestamp());
      RETURN jsonb_build_object('kind',p_decision);
    END;
    $function$;

    ALTER FUNCTION public.platform_list_seller_payment_instructions(uuid)
      OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.platform_review_seller_payment_instruction(uuid,uuid,text,text)
      OWNER TO infinyx_platform_finance_executor;
    GRANT EXECUTE ON FUNCTION public.platform_list_seller_payment_instructions(uuid) TO infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_review_seller_payment_instruction(uuid,uuid,text,text) TO infinyx_app;
    REVOKE ALL ON FUNCTION public.platform_list_seller_payment_instructions(uuid) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.platform_review_seller_payment_instruction(uuid,uuid,text,text) FROM PUBLIC;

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
 AND mod((substring(iban, 5) || '1827' || substring(iban, 3, 2))::numeric, 97) = 1),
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
    GRANT SELECT, INSERT ON rinovyx_seller_payment_instructions,
      rinovyx_buyer_checkouts, rinovyx_buyer_payment_receipts,
      rinovyx_buyer_payment_review_events TO infinyx_app;
    GRANT SELECT ON rinovyx_seller_payment_instructions,
      rinovyx_buyer_checkouts, rinovyx_buyer_payment_receipts,
      rinovyx_buyer_payment_review_events TO infinyx_platform_finance_executor;
    GRANT UPDATE (status, reviewed_by_user_id, reviewed_at, review_reason)
      ON rinovyx_seller_payment_instructions TO infinyx_platform_finance_executor;

    INSERT INTO public.platform_role_permissions(role_key, permission_key) VALUES
      ('platform_finance_viewer', 'platform.finance.buyer.payment.read'),
      ('platform_finance_verifier', 'platform.finance.buyer.payment.read'),
      ('platform_finance_verifier', 'platform.finance.buyer.payment.verify'),
      ('platform_finance_reviewer', 'platform.finance.buyer.payment.read'),
      ('platform_finance_reviewer', 'platform.finance.buyer.payment.reject')
    ON CONFLICT DO NOTHING;

    CREATE OR REPLACE FUNCTION public.platform_record_authorization_denial(
      p_actor_user_id uuid, p_permission text, p_reason_code text
    )
    RETURNS void LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    BEGIN
      IF p_actor_user_id IS NULL
         OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
         OR p_permission NOT IN (
           'platform.finance.settlement.read','platform.finance.payment.read',
           'platform.finance.payment.verify','platform.finance.payment.reject',
           'platform.finance.buyer.payment.read','platform.finance.buyer.payment.verify',
           'platform.finance.buyer.payment.reject',
           'platform.access.manage','platform.security.audit.read'
         )
         OR p_reason_code NOT IN ('account_inactive','permission_missing','policy_rejected') THEN
        RAISE EXCEPTION 'Invalid platform authorization denial audit record' USING ERRCODE = '22023';
      END IF;
      INSERT INTO public.security_audit_events
        (event_id,event_type,outcome,correlation_id,actor_user_id,tenant_id,
         resource_type,resource_id,reason_code,occurred_at)
      VALUES
        (gen_random_uuid(),'authorization.denied','denied',gen_random_uuid(),
         p_actor_user_id,NULL,'platform.authorization',p_permission,p_reason_code,clock_timestamp());
    END;
    $function$;

    CREATE FUNCTION public.platform_list_seller_payment_instructions(p_actor_user_id uuid)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE result jsonb;
    BEGIN
      IF p_actor_user_id IS NULL
         OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
         OR NOT EXISTS (
           SELECT 1 FROM public.platform_staff_accounts staff
           JOIN public.platform_staff_role_assignments assignment
             ON assignment.user_id=staff.user_id AND assignment.revoked_at IS NULL
           JOIN public.platform_role_permissions permission ON permission.role_key=assignment.role_key
           WHERE staff.user_id=p_actor_user_id AND staff.status='active'
             AND EXISTS (SELECT 1 FROM public.user_account_security account
                          WHERE account.user_id=p_actor_user_id AND account.status='active')
             AND permission.permission_key='platform.finance.buyer.payment.read'
         ) THEN
        RAISE EXCEPTION 'Platform permission denied' USING ERRCODE='42501';
      END IF;
      SELECT COALESCE(jsonb_agg(item ORDER BY created_at ASC), '[]'::jsonb)
        INTO result
        FROM (
          SELECT jsonb_build_object(
            'paymentInstructionId', payment_instruction_id,
            'tenantId', tenant_id, 'version', version,
            'beneficiaryName', beneficiary_name, 'ibanMasked',
            left(iban,4) || repeat('*',16) || right(iban,4),
            'bankName', bank_name, 'status', status, 'createdAt', created_at
          ) AS item, created_at
          FROM public.rinovyx_seller_payment_instructions
          WHERE status='pending'
          ORDER BY created_at ASC LIMIT 500
        ) pending;
      RETURN result;
    END;
    $function$;

    CREATE FUNCTION public.platform_review_seller_payment_instruction(
      p_actor_user_id uuid, p_payment_instruction_id uuid,
      p_decision text, p_reason text DEFAULT NULL
    )
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE target record;
      required_permission text;
    BEGIN
      required_permission := CASE p_decision
        WHEN 'verify' THEN 'platform.finance.buyer.payment.verify'
        WHEN 'reject' THEN 'platform.finance.buyer.payment.reject'
        ELSE NULL END;
      IF required_permission IS NULL OR p_actor_user_id IS NULL
         OR NULLIF(current_setting('app.user_id', true), '')::uuid IS DISTINCT FROM p_actor_user_id
         OR NOT EXISTS (
           SELECT 1 FROM public.platform_staff_accounts staff
           JOIN public.platform_staff_role_assignments assignment
             ON assignment.user_id=staff.user_id AND assignment.revoked_at IS NULL
           JOIN public.platform_role_permissions permission ON permission.role_key=assignment.role_key
           WHERE staff.user_id=p_actor_user_id AND staff.status='active'
             AND EXISTS (SELECT 1 FROM public.user_account_security account
                          WHERE account.user_id=p_actor_user_id AND account.status='active')
             AND permission.permission_key=required_permission
         ) THEN
        RAISE EXCEPTION 'Platform permission denied' USING ERRCODE='42501';
      END IF;
      IF p_decision='reject' AND (p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 3 AND 500
         OR p_reason ~ '[[:cntrl:]]') THEN
        RAISE EXCEPTION 'Invalid review reason' USING ERRCODE='22023';
      END IF;

      SELECT * INTO target FROM public.rinovyx_seller_payment_instructions
       WHERE payment_instruction_id=p_payment_instruction_id FOR UPDATE;
      IF NOT FOUND THEN RETURN jsonb_build_object('kind','not_found'); END IF;
      IF target.status <> 'pending' THEN
        RETURN jsonb_build_object('kind','not_pending','status',target.status);
      END IF;

      IF p_decision='verify' THEN
        UPDATE public.rinovyx_seller_payment_instructions
           SET status='disabled', reviewed_by_user_id=NULL, reviewed_at=NULL
         WHERE tenant_id=target.tenant_id AND status='verified';
      END IF;

      UPDATE public.rinovyx_seller_payment_instructions
         SET status=CASE WHEN p_decision='verify' THEN 'verified' ELSE 'rejected' END,
             reviewed_by_user_id=p_actor_user_id,
             reviewed_at=clock_timestamp(),
             review_reason=CASE WHEN p_decision='reject' THEN btrim(p_reason) ELSE NULL END
       WHERE payment_instruction_id=p_payment_instruction_id AND status='pending';

      INSERT INTO public.security_audit_events
        (event_id,event_type,outcome,correlation_id,actor_user_id,tenant_id,
         resource_type,resource_id,reason_code,occurred_at)
      VALUES
        (gen_random_uuid(),'privileged.action','succeeded',gen_random_uuid(),
         p_actor_user_id,NULL,'platform.finance.seller_payment_instruction',
         p_payment_instruction_id::text,p_decision,clock_timestamp());
      RETURN jsonb_build_object('kind',p_decision);
    END;
    $function$;

    ALTER FUNCTION public.platform_list_seller_payment_instructions(uuid)
      OWNER TO infinyx_platform_finance_executor;
    ALTER FUNCTION public.platform_review_seller_payment_instruction(uuid,uuid,text,text)
      OWNER TO infinyx_platform_finance_executor;
    GRANT EXECUTE ON FUNCTION public.platform_list_seller_payment_instructions(uuid) TO infinyx_app;
    GRANT EXECUTE ON FUNCTION public.platform_review_seller_payment_instruction(uuid,uuid,text,text) TO infinyx_app;
    REVOKE ALL ON FUNCTION public.platform_list_seller_payment_instructions(uuid) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.platform_review_seller_payment_instruction(uuid,uuid,text,text) FROM PUBLIC;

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
