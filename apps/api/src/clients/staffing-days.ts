import { addDays, daysBetween } from '../common/date-only.js';

/** One deployment as the quote reads it (T-997, D-1102). Dates are `YYYY-MM-DD`; `changes` are its status log. */
export interface DeploymentDaysInput {
  userId: string;
  clientId: string;
  startsOn: string;
  endsOn: string | null;
  /** Today's status, used only when the deployment has no logged change. */
  status: string;
  /** The India day the row last changed; with no log, the status holds only from then on. */
  updatedOn: string;
  /** Status moves, oldest first; `on` is the India day the move was made. */
  changes: { on: string; toStatus: string }[];
}

/**
 * The status a deployment had on `day`: the latest move made on or before it, else the first status it
 * ever had. A deployment with no log (rows from before the log) is read from today's status only from
 * the day it last changed; before that it counts as ACTIVE, never as today's hold (D-1102).
 */
export function statusOn(d: DeploymentDaysInput, day: string): string {
  if (d.changes.length === 0) return day >= d.updatedOn ? d.status : 'ACTIVE';
  let status = d.changes[0]?.toStatus ?? d.status;
  for (const c of d.changes) {
    if (c.on <= day) status = c.toStatus;
    else break;
  }
  return status;
}

/** The days of `first..last` the deployment ran and was not on hold. */
export function workingDays(
  d: DeploymentDaysInput,
  first: string,
  last: string,
): number {
  const from = d.startsOn > first ? d.startsOn : first;
  const to = d.endsOn !== null && d.endsOn < last ? d.endsOn : last;
  if (to < from) return 0;
  let n = 0;
  let day = from;
  for (let i = daysBetween(from, to); i >= 0; i--) {
    if (statusOn(d, day) !== 'ON_HOLD') n++;
    day = addDays(day, 1);
  }
  return n;
}

export interface PersonShare {
  userId: string;
  /** Days this person worked at the client in the month. */
  days: number;
  /** Days they worked at every client: `days` over `totalDays` is the part of their payslip this client carries. */
  totalDays: number;
}

/**
 * Splits each person who worked at `clientId` in the month by days. The split is the days at this
 * client over the days at all clients, so a person moved between clients adds up to one payslip
 * across the quotes. A person on hold for the whole month has no days and is left out.
 */
export function personShares(
  deployments: DeploymentDaysInput[],
  clientId: string,
  first: string,
  last: string,
): PersonShare[] {
  const mine = new Map<string, number>();
  const all = new Map<string, number>();
  for (const d of deployments) {
    const n = workingDays(d, first, last);
    all.set(d.userId, (all.get(d.userId) ?? 0) + n);
    if (d.clientId === clientId) {
      mine.set(d.userId, (mine.get(d.userId) ?? 0) + n);
    }
  }
  const out: PersonShare[] = [];
  for (const [userId, days] of mine) {
    const total = all.get(userId) ?? 0;
    if (days > 0 && total > 0) out.push({ userId, days, totalDays: total });
  }
  return out;
}
