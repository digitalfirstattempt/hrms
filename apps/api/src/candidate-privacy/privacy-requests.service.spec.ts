import { BadRequestException, Logger, NotFoundException } from '@nestjs/common';
import { PRIVACY_REQUEST_DUE_DAYS } from '@fa/shared';
import type { AppSettingsService } from '../app-settings/app-settings.service.js';
import type { FileStorageService } from '../common/file-storage.service.js';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';

const hidden = vi.hoisted(() => vi.fn());
vi.mock('../candidates/candidate-fields.service.js', () => ({ hiddenFieldIds: hidden }));
const erase = vi.hoisted(() => vi.fn());
vi.mock('./erase-candidate.js', () => ({ eraseCandidate: erase }));

import {
  EXPORT_NOT_ACCESS,
  NO_REQUEST,
  PrivacyRequestsService,
  REJECT_NEEDS_REASON,
  REQUEST_ALREADY_OPEN,
  REQUEST_ERASED,
  REQUEST_NOT_OPEN,
} from './privacy-requests.service.js';

const AGENCY = '00000000-0000-4000-8000-0000000000aa';
const owner = { id: 'owner', role: 'BOSS' as const, reportsToId: null, agencyId: AGENCY };
const NOW = new Date('2026-11-13T06:00:00Z');
const PAGE = { page: 2, pageSize: 10 } as never;

const reqRow = (over: Record<string, unknown> = {}) => ({
  id: 'r1', kind: 'ACCESS', status: 'OPEN', note: null, dueAt: new Date(Date.now() + 86_400_000), createdAt: NOW, resolvedAt: null, resolutionNote: null,
  requestedBy: { id: 'u', name: 'Deepa' }, resolvedBy: null, candidate: { id: 'c1', code: 7, name: 'Deepa', erasedAt: null }, ...over,
});

