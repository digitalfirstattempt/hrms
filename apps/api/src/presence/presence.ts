import type { PresenceStatus } from '@fa/shared';

/**
 * Where someone is right now (T-798, F-054, D-TBD). Only a person with an open check-in is at work: an open break
 * wins, else activity within `idleMinutes` is online and older (or none yet today) is idle. Everyone else is offline.
 * Pure: the caller loads the three facts and the Owner's idle threshold.
 */
export function presenceStatus(input: {
  openDay: boolean;
  onBreak: boolean;
  lastActiveAt: Date | null;
  idleMinutes: number;
  now: Date;
}): PresenceStatus {
  if (!input.openDay) return 'OFFLINE';
  if (input.onBreak) return 'ON_BREAK';
  if (input.lastActiveAt === null) return 'IDLE';
  const quietMs = input.now.getTime() - input.lastActiveAt.getTime();
  return quietMs < input.idleMinutes * 60_000 ? 'ONLINE' : 'IDLE';
}
