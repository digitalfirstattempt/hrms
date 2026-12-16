-- One-off data fix (payout audit, 2026-12-13): lift the drop holds that nothing can ever lift.
-- Before the fix, every move from Joined to Dropped held the unpaid vendor payout and the open recruiter incentive "until a
-- replacement joins", even when the drop fell after the replacement period, where no replacement case can open. The code
-- now holds only inside the period; this releases the rows held before that. Same tests as the app:
--   payout: `holdDuePayout` (drop day after `replacementEndsOn`, or no period) and no replacement case on the joining;
--   incentive: `DROPPED_OUTSIDE_PERIOD_JOINING` (live submission at Dropped, a drop day, no replacement case at all).
-- Each released row gets one RELEASED event, as `releaseDropHold` / `releaseIncentiveHold` write. A payout event needs a
-- person: the one who held it, else the agency's first active Owner. Rows whose candidate is not at Dropped, or that have
-- any replacement case, are left alone. Running it again changes nothing.

WITH stuck AS (
  SELECT p.id,
    COALESCE(p."heldById", (
      SELECT u.id FROM users u
      WHERE u."agencyId" = v."agencyId" AND u.role = 'BOSS' AND u."archivedAt" IS NULL
      ORDER BY u."createdAt", u.id
      LIMIT 1
    )) AS "byId"
  FROM vendor_payouts p
  JOIN vendors v ON v.id = p."vendorId"
  JOIN joinings j ON j.id = p."joiningId"
  JOIN submissions s ON s.id = j."submissionId"
  JOIN candidates c ON c.id = s."candidateId"
  JOIN requirements r ON r.id = s."requirementId"
  WHERE p.status = 'DUE'
    AND p."heldAt" IS NOT NULL
    AND p."holdReason" = 'The candidate was dropped. The payout is held until a replacement joins.'
    AND s.stage = 'DROPPED'
    AND s."archivedAt" IS NULL AND c."archivedAt" IS NULL AND r."archivedAt" IS NULL
    AND j."droppedOn" IS NOT NULL
    AND (p."replacementEndsOn" IS NULL OR j."droppedOn" > p."replacementEndsOn")
    AND NOT EXISTS (SELECT 1 FROM replacement_cases rc WHERE rc."originalJoiningId" = j.id)
),
released AS (
  UPDATE vendor_payouts p
  SET "heldAt" = NULL, "heldById" = NULL, "holdReason" = NULL, "updatedAt" = CURRENT_TIMESTAMP
  FROM stuck
  WHERE p.id = stuck.id AND stuck."byId" IS NOT NULL
  RETURNING p.id, stuck."byId"
)
INSERT INTO vendor_payout_events (id, "payoutId", kind, "fromStatus", "toStatus", note, "byId", "updatedAt")
SELECT gen_random_uuid()::text, released.id, 'RELEASED', 'DUE', 'DUE',
  'The candidate was dropped after the replacement period, so no replacement is owed and the hold is lifted.',
  released."byId", CURRENT_TIMESTAMP
FROM released;

WITH released AS (
  UPDATE incentives i
  SET "heldAt" = NULL, "holdReason" = NULL, "updatedAt" = CURRENT_TIMESTAMP
  FROM joinings j
  JOIN submissions s ON s.id = j."submissionId"
  JOIN candidates c ON c.id = s."candidateId"
  JOIN requirements r ON r.id = s."requirementId"
  WHERE i."joiningId" = j.id
    AND i.status = 'PENDING'
    AND i."heldAt" IS NOT NULL
    AND i."holdReason" = 'The candidate was dropped. The incentive is held until a replacement joins.'
    AND s.stage = 'DROPPED'
    AND s."archivedAt" IS NULL AND c."archivedAt" IS NULL AND r."archivedAt" IS NULL
    AND j."droppedOn" IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM replacement_cases rc WHERE rc."originalJoiningId" = j.id)
  RETURNING i.id
)
INSERT INTO incentive_events (id, "incentiveId", kind, "fromStatus", "toStatus", note, "updatedAt")
SELECT gen_random_uuid()::text, released.id, 'RELEASED', 'PENDING', 'PENDING',
  'The candidate was dropped after the replacement period, so no replacement is owed and the hold is lifted.',
  CURRENT_TIMESTAMP
FROM released;
