-- Carry-forward and first-year pro-rating only make sense on a type with a yearly allowance (T-762, D-087).
ALTER TABLE "leave_types" ADD CONSTRAINT "leave_types_carry_forward_range" CHECK ("carryForwardDays" BETWEEN 0 AND 366 AND ("carryForwardDays" = 0 OR "carryForwardDays" <= "yearlyAllowanceDays"));
ALTER TABLE "leave_types" ADD CONSTRAINT "leave_types_prorate_needs_allowance" CHECK (NOT "prorateFirstYear" OR "yearlyAllowanceDays" IS NOT NULL);
