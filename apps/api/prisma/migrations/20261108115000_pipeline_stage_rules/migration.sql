-- CreateEnum
CREATE TYPE "PipelineCheck" AS ENUM ('NOTE', 'RESUME', 'EXPECTED_CTC', 'NOTICE_PERIOD', 'INTERVIEW');

-- CreateTable
CREATE TABLE "pipeline_stage_rules" (
    "stage" "Stage" NOT NULL,
    "label" TEXT,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "allowedFrom" "Stage"[],
    "requiredChecks" "PipelineCheck"[],
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pipeline_stage_rules_pkey" PRIMARY KEY ("stage")
);
