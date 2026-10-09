-- T-110 (D-009): candidate emails are stored lower-case, so the unique index treats
-- `Deepa@…` and `deepa@…` as the same candidate. `email` is optional; NULLs are left alone.

-- Two candidates whose emails differ only by case must be resolved by a person, never merged here.
DO $$
DECLARE
  clash TEXT;
BEGIN
  SELECT lower("email") INTO clash
  FROM "candidates"
  WHERE "email" IS NOT NULL
  GROUP BY 1
  HAVING count(*) > 1
  LIMIT 1;
  IF clash IS NOT NULL THEN
    RAISE EXCEPTION 'Cannot lowercase candidate emails: more than one candidate has the email % (ignoring case). Resolve the duplicate candidates by hand, then run the migration again.', clash;
  END IF;
END $$;

UPDATE "candidates" SET "email" = lower("email") WHERE "email" <> lower("email");

ALTER TABLE "candidates" ADD CONSTRAINT "candidates_email_lowercase" CHECK ("email" = lower("email"));
