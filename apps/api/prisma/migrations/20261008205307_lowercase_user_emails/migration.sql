-- T-109 (D-009): user emails are stored lower-case, so login matches them case-insensitively.

-- Two accounts whose emails differ only by case must be resolved by a person, never merged here.
DO $$
DECLARE
  clash TEXT;
BEGIN
  SELECT lower("email") INTO clash
  FROM "users"
  GROUP BY 1
  HAVING count(*) > 1
  LIMIT 1;
  IF clash IS NOT NULL THEN
    RAISE EXCEPTION 'Cannot lowercase user emails: more than one user has the email % (ignoring case). Resolve the duplicate accounts by hand, then run the migration again.', clash;
  END IF;
END $$;

UPDATE "users" SET "email" = lower("email") WHERE "email" <> lower("email");

ALTER TABLE "users" ADD CONSTRAINT "users_email_lowercase" CHECK ("email" = lower("email"));
