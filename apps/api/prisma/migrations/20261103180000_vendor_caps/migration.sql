-- AlterTable
ALTER TABLE "vendors" ADD COLUMN     "maxActiveJobs" INTEGER,
ADD COLUMN     "maxOpenPerJob" INTEGER;

-- Submission caps are whole numbers 1 to 1000, null = no limit (T-880, D-246); the API checks the same bound.
ALTER TABLE "vendors" ADD CONSTRAINT "vendors_max_active_jobs_range" CHECK ("maxActiveJobs" IS NULL OR ("maxActiveJobs" BETWEEN 1 AND 1000));
ALTER TABLE "vendors" ADD CONSTRAINT "vendors_max_open_per_job_range" CHECK ("maxOpenPerJob" IS NULL OR ("maxOpenPerJob" BETWEEN 1 AND 1000));
