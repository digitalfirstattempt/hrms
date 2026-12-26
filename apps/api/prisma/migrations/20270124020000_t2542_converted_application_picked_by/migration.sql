-- One-off data fix (T-2542, D-22542): "Make candidate" now also picks the application for the person who converted it.
-- Applications converted before this with nobody picked still say "Not picked" to everyone. The converter becomes the picker at the time of the conversion, with the same pick log row a pick writes.
-- Only converted rows with no picker are touched, and one statement writes both: running it again changes nothing.

WITH picked AS (
  UPDATE job_applications
  SET "pickedById" = "convertedById", "pickedAt" = "convertedAt"
  WHERE "pickedById" IS NULL
    AND "convertedById" IS NOT NULL
    AND "convertedAt" IS NOT NULL
  RETURNING id, "pickedById", "pickedAt"
)
INSERT INTO job_application_picks (id, "applicationId", "pickedById", "createdAt")
SELECT gen_random_uuid()::text, id, "pickedById", "pickedAt" FROM picked;
