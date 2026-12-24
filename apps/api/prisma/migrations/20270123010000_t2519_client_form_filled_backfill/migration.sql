-- One-off data fix (T-2519, D-22519): booking an interview at a client that asks nothing now counts as filling the client
-- form (`scheduleRound` sets "clientFormFilledAt"). Candidates booked before this show "Not filled" on the client tracker
-- and nobody could fill a form with no questions. Their first round's creation is the time the form counts as filled.
-- Only rows with no time and no answers, at a client with no live question, are touched: running it again changes nothing.

UPDATE submissions s
SET "clientFormFilledAt" = booked.at
FROM (
  SELECT "submissionId", MIN("createdAt") AS at FROM interviews GROUP BY "submissionId"
) booked, requirements r
WHERE booked."submissionId" = s.id
  AND r.id = s."requirementId"
  AND s."clientFormFilledAt" IS NULL
  AND s."clientFieldAnswers" IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM client_custom_fields f WHERE f."clientId" = r."clientId" AND f."archivedAt" IS NULL
  );
