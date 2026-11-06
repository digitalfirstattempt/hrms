-- Reason is a real sentence, never blank (T-883, D-361).
ALTER TABLE "vendor_visibility_overrides"
  ADD CONSTRAINT "vendor_visibility_overrides_reason_not_blank" CHECK (length(btrim("reason")) > 0);
ALTER TABLE "vendor_visibility_changes"
  ADD CONSTRAINT "vendor_visibility_changes_reason_not_blank" CHECK (length(btrim("reason")) > 0);
-- A change row records a real change: something before or after.
ALTER TABLE "vendor_visibility_changes"
  ADD CONSTRAINT "vendor_visibility_changes_moved" CHECK ("fromMode" IS NOT NULL OR "toMode" IS NOT NULL);

-- Jobs already published to every vendor start their window now? No: they keep no window (null = open), so nothing
-- changes for them. Only the publication time is recorded where a log row shows it.
UPDATE "requirements" r
SET "publishedAt" = (
  SELECT MAX(c."createdAt") FROM "requirement_vendor_publication_changes" c
  WHERE c."requirementId" = r."id" AND c."published"
)
WHERE r."publishedToVendors";
