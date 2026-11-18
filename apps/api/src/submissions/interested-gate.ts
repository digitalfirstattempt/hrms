import {
  notInterestedMessage,
  PIPELINE_GATE_OUTCOME,
  type ContactOutcome,
} from '@fa/shared';
import { ConflictException } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';

/** The candidate's newest contact outcome (newest first, id breaks a tie), or null when none is logged. */
export async function lastContactOutcome(
  db: Pick<Prisma.TransactionClient, 'candidateContact'>,
  candidateId: string,
): Promise<ContactOutcome | null> {
  const last = await db.candidateContact.findFirst({
    where: { candidateId },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { outcome: true },
  });
  return last?.outcome ?? null;
}

/**
 * Staff add a candidate to a job only after an Interested contact (T-2057, FLOW-029, D-2241): 409 with a sentence
 * naming the last outcome otherwise. The caller checks the candidate is in its write scope first.
 */
export async function assertInterestedContact(
  db: Pick<Prisma.TransactionClient, 'candidateContact'>,
  candidateId: string,
): Promise<void> {
  const last = await lastContactOutcome(db, candidateId);
  if (last !== PIPELINE_GATE_OUTCOME) {
    throw new ConflictException(notInterestedMessage(last));
  }
}
