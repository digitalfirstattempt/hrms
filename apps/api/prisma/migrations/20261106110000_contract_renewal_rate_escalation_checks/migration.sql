-- T-908 (D-363, D-364): a PERCENT schedule carries a rise and no terms; a FIXED_TERMS schedule carries terms, no rise
-- and never repeats; a repeat is whole months; the lead window is 0 to 365 days. A renewal row names the version and
-- the new expiry exactly when it records a renewal.
ALTER TABLE "client_rate_escalations"
  ADD CONSTRAINT "client_rate_escalations_kind_shape" CHECK (
    ("kind" = 'PERCENT' AND "basisPoints" IS NOT NULL AND "basisPoints" BETWEEN 1 AND 10000
       AND "model" IS NULL AND "feePaise" IS NULL AND "feeBasisPoints" IS NULL AND "minFeePaise" IS NULL
       AND "feeBase" IS NULL AND "feeRules" IS NULL)
    OR ("kind" = 'FIXED_TERMS' AND "basisPoints" IS NULL AND "model" IS NOT NULL AND "repeatMonths" IS NULL)
  ),
  ADD CONSTRAINT "client_rate_escalations_repeat" CHECK ("repeatMonths" IS NULL OR "repeatMonths" BETWEEN 1 AND 60),
  ADD CONSTRAINT "client_rate_escalations_lead" CHECK ("leadDays" BETWEEN 0 AND 365);

ALTER TABLE "client_agreement_renewal_changes"
  ADD CONSTRAINT "client_agreement_renewal_changes_renewed" CHECK (
    ("toStatus" = 'RENEWED') = ("versionNumber" IS NOT NULL AND "newExpiresOn" IS NOT NULL)
  );
