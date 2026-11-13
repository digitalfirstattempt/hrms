import { ConflictException, NotFoundException } from '@nestjs/common';
import { CONSENT_PURPOSES } from '@fa/shared';
import type { PrismaService } from '../prisma/prisma.service.js';
import { CONSENT_ERASED, CONSENT_UNCHANGED, ConsentService } from './consent.service.js';
import { ERASED_CANDIDATE_NAME } from '@fa/shared';
import { eraseCandidate } from './erase-candidate.js';

const AGENCY = '00000000-0000-4000-8000-0000000000aa';
const recruiter = { id: 'rec', role: 'RECRUITER' as const, reportsToId: 'tl', agencyId: AGENCY };
const NOW = new Date('2026-11-13T06:00:00Z');

const event = (over: Record<string, unknown> = {}) => ({
  id: 'e1', purpose: 'PROCESSING', status: 'GRANTED', source: 'VERBAL', note: 'on call', createdAt: NOW,
  recordedBy: { id: 'u', name: 'Deepa' }, ...over,
});

function setup() {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([{ erasedAt: null }]),
    candidateConsentEvent: { findFirst: vi.fn().mockResolvedValue(null), create: vi.fn().mockResolvedValue(event()) },
  };
  const db = {
    $transaction: vi.fn(async (arg: unknown) =>
      typeof arg === 'function' ? (arg as (t: unknown) => unknown)(tx) : Promise.all(arg as Promise<unknown>[]),
    ),
    candidate: {
      findFirst: vi.fn().mockResolvedValue({ id: 'c1' }),
      findUniqueOrThrow: vi.fn().mockResolvedValue({ vendorConsentAt: null, erasedAt: null }),
    },
    candidateConsentEvent: {
      findFirst: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([event()]),
      count: vi.fn().mockResolvedValue(1),
    },
  };
  return { service: new ConsentService(db as unknown as PrismaService), db, tx };
}

describe('summary', () => {
  it('is 404 for a candidate outside the caller scope, and never reads consent', async () => {
    const { service, db } = setup();
    db.candidate.findFirst.mockResolvedValue(null);
    await expect(service.summary(recruiter, 'c1')).rejects.toThrow('This candidate was not found.');
    expect(db.candidateConsentEvent.findFirst).not.toHaveBeenCalled();
  });

  it('reads the candidate with the read scope, not the write scope, and not limited to unarchived', async () => {
    const { service, db } = setup();
    await service.summary(recruiter, 'c1');
    expect(db.candidate.findFirst.mock.calls[0][0].where.AND[2]).toEqual({});
  });

  it('answers the newest row per purpose and nothing for a purpose never asked', async () => {
    const { service, db } = setup();
    db.candidateConsentEvent.findFirst.mockImplementation(async ({ where }: { where: { purpose: string } }) =>
      where.purpose === CONSENT_PURPOSES[0] ? event({ purpose: where.purpose }) : null,
    );
    const out = await service.summary(recruiter, 'c1');
    expect(out.purposes).toHaveLength(CONSENT_PURPOSES.length);
    expect(out.purposes[0]).toMatchObject({ status: 'GRANTED', source: 'VERBAL', since: NOW.toISOString(), note: 'on call', recordedBy: { name: 'Deepa' } });
    expect(out.purposes.slice(1).every((p) => p.status === null && p.since === null)).toBe(true);
    expect(out.erased).toBe(false);
    expect(out.vendorConsentAt).toBeNull();
  });

  it('counts the vendor consent as a granted PROCESSING until staff record something newer, and says when erased', async () => {
    const { service, db } = setup();
    db.candidate.findUniqueOrThrow.mockResolvedValue({ vendorConsentAt: NOW, erasedAt: NOW });
    const out = await service.summary(recruiter, 'c1');
    const processing = out.purposes.find((p) => p.purpose === 'PROCESSING');
    expect(processing).toEqual({ purpose: 'PROCESSING', status: 'GRANTED', source: 'VENDOR', since: NOW.toISOString(), note: null, recordedBy: null });
    expect(out.vendorConsentAt).toBe(NOW.toISOString());
    expect(out.erased).toBe(true);
    // the vendor answer applies to PROCESSING only
    expect(out.purposes.filter((p) => p.purpose !== 'PROCESSING').every((p) => p.status === null)).toBe(true);
  });
});

