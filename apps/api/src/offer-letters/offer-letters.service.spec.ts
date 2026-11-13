import { BadRequestException, NotFoundException } from '@nestjs/common';
import { OFFER_LETTER_DEFAULT_BODY, OFFER_LETTER_STAGE } from '@fa/shared';
import type { PrismaService } from '../prisma/prisma.service.js';
import { NOT_SELECTED, OfferLettersService, PAST_DATE, nothingChanged } from './offer-letters.service.js';

const AGENCY = '00000000-0000-4000-8000-0000000000aa';
const recruiter = { id: 'rec', role: 'RECRUITER' as const, agencyId: AGENCY };
const accounts = { id: 'acc', role: 'ACCOUNTS' as const, agencyId: AGENCY };
const NOW = new Date('2026-11-13T06:00:00Z');

const letter = (over: Record<string, unknown> = {}) => ({
  id: 'o1', submissionId: 's1', version: 1, joiningDate: new Date('2026-12-01T00:00:00Z'), designation: 'Developer', annualCtcPaise: 60_000_000,
  candidateName: 'Deepa', clientName: 'Acme', jobTitle: 'Java', body: OFFER_LETTER_DEFAULT_BODY, createdBy: { id: 'rec', name: 'Deepa' }, createdAt: NOW, ...over,
});

function setup(stage: string = OFFER_LETTER_STAGE) {
  const tx = {
    $queryRaw: vi.fn(),
    submission: { findUniqueOrThrow: vi.fn().mockResolvedValue({ stage, candidate: { name: 'Deepa' }, requirement: { title: 'Java', client: { name: 'Acme' } } }) },
    offerLetter: { findFirst: vi.fn().mockResolvedValue(null), create: vi.fn().mockResolvedValue({ id: 'o2' }) },
  };
  const db = {
    $transaction: vi.fn(async (arg: unknown) => (typeof arg === 'function' ? (arg as (t: unknown) => unknown)(tx) : Promise.all(arg as Promise<unknown>[]))),
    submission: { findFirst: vi.fn().mockResolvedValue({ id: 's1' }) },
    offerLetter: { findMany: vi.fn().mockResolvedValue([letter()]), count: vi.fn().mockResolvedValue(1), findFirst: vi.fn().mockResolvedValue(letter()) },
  };
  return { service: new OfferLettersService(db as unknown as PrismaService), db, tx };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

const dto = (over: Record<string, unknown> = {}) => ({ submissionId: 's1', joiningDate: '2026-12-01', designation: 'Developer', annualCtcPaise: 60_000_000, ...over }) as never;

describe('list and findOne', () => {
  it('lists the versions of one candidate letter, newest first, behind the offer-letter scope and the live-submission rule', async () => {
    const { service, db } = setup();
    const out = await service.list(recruiter, { submissionId: 's1', page: 1, pageSize: 10 } as never);
    expect(db.offerLetter.findMany.mock.calls[0][0].orderBy).toEqual([{ version: 'desc' }]);
    expect(db.offerLetter.findMany.mock.calls[0][0].where.AND[2]).toEqual({ submissionId: 's1' });
    expect(out.items[0]).toMatchObject({ joiningDate: '2026-12-01', createdAt: NOW.toISOString() });
    expect(out.items[0].renderedBody).not.toContain('{{');
  });

  it('is 404 for a letter outside the scope, and Accounts never reaches one for read or write', async () => {
    const { service, db } = setup();
    db.offerLetter.findFirst.mockResolvedValue(null);
    await expect(service.findOne(recruiter, 'o9')).rejects.toThrow('This offer letter was not found.');
    db.offerLetter.findFirst.mockResolvedValue(letter());
    await service.findOne(recruiter, 'o1');
    await service.findOne(recruiter, 'o1', true);
    expect(db.offerLetter.findFirst.mock.calls[1][0].where.AND[1]).toEqual({ submission: { ownerId: 'rec' } });
    await service.findOne(accounts, 'o1');
    await service.findOne(accounts, 'o1', true);
    expect(JSON.stringify(db.offerLetter.findFirst.mock.calls[3][0].where.AND[1])).toContain('"in":[]');
    expect(JSON.stringify(db.offerLetter.findFirst.mock.calls[4][0].where.AND[1])).toContain('"in":[]');
  });
});

describe('create', () => {
  it('is 404 for a candidate outside the write scope or not live, and Accounts never reaches one', async () => {
    const { service, db } = setup();
    db.submission.findFirst.mockResolvedValue(null);
    await expect(service.create(accounts, dto())).rejects.toBeInstanceOf(NotFoundException);
    expect(JSON.stringify(db.submission.findFirst.mock.calls[0][0].where.AND[1])).toContain('"in":[]');
  });

  it('refuses a joining date in the past and accepts today', async () => {
    const { service } = setup();
    await expect(service.create(recruiter, dto({ joiningDate: '2026-11-12' }))).rejects.toThrow(PAST_DATE);
    await expect(service.create(recruiter, dto({ joiningDate: '2026-11-13' }))).resolves.toBeDefined();
  });

  it('refuses a candidate who is no longer at Selected, reading the stage again under the lock', async () => {
    const { service, tx } = setup('INTERVIEW_SCHEDULED');
    await expect(service.create(recruiter, dto())).rejects.toThrow(NOT_SELECTED);
    expect(tx.$queryRaw).toHaveBeenCalledOnce();
    expect(tx.offerLetter.create).not.toHaveBeenCalled();
  });

  it('saves version 1 with the names copied from the candidate, job and client, and the default text when none is given', async () => {
    const { service, tx } = setup();
    await service.create(recruiter, dto());
    expect(tx.offerLetter.create.mock.calls[0][0].data).toEqual({
      submissionId: 's1', version: 1, joiningDate: new Date('2026-12-01T00:00:00Z'), designation: 'Developer', annualCtcPaise: 60_000_000,
      body: OFFER_LETTER_DEFAULT_BODY, candidateName: 'Deepa', clientName: 'Acme', jobTitle: 'Java', createdById: 'rec',
    });
  });

  it('saves the next version when anything differs, and never edits an earlier one', async () => {
    const { service, tx } = setup();
    tx.offerLetter.findFirst.mockResolvedValue({ version: 3, joiningDate: new Date('2026-12-01T00:00:00Z'), designation: 'Developer', annualCtcPaise: 60_000_000, body: OFFER_LETTER_DEFAULT_BODY });
    await service.create(recruiter, dto({ annualCtcPaise: 70_000_000 }));
    expect(tx.offerLetter.create.mock.calls[0][0].data.version).toBe(4);
    await service.create(recruiter, dto({ body: 'Different text' }));
    await service.create(recruiter, dto({ designation: 'Lead' }));
    await service.create(recruiter, dto({ joiningDate: '2026-12-02' }));
    expect(tx.offerLetter.create).toHaveBeenCalledTimes(4);
  });

  it('refuses a save equal to the latest version and names that version', async () => {
    const { service, tx } = setup();
    tx.offerLetter.findFirst.mockResolvedValue({ version: 3, joiningDate: new Date('2026-12-01T00:00:00Z'), designation: 'Developer', annualCtcPaise: 60_000_000, body: OFFER_LETTER_DEFAULT_BODY });
    await expect(service.create(recruiter, dto())).rejects.toThrow(nothingChanged(3));
    await expect(service.create(recruiter, dto())).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.offerLetter.create).not.toHaveBeenCalled();
  });
});
