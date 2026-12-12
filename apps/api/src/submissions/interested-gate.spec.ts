import { ConflictException } from '@nestjs/common';
import { notInterestedMessage } from '@fa/shared';
import { describe, expect, it, vi } from 'vitest';
import {
  assertInterestedContact,
  lastContactOutcome,
} from './interested-gate.js';

const CAND = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
function dbWith(found: unknown) {
  const findFirst = vi.fn().mockResolvedValue(found);
  return { db: { candidateContact: { findFirst } } as never, findFirst };
}

describe('lastContactOutcome', () => {
  it('reads the newest contact, id breaking a tie', async () => {
    const { db, findFirst } = dbWith({ outcome: 'CONTACTED' });
    expect(await lastContactOutcome(db, CAND)).toBe('CONTACTED');
    expect(findFirst).toHaveBeenCalledWith({
      where: { candidateId: CAND },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { outcome: true },
    });
  });

  it('is null when no contact is logged', async () => {
    const { db } = dbWith(null);
    expect(await lastContactOutcome(db, CAND)).toBeNull();
  });
});

describe('assertInterestedContact', () => {
  it('passes when the last outcome is Interested', async () => {
    const { db } = dbWith({ outcome: 'INTERESTED' });
    await expect(assertInterestedContact(db, CAND)).resolves.toBeUndefined();
  });

  it('refuses with 409 naming the last outcome', async () => {
    const { db } = dbWith({ outcome: 'NOT_INTERESTED' });
    const err = await assertInterestedContact(db, CAND).catch((e) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect(err.message).toBe(notInterestedMessage('NOT_INTERESTED'));
  });

  it('refuses with 409 when no contact is logged', async () => {
    const { db } = dbWith(null);
    const err = await assertInterestedContact(db, CAND).catch((e) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect(err.message).toBe(notInterestedMessage(null));
    expect(err.message).toMatch(/No contact is logged yet\.$/);
  });
});
