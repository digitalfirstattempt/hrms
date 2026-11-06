-- Minimum billing figures are positive; an OVERRIDE names at least one figure and a WAIVED none; a cancelled exception says who and when (T-896, D-373).
ALTER TABLE "client_billing_minimums"
  ADD CONSTRAINT "client_billing_minimums_min_monthly_positive" CHECK ("minMonthlyPaise" IS NULL OR "minMonthlyPaise" > 0),
  ADD CONSTRAINT "client_billing_minimums_min_headcount_positive" CHECK ("minHeadcount" IS NULL OR "minHeadcount" > 0);

ALTER TABLE "client_billing_minimum_exceptions"
  ADD CONSTRAINT "client_billing_minimum_exceptions_figures_positive" CHECK (("minMonthlyPaise" IS NULL OR "minMonthlyPaise" > 0) AND ("minHeadcount" IS NULL OR "minHeadcount" > 0)),
  ADD CONSTRAINT "client_billing_minimum_exceptions_kind_figures" CHECK (
    ("kind" = 'WAIVED' AND "minMonthlyPaise" IS NULL AND "minHeadcount" IS NULL)
    OR ("kind" = 'OVERRIDE' AND ("minMonthlyPaise" IS NOT NULL OR "minHeadcount" IS NOT NULL))),
  ADD CONSTRAINT "client_billing_minimum_exceptions_month_first" CHECK (EXTRACT(DAY FROM "month") = 1),
  ADD CONSTRAINT "client_billing_minimum_exceptions_cancel_set" CHECK (("cancelledAt" IS NULL) = ("cancelledById" IS NULL));
