-- A branch is stored trimmed with inner whitespace collapsed, and matched ignoring case (T-865, D-591).
UPDATE "users" SET "branch" = NULLIF(regexp_replace(btrim("branch"), '\s+', ' ', 'g'), '') WHERE "branch" IS NOT NULL;

-- One spelling per branch: rows that differ only by case take the spelling of the oldest person's.
UPDATE "users" u SET "branch" = first_spelling."branch"
FROM (
  SELECT DISTINCT ON (lower("branch")) lower("branch") AS key, "branch"
  FROM "users" WHERE "branch" IS NOT NULL
  ORDER BY lower("branch"), "createdAt", "id"
) first_spelling
WHERE u."branch" IS NOT NULL AND lower(u."branch") = first_spelling.key AND u."branch" <> first_spelling."branch";

-- Only a Team Lead or Recruiter has a branch or a record scope.
UPDATE "users" SET "branch" = NULL, "recordScope" = NULL
WHERE "role" NOT IN ('TL', 'RECRUITER') AND ("branch" IS NOT NULL OR "recordScope" IS NOT NULL);

ALTER TABLE "users" DROP CONSTRAINT "users_branch_not_blank";
ALTER TABLE "users" ADD CONSTRAINT "users_branch_canonical" CHECK ("branch" IS NULL OR ("branch" = regexp_replace(btrim("branch"), '\s+', ' ', 'g') AND "branch" <> '' AND char_length("branch") <= 80));
ALTER TABLE "users" ADD CONSTRAINT "users_branch_role" CHECK ("branch" IS NULL OR "role" IN ('TL', 'RECRUITER'));
