import { NotFoundException } from '@nestjs/common';
import { vi } from 'vitest';
import { vendorPayoutPortalScope } from '../common/data-scope.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { VendorAgreementFileService } from '../vendors/vendor-agreement-file.service.js';
import { VendorPortalPayoutsService } from './vendor-portal-payouts.service.js';

const d = (day: string) => new Date(`${day}T00:00:00Z`);

function payoutRow(over: Record<string, unknown> = {}) {
  return {
    id: 'p1',
    code: 12,
    joining: {
      joiningDate: d('2026-10-01'),
      submission: { candidate: { name: 'Deepa' } },
    },
    kind: 'PERCENT',
    basisPoints: 833,
    flatPaise: null,
    amountPaise: 83_300,
    adjustmentPaise: 0,
    paidPaise: 0,
    dueOn: d('2026-10-31'),
    status: 'DUE',
    paidOn: null,
    method: null,
    reference: null,
    tdsPaise: 0,
    vendorInvoiceNo: null,
    agreement: null as { version: number; pdfKey: string | null } | null,
    liabilities: [] as object[],
    ...over,
  };
}

function build() {
  const tx = {
    vendorPayout: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      groupBy: vi.fn().mockResolvedValue([]),
    },
  };
  const prisma = {
    vendorPayout: { findFirst: vi.fn() },
    $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
  };
  const files = { open: vi.fn().mockResolvedValue({ stream: 'S' }) };
  const svc = new VendorPortalPayoutsService(
    prisma as unknown as PrismaService,
    files as unknown as VendorAgreementFileService,
  );
  return { svc, tx, prisma, files };
}

describe('VendorPortalPayoutsService.list', () => {
  it("reads only the signed-in vendor's payouts, latest due day first", async () => {
    const { svc, tx } = build();
    await svc.list({ id: 'v1' }, { page: 1, pageSize: 20 });
    expect(tx.vendorPayout.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: vendorPayoutPortalScope('v1'),
        orderBy: [{ dueOn: 'desc' }, { id: 'asc' }],
      }),
    );
    expect(tx.vendorPayout.count).toHaveBeenCalledWith({
      where: vendorPayoutPortalScope('v1'),
    });
  });

  it('never selects the CTC, client, job, staff or cancel reason', async () => {
    const { svc, tx } = build();
    await svc.list({ id: 'v1' }, { page: 1, pageSize: 20 });
    const select = JSON.stringify(
      (tx.vendorPayout.findMany.mock.calls[0]![0] as { select: object }).select,
    );
    for (const secret of ['annualCtcPaise', 'client', 'requirement', 'cancelledReason', 'recordedBy', 'note']) {
      expect(select).not.toContain(secret);
    }
  });

  it('shows a payout with no agreement or liability with plain null fields', async () => {
    const { svc, tx } = build();
    tx.vendorPayout.findMany.mockResolvedValue([payoutRow()]);
    tx.vendorPayout.count.mockResolvedValue(1);
    const page = await svc.list({ id: 'v1' }, { page: 1, pageSize: 20 });
    expect(page.items[0]).toMatchObject({
      candidateName: 'Deepa',
      joiningDate: '2026-10-01',
      dueOn: '2026-10-31',
      paidOn: null,
      agreementVersion: null,
      hasAgreementPdf: false,
      liability: null,
    });
    expect(page.items[0]).not.toHaveProperty('joining');
    expect(page.items[0]).not.toHaveProperty('agreement');
    expect(page.totals.dueCount).toBe(0);
  });

  it('says an agreement has a PDF only when a key is stored', async () => {
    const { svc, tx } = build();
    tx.vendorPayout.findMany.mockResolvedValue([
      payoutRow({ agreement: { version: 2, pdfKey: 'k.pdf' } }),
      payoutRow({ id: 'p2', agreement: { version: 1, pdfKey: null } }),
    ]);
    const page = await svc.list({ id: 'v1' }, { page: 1, pageSize: 20 });
    expect(page.items.map((i) => [i.agreementVersion, i.hasAgreementPdf])).toEqual([
      [2, true],
      [1, false],
    ]);
  });

  it('shows an approved liability with the vendor-safe reason and an open claw-back', async () => {
    const { svc, tx } = build();
    tx.vendorPayout.findMany.mockResolvedValue([
      payoutRow({
        paidOn: d('2026-11-02'),
        liabilities: [
          {
            reason: 'DROPOUT',
            droppedOn: d('2026-10-15'),
            amountPaise: 40_000,
            reducedPaise: 25_000,
            clawbackPaise: 15_000,
            recoveredAt: null,
          },
        ],
      }),
    ]);
    const page = await svc.list({ id: 'v1' }, { page: 1, pageSize: 20 });
    expect(page.items[0]?.paidOn).toBe('2026-11-02');
    expect(page.items[0]?.liability).toEqual({
      reason: 'DROPOUT',
      reasonLabel: 'Candidate dropped out',
      droppedOn: '2026-10-15',
      amountPaise: 40_000,
      heldBackPaise: 25_000,
      clawbackPaise: 15_000,
      clawbackOpenPaise: 15_000,
      recoveredOn: null,
    });
  });

  it('closes the claw-back and gives the India recovery day once recovered', async () => {
    const { svc, tx } = build();
    tx.vendorPayout.findMany.mockResolvedValue([
      payoutRow({
        liabilities: [
          {
            reason: 'REPLACED',
            droppedOn: d('2026-10-15'),
            amountPaise: 40_000,
            reducedPaise: null,
            clawbackPaise: null,
            // 20:00 UTC is 1:30 the next day in India
            recoveredAt: new Date('2026-11-05T20:00:00Z'),
          },
        ],
      }),
    ]);
    const page = await svc.list({ id: 'v1' }, { page: 1, pageSize: 20 });
    expect(page.items[0]?.liability).toMatchObject({
      heldBackPaise: 0,
      clawbackPaise: 0,
      clawbackOpenPaise: 0,
      recoveredOn: '2026-11-06',
    });
  });
});

describe('VendorPortalPayoutsService.agreementPdf', () => {
  it("answers 404 for a payout of another vendor", async () => {
    const { svc, prisma } = build();
    prisma.vendorPayout.findFirst.mockResolvedValue(null);
    await expect(svc.agreementPdf({ id: 'v1' }, 'p9')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prisma.vendorPayout.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { AND: [{ id: 'p9' }, vendorPayoutPortalScope('v1')] },
      }),
    );
  });

  it('answers 404 with its own sentence when the payout has no agreement version', async () => {
    const { svc, prisma } = build();
    prisma.vendorPayout.findFirst.mockResolvedValue({ agreement: null });
    await expect(svc.agreementPdf({ id: 'v1' }, 'p1')).rejects.toThrow(
      'no agreement version',
    );
  });

  it('opens the stored file of the version the payout was raised under', async () => {
    const { svc, prisma, files } = build();
    const agreement = { pdfKey: 'k', pdfFileName: 'a.pdf', pdfMimeType: 'application/pdf' };
    prisma.vendorPayout.findFirst.mockResolvedValue({ agreement });
    await expect(svc.agreementPdf({ id: 'v1' }, 'p1')).resolves.toEqual({
      stream: 'S',
    });
    expect(files.open).toHaveBeenCalledWith(agreement);
  });
});
