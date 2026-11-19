-- T-2151: the fee override trail goes with its requirement, like client_commercial_snapshots (D-268); the app archives
-- requirements and never deletes one, so only a test teardown removes rows. (The previous migration's "D-2400" comment
-- is decision D-2451 in docs/decisions.md.)

-- DropForeignKey
ALTER TABLE "requirement_commercial_changes" DROP CONSTRAINT "requirement_commercial_changes_requirementId_fkey";

-- AddForeignKey
ALTER TABLE "requirement_commercial_changes" ADD CONSTRAINT "requirement_commercial_changes_requirementId_fkey" FOREIGN KEY ("requirementId") REFERENCES "requirements"("id") ON DELETE CASCADE ON UPDATE CASCADE;