function setup() {
  const tx = {
    candidatePrivacyRequest: { findFirst: vi.fn().mockResolvedValue({ kind: 'ERASURE', candidateId: 'c1' }), updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
  };
  const db = {
    $transaction: vi.fn(async (arg: unknown) =>
      typeof arg === 'function' ? (arg as (t: unknown) => unknown)(tx) : Promise.all(arg as Promise<unknown>[]),
    ),
    candidate: { findFirst: vi.fn().mockResolvedValue({ id: 'c1' }), findUniqueOrThrow: vi.fn().mockResolvedValue({ erasedAt: null }), findMany: vi.fn().mockResolvedValue([]), count: vi.fn().mockResolvedValue(0) },
    candidatePrivacyRequest: {
      findMany: vi.fn().mockResolvedValue([reqRow()]), count: vi.fn().mockResolvedValue(1), create: vi.fn().mockResolvedValue(reqRow()),
      findFirst: vi.fn().mockResolvedValue({ kind: 'ACCESS', candidateId: 'c1' }), findFirstOrThrow: vi.fn().mockResolvedValue(reqRow({ status: 'COMPLETED' })),
    },
    candidateField: { findMany: vi.fn().mockResolvedValue([]) },
  };
  const settings = { get: vi.fn().mockResolvedValue(730) };
  const files = { remove: vi.fn().mockResolvedValue(undefined) };
  const service = new PrivacyRequestsService(db as unknown as PrismaService, settings as unknown as AppSettingsService, files as unknown as FileStorageService);
  return { service, db, tx, settings, files };
}

beforeEach(() => {
  vi.clearAllMocks();
  hidden.mockResolvedValue(new Set<string>());
  vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
});

describe('listing', () => {
  it('lists one candidate requests newest first behind the candidate scope', async () => {
    const { service, db } = setup();
    const out = await service.listForCandidate(owner, 'c1', PAGE);
    expect(db.candidatePrivacyRequest.findMany.mock.calls[0][0].where).toEqual({ candidateId: 'c1' });
    expect(db.candidatePrivacyRequest.findMany.mock.calls[0][0].orderBy[0]).toEqual({ createdAt: 'desc' });
    expect(out.items[0]).toMatchObject({ candidate: { code: 'CAND-0007', erased: false }, overdue: false });
    db.candidate.findFirst.mockResolvedValue(null);
    await expect(service.listForCandidate(owner, 'c1', PAGE)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('lists the queue of the caller agency only, what is due first, filtered by status, and marks an open late request overdue', async () => {
    const { service, db } = setup();
    db.candidatePrivacyRequest.findMany.mockResolvedValue([
      reqRow({ dueAt: new Date('2026-01-01T00:00:00Z') }),
      reqRow({ id: 'r2', status: 'COMPLETED', dueAt: new Date('2026-01-01T00:00:00Z'), resolvedAt: NOW, candidate: { id: 'c2', code: 8, name: 'x', erasedAt: NOW } }),
    ]);
    const out = await service.listAll(owner, { ...(PAGE as object), status: 'OPEN' } as never);
    const arg = db.candidatePrivacyRequest.findMany.mock.calls[0][0];
    expect(arg.where).toEqual({ candidate: { agencyId: AGENCY }, status: 'OPEN' });
    expect(arg.orderBy[0]).toEqual({ status: 'asc' });
    expect(out.items.map((i) => i.overdue)).toEqual([true, false]);
    expect(out.items[1].candidate.erased).toBe(true);
    await service.listAll(owner, PAGE);
    expect(db.candidatePrivacyRequest.findMany.mock.calls[1][0].where).toEqual({ candidate: { agencyId: AGENCY } });
  });
});

describe('create', () => {
  it('is 404 outside scope and 409 for an erased candidate', async () => {
    const a = setup();
    a.db.candidate.findFirst.mockResolvedValue(null);
    await expect(a.service.create(owner, 'c1', { kind: 'ACCESS' } as never)).rejects.toBeInstanceOf(NotFoundException);
    const b = setup();
    b.db.candidate.findUniqueOrThrow.mockResolvedValue({ erasedAt: NOW });
    await expect(b.service.create(owner, 'c1', { kind: 'ACCESS' } as never)).rejects.toThrow(REQUEST_ERASED);
    expect(b.db.candidatePrivacyRequest.create).not.toHaveBeenCalled();
  });

  it('logs the request with the caller, the note and a due date a legal period away', async () => {
    const { service, db } = setup();
    const before = Date.now();
    await service.create(owner, 'c1', { kind: 'ERASURE', note: 'asked by phone' } as never);
    const data = db.candidatePrivacyRequest.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ candidateId: 'c1', kind: 'ERASURE', note: 'asked by phone', requestedById: 'owner' });
    const days = (data.dueAt.getTime() - before) / 86_400_000;
    expect(Math.round(days)).toBe(PRIVACY_REQUEST_DUE_DAYS);
    await service.create(owner, 'c1', { kind: 'ERASURE' } as never);
    expect(db.candidatePrivacyRequest.create.mock.calls[1][0].data.note).toBeNull();
  });

  it('answers a second open request of the same kind with 409 and rethrows other errors', async () => {
    const a = setup();
    a.db.candidatePrivacyRequest.create.mockRejectedValue(new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 't' }));
    await expect(a.service.create(owner, 'c1', { kind: 'ACCESS' } as never)).rejects.toThrow(REQUEST_ALREADY_OPEN);
    const b = setup();
    b.db.candidatePrivacyRequest.create.mockRejectedValue(new Error('db'));
    await expect(b.service.create(owner, 'c1', { kind: 'ACCESS' } as never)).rejects.toThrow('db');
  });
});

