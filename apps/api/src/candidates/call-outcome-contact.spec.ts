import { APPLICATION_CALL_STATUSES, CONTACT_OUTCOMES } from '@fa/shared';
import {
  NOT_CONNECTED_WITHOUT_NOTE,
  recordCallOutcome,
} from './call-outcome-contact.js';
import { ACTIVE_DO_NOT_CONTACT } from './contact-rule.js';

const CANDIDATE = '8d9e0f1a-2b3c-4d5e-8f6a-7b8c9d0e1f2a';
const AGENCY = '00000000-0000-4000-8000-000000000001';
const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';

/**
 * A transaction client whose candidate is live in the agency (`locked`) with this newest contact outcome, and with or
 * without a do-not-contact in force (`doNotContact`, T-2510a).
 */
function txMock(
  lastOutcome: string | null = null,
  locked = true,
  doNotContact = false,
) {
  return {
    $queryRaw: vi.fn().mockResolvedValue(locked ? [{ id: CANDIDATE }] : []),
    candidateContact: {
      findFirst: vi.fn(({ where }: { where: { outcome?: string } }) => {
        if (where.outcome) {
          return Promise.resolve(doNotContact ? { id: 'dnc' } : null);
        }
        return Promise.resolve(lastOutcome ? { outcome: lastOutcome } : null);
      }),
      create: vi.fn().mockResolvedValue({}),
    },
  };
}

const call = (over: object = {}) => ({
  candidateId: CANDIDATE,
  agencyId: AGENCY,
  status: 'INTERESTED' as const,
  contactedById: ME,
  note: 'Wants Pune',
  ...over,
});

describe('recordCallOutcome (T-2494, D-22494)', () => {
  it('every call status is a contact outcome, written as it is', () => {
    for (const status of APPLICATION_CALL_STATUSES) {
      expect(CONTACT_OUTCOMES).toContain(status);
    }
  });

  it('locks the live candidate in the caller’s agency, then writes one CALL contact with the outcome and note', async () => {
    const tx = txMock();
    await expect(recordCallOutcome(tx as never, call())).resolves.toBe(true);
    const [sql, ...params] = tx.$queryRaw.mock.calls[0] as [
      TemplateStringsArray,
      ...unknown[],
    ];
    const text = sql.join('?');
    expect(text).toContain('FROM "candidates"');
    expect(text).toContain('"agencyId" = ?');
    expect(text).toContain('"archivedAt" IS NULL');
    expect(text).toContain('FOR UPDATE');
    expect(params).toEqual([CANDIDATE, AGENCY]);
    expect(tx.candidateContact.findFirst).toHaveBeenCalledWith({
      where: { candidateId: CANDIDATE },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { outcome: true },
    });
    expect(tx.candidateContact.create).toHaveBeenCalledTimes(1);
    expect(tx.candidateContact.create).toHaveBeenCalledWith({
      data: {
        candidateId: CANDIDATE,
        contactedById: ME,
        channel: 'CALL',
        outcome: 'INTERESTED',
        note: 'Wants Pune',
      },
    });
  });

  it.each(APPLICATION_CALL_STATUSES)(
    'writes %s for a candidate never contacted, a missing note as null or, for Not connected, the reason the log needs',
    async (status) => {
      const tx = txMock();
      await recordCallOutcome(tx as never, call({ status, note: null }));
      expect(tx.candidateContact.create.mock.calls[0]?.[0].data).toMatchObject({
        outcome: status,
        note: status === 'NOT_CONNECTED' ? NOT_CONNECTED_WITHOUT_NOTE : null,
        channel: 'CALL',
      });
    },
  );

  it('dates an earlier call at its own time (T-2510), and leaves the time out for one made now', async () => {
    const tx = txMock();
    const at = new Date('2026-12-01T05:00:00Z');
    await recordCallOutcome(tx as never, call({ at }));
    expect(tx.candidateContact.create.mock.calls[0]?.[0].data.createdAt).toBe(
      at,
    );
    await recordCallOutcome(tx as never, call());
    expect(
      tx.candidateContact.create.mock.calls[1]?.[0].data,
    ).not.toHaveProperty('createdAt');
  });

  it('keeps the note of a Not connected call that has one', async () => {
    const tx = txMock();
    await recordCallOutcome(
      tx as never,
      call({ status: 'NOT_CONNECTED', note: 'Switched off' }),
    );
    expect(tx.candidateContact.create.mock.calls[0]?.[0].data.note).toBe(
      'Switched off',
    );
  });

  it.each(APPLICATION_CALL_STATUSES)(
    'writes nothing when the newest outcome is already %s',
    async (status) => {
      const tx = txMock(status);
      await expect(
        recordCallOutcome(tx as never, call({ status })),
      ).resolves.toBe(false);
      expect(tx.candidateContact.create).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['NOT_INTERESTED', 'INTERESTED'],
    ['INTERESTED', 'NOT_CONNECTED'],
    // A manual re-engagement outcome the call statuses never set.
    ['CALL_BACK_LATER', 'CONTACTED'],
    // The Owner reversed the do not contact: the row stays, but it is no longer in force (T-2510a).
    ['DO_NOT_CONTACT', 'INTERESTED'],
  ] as const)(
    'writes when the newest outcome %s differs from %s',
    async (last, status) => {
      const tx = txMock(last);
      await expect(
        recordCallOutcome(tx as never, call({ status })),
      ).resolves.toBe(true);
      expect(tx.candidateContact.create.mock.calls[0]?.[0].data.outcome).toBe(
        status,
      );
    },
  );

  it('writes nothing for an archived candidate or one of another agency (the lock finds no row)', async () => {
    const tx = txMock(null, false);
    await expect(recordCallOutcome(tx as never, call())).resolves.toBe(false);
    expect(tx.candidateContact.findFirst).not.toHaveBeenCalled();
    expect(tx.candidateContact.create).not.toHaveBeenCalled();
  });

  it.each(APPLICATION_CALL_STATUSES)(
    'writes no %s contact on a candidate marked do not contact, and checks it as blockReason does (T-2510a, D-22516)',
    async (status) => {
      const tx = txMock('DO_NOT_CONTACT', true, true);
      await expect(
        recordCallOutcome(tx as never, call({ status })),
      ).resolves.toBe(false);
      expect(tx.candidateContact.findFirst).toHaveBeenCalledWith({
        where: { candidateId: CANDIDATE, ...ACTIVE_DO_NOT_CONTACT },
        select: { id: true },
      });
      expect(tx.candidateContact.create).not.toHaveBeenCalled();
    },
  );

  it('holds a do not contact that is no longer the newest contact (T-2510a)', async () => {
    const tx = txMock('NOT_CONNECTED', true, true);
    await expect(recordCallOutcome(tx as never, call())).resolves.toBe(false);
    expect(tx.candidateContact.create).not.toHaveBeenCalled();
  });

  it('skips the other re-engagement rules: it reads no submission, vendor or cool-down, so a partner candidate in a live pipeline still gets the row', async () => {
    const tx = txMock('NOT_CONNECTED');
    // Only the lock, the newest contact, the do-not-contact and the create are touched; `blockReason` would read submissions too.
    await expect(
      recordCallOutcome(tx as never, call({ status: 'INTERESTED' })),
    ).resolves.toBe(true);
    expect(Object.keys(tx)).toEqual(['$queryRaw', 'candidateContact']);
    expect(tx.candidateContact.findFirst).toHaveBeenCalledTimes(2);
    expect(tx.candidateContact.create).toHaveBeenCalledTimes(1);
  });
});
