import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service.js';
import { billableFrom, feeFor, InvoicesService } from './invoices.service.js';

const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const CLIENT = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const JOINING = '0b2e7d1a-3c4f-4a5b-8c6d-7e8f9a0b1c2d';
const NOW = new Date('2026-10-13T06:00:00Z');

/** The part of a joining row `feeFor` and `billableFrom` read. */
function joining(
  over: {
    requirementFee?: number | null;
    clientFee?: number | null;
    billingDays?: number | null;
    joiningDate?: string;
  } = {},
) {
  return {
    id: JOINING,
    joiningDate: new Date(`${over.joiningDate ?? '2026-09-01'}T00:00:00.000Z`),
    submission: {
      stage: 'JOINED',
      archivedAt: null,
      candidate: { id: 'c', name: 'Deepa' },
      requirement: {
        id: 'r',
        title: 'Telecaller',
        feePaise: over.requirementFee ?? null,
        clientId: CLIENT,
        client: {
          id: CLIENT,
          name: 'Deepa Textiles',
          gstin: '27BBBBB1111B1Z5',
          feeModel: 'PER_JOINING',
          feePaise: over.clientFee ?? null,
          billingDays: over.billingDays === undefined ? 0 : over.billingDays,
        },
      },
    },
    invoiceLines: [],
  } as unknown as Parameters<typeof feeFor>[0];
}

describe('feeFor', () => {
  it("prefers the requirement's own fee over the client's", () => {
    expect(
      feeFor(joining({ requirementFee: 4_200_000, clientFee: 3_600_000 })),
    ).toBe(4_200_000);
  });

  it("falls back to the client's fee", () => {
    expect(feeFor(joining({ clientFee: 3_600_000 }))).toBe(3_600_000);
  });

  it('keeps a requirement fee of zero (it is agreed, not missing)', () => {
    expect(feeFor(joining({ requirementFee: 0, clientFee: 3_600_000 }))).toBe(
      0,
    );
  });

  it('is null when neither has one', () => {
    expect(feeFor(joining())).toBeNull();
  });
});

describe('billableFrom', () => {
  it('is the joining date plus the billing days', () => {
    expect(
      billableFrom(joining({ joiningDate: '2026-09-01', billingDays: 60 })),
    ).toBe('2026-10-31');
  });

  it('is the joining date when there are no billing days', () => {
    expect(
      billableFrom(joining({ joiningDate: '2026-09-01', billingDays: null })),
    ).toBe('2026-09-01');
  });
});

describe('InvoicesService.raise', () => {
  function service(prisma: object) {
    return new InvoicesService(prisma as unknown as PrismaService);
  }
  const dto = { clientId: CLIENT, joiningIds: [JOINING] };

  it("says to set First Attempt's GSTIN first when it is not set, before reading anything else", async () => {
    const findClient = vi.fn();
    const prisma = {
      companySettings: { findFirst: vi.fn().mockResolvedValue(null) },
      client: { findFirst: findClient },
    };
    await expect(
      service(prisma).raise({ id: ME, role: 'ACCOUNTS' }, dto, NOW),
    ).rejects.toThrow(
      new BadRequestException(
        "Set First Attempt's GSTIN and state before raising an invoice. The Owner can do this on the Invoices page.",
      ),
    );
    expect(findClient).not.toHaveBeenCalled();
  });

  it('is 404 for a client outside the caller scope', async () => {
    const findClient = vi.fn().mockResolvedValue(null);
    const prisma = {
      companySettings: {
        findFirst: vi.fn().mockResolvedValue({ gstin: '27AAPFU0939F1ZV' }),
      },
      client: { findFirst: findClient },
    };
    await expect(
      service(prisma).raise({ id: ME, role: 'MANAGER' }, dto, NOW),
    ).rejects.toThrow(NotFoundException);
    // The scope is in the query: a Manager only finds a client they manage.
    expect(findClient.mock.calls[0]?.[0].where.AND[1]).toEqual({
      managerId: ME,
    });
  });
});