describe('exportData', () => {
  const candidate = (over: Record<string, unknown> = {}) => ({
    code: 7, name: 'Deepa', phone: '9876543210', email: null, currentCompany: null, experienceMonths: 12, currentCtcPaise: null, expectedCtcPaise: null,
    noticePeriodDays: null, currentLocation: null, education: null, notes: null, customFields: { f1: true, f2: 'Pune', f3: 'secret' }, agencyId: AGENCY,
    resumeFileName: 'cv.pdf', createdAt: NOW, erasedAt: null,
    consentEvents: [{ purpose: 'PROCESSING', status: 'GRANTED', source: 'VERBAL', createdAt: NOW }],
    noteLog: [{ body: 'called', createdAt: NOW }],
    contacts: [{ channel: 'CALL', outcome: 'REACHED', note: 'ok', createdAt: NOW }],
    ...over,
  });

  it('is 404 for a request of another agency (the lookup is bound to the caller agency)', async () => {
    const { service, db } = setup();
    db.candidatePrivacyRequest.findFirst.mockResolvedValue(null);
    await expect(service.exportData(owner, 'r1')).rejects.toThrow(NO_REQUEST);
    expect(db.candidatePrivacyRequest.findFirst.mock.calls[0][0].where).toEqual({ id: 'r1', candidate: { agencyId: AGENCY } });
  });

  it('exports only for an access request', async () => {
    const { service, db } = setup();
    db.candidatePrivacyRequest.findFirst.mockResolvedValue({ kind: 'ERASURE', candidateId: 'c1' });
    await expect(service.exportData(owner, 'r1')).rejects.toThrow(EXPORT_NOT_ACCESS);
    await expect(service.exportData(owner, 'r1')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuses an export of an erased candidate', async () => {
    const { service, db } = setup();
    db.candidate.findUniqueOrThrow.mockResolvedValue(candidate({ erasedAt: NOW }));
    await expect(service.exportData(owner, 'r1')).rejects.toThrow(REQUEST_ERASED);
  });

  it('copies everything held, with the code formatted, custom values by label (booleans as Yes or No) and the fields hidden from the caller left out', async () => {
    const { service, db } = setup();
    db.candidate.findUniqueOrThrow.mockResolvedValue(candidate());
    hidden.mockResolvedValue(new Set(['f3']));
    db.candidateField.findMany.mockResolvedValue([{ id: 'f1', label: 'Has bike' }, { id: 'f2', label: 'City' }]);
    const out = await service.exportData(owner, 'r1');
    expect(hidden).toHaveBeenCalledWith(db, AGENCY, 'BOSS');
    expect(db.candidateField.findMany.mock.calls[0][0].where).toEqual({ id: { in: ['f1', 'f2'] }, agencyId: AGENCY });
    expect(out.customFields).toEqual([{ label: 'Has bike', value: 'Yes' }, { label: 'City', value: 'Pune' }]);
    expect(out.profile).toMatchObject({ code: 'CAND-0007', name: 'Deepa', phone: '9876543210', createdAt: NOW.toISOString() });
    expect(out.profile).not.toHaveProperty('agencyId');
    expect(out.profile).not.toHaveProperty('customFields');
    expect(out.consent[0]).toMatchObject({ purpose: 'PROCESSING', createdAt: NOW.toISOString() });
    expect(out.notes).toEqual([{ body: 'called', createdAt: NOW.toISOString() }]);
    expect(out.contacts[0]).toMatchObject({ channel: 'CALL', createdAt: NOW.toISOString() });
  });

  it('writes a false custom value as No', async () => {
    const { service, db } = setup();
    db.candidate.findUniqueOrThrow.mockResolvedValue(candidate({ customFields: { f1: false } }));
    db.candidateField.findMany.mockResolvedValue([{ id: 'f1', label: 'Has bike' }]);
    expect((await service.exportData(owner, 'r1')).customFields).toEqual([{ label: 'Has bike', value: 'No' }]);
  });
});

describe('complete and reject', () => {
  it('completing an erasure erases the candidate in the same transaction and removes the resume file after the commit', async () => {
    const { service, tx, files } = setup();
    erase.mockResolvedValue('resume-key');
    const out = await service.complete(owner, 'r1', { note: 'done' } as never);
    expect(tx.candidatePrivacyRequest.updateMany.mock.calls[0][0]).toMatchObject({
      where: { id: 'r1', status: 'OPEN' },
      data: { status: 'COMPLETED', resolvedById: 'owner', resolutionNote: 'done' },
    });
    expect(erase).toHaveBeenCalledWith(tx, 'c1', 'owner');
    expect(files.remove).toHaveBeenCalledWith('resume-key');
    expect(out.status).toBe('COMPLETED');
  });

  it('a lost resume file is logged without its error text and does not undo the erasure', async () => {
    const { service, files } = setup();
    erase.mockResolvedValue('resume-key');
    files.remove.mockRejectedValue(new Error('secret path'));
    await expect(service.complete(owner, 'r1', {} as never)).resolves.toBeDefined();
    expect(String(vi.mocked(Logger.prototype.error).mock.calls[0][0])).not.toContain('secret path');
    files.remove.mockRejectedValue('x');
    await service.complete(owner, 'r1', {} as never);
  });

  it('erases nothing when an access request is completed, or when the erased candidate had no resume', async () => {
    const a = setup();
    a.tx.candidatePrivacyRequest.findFirst.mockResolvedValue({ kind: 'ACCESS', candidateId: 'c1' });
    await a.service.complete(owner, 'r1', {} as never);
    expect(erase).not.toHaveBeenCalled();
    const b = setup();
    erase.mockResolvedValue(null);
    await b.service.complete(owner, 'r1', {} as never);
    expect(b.files.remove).not.toHaveBeenCalled();
  });

  it('is 404 for a request of another agency and 409 when it is already resolved', async () => {
    const a = setup();
    a.tx.candidatePrivacyRequest.findFirst.mockResolvedValue(null);
    await expect(a.service.complete(owner, 'r1', {} as never)).rejects.toThrow(NO_REQUEST);
    expect(a.tx.candidatePrivacyRequest.updateMany).not.toHaveBeenCalled();
    const b = setup();
    b.tx.candidatePrivacyRequest.updateMany.mockResolvedValue({ count: 0 });
    await expect(b.service.complete(owner, 'r1', {} as never)).rejects.toThrow(REQUEST_NOT_OPEN);
    expect(erase).not.toHaveBeenCalled();
  });

  it('declining needs a reason, erases nothing and records REJECTED', async () => {
    const { service, tx } = setup();
    await expect(service.reject(owner, 'r1', {} as never)).rejects.toThrow(REJECT_NEEDS_REASON);
    await service.reject(owner, 'r1', { note: 'not this candidate' } as never);
    expect(tx.candidatePrivacyRequest.updateMany.mock.calls[0][0].data).toMatchObject({ status: 'REJECTED', resolutionNote: 'not this candidate' });
    expect(erase).not.toHaveBeenCalled();
  });

  it('a completed request without a note records the note as null', async () => {
    const { service, tx } = setup();
    erase.mockResolvedValue(null);
    await service.complete(owner, 'r1', {} as never);
    expect(tx.candidatePrivacyRequest.updateMany.mock.calls[0][0].data.resolutionNote).toBeNull();
  });
});

describe('reviewList', () => {
  it('lists active candidates of the caller agency nobody has touched for the retention period', async () => {
    const { service, db, settings } = setup();
    db.candidate.findMany.mockResolvedValue([{ id: 'c1', code: 3, name: 'Deepa', updatedAt: NOW, owner: { id: 'o', name: 'Owner' } }]);
    db.candidate.count.mockResolvedValue(1);
    const out = await service.reviewList(owner, PAGE);
    expect(settings.get).toHaveBeenCalledWith('privacy.candidateRetentionDays', AGENCY);
    const where = db.candidate.findMany.mock.calls[0][0].where;
    expect(where).toMatchObject({ agencyId: AGENCY, archivedAt: null, erasedAt: null });
    const cutoff: Date = where.updatedAt.lt;
    expect(Math.round((Date.now() - cutoff.getTime()) / 86_400_000)).toBe(730);
    expect(where.noteLog.none.createdAt.gte).toEqual(cutoff);
    expect(where.submissions.none.updatedAt.gte).toEqual(cutoff);
    expect(out).toMatchObject({ days: 730, total: 1 });
    expect(out.items[0]).toEqual({ id: 'c1', code: 'CAND-0003', name: 'Deepa', owner: { id: 'o', name: 'Owner' }, lastChangedAt: NOW.toISOString() });
  });
});
