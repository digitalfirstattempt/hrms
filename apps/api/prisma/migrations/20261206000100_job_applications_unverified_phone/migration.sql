-- T-1716: a phone is not verified, so it must not block a later application for good.
DROP INDEX "job_applications_requirementId_phone_key";
CREATE INDEX "job_applications_requirementId_phone_idx" ON "job_applications"("requirementId", "phone");
