-- The CHECK in leave_type_extras_checks passed a carry-forward on a type with no allowance: with a NULL
-- "yearlyAllowanceDays" the comparison is NULL, and a CHECK accepts NULL. Spell the NULL case out (T-762, D-087).
ALTER TABLE "leave_types" DROP CONSTRAINT "leave_types_carry_forward_range";
ALTER TABLE "leave_types" ADD CONSTRAINT "leave_types_carry_forward_range" CHECK ("carryForwardDays" BETWEEN 0 AND 366 AND ("carryForwardDays" = 0 OR ("yearlyAllowanceDays" IS NOT NULL AND "carryForwardDays" <= "yearlyAllowanceDays")));
