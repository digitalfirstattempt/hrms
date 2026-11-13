import { Readable } from 'node:stream';
import {
  BadRequestException,
  ConflictException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { EMPLOYEE_DOCUMENT_MAX_BYTES, VENDOR_TICKET_EVIDENCE_MAX } from '@fa/shared';
import type { FileStorageService } from '../common/file-storage.service.js';
import type { LimitsService } from '../limits/limits.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  EVIDENCE_NOT_FOUND,
  TICKET_NOT_FOUND,
  addEvidence,
  lockTicket,
  openEvidence,
  portalTicketResponse,
  staffTicketResponse,
} from './ticket-data.js';

const NOW = new Date('2026-11-13T06:00:00Z');
const AGENCY = '00000000-0000-4000-8000-0000000000aa';

const ticket = (over: Record<string, unknown> = {}) => ({
  id: 't1', code: 12, kind: 'PAYOUT', status: 'OPEN', subject: 'Missing payout', description: 'd', createdAt: NOW,
  resolutionNote: null, resolvedAt: null,
  vendor: { id: 'v1', code: 1, name: 'Vend' }, candidate: null, payout: { id: 'p1', code: 3, amountPaise: 5000 }, resolvedBy: null,
  evidence: [
    { id: 'e1', fileName: 'a.pdf', mimeType: 'application/pdf', sizeBytes: 10, createdAt: NOW, uploadedById: null },
    { id: 'e2', fileName: 'b.pdf', mimeType: 'application/pdf', sizeBytes: 10, createdAt: NOW, uploadedById: 'staff' },
  ],
  changes: [
    { id: 's1', fromStatus: null, toStatus: 'OPEN', note: null, createdAt: NOW, changedBy: null },
    { id: 's2', fromStatus: 'OPEN', toStatus: 'IN_REVIEW', note: 'looking', createdAt: NOW, changedBy: { id: 'u', name: 'Deepa' } },
  ],
  ...over,
});

describe('response builders', () => {
  it('shows staff who did each step and marks vendor evidence and steps', () => {
    const out = staffTicketResponse(ticket() as never, true);
    expect(out.evidence.map((e) => e.byVendor)).toEqual([true, false]);
    expect(out.steps.map((s) => s.byVendor)).toEqual([true, false]);
    expect(out.steps[1].by).toEqual({ id: 'u', name: 'Deepa' });
    expect(out.canAct).toBe(true);
    expect(out.resolvedAt).toBeNull();
  });

  it('lets staff act only on a live ticket and only when allowed', () => {
    expect(staffTicketResponse(ticket({ status: 'RESOLVED', resolvedAt: NOW }) as never, true)).toMatchObject({ canAct: false, resolvedAt: NOW.toISOString() });
    expect(staffTicketResponse(ticket() as never, false).canAct).toBe(false);
  });

  it('shows the vendor no staff name, no vendor object and no storage key', () => {
    const out = portalTicketResponse(ticket({ resolvedAt: NOW }) as never);
    expect(JSON.stringify(out)).not.toContain('Deepa');
    expect(out).not.toHaveProperty('vendor');
    expect(out.steps[1]).not.toHaveProperty('by');
    expect(out.resolvedAt).toBe(NOW.toISOString());
  });
});

describe('lockTicket', () => {
  it('returns the status and is 404 for a missing ticket', async () => {
    const mk = (rows: unknown[]) => ({ $queryRaw: vi.fn().mockResolvedValue(rows) }) as never;
    expect(await lockTicket(mk([{ status: 'OPEN' }]), 't1')).toBe('OPEN');
    await expect(lockTicket(mk([]), 't1')).rejects.toThrow(TICKET_NOT_FOUND);
  });
});

