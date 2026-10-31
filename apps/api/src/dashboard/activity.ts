import type { ActivityKind, Stage } from '@fa/shared';
import type { ActivityEvent } from './dto/activity.response.js';

/** What every source query reads about one row: its id, time, who, and the candidate it is about. */
export interface ActivityRow {
  id: string;
  createdAt: Date;
  actor: { name: string };
  candidate: { id: string; name: string };
  requirementTitle: string | null;
  fromStage?: Stage | null;
  toStage?: Stage | null;
}

/** A source row as an event. The stage fields stay null for a kind that has none. */
export function toEvent(kind: ActivityKind, row: ActivityRow): ActivityEvent {
  return {
    id: `${kind}:${row.id}`,
    kind,
    at: row.createdAt.toISOString(),
    actorName: row.actor.name,
    candidateId: row.candidate.id,
    candidateName: row.candidate.name,
    requirementTitle: row.requirementTitle,
    fromStage: row.fromStage ?? null,
    toStage: row.toStage ?? null,
  };
}

/**
 * The newest `size` events of all the sources merged: newest first, ties by id so the order never changes between
 * two reads. Each source is already cut to its own newest `size`, so no event that belongs in the top `size` is lost.
 */
export function newestEvents(
  sources: readonly (readonly ActivityEvent[])[],
  size: number,
): ActivityEvent[] {
  return sources
    .flat()
    .sort((a, b) => b.at.localeCompare(a.at) || b.id.localeCompare(a.id))
    .slice(0, size);
}
