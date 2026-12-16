-- One-off data fix (payout audit, 2026-12-13): a drop hold now follows the replacement case. A vendor payout is held
-- only while its dropped joining has a replacement case that can lift the hold (`onDropAfterJoining`, `holdDroppedPayout`).
-- Before that, a drop inside the payout's stored period but with no case (the job had no approved replacement days, so
-- no case could open) was held with nothing able to lift it. 20270113010000 released the drops after the period; this
-- releases the rest that have no case at all. Same RELEASED event as the app. A payout whose joining has any replacement
-- case, or whose candidate is not at Dropped, is left alone. Running it again changes nothing.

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
  'No replacement case can lift this drop hold, so no replacement is owed and the hold is lifted.',
  released."byId", CURRENT_TIMESTAMP
FROM released;
