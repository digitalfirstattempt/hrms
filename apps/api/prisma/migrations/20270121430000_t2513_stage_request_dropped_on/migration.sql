-- AlterTable
ALTER TABLE "stage_change_requests" ADD COLUMN     "droppedOn" DATE;

-- A drop day goes only with a move to Dropped (T-2513, D-22513). Rows made before this keep null.
ALTER TABLE "stage_change_requests" ADD CONSTRAINT "stage_change_requests_dropped_on_check"
  CHECK ("droppedOn" IS NULL OR "toStage" = 'DROPPED');
