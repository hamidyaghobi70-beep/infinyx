exports.shorthands = undefined;

/**
 * Buyer-reported direct payment attestation at physical handoff.
 * This is a buyer assertion, not independent bank/payment verification.
 */
exports.up = pgm => {
  pgm.sql(`
    ALTER TABLE public.orders
      ADD COLUMN buyer_payment_reported_at timestamptz,
      ADD CONSTRAINT orders_buyer_payment_attestation_requires_receipt
        CHECK (buyer_payment_reported_at IS NULL OR buyer_received_at IS NOT NULL);

    COMMENT ON COLUMN public.orders.buyer_payment_reported_at IS
      'Buyer-reported direct payment to seller at physical handoff; not independently verified by RINOVYX.';
  `);
};

exports.down = () => {
  throw new Error('Migration 110 is forward-only to preserve buyer handoff attestation history.');
};
