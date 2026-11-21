-- A recruiter's job term pays on its own when no global rule covers the person (T-2317, D-22317).
-- Such a row has no rule: one per joining and recruiter.
ALTER TABLE "incentives" ALTER COLUMN "ruleId" DROP NOT NULL;

-- A row without a rule is a term row: it needs a joining (so it is never a slab row, which has none).
ALTER TABLE "incentives" ADD CONSTRAINT "incentives_rule_or_joining_check" CHECK ("ruleId" IS NOT NULL OR "joiningId" IS NOT NULL);

-- CreateIndex
CREATE UNIQUE INDEX "incentives_joiningId_recipientId_key" ON "incentives"("joiningId", "recipientId") WHERE ("ruleId" IS NULL AND "joiningId" IS NOT NULL AND "status" <> 'LAPSED');
