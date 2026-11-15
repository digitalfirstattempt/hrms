-- T-1727: a dropped submission no longer blocks the same candidate and job for good; the API keeps it blocked for 30 days.
DROP INDEX "submissions_candidateId_requirementId_key";
CREATE UNIQUE INDEX "submissions_candidateId_requirementId_key" ON "submissions"("candidateId", "requirementId") WHERE ("stage" <> 'DROPPED');
CREATE INDEX "submissions_candidateId_requirementId_idx" ON "submissions"("candidateId", "requirementId");
