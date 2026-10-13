-- Candidate phone rule the API already applies (T-302, D-025): the stored phone is a 10-digit Indian
-- mobile number. The migration stops when a row does not match; it never rewrites a phone. Fix those
-- candidates by hand (correct each number), then migrate again.
DO $$
DECLARE
  bad_count integer;
  bad_codes text;
BEGIN
  SELECT count(*) INTO bad_count FROM "candidates" WHERE "phone" !~ '^[6-9][0-9]{9}$';

  IF bad_count > 0 THEN
    SELECT string_agg('CAND-' || lpad("code"::text, 4, '0'), ', ' ORDER BY "code")
      INTO bad_codes
      FROM (
        SELECT "code" FROM "candidates"
         WHERE "phone" !~ '^[6-9][0-9]{9}$'
         ORDER BY "code"
         LIMIT 20
      ) AS sample;
    RAISE EXCEPTION 'candidates_phone_mobile: % candidate(s) have a phone that is not a 10-digit mobile number (first 20: %). Fix them by hand, then migrate again.',
      bad_count, bad_codes;
  END IF;
END
$$;

ALTER TABLE "candidates" ADD CONSTRAINT "candidates_phone_mobile" CHECK ("phone" ~ '^[6-9][0-9]{9}$');
