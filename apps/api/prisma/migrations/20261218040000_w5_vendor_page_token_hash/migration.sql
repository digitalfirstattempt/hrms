-- T-2090 (D-2200): keep only the SHA-256 of the agency's public vendor page token, like shared links (D-324).
-- The column is renamed and its value replaced by its hash in place, so links already handed out keep working.
ALTER TABLE "agencies" RENAME COLUMN "vendorRegistrationToken" TO "vendorRegistrationTokenHash";

ALTER INDEX "agencies_vendorRegistrationToken_key" RENAME TO "agencies_vendorRegistrationTokenHash_key";

UPDATE "agencies"
SET "vendorRegistrationTokenHash" = encode(sha256(convert_to("vendorRegistrationTokenHash", 'UTF8')), 'hex')
WHERE "vendorRegistrationTokenHash" IS NOT NULL;