describe('addEvidence', () => {
  const pdf = (size = 10) => ({
    buffer: Buffer.concat([Buffer.from('%PDF'), Buffer.alloc(Math.max(size - 4, 0), 1)]),
    size,
    originalname: 'Proof Doc.pdf',
  });

  function setup(status = 'OPEN', held = 0) {
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([{ status }]),
      vendorTicketEvidence: { count: vi.fn().mockResolvedValue(held), create: vi.fn() },
      vendorTicket: { findUniqueOrThrow: vi.fn().mockResolvedValue({ vendor: { agencyId: AGENCY } }) },
    };
    const prisma = { $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)) };
    const storage = { newKey: vi.fn().mockReturnValue('k1'), write: vi.fn(), remove: vi.fn() };
    const limits = { assertWithin: vi.fn() };
    const run = (file: unknown, by: string | null = null) =>
      addEvidence(prisma as unknown as PrismaService, storage as unknown as FileStorageService, limits as unknown as LimitsService, 't1', file as never, by);
    return { tx, storage, limits, run };
  }

  it('refuses a missing, empty, oversize or wrong-type file before storing it', async () => {
    const { run, storage } = setup();
    await expect(run(undefined)).rejects.toBeInstanceOf(BadRequestException);
    await expect(run({ ...pdf(), size: 0 })).rejects.toThrow('The file is empty.');
    await expect(run({ ...pdf(), size: EMPLOYEE_DOCUMENT_MAX_BYTES + 1 })).rejects.toBeInstanceOf(BadRequestException);
    await expect(run({ buffer: Buffer.from('MZ....'), size: 6, originalname: 'a.pdf' })).rejects.toThrow('PDF, JPG or PNG');
    expect(storage.write).not.toHaveBeenCalled();
  });

  it('stores the file against the ticket, charges the vendor agency storage and records who uploaded it', async () => {
    const { run, tx, limits, storage } = setup();
    await run(pdf(10), 'staff-1');
    expect(storage.write).toHaveBeenCalledWith('k1', expect.any(Buffer));
    expect(limits.assertWithin).toHaveBeenCalledWith(tx, AGENCY, 'STORAGE_BYTES', 10);
    expect(tx.vendorTicketEvidence.create.mock.calls[0][0].data).toMatchObject({ ticketId: 't1', key: 'k1', mimeType: 'application/pdf', sizeBytes: 10, uploadedById: 'staff-1' });
    await run(pdf(10), null);
    expect(tx.vendorTicketEvidence.create.mock.calls[1][0].data.uploadedById).toBeNull();
  });

  it.each([
    ['a decided ticket', 'RESOLVED', 0, /closed/],
    ['a ticket at the evidence cap', 'OPEN', VENDOR_TICKET_EVIDENCE_MAX, /at most/],
  ])('refuses evidence on %s and removes the stored file', async (_n, status, held, message) => {
    const { run, storage, tx } = setup(status, held);
    await expect(run(pdf())).rejects.toThrow(message);
    await expect(run(pdf())).rejects.toBeInstanceOf(ConflictException);
    expect(storage.remove).toHaveBeenCalledWith('k1');
    expect(tx.vendorTicketEvidence.create).not.toHaveBeenCalled();
  });

  it('removes the stored file when storage is full', async () => {
    const { run, storage, limits } = setup();
    limits.assertWithin.mockRejectedValue(new Error('Storage is full.'));
    await expect(run(pdf())).rejects.toThrow('Storage is full.');
    expect(storage.remove).toHaveBeenCalledWith('k1');
  });
});

describe('openEvidence', () => {
  const mk = (row: unknown, opened: unknown) => ({
    prisma: { vendorTicketEvidence: { findFirst: vi.fn().mockResolvedValue(row) } } as unknown as PrismaService,
    storage: { read: vi.fn().mockResolvedValue(opened) } as unknown as FileStorageService,
  });

  it('is 404 for evidence of another ticket and for a file gone from storage (logged without the key)', async () => {
    const err = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const a = mk(null, null);
    await expect(openEvidence(a.prisma, a.storage, 't1', 'e1')).rejects.toThrow(EVIDENCE_NOT_FOUND);
    expect(vi.mocked(a.prisma.vendorTicketEvidence.findFirst).mock.calls[0][0]).toMatchObject({ where: { id: 'e1', ticketId: 't1' } });
    const b = mk({ id: 'e1', key: 'secret-key', fileName: 'a.pdf', mimeType: 'application/pdf' }, null);
    await expect(openEvidence(b.prisma, b.storage, 't1', 'e1')).rejects.toBeInstanceOf(NotFoundException);
    expect(String(err.mock.calls[0][0])).not.toContain('secret-key');
    err.mockRestore();
  });

  it('streams the stored file', async () => {
    const stream = Readable.from(['x']);
    const a = mk({ id: 'e1', key: 'k', fileName: 'a.pdf', mimeType: 'application/pdf' }, { stream, size: 4 });
    expect(await openEvidence(a.prisma, a.storage, 't1', 'e1')).toEqual({ stream, fileName: 'a.pdf', mimeType: 'application/pdf', sizeBytes: 4 });
  });
});