describe('events', () => {
  it('lists the candidate consent log newest first behind the scope check', async () => {
    const { service, db } = setup();
    const out = await service.events(recruiter, 'c1', { page: 1, pageSize: 10 } as never);
    expect(db.candidateConsentEvent.findMany.mock.calls[0][0].where).toEqual({ candidateId: 'c1' });
    expect(out.items[0].createdAt).toBe(NOW.toISOString());
    db.candidate.findFirst.mockResolvedValue(null);
    await expect(service.events(recruiter, 'c1', { page: 1, pageSize: 10 } as never)).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('record', () => {
  const dto = { purpose: 'PROCESSING', status: 'WITHDRAWN', source: 'EMAIL', note: 'asked by email' } as never;

  it('writes a new row with the caller as the recorder when the answer changed', async () => {
    const { service, tx } = setup();
    tx.candidateConsentEvent.findFirst.mockResolvedValue({ status: 'GRANTED' });
    const out = await service.record(recruiter, 'c1', dto);
    expect(tx.candidateConsentEvent.create.mock.calls[0][0].data).toEqual({
      candidateId: 'c1', purpose: 'PROCESSING', status: 'WITHDRAWN', source: 'EMAIL', note: 'asked by email', recordedById: 'rec',
    });
    expect(out.id).toBe('e1');
  });

  it('records a first answer with no note as null', async () => {
    const { service, tx } = setup();
    await service.record(recruiter, 'c1', { ...(dto as object), note: undefined } as never);
    expect(tx.candidateConsentEvent.create.mock.calls[0][0].data.note).toBeNull();
  });

  it('is 409 for a row that repeats the current answer, so the log shows real changes only', async () => {
    const { service, tx } = setup();
    tx.candidateConsentEvent.findFirst.mockResolvedValue({ status: 'WITHDRAWN' });
    await expect(service.record(recruiter, 'c1', dto)).rejects.toThrow(CONSENT_UNCHANGED);
    expect(tx.candidateConsentEvent.create).not.toHaveBeenCalled();
  });

  it('is 409 for an erased candidate and 404 when the row vanished under the lock', async () => {
    const a = setup();
    a.tx.$queryRaw.mockResolvedValue([{ erasedAt: NOW }]);
    await expect(a.service.record(recruiter, 'c1', dto)).rejects.toThrow(CONSENT_ERASED);
    await expect(a.service.record(recruiter, 'c1', dto)).rejects.toBeInstanceOf(ConflictException);
    const b = setup();
    b.tx.$queryRaw.mockResolvedValue([]);
    await expect(b.service.record(recruiter, 'c1', dto)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('is 404 outside the caller scope before any lock', async () => {
    const { service, db, tx } = setup();
    db.candidate.findFirst.mockResolvedValue(null);
    await expect(service.record(recruiter, 'c1', dto)).rejects.toBeInstanceOf(NotFoundException);
    expect(tx.$queryRaw).not.toHaveBeenCalled();
  });
});

describe('eraseCandidate', () => {
  function mk(before: Record<string, unknown>) {
    const tx = {
      candidate: { findUniqueOrThrow: vi.fn().mockResolvedValue(before), update: vi.fn() },
      candidateNote: { updateMany: vi.fn() },
      candidateContact: { updateMany: vi.fn() },
      candidateConsentEvent: { updateMany: vi.fn() },
      $executeRaw: vi.fn(),
    };
    return tx;
  }

  it('blanks every personal column, archives the record, removes free text and returns the resume key to delete', async () => {
    const tx = mk({ resumeKey: 'resume-key', archivedAt: null, erasedAt: null });
    const key = await eraseCandidate(tx as never, 'c1', 'owner');
    expect(key).toBe('resume-key');
    const data = tx.candidate.update.mock.calls[0][0].data;
    expect(data).toMatchObject({
      name: ERASED_CANDIDATE_NAME, phone: 'erased-c1', email: null, currentCompany: null, currentCtcPaise: null,
      expectedCtcPaise: null, notes: null, customFields: {}, resumeKey: null, resumeFileName: null, vendorRemark: null,
    });
    expect(data.erasedAt).toBeInstanceOf(Date);
    expect(data.archivedAt).toBeInstanceOf(Date);
    expect(tx.candidateNote.updateMany.mock.calls[0][0].data).toMatchObject({ body: '[erased]', archivedById: 'owner' });
    expect(tx.candidateContact.updateMany.mock.calls[0][0]).toMatchObject({ where: { candidateId: 'c1', note: { not: null } }, data: { note: null } });
    expect(tx.candidateConsentEvent.updateMany.mock.calls[0][0].data).toEqual({ note: null });
    expect(tx.$executeRaw).toHaveBeenCalledOnce();
  });

  it('keeps an earlier erase and archive time instead of moving them', async () => {
    const earlier = new Date('2026-01-01T00:00:00Z');
    const tx = mk({ resumeKey: null, archivedAt: earlier, erasedAt: earlier });
    expect(await eraseCandidate(tx as never, 'c1', 'owner')).toBeNull();
    const data = tx.candidate.update.mock.calls[0][0].data;
    expect(data.erasedAt).toBe(earlier);
    expect(data.archivedAt).toBe(earlier);
  });
});
