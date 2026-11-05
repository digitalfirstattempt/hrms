import {
  AUTOMATION_ACTION_TYPES,
  isAutomationEvent,
  type AutomationActionType,
} from '@fa/shared';
import type { Prisma } from '../generated/prisma/client.js';
import type {
  AutomationRunResponse,
  AutomationRunResult,
} from './dto/automation.response.js';

export const RUN_SELECT = {
  id: true,
  ruleId: true,
  event: true,
  subjectId: true,
  status: true,
  results: true,
  createdAt: true,
  rule: { select: { name: true } },
} as const;
type RunRow = Prisma.AutomationRunGetPayload<{ select: typeof RUN_SELECT }>;

/** Reads a stored `results` column back: one `{ type, ok, message }` per action. */
export function parseResults(value: unknown): AutomationRunResult[] {
  if (!Array.isArray(value)) return [];
  const found: AutomationRunResult[] = [];
  for (const item of value) {
    if (typeof item !== 'object' || item === null) continue;
    const { type, ok, message } = item as Record<string, unknown>;
    const known = AUTOMATION_ACTION_TYPES.find((t) => t === type);
    if (known && typeof ok === 'boolean' && typeof message === 'string') {
      found.push({ type: known as AutomationActionType, ok, message });
    }
  }
  return found;
}

export function toRunResponse(row: RunRow): AutomationRunResponse {
  return {
    id: row.id,
    ruleId: row.ruleId,
    ruleName: row.rule.name,
    // Only events from the list are ever written (the runner checks); anything else would be an old row of a removed event.
    event: (isAutomationEvent(row.event)
      ? row.event
      : 'candidate.created') as AutomationRunResponse['event'],
    subjectId: row.subjectId,
    status: row.status,
    results: parseResults(row.results),
    createdAt: row.createdAt.toISOString(),
  };
}
