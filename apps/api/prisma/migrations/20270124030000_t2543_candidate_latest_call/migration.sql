-- The latest of the four call statuses in each candidate's contact log (T-2543, D-22543), so Partner applications with no
-- job filters by it in the database. The subquery runs per candidate read, on "candidate_contacts_candidateId_createdAt_idx".
CREATE VIEW "candidate_latest_calls" AS
SELECT c."id" AS "candidateId",
  (
    SELECT k."outcome" FROM "candidate_contacts" k
    WHERE k."candidateId" = c."id" AND k."outcome" IN ('NOT_CONNECTED', 'CONTACTED', 'INTERESTED', 'NOT_INTERESTED')
    ORDER BY k."createdAt" DESC, k."id" DESC
    LIMIT 1
  ) AS "outcome"
FROM "candidates" c;
