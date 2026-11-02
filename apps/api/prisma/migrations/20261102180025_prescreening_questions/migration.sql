-- CreateEnum
CREATE TYPE "PrescreenQuestionType" AS ENUM ('YES_NO', 'NUMBER', 'TEXT');

-- CreateTable
CREATE TABLE "prescreen_questions" (
    "id" TEXT NOT NULL,
    "requirementId" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "type" "PrescreenQuestionType" NOT NULL,
    "mandatory" BOOLEAN NOT NULL DEFAULT false,
    "knockout" BOOLEAN NOT NULL DEFAULT false,
    "expectedYes" BOOLEAN,
    "minNumber" INTEGER,
    "score" INTEGER NOT NULL DEFAULT 0,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "prescreen_questions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "prescreen_answers" (
    "id" TEXT NOT NULL,
    "submissionId" TEXT NOT NULL,
    "questionId" TEXT NOT NULL,
    "questionText" TEXT NOT NULL,
    "answer" TEXT NOT NULL,
    "met" BOOLEAN,
    "maxScore" INTEGER NOT NULL,
    "scoreAwarded" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "prescreen_answers_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "prescreen_questions_requirementId_archivedAt_idx" ON "prescreen_questions"("requirementId", "archivedAt");

-- CreateIndex
CREATE INDEX "prescreen_answers_questionId_idx" ON "prescreen_answers"("questionId");

-- CreateIndex
CREATE UNIQUE INDEX "prescreen_answers_submissionId_questionId_key" ON "prescreen_answers"("submissionId", "questionId");

-- AddForeignKey
ALTER TABLE "prescreen_questions" ADD CONSTRAINT "prescreen_questions_requirementId_fkey" FOREIGN KEY ("requirementId") REFERENCES "requirements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prescreen_answers" ADD CONSTRAINT "prescreen_answers_submissionId_fkey" FOREIGN KEY ("submissionId") REFERENCES "submissions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prescreen_answers" ADD CONSTRAINT "prescreen_answers_questionId_fkey" FOREIGN KEY ("questionId") REFERENCES "prescreen_questions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A knockout question is mandatory and has a criterion; the criterion matches the type; the score is 0 to 100.
ALTER TABLE "prescreen_questions" ADD CONSTRAINT "prescreen_questions_score_check" CHECK ("score" BETWEEN 0 AND 100);
ALTER TABLE "prescreen_questions" ADD CONSTRAINT "prescreen_questions_criterion_check" CHECK (
  ("type" = 'YES_NO' AND "minNumber" IS NULL)
  OR ("type" = 'NUMBER' AND "expectedYes" IS NULL)
  OR ("type" = 'TEXT' AND "expectedYes" IS NULL AND "minNumber" IS NULL)
);
ALTER TABLE "prescreen_questions" ADD CONSTRAINT "prescreen_questions_knockout_check" CHECK (
  NOT "knockout" OR ("mandatory" AND ("expectedYes" IS NOT NULL OR "minNumber" IS NOT NULL))
);
ALTER TABLE "prescreen_questions" ADD CONSTRAINT "prescreen_questions_score_criterion_check" CHECK (
  "score" = 0 OR "expectedYes" IS NOT NULL OR "minNumber" IS NOT NULL
);
