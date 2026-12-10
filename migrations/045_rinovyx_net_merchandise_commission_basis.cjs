exports.shorthands = undefined;

exports.up = pgm => {
  pgm.sql(`
    ALTER TABLE rinovyx_commission_assessments
      RENAME COLUMN eligible_net_minor_units TO commissionable_merchandise_minor_units;

    COMMENT ON COLUMN order_items.line_total_minor_units IS
      'Original gross merchandise line amount before store-funded discounts; excludes shipping and is not itself a commission basis.';
    COMMENT ON COLUMN rinovyx_commission_assessments.commissionable_merchandise_minor_units IS
      'Sum of net merchandise amount actually collected after store-funded discounts; separately identified tax, shipping and other charges are excluded. Assessment requires verified financial evidence and an accepted effective store agreement.';
  `);
};

exports.down = () => {
  throw new Error(
    'Migration 045 is forward-only to preserve the explicit commission-basis semantics. Use a separately reviewed forward corrective migration.'
  );
};
