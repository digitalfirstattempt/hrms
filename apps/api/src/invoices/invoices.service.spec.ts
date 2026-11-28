import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import {
  ACCOUNTING_EXPORT_MAX_ROWS,
  APP_SETTINGS,
  type AppSettingKey,
  MAX_INVOICE_PAISE,
} from '@fa/shared';
import type { AppSettingsService } from '../app-settings/app-settings.service.js';
import { Prisma } from '../generated/prisma/client.js';
import type { FeeRevisionsService } from '../clients/fee-revisions.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  billableFrom,
  feeFor,
  invoicePaymentTerms,
  InvoicesService,
  selectedOn,
  selectionBillableFrom,
} from './invoices.service.js';
import { STATUTORY_SELECT } from './statutory.js';

/** Settings at their registry defaults, like an Owner who changed nothing. */
const settings = {
  get: vi.fn((key: AppSettingKey) =>
    Promise.resolve(APP_SETTINGS[key].default),
  ),
} as unknown as AppSettingsService;

const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const CLIENT = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const JOINING = '0b2e7d1a-3c4f-4a5b-8c6d-7e8f9a0b1c2d';
const NOW = new Date('2026-10-13T06:00:00Z');

/** The part of a joining row `feeFor` and `billableFrom` read; the days are the joining's own (T-802), the client's are shown beside them. */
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
    billingDays: over.billingDays ?? 0,
    submission: {
      stage: 'JOINED',
      archivedAt: null,
      candidate: { id: 'c', name: 'Deepa' },
      requirement: {
        id: 'r',
        title: 'Telecaller',
        feePaise: over.requirementFee ?? null,
        commercialStatus: 'APPROVED',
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

/** The fee in force is not under test here; the e2e specs cover it. */
const noRevisions = {
  applyInForce: () => Promise.resolve(new Map()),
} as unknown as FeeRevisionsService;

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

  it("ignores the requirement's own fee while its fee override waits (T-2151, D-2451)", () => {
    const row = joining({ requirementFee: 4_200_000, clientFee: 3_600_000 });
    const waiting = {
      ...row,
      submission: {
        ...row.submission,
        requirement: {
          ...row.submission.requirement,
          commercialStatus: 'PENDING',
        },
      },
    } as typeof row;
    expect(feeFor(waiting)).toBe(3_600_000);
  });
});

describe('invoicePaymentTerms (T-2151, D-2451)', () => {
  it('takes the JD terms when every line names the same', () => {
    expect(invoicePaymentTerms([15, 15], 45)).toBe(15);
  });

  it("takes the client's credit days when lines differ or one has none", () => {
    expect(invoicePaymentTerms([15, 30], 45)).toBe(45);
    expect(invoicePaymentTerms([15, null], 45)).toBe(45);
    expect(invoicePaymentTerms([null], null)).toBeNull();
    expect(invoicePaymentTerms([], 45)).toBe(45);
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

/** The part of a selected submission row the selection helpers read (D-052). */
function selection(
  over: { selectedAt?: string[]; billingDays?: number | null } = {},
) {
  return {
    stageChanges: (over.selectedAt ?? []).map((createdAt) => ({
      createdAt: new Date(createdAt),
    })),
    requirement: {
      client: {
        billingDays: over.billingDays === undefined ? 0 : over.billingDays,
      },
    },
  } as unknown as Parameters<typeof selectedOn>[0];
}

describe('selectedOn', () => {
  it('is the India day of the latest move to Selected', () => {
    // 20:00 UTC on the 1st is 01:30 on the 2nd in India.
    expect(
      selectedOn(selection({ selectedAt: ['2026-10-01T20:00:00Z'] })),
    ).toBe('2026-10-02');
  });

  it('is null when the submission was never selected', () => {
    expect(selectedOn(selection())).toBeNull();
  });
});

describe('selectionBillableFrom', () => {
  it('is the selection day plus the billing days', () => {
    expect(
      selectionBillableFrom(selection({ billingDays: 30 }), '2026-09-01'),
    ).toBe('2026-10-01');
  });

  it('is the selection day itself when there are no billing days', () => {
    expect(
      selectionBillableFrom(selection({ billingDays: null }), '2026-09-01'),
    ).toBe('2026-09-01');
  });
});

describe('InvoicesService.raise', () => {
  function service(prisma: object) {
    return new InvoicesService(
      prisma as unknown as PrismaService,
      settings,
      noRevisions,
    );
  }
  const dto = { clientId: CLIENT, joiningIds: [JOINING] };

  it("says to set the agency's GSTIN first when it is not set, before reading anything else, without naming First Attempt (T-2403)", async () => {
    const findClient = vi.fn();
    const prisma = {
      companySettings: { findFirst: vi.fn().mockResolvedValue(null) },
      client: { findFirst: findClient },
    };
    await expect(
      service(prisma).raise(
        {
          agencyId: '00000000-0000-4000-8000-000000000001',
          id: ME,
          role: 'ACCOUNTS',
        },
        dto,
        NOW,
      ),
    ).rejects.toThrow(
      new BadRequestException(
        "Set your agency's GSTIN and state before raising an invoice. The Owner can do this on the Invoices page.",
      ),
    );
    expect(findClient).not.toHaveBeenCalled();
  });

  it('never names First Attempt in the missing-company message, whatever the agency (T-2403)', async () => {
    const prisma = {
      companySettings: { findFirst: vi.fn().mockResolvedValue(null) },
      client: { findFirst: vi.fn() },
    };
    const error: unknown = await service(prisma)
      .companyForRaise({ agencyId: '00000000-0000-4000-8000-000000000002' })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as Error).message).not.toContain('First Attempt');
    expect(prisma.companySettings.findFirst.mock.calls[0]?.[0].where).toEqual({
      agencyId: '00000000-0000-4000-8000-000000000002',
    });
  });

  it('is 404 for a client outside the caller scope', async () => {
    const findClient = vi.fn().mockResolvedValue(null);
    const prisma = {
      companySettings: {
        findFirst: vi.fn().mockResolvedValue(COMPANY),
      },
      client: { findFirst: findClient },
    };
    await expect(
      service(prisma).raise(
        {
          agencyId: '00000000-0000-4000-8000-000000000001',
          id: ME,
          role: 'MANAGER',
        },
        dto,
        NOW,
      ),
    ).rejects.toThrow(NotFoundException);
    // The scope is in the query: a Manager only finds a client they manage.
    expect(findClient.mock.calls[0]?.[0].where.AND[1]).toEqual({
      managerId: ME,
    });
  });
});

describe('InvoicesService.clientForBilling (T-2397, D-22397)', () => {
  function service(prisma: object) {
    return new InvoicesService(
      prisma as unknown as PrismaService,
      settings,
      noRevisions,
    );
  }
  const owner = {
    agencyId: '00000000-0000-4000-8000-000000000001',
    id: ME,
    role: 'BOSS' as const,
  };

  it('looks the client up by id, in scope and not archived, and returns its approval status', async () => {
    const row = {
      id: CLIENT,
      name: 'Deepa Textiles',
      approvalStatus: 'APPROVED',
      gstin: '27BBBBB1111B1Z5',
      address: null,
      feeModel: 'PER_JOINING',
      creditDays: null,
    };
    const findFirst = vi.fn().mockResolvedValue(row);
    await expect(
      service({ client: { findFirst } }).clientForBilling(owner, CLIENT),
    ).resolves.toEqual(row);
    const args = findFirst.mock.calls[0]?.[0];
    expect(args.where.AND[0]).toEqual({ id: CLIENT });
    expect(args.where.AND).toContainEqual({ archivedAt: null });
    expect(args.select.approvalStatus).toBe(true);
  });

  it('is 404 for an archived client (the archive filter finds nothing)', async () => {
    const findFirst = vi.fn().mockResolvedValue(null);
    await expect(
      service({ client: { findFirst } }).clientForBilling(owner, CLIENT),
    ).rejects.toThrow(new NotFoundException('This client was not found.'));
    expect(findFirst.mock.calls[0]?.[0].where.AND).toContainEqual({
      archivedAt: null,
    });
  });

  it('keeps the scope for a Manager next to the archive filter', async () => {
    const findFirst = vi.fn().mockResolvedValue(null);
    await expect(
      service({ client: { findFirst } }).clientForBilling(
        { ...owner, role: 'MANAGER' },
        CLIENT,
      ),
    ).rejects.toThrow(NotFoundException);
    const and = findFirst.mock.calls[0]?.[0].where.AND;
    expect(and[1]).toEqual({ managerId: ME });
    expect(and[2]).toEqual({ archivedAt: null });
  });
});

// ---------------------------------------------------------------------------------------------
// raise(): the success path and its refusals (D-038, D-052), and void() (D-038, D-039).
// ---------------------------------------------------------------------------------------------

const ACCOUNTS = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: ME,
  role: 'ACCOUNTS' as const,
};
const COMPANY_GSTIN = '27AAPFU0939F1ZV'; // Maharashtra
const SAME_STATE_GSTIN = '27BBBBB1111B1Z5';
const OTHER_STATE_GSTIN = '29BBBBB1111B1Z5'; // Karnataka
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** The company settings a raise needs (fake test values). */
const COMPANY = {
  gstin: COMPANY_GSTIN,
  legalName: 'Deepa Staffing Private Limited',
  address: '12 Test Road, Pune, Maharashtra 411001',
  bankHolder: 'Deepa Staffing Private Limited',
  bankName: 'Test Bank',
  bankBranch: 'Pune Main',
  bankAccountNumber: '000123456789',
  bankIfsc: 'TEST0000001',
  sacCode: '998512',
  terms: 'Payment within 30 days.',
  signatoryName: 'Deepa',
  signatoryTitle: 'Director',
};

type ClientRow = {
  id: string;
  name: string;
  gstin: string | null;
  address: string | null;
  feeModel: 'PER_JOINING' | 'PER_SELECTION';
};
const clientRow = (over: Partial<ClientRow> = {}): ClientRow => ({
  id: CLIENT,
  name: 'Deepa Textiles',
  gstin: SAME_STATE_GSTIN,
  address: '7 Sample Lane, Pune',
  feeModel: 'PER_JOINING',
  ...over,
});

/** A joining row as `JOINING_SELECT` returns it, ready to bill unless `over` says otherwise. */
function billableJoining(
  n: number,
  over: {
    fee?: number | null;
    clientFee?: number | null;
    stage?: string;
    clientId?: string;
    joiningDate?: string;
    billingDays?: number | null;
    liveInvoiceNumber?: string;
    clientStatus?: string;
  } = {},
) {
  const live = over.liveInvoiceNumber
    ? [{ invoice: { number: over.liveInvoiceNumber } }]
    : [];
  return {
    id: id(n),
    submissionId: id(n + 1000),
    joiningDate: new Date(`${over.joiningDate ?? '2026-09-01'}T00:00:00.000Z`),
    billingDays: over.billingDays ?? 0,
    submission: {
      stage: over.stage ?? 'JOINED',
      archivedAt: null,
      candidate: { id: id(n + 2000), name: `Deepa ${n}` },
      requirement: {
        id: id(n + 3000),
        title: 'Telecaller',
        approvalStatus: 'APPROVED',
        commercialStatus: 'APPROVED',
        feePaise: over.fee === undefined ? 1_000_000 : over.fee,
        clientId: over.clientId ?? CLIENT,
        client: {
          id: over.clientId ?? CLIENT,
          name: 'Deepa Textiles',
          gstin: SAME_STATE_GSTIN,
          status: over.clientStatus ?? 'ACTIVE',
          feeModel: 'PER_JOINING',
          feePaise: over.clientFee ?? null,
          billingDays: over.billingDays === undefined ? 0 : over.billingDays,
        },
      },
      invoiceLines: [],
    },
    invoiceLines: live,
  };
}

/** A submission row as `SELECTION_SELECT` returns it. */
function selectedSubmission(
  n: number,
  over: { selectedAt?: string | null; stage?: string; fee?: number } = {},
) {
  const selectedAt =
    over.selectedAt === undefined ? '2026-09-01T05:00:00Z' : over.selectedAt;
  return {
    id: id(n),
    stage: over.stage ?? 'SELECTED',
    archivedAt: null,
    candidate: { id: id(n + 2000), name: `Deepa ${n}` },
    requirement: {
      id: id(n + 3000),
      title: 'Telecaller',
      feePaise: (over.fee ?? 800_000) as number | null,
      commercialStatus: 'APPROVED',
      clientId: CLIENT,
      client: {
        id: CLIENT,
        name: 'Deepa Textiles',
        gstin: SAME_STATE_GSTIN,
        status: 'ACTIVE',
        feeModel: 'PER_SELECTION',
        feePaise: null,
        billingDays: 0,
      },
    },
    stageChanges: selectedAt ? [{ createdAt: new Date(selectedAt) }] : [],
    invoiceLines: [],
    joining: null,
  };
}

type CreateArgs = { data: Record<string, unknown> };

/** The invoice row `invoice.create` echoes back: what was written, shaped as `DETAIL_SELECT`. */
function createdInvoice(args: CreateArgs) {
  const data = args.data;
  const lines = (data.lines as { create: Record<string, unknown>[] }).create;
  return {
    id: id(900),
    code: 7,
    number: data.number,
    clientId: data.clientId,
    clientName: data.clientName,
    invoiceDate: data.invoiceDate,
    dueDate: data.dueDate,
    subtotalPaise: data.subtotalPaise,
    cgstPaise: data.cgstPaise,
    sgstPaise: data.sgstPaise,
    igstPaise: data.igstPaise,
    totalPaise: data.totalPaise,
    settledPaise: 0,
    status: 'ISSUED',
    createdAt: new Date('2026-10-13T06:00:00Z'),
    _count: { lines: lines.length },
    lines: lines.map((line, i) => ({ id: id(950 + i), ...line })),
    ...Object.fromEntries(
      Object.keys(STATUTORY_SELECT).map((key) => [key, data[key] ?? null]),
    ),
    clientGstin: data.clientGstin,
    companyGstin: data.companyGstin,
    interState: data.interState,
    gstRatePercent: data.gstRatePercent,
    notes: data.notes,
    createdBy: { id: ME, name: 'Deepa' },
    voided: null,
    eligibilityOverride: null,
  };
}

/** A Prisma mock that lets `raise` reach the write; `over` swaps any piece. */
function raiseMock(
  over: {
    company?: { [K in keyof typeof COMPANY]?: string | null } | null;
    client?: ClientRow | null;
    joinings?: unknown[];
    submissions?: unknown[];
    create?: ReturnType<typeof vi.fn>;
    /** What the counter row hands out (`RETURNING "lastSeq"`). */
    seq?: number;
    /** The latest invoice date already in the financial year, `YYYY-MM-DD`; none = the year's first. */
    latestDate?: string | null;
  } = {},
) {
  const prisma = {
    companySettings: {
      findFirst: vi
        .fn()
        .mockResolvedValue(
          over.company === undefined
            ? COMPANY
            : over.company && { ...COMPANY, ...over.company },
        ),
    },
    client: {
      findFirst: vi
        .fn()
        .mockResolvedValue(
          over.client === undefined ? clientRow() : over.client,
        ),
      // The approval gate of the write (T-1914).
      findUnique: vi.fn().mockResolvedValue({ approvalStatus: 'APPROVED' }),
    },
    joining: { findMany: vi.fn().mockResolvedValue(over.joinings ?? []) },
    submission: {
      findMany: vi.fn().mockResolvedValue(over.submissions ?? []),
    },
    // The percent-of-revenue job term pricing after the write (T-2155): no placement line here has one.
    invoiceLine: { findMany: vi.fn().mockResolvedValue([]) },
    invoice: {
      create:
        over.create ??
        vi
          .fn()
          .mockImplementation(async (args: CreateArgs) => createdInvoice(args)),
      aggregate: vi.fn().mockResolvedValue({
        _max: {
          invoiceDate: over.latestDate
            ? new Date(`${over.latestDate}T00:00:00.000Z`)
            : null,
        },
      }),
    },
    $queryRaw: vi.fn().mockResolvedValue([{ lastSeq: over.seq ?? 1 }]),
    $transaction: vi.fn(),
  };
  // The raise runs in one transaction: the callback gets the mock itself as `tx`.
  prisma.$transaction.mockImplementation(
    async (run: (tx: typeof prisma) => unknown) => run(prisma),
  );
  return prisma;
}

const raiseService = (prisma: object) =>
  new InvoicesService(
    prisma as unknown as PrismaService,
    settings,
    noRevisions,
  );

/** The `data` of the nth `invoice.create` call. */
function written(prisma: ReturnType<typeof raiseMock>, call = 0) {
  const args = prisma.invoice.create.mock.calls[call]?.[0] as
    CreateArgs | undefined;
  if (!args) throw new Error('invoice.create was not called');
  return args.data as Record<string, unknown> & {
    lines: { create: Record<string, unknown>[] };
  };
}

describe('InvoicesService.raise: the invoice it writes', () => {
  const joinings = [
    billableJoining(1, { fee: 1_000_000 }),
    // The requirement has no fee of its own, so the client's applies.
    billableJoining(2, { fee: null, clientFee: 2_500_000 }),
  ];
  const dto = { clientId: CLIENT, joiningIds: [id(1), id(2)] };

  it('sums the lines into the subtotal and splits 18% GST into equal CGST and SGST inside one state', async () => {
    const prisma = raiseMock({ joinings });
    const result = await raiseService(prisma).raise(ACCOUNTS, dto, NOW);

    expect(written(prisma)).toMatchObject({
      clientId: CLIENT,
      clientName: 'Deepa Textiles',
      clientGstin: SAME_STATE_GSTIN,
      companyGstin: COMPANY_GSTIN,
      interState: false,
      subtotalPaise: 3_500_000,
      gstRatePercent: 18,
      cgstPaise: 315_000,
      sgstPaise: 315_000,
      igstPaise: 0,
      totalPaise: 4_130_000,
      createdById: ME,
    });
    expect(result).toMatchObject({
      subtotalPaise: 3_500_000,
      totalPaise: 4_130_000,
      outstandingPaise: 4_130_000,
      settledPaise: 0,
      standing: 'OPEN',
      status: 'ISSUED',
      receivedPaise: 0,
      tdsPaise: 0,
      lineCount: 2,
    });
  });

  it("charges the Owner's GST rate and numbers with the Owner's prefix and the counter's serial, both kept on the invoice (D-201, D-202)", async () => {
    const prisma = raiseMock({ joinings, seq: 7 });
    const custom = {
      get: vi.fn((key: AppSettingKey) =>
        Promise.resolve(
          key === 'invoices.gstRatePercent'
            ? '5'
            : key === 'invoices.numberPrefix'
              ? 'AB1'
              : APP_SETTINGS[key].default,
        ),
      ),
    } as unknown as AppSettingsService;
    await new InvoicesService(
      prisma as unknown as PrismaService,
      custom,
      noRevisions,
    ).raise(ACCOUNTS, dto, NOW);
    expect(written(prisma)).toMatchObject({
      gstRatePercent: 5,
      cgstPaise: 87_500,
      sgstPaise: 87_500,
      igstPaise: 0,
      totalPaise: 3_675_000,
      financialYear: '2026-27',
      seq: 7,
      number: 'AB1/26-27/0007',
    });
  });

  it('keeps the number and rate an invoice was raised with when the settings change, and the serial carries on across a prefix change (D-201, D-202)', async () => {
    const live = { rate: '18', prefix: 'FA' };
    const changing = {
      get: vi.fn((key: AppSettingKey) =>
        Promise.resolve(
          key === 'invoices.gstRatePercent'
            ? live.rate
            : key === 'invoices.numberPrefix'
              ? live.prefix
              : APP_SETTINGS[key].default,
        ),
      ),
    } as unknown as AppSettingsService;
    const first = raiseMock({ joinings, seq: 41 });
    await new InvoicesService(
      first as unknown as PrismaService,
      changing,
      noRevisions,
    ).raise(ACCOUNTS, dto, NOW);
    const issued = structuredClone(written(first));

    live.rate = '28';
    live.prefix = 'XY';
    const second = raiseMock({ joinings, seq: 42 });
    await new InvoicesService(
      second as unknown as PrismaService,
      changing,
      noRevisions,
    ).raise(ACCOUNTS, dto, NOW);

    expect(issued).toMatchObject({
      number: 'FA/26-27/0041',
      seq: 41,
      gstRatePercent: 18,
      totalPaise: 4_130_000,
    });
    expect(written(second)).toMatchObject({
      number: 'XY/26-27/0042',
      seq: 42,
      gstRatePercent: 28,
      totalPaise: 4_480_000,
    });
    // Nothing wrote to the first invoice: the only write after it was the second raise's own create.
    expect(first.invoice.create).toHaveBeenCalledTimes(1);
  });

  it('charges all of the GST as IGST when the two GSTINs start with different state codes', async () => {
    const prisma = raiseMock({
      joinings,
      client: clientRow({ gstin: OTHER_STATE_GSTIN }),
    });
    await raiseService(prisma).raise(ACCOUNTS, dto, NOW);
    expect(written(prisma)).toMatchObject({
      interState: true,
      cgstPaise: 0,
      sgstPaise: 0,
      igstPaise: 630_000,
      totalPaise: 4_130_000,
    });
  });

  it('copies the fee, name, title and joining date onto each line, in the order requested', async () => {
    const prisma = raiseMock({ joinings });
    await raiseService(prisma).raise(ACCOUNTS, dto, NOW);
    expect(written(prisma).lines.create).toEqual([
      {
        joiningId: id(1),
        submissionId: null,
        candidateName: 'Deepa 1',
        requirementTitle: 'Telecaller',
        joiningDate: new Date('2026-09-01T00:00:00.000Z'),
        selectedOn: null,
        feePaise: 1_000_000,
        sacCode: '998512',
      },
      expect.objectContaining({
        joiningId: id(2),
        candidateName: 'Deepa 2',
        feePaise: 2_500_000,
      }),
    ]);
  });

  it('reads the joinings under the billable scope and ignores any money in the body', async () => {
    const prisma = raiseMock({ joinings });
    await raiseService(prisma).raise(
      {
        agencyId: '00000000-0000-4000-8000-000000000001',
        id: ME,
        role: 'MANAGER',
      },
      // A client trying to name its own money: the service never reads these.
      { ...dto, feePaise: 1, totalPaise: 1 } as typeof dto,
      NOW,
    );
    const findMany = prisma.joining.findMany.mock.calls[0]?.[0] as {
      where: { AND: object[] };
    };
    expect(findMany.where.AND[0]).toEqual({ id: { in: [id(1), id(2)] } });
    expect(findMany.where.AND[1]).toEqual({
      submission: { requirement: { client: { managerId: ME } } },
    });
    expect(written(prisma).subtotalPaise).toBe(3_500_000);
    expect(written(prisma).totalPaise).toBe(4_130_000);
  });

  it('defaults the invoice date to today in India and the due date to 30 days later', async () => {
    // 20:00 UTC on 12 Oct is already 13 Oct in India.
    const prisma = raiseMock({ joinings });
    await raiseService(prisma).raise(
      ACCOUNTS,
      dto,
      new Date('2026-10-12T20:00:00Z'),
    );
    expect(written(prisma).invoiceDate).toEqual(
      new Date('2026-10-13T00:00:00.000Z'),
    );
    expect(written(prisma).dueDate).toEqual(
      new Date('2026-11-12T00:00:00.000Z'),
    );
  });

  it('accepts an invoice dated today and a due date equal to the invoice date', async () => {
    const prisma = raiseMock({ joinings });
    await raiseService(prisma).raise(
      ACCOUNTS,
      { ...dto, invoiceDate: '2026-10-13', dueDate: '2026-10-13' },
      NOW,
    );
    expect(prisma.invoice.create).toHaveBeenCalledTimes(1);
  });

  it('keeps the notes, and null when there are none', async () => {
    const prisma = raiseMock({ joinings });
    await raiseService(prisma).raise(
      ACCOUNTS,
      { ...dto, notes: 'PO 4411' },
      NOW,
    );
    await raiseService(prisma).raise(ACCOUNTS, dto, NOW);
    expect(written(prisma, 0).notes).toBe('PO 4411');
    expect(written(prisma, 1).notes).toBeNull();
  });
});

describe('InvoicesService.raise: the statutory number (D-097)', () => {
  const joinings = [billableJoining(1, { fee: 1_000_000 })];
  const dto = { clientId: CLIENT, joiningIds: [id(1)] };
  /** The financial year the counter was asked for in the nth `$queryRaw` call (after the agency). */
  const counterYear = (prisma: ReturnType<typeof raiseMock>, call = 0) =>
    (prisma.$queryRaw.mock.calls[call] as unknown[])[2];

  it('numbers the invoice from the counter, in the financial year of its invoice date', async () => {
    const prisma = raiseMock({ joinings, seq: 7 });
    const result = await raiseService(prisma).raise(ACCOUNTS, dto, NOW);
    expect(counterYear(prisma)).toBe('2026-27');
    expect(written(prisma)).toMatchObject({
      financialYear: '2026-27',
      seq: 7,
      number: 'FA/26-27/0007',
    });
    expect(result.number).toBe('FA/26-27/0007');
  });

  it('draws on the year before when the invoice is dated on or before 31 March', async () => {
    const prisma = raiseMock({ joinings, seq: 3 });
    await raiseService(prisma).raise(
      ACCOUNTS,
      { ...dto, invoiceDate: '2027-03-31' },
      new Date('2027-04-01T05:00:00Z'),
    );
    expect(counterYear(prisma)).toBe('2026-27');
    expect(written(prisma).number).toBe('FA/26-27/0003');
  });

  it('starts a new series on 1 April, by the India day of now', async () => {
    // 19:00 UTC on 31 March is 00:30 on 1 April in India.
    const prisma = raiseMock({ joinings, seq: 1 });
    await raiseService(prisma).raise(
      ACCOUNTS,
      dto,
      new Date('2027-03-31T19:00:00Z'),
    );
    expect(counterYear(prisma)).toBe('2027-28');
    expect(written(prisma)).toMatchObject({
      financialYear: '2027-28',
      seq: 1,
      number: 'FA/27-28/0001',
    });
  });

  it('writes the invoice and takes the number in one transaction', async () => {
    const prisma = raiseMock({ joinings });
    await raiseService(prisma).raise(ACCOUNTS, dto, NOW);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    const order = [
      prisma.$queryRaw.mock.invocationCallOrder[0],
      prisma.invoice.aggregate.mock.invocationCallOrder[0],
      prisma.invoice.create.mock.invocationCallOrder[0],
    ];
    expect(order).toEqual([...order].sort((a, b) => (a ?? 0) - (b ?? 0)));
  });

  it('is 400 naming the date when the invoice date is before the latest one of the year', async () => {
    const prisma = raiseMock({ joinings, latestDate: '2026-10-12' });
    await expect(
      raiseService(prisma).raise(
        ACCOUNTS,
        { ...dto, invoiceDate: '2026-10-11' },
        NOW,
      ),
    ).rejects.toThrow(
      new BadRequestException(
        "The invoice date can't be before 12 Oct 2026, the date of the latest invoice in 2026-27. Invoice numbers and dates go in the same order.",
      ),
    );
    expect(prisma.invoice.create).not.toHaveBeenCalled();
  });

  it('accepts the same date and a later one', async () => {
    const prisma = raiseMock({ joinings, latestDate: '2026-10-12' });
    await raiseService(prisma).raise(
      ACCOUNTS,
      { ...dto, invoiceDate: '2026-10-12' },
      NOW,
    );
    await raiseService(prisma).raise(ACCOUNTS, dto, NOW);
    expect(prisma.invoice.create).toHaveBeenCalledTimes(2);
  });

  it('checks the date against the year of the invoice date, not the latest invoice overall', async () => {
    const prisma = raiseMock({ joinings, latestDate: '2026-03-30' });
    await raiseService(prisma).raise(
      ACCOUNTS,
      { ...dto, invoiceDate: '2026-03-31' },
      NOW,
    );
    const aggregate = prisma.invoice.aggregate.mock.calls[0]?.[0] as {
      where: object;
    };
    expect(aggregate.where).toEqual({
      agencyId: ACCOUNTS.agencyId,
      financialYear: '2025-26',
      kind: 'PLACEMENT',
    });
  });

  it('lets a failed write propagate so the transaction gives the number back', async () => {
    const prisma = raiseMock({
      joinings,
      create: vi.fn().mockRejectedValue(new Error('boom')),
    });
    await expect(
      raiseService(prisma).raise(ACCOUNTS, dto, NOW),
    ).rejects.toThrow('boom');
  });

  it('takes no number when the request is refused before the write', async () => {
    const prisma = raiseMock({
      joinings: [billableJoining(1, { fee: null })],
    });
    await expect(
      raiseService(prisma).raise(ACCOUNTS, dto, NOW),
    ).rejects.toThrow(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });
});

describe('InvoicesService.raise: the invoice total cap', () => {
  // 18% GST in D-038's integer maths: a subtotal of 1,819,901,395 paise totals exactly
  // MAX_INVOICE_PAISE (2,147,483,647); one paisa more is over it.
  const AT_CAP = 1_819_901_395;
  const dto = { clientId: CLIENT, joiningIds: [id(1)] };

  it('accepts an invoice whose total is exactly the largest a Postgres integer holds', async () => {
    const prisma = raiseMock({
      joinings: [billableJoining(1, { fee: AT_CAP })],
    });
    await raiseService(prisma).raise(ACCOUNTS, dto, NOW);
    expect(written(prisma).totalPaise).toBe(MAX_INVOICE_PAISE);
  });

  it('refuses one paisa more, and writes nothing', async () => {
    const prisma = raiseMock({
      joinings: [billableJoining(1, { fee: AT_CAP + 1 })],
    });
    await expect(
      raiseService(prisma).raise(ACCOUNTS, dto, NOW),
    ).rejects.toThrow(
      new BadRequestException(
        'This invoice would be over ₹2.14 crore. Split the candidates over two invoices.',
      ),
    );
    expect(prisma.invoice.create).not.toHaveBeenCalled();
  });

  it('counts the total with GST, not only the subtotal', async () => {
    // 1.9 billion paise is under the 2.147 billion cap; 1.9 billion plus 18% is not.
    const prisma = raiseMock({
      joinings: [
        billableJoining(1, { fee: 1_000_000_000 }),
        billableJoining(2, { fee: 900_000_000 }),
      ],
    });
    await expect(
      raiseService(prisma).raise(
        ACCOUNTS,
        { clientId: CLIENT, joiningIds: [id(1), id(2)] },
        NOW,
      ),
    ).rejects.toThrow(BadRequestException);
    expect(prisma.invoice.create).not.toHaveBeenCalled();
  });
});

describe('InvoicesService.raise: dates and fee model', () => {
  const joinings = [billableJoining(1)];
  const dto = { clientId: CLIENT, joiningIds: [id(1)] };

  it('refuses an invoice date after today (India) before reading any joining', async () => {
    const prisma = raiseMock({ joinings });
    await expect(
      raiseService(prisma).raise(
        ACCOUNTS,
        { ...dto, invoiceDate: '2026-10-14' },
        NOW,
      ),
    ).rejects.toThrow(
      new BadRequestException("The invoice date can't be in the future."),
    );
    expect(prisma.joining.findMany).not.toHaveBeenCalled();
    expect(prisma.invoice.create).not.toHaveBeenCalled();
  });

  it('judges "today" in India: 19:00 UTC on the 13th is already the 14th there', async () => {
    const prisma = raiseMock({ joinings });
    await raiseService(prisma).raise(
      ACCOUNTS,
      { ...dto, invoiceDate: '2026-10-14' },
      new Date('2026-10-13T19:00:00Z'),
    );
    expect(prisma.invoice.create).toHaveBeenCalledTimes(1);
  });

  it('refuses a due date before the invoice date', async () => {
    const prisma = raiseMock({ joinings });
    await expect(
      raiseService(prisma).raise(
        ACCOUNTS,
        { ...dto, invoiceDate: '2026-10-10', dueDate: '2026-10-09' },
        NOW,
      ),
    ).rejects.toThrow(
      new BadRequestException("The due date can't be before the invoice date."),
    );
    expect(prisma.invoice.create).not.toHaveBeenCalled();
  });

  it('refuses a due date before today when only the due date is sent', async () => {
    const prisma = raiseMock({ joinings });
    await expect(
      raiseService(prisma).raise(
        ACCOUNTS,
        { ...dto, dueDate: '2026-10-12' },
        NOW,
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('refuses submissionIds for a client billed per joining', async () => {
    const prisma = raiseMock();
    await expect(
      raiseService(prisma).raise(
        ACCOUNTS,
        { clientId: CLIENT, submissionIds: [id(1)] },
        NOW,
      ),
    ).rejects.toThrow(
      new BadRequestException(
        'Deepa Textiles is billed per joining. Choose their joined candidates.',
      ),
    );
    expect(prisma.invoice.create).not.toHaveBeenCalled();
  });

  it('refuses joiningIds for a client billed per selection', async () => {
    const prisma = raiseMock({
      client: clientRow({ feeModel: 'PER_SELECTION' }),
    });
    await expect(
      raiseService(prisma).raise(
        ACCOUNTS,
        { clientId: CLIENT, joiningIds: [id(1)] },
        NOW,
      ),
    ).rejects.toThrow(
      new BadRequestException(
        'Deepa Textiles is billed per selection. Choose their selected candidates.',
      ),
    );
    expect(prisma.invoice.create).not.toHaveBeenCalled();
  });

  it('refuses an empty selection', async () => {
    const prisma = raiseMock();
    await expect(
      raiseService(prisma).raise(ACCOUNTS, { clientId: CLIENT }, NOW),
    ).rejects.toThrow(
      new BadRequestException('Choose at least one candidate to bill.'),
    );
  });

  it("asks for the client's GSTIN when it has none", async () => {
    const prisma = raiseMock({ client: clientRow({ gstin: null }) });
    await expect(
      raiseService(prisma).raise(ACCOUNTS, dto, NOW),
    ).rejects.toThrow(
      new BadRequestException(
        "Add Deepa Textiles's GSTIN on the client before raising an invoice.",
      ),
    );
  });
});

describe('InvoicesService.raise: refusing a joining', () => {
  const dto = { clientId: CLIENT, joiningIds: [id(1)] };
  const raiseWith = (row: ReturnType<typeof billableJoining>) => {
    const prisma = raiseMock({ joinings: [row] });
    return {
      prisma,
      run: () => raiseService(prisma).raise(ACCOUNTS, dto, NOW),
    };
  };

  it('is 404 for a joining the scope did not return', async () => {
    const prisma = raiseMock({ joinings: [] });
    await expect(
      raiseService(prisma).raise(ACCOUNTS, dto, NOW),
    ).rejects.toThrow(new NotFoundException('A joining was not found.'));
  });

  it('refuses a joining of another client', async () => {
    const { run } = raiseWith(billableJoining(1, { clientId: id(77) }));
    await expect(run()).rejects.toMatchObject({
      status: 400,
      message:
        'Deepa 1 was placed with another client. One invoice bills one client.',
    });
  });

  it('refuses a candidate who has not reached Joined', async () => {
    const { run } = raiseWith(billableJoining(1, { stage: 'SELECTED' }));
    await expect(run()).rejects.toMatchObject({
      status: 400,
      message:
        'Deepa 1 has not joined. Move them to Joined in the pipeline first.',
    });
  });

  it('refuses a joining still inside its billing period, naming the day it ends', async () => {
    // Joined 20 Sep, 30 billing days: billable from 20 Oct, today is 13 Oct.
    const { run } = raiseWith(
      billableJoining(1, { joiningDate: '2026-09-20', billingDays: 30 }),
    );
    await expect(run()).rejects.toMatchObject({
      status: 400,
      message:
        'Deepa 1 can be billed from 20 Oct 2026, when the billing period ends.',
    });
  });

  it('bills a joining on the very day its billing period ends', async () => {
    // 13 Sep + 30 days = 13 Oct = today.
    const { run, prisma } = raiseWith(
      billableJoining(1, { joiningDate: '2026-09-13', billingDays: 30 }),
    );
    await run();
    expect(prisma.invoice.create).toHaveBeenCalledTimes(1);
  });

  it('refuses when no fee is agreed anywhere', async () => {
    const { run } = raiseWith(billableJoining(1, { fee: null }));
    await expect(run()).rejects.toMatchObject({
      status: 400,
      message:
        'No fee is agreed for Deepa 1. Set one on the requirement or the client first.',
    });
  });

  it('refuses a zero fee', async () => {
    const { run } = raiseWith(billableJoining(1, { fee: 0 }));
    await expect(run()).rejects.toMatchObject({
      status: 400,
      message: 'The agreed fee for Deepa 1 is zero.',
    });
  });

  it('is 409 when the joining is already on a live invoice, naming it', async () => {
    const { run } = raiseWith(
      billableJoining(1, { liveInvoiceNumber: 'FA/26-27/0012' }),
    );
    await expect(run()).rejects.toMatchObject({
      status: 409,
      message: 'Deepa 1 is already billed on FA/26-27/0012.',
    });
  });
});

describe('InvoicesService.raise: a client billed per selection (D-052)', () => {
  const client = clientRow({ feeModel: 'PER_SELECTION' });
  const dto = { clientId: CLIENT, submissionIds: [id(5)] };

  it('writes a line with submissionId and the India day of the latest move to Selected', async () => {
    // 20:00 UTC on 1 Sep is 01:30 on 2 Sep in India.
    const prisma = raiseMock({
      client,
      submissions: [
        selectedSubmission(5, { selectedAt: '2026-09-01T20:00:00Z' }),
      ],
    });
    await raiseService(prisma).raise(ACCOUNTS, dto, NOW);
    expect(written(prisma).lines.create).toEqual([
      {
        joiningId: null,
        submissionId: id(5),
        candidateName: 'Deepa 5',
        requirementTitle: 'Telecaller',
        joiningDate: null,
        selectedOn: new Date('2026-09-02T00:00:00.000Z'),
        feePaise: 800_000,
        sacCode: '998512',
      },
    ]);
    expect(written(prisma).subtotalPaise).toBe(800_000);
    expect(written(prisma).totalPaise).toBe(944_000);
  });

  it('refuses a submission that was never moved to Selected', async () => {
    const prisma = raiseMock({
      client,
      submissions: [selectedSubmission(5, { selectedAt: null })],
    });
    await expect(
      raiseService(prisma).raise(ACCOUNTS, dto, NOW),
    ).rejects.toMatchObject({
      status: 400,
      message:
        'Deepa 5 is not selected. Move them to Selected in the pipeline first.',
    });
  });

  it('refuses a dropped candidate even with an old move to Selected in the log', async () => {
    const prisma = raiseMock({
      client,
      submissions: [selectedSubmission(5, { stage: 'DROPPED' })],
    });
    await expect(
      raiseService(prisma).raise(ACCOUNTS, dto, NOW),
    ).rejects.toThrow(BadRequestException);
  });

  it('bills a candidate who has since Joined', async () => {
    const prisma = raiseMock({
      client,
      submissions: [selectedSubmission(5, { stage: 'JOINED' })],
    });
    await raiseService(prisma).raise(ACCOUNTS, dto, NOW);
    expect(prisma.invoice.create).toHaveBeenCalledTimes(1);
  });

  it('is 404 for a submission outside the billable scope', async () => {
    const prisma = raiseMock({ client, submissions: [] });
    await expect(
      raiseService(prisma).raise(ACCOUNTS, dto, NOW),
    ).rejects.toThrow(new NotFoundException('A candidate was not found.'));
  });

  it('refuses a selection when no fee is agreed anywhere', async () => {
    const sub = selectedSubmission(5);
    sub.requirement.feePaise = null;
    sub.requirement.client.feePaise = null;
    const prisma = raiseMock({ client, submissions: [sub] });
    await expect(
      raiseService(prisma).raise(ACCOUNTS, dto, NOW),
    ).rejects.toMatchObject({
      status: 400,
      message:
        'No fee is agreed for Deepa 5. Set one on the requirement or the client first.',
    });
  });

  it('refuses a selection with a zero fee', async () => {
    const sub = selectedSubmission(5, { fee: 0 });
    const prisma = raiseMock({ client, submissions: [sub] });
    await expect(
      raiseService(prisma).raise(ACCOUNTS, dto, NOW),
    ).rejects.toMatchObject({
      status: 400,
      message: 'The agreed fee for Deepa 5 is zero.',
    });
  });

  it('refuses a selection candidate placed with another client', async () => {
    const sub = selectedSubmission(5);
    sub.requirement.clientId = id(999);
    const prisma = raiseMock({ client, submissions: [sub] });
    await expect(
      raiseService(prisma).raise(ACCOUNTS, dto, NOW),
    ).rejects.toMatchObject({
      status: 400,
      message:
        'Deepa 5 was placed with another client. One invoice bills one client.',
    });
  });

  it('refuses a selection candidate still inside billing period', async () => {
    const sub = selectedSubmission(5, {
      selectedAt: '2026-10-10T05:00:00Z',
    });
    sub.requirement.client.billingDays = 30;
    const prisma = raiseMock({ client, submissions: [sub] });
    await expect(
      raiseService(prisma).raise(ACCOUNTS, dto, NOW),
    ).rejects.toThrow(/can be billed from/);
  });

  it('is 409 when the selection submission is already billed on a live invoice', async () => {
    const sub = selectedSubmission(5);
    sub.invoiceLines = [{ invoice: { number: 'FA/26-27/0042' } }] as never;
    const prisma = raiseMock({ client, submissions: [sub] });
    await expect(
      raiseService(prisma).raise(ACCOUNTS, dto, NOW),
    ).rejects.toMatchObject({
      status: 409,
      message: 'Deepa 5 is already billed on FA/26-27/0042.',
    });
  });

  it('is 409 when the selection joining is already billed on a live invoice', async () => {
    const sub = selectedSubmission(5);
    sub.joining = {
      invoiceLines: [{ invoice: { number: 'FA/26-27/0099' } }],
    } as never;
    const prisma = raiseMock({ client, submissions: [sub] });
    await expect(
      raiseService(prisma).raise(ACCOUNTS, dto, NOW),
    ).rejects.toMatchObject({
      status: 409,
      message: 'Deepa 5 is already billed on FA/26-27/0099.',
    });
  });
});

describe('InvoicesService.raise: a lost race', () => {
  const dto = { clientId: CLIENT, joiningIds: [id(1)] };
  const joinings = [billableJoining(1)];
  const prismaError = (code: string) =>
    new Prisma.PrismaClientKnownRequestError('Database refused', {
      code,
      clientVersion: '7.10.0',
    });

  it('turns a unique violation on the write into the "just billed" 409', async () => {
    const create = vi.fn().mockRejectedValue(prismaError('P2002'));
    await expect(
      raiseService(raiseMock({ joinings, create })).raise(ACCOUNTS, dto, NOW),
    ).rejects.toThrow(
      new ConflictException(
        'One of these candidates was just billed on another invoice. Refresh and try again.',
      ),
    );
  });

  it('rethrows every other database error untouched', async () => {
    const boom = prismaError('P2003');
    const create = vi.fn().mockRejectedValue(boom);
    await expect(
      raiseService(raiseMock({ joinings, create })).raise(ACCOUNTS, dto, NOW),
    ).rejects.toBe(boom);
  });
});

describe('InvoicesService.void', () => {
  const INVOICE = id(900);

  /** A detail row for the re-read `void` ends with. */
  const voidedRow = () => ({
    ...createdInvoice({
      data: {
        clientId: CLIENT,
        clientName: 'Deepa Textiles',
        invoiceDate: new Date('2026-10-01T00:00:00.000Z'),
        dueDate: new Date('2026-10-31T00:00:00.000Z'),
        subtotalPaise: 1000,
        cgstPaise: 90,
        sgstPaise: 90,
        igstPaise: 0,
        totalPaise: 1180,
        lines: { create: [] },
      },
    }),
    status: 'VOID',
    voided: {
      reason: 'Wrong client',
      createdAt: new Date('2026-10-13T06:00:00Z'),
      voidedBy: { id: ME, name: 'Deepa' },
    },
  });

  /**
   * A Prisma mock whose `$transaction` runs the callback with `tx`. `calls` records the order the
   * statements ran in, so the lock can be shown to come first.
   */
  function voidMock(
    over: {
      status?: 'ISSUED' | 'VOID' | null;
      settled?: number;
      updated?: number;
      notes?: number;
      siteKey?: string;
    } = {},
  ) {
    const calls: string[] = [];
    const status = over.status === undefined ? 'ISSUED' : over.status;
    const tx = {
      $queryRaw: vi.fn().mockImplementation(async () => {
        calls.push('lock');
        return [{ settledPaise: over.settled ?? 0 }];
      }),
      invoice: {
        updateMany: vi.fn().mockImplementation(async () => {
          calls.push('invoice.updateMany');
          return { count: over.updated ?? 1 };
        }),
      },
      invoiceNote: { count: vi.fn().mockResolvedValue(over.notes ?? 0) },
      staffingExtra: {
        findMany: vi.fn().mockResolvedValue([]),
        updateMany: vi.fn(),
      },
      staffingExtraChange: { createMany: vi.fn() },
      invoiceLine: {
        updateMany: vi.fn().mockImplementation(async () => {
          calls.push('invoiceLine.updateMany');
          return { count: 2 };
        }),
      },
      invoiceVoid: {
        create: vi.fn().mockImplementation(async () => {
          calls.push('invoiceVoid.create');
          return { id: id(1) };
        }),
      },
    };
    const findFirst = vi
      .fn()
      .mockImplementation(async (args: { select: object }) => {
        // The first read is the status check; the last is findOne's detail row.
        if ('clientId' in args.select && 'siteKey' in args.select) {
          return status === null
            ? null
            : { status, clientId: id(9), siteKey: over.siteKey ?? '' };
        }
        return voidedRow();
      });
    const prisma = {
      invoice: { findFirst },
      payment: {
        aggregate: vi
          .fn()
          .mockResolvedValue({ _sum: { amountPaise: null, tdsPaise: null } }),
      },
      invoiceNote: {
        aggregate: vi.fn().mockResolvedValue({ _sum: { totalPaise: null } }),
      },
      $transaction: vi
        .fn()
        .mockImplementation(async (fn: (t: typeof tx) => Promise<unknown>) =>
          fn(tx),
        ),
    };
    return { prisma, tx, calls, findFirst };
  }

  it('is 404 outside the caller scope (the scope is in the query) and opens no transaction', async () => {
    const { prisma, findFirst } = voidMock({ status: null });
    await expect(
      raiseService(prisma).void(
        {
          agencyId: '00000000-0000-4000-8000-000000000001',
          id: ME,
          role: 'MANAGER',
        },
        INVOICE,
        'x',
        NOW,
      ),
    ).rejects.toThrow(new NotFoundException('This invoice was not found.'));
    const args = findFirst.mock.calls[0]?.[0] as { where: { AND: object[] } };
    expect(args.where.AND).toEqual([
      { id: INVOICE },
      { client: { managerId: ME } },
    ]);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it("takes the client's row lock before the invoice's for a site invoice, so it never races a sibling raise (T-910)", async () => {
    const { prisma, tx, calls } = voidMock({ siteKey: 'pune' });
    await raiseService(prisma).void(ACCOUNTS, INVOICE, 'Wrong site', NOW);
    expect(calls.slice(0, 2)).toEqual(['lock', 'lock']);
    const [first, ...clientValues] = tx.$queryRaw.mock.calls[0] as [
      TemplateStringsArray,
      ...unknown[],
    ];
    expect(first.join('?')).toContain('"clients"');
    expect(first.join('?')).toContain('FOR UPDATE');
    expect(clientValues).toEqual([id(9)]);
    const [second] = tx.$queryRaw.mock.calls[1] as [TemplateStringsArray];
    expect(second.join('?')).toContain('"invoices"');
  });

  it('is 409 when the invoice is already void, without opening a transaction', async () => {
    const { prisma } = voidMock({ status: 'VOID' });
    await expect(
      raiseService(prisma).void(ACCOUNTS, INVOICE, 'again', NOW),
    ).rejects.toThrow(new ConflictException('This invoice is already void.'));
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('refuses while a credit or debit note is raised against it, and changes nothing', async () => {
    const { prisma, tx } = voidMock({ notes: 1 });
    await expect(
      raiseService(prisma).void(ACCOUNTS, INVOICE, 'x', NOW),
    ).rejects.toThrow(ConflictException);
    expect(tx.invoiceNote.count).toHaveBeenCalledWith({
      where: { invoiceId: INVOICE },
    });
    expect(tx.invoice.updateMany).not.toHaveBeenCalled();
    expect(tx.invoiceVoid.create).not.toHaveBeenCalled();
  });

  it('locks the invoice row FOR UPDATE first, then voids, archives the lines and writes the audit row', async () => {
    const { prisma, tx, calls } = voidMock();
    const result = await raiseService(prisma).void(
      ACCOUNTS,
      INVOICE,
      'Wrong client',
      NOW,
    );

    expect(calls).toEqual([
      'lock',
      'invoice.updateMany',
      'invoiceLine.updateMany',
      'invoiceVoid.create',
    ]);
    // The tagged template: its text holds the lock, its values only the id.
    const [strings, ...values] = tx.$queryRaw.mock.calls[0] as [
      TemplateStringsArray,
      ...unknown[],
    ];
    expect(strings.join('?')).toContain('FOR UPDATE');
    expect(strings.join('?')).toContain('"invoices"');
    expect(values).toEqual([INVOICE]);

    expect(tx.invoice.updateMany).toHaveBeenCalledWith({
      where: { id: INVOICE, status: 'ISSUED' },
      data: { status: 'VOID' },
    });
    const lines = tx.invoiceLine.updateMany.mock.calls[0]?.[0] as {
      where: object;
      data: { archivedAt: Date };
    };
    expect(lines.where).toEqual({ invoiceId: INVOICE, archivedAt: null });
    expect(lines.data.archivedAt).toBeInstanceOf(Date);
    const auditCall = tx.invoiceVoid.create.mock.calls[0]?.[0] as {
      data: Record<string, unknown>;
    };
    const audit = auditCall.data;
    expect(audit).toMatchObject({
      invoiceId: INVOICE,
      reason: 'Wrong client',
      voidedById: ME,
    });
    // The audit row and the archived lines carry the same instant.
    expect(audit.createdAt).toEqual(lines.data.archivedAt);

    expect(result.status).toBe('VOID');
    expect(result.outstandingPaise).toBe(0);
    expect(result.standing).toBe('VOID');
    expect(result.voided).toMatchObject({
      reason: 'Wrong client',
      voidedBy: { id: ME },
    });
  });

  it('takes the reason and the voiding person from the arguments, not the invoice', async () => {
    const { prisma, tx } = voidMock();
    await raiseService(prisma).void(
      {
        agencyId: '00000000-0000-4000-8000-000000000001',
        id: id(42),
        role: 'BOSS',
      },
      INVOICE,
      'Duplicate',
      NOW,
    );
    expect(tx.invoiceVoid.create.mock.calls[0]?.[0]).toMatchObject({
      data: { reason: 'Duplicate', voidedById: id(42) },
    });
  });

  it('refuses while payments are recorded and changes nothing', async () => {
    const { prisma, tx, calls } = voidMock({ settled: 1 });
    await expect(
      raiseService(prisma).void(ACCOUNTS, INVOICE, 'x', NOW),
    ).rejects.toThrow(
      new ConflictException(
        'Payments are recorded against this invoice. Reverse them before voiding it.',
      ),
    );
    expect(calls).toEqual(['lock']);
    expect(tx.invoice.updateMany).not.toHaveBeenCalled();
    expect(tx.invoiceLine.updateMany).not.toHaveBeenCalled();
    expect(tx.invoiceVoid.create).not.toHaveBeenCalled();
  });

  it('is 409 when a racing void won between the read and the lock, and archives nothing', async () => {
    const { prisma, tx } = voidMock({ updated: 0 });
    await expect(
      raiseService(prisma).void(ACCOUNTS, INVOICE, 'x', NOW),
    ).rejects.toThrow(
      new ConflictException(
        'Someone else just voided this invoice. Refresh to see it.',
      ),
    );
    expect(tx.invoiceLine.updateMany).not.toHaveBeenCalled();
    expect(tx.invoiceVoid.create).not.toHaveBeenCalled();
  });

  it('a second void after the first is 409 and writes no second audit row', async () => {
    const first = voidMock();
    await raiseService(first.prisma).void(ACCOUNTS, INVOICE, 'x', NOW);
    const second = voidMock({ status: 'VOID' });
    await expect(
      raiseService(second.prisma).void(ACCOUNTS, INVOICE, 'x', NOW),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(second.tx.invoiceVoid.create).not.toHaveBeenCalled();
  });
});

describe('InvoicesService.list', () => {
  let findMany: ReturnType<typeof vi.fn>;
  let count: ReturnType<typeof vi.fn>;
  let aggregate: ReturnType<typeof vi.fn>;
  let prisma: PrismaService;
  let service: InvoicesService;

  const summaryItem = {
    id: id(100),
    code: 42,
    clientId: CLIENT,
    clientName: 'Deepa Textiles',
    invoiceDate: new Date('2026-10-01T00:00:00.000Z'),
    dueDate: new Date('2026-10-31T00:00:00.000Z'),
    subtotalPaise: 1_000_000,
    cgstPaise: 90_000,
    sgstPaise: 90_000,
    igstPaise: 0,
    totalPaise: 1_180_000,
    settledPaise: 0,
    status: 'ISSUED' as const,
    createdAt: new Date('2026-10-01T05:00:00.000Z'),
    _count: { lines: 1 },
    lines: [{ candidateName: 'Deepa', requirementTitle: 'Telecaller' }],
  };

  beforeEach(() => {
    findMany = vi.fn().mockResolvedValue([summaryItem]);
    count = vi.fn().mockResolvedValue(1);
    aggregate = vi.fn().mockResolvedValue({
      _sum: { totalPaise: 1_180_000, settledPaise: 0 },
    });
    prisma = {
      invoice: {
        findMany,
        count,
        aggregate,
        fields: {
          totalPaise: 'totalPaise',
          settledPaise: 'settledPaise',
          invoiceDate: 'invoiceDate',
          dueDate: 'dueDate',
          code: 'code',
          status: 'status',
        },
      },
      $transaction: vi.fn((promises: unknown[]) => Promise.all(promises)),
    } as unknown as PrismaService;
    service = new InvoicesService(prisma, settings, noRevisions);
  });

  it('returns formatted invoices and totals for default query', async () => {
    const result = await service.list(ACCOUNTS, { page: 1, pageSize: 20 }, NOW);
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({
      id: id(100),
      code: 42,
      subtotalPaise: 1_000_000,
      totalPaise: 1_180_000,
      standing: expect.any(String),
      firstLine: { candidateName: 'Deepa', requirementTitle: 'Telecaller' },
    });
    expect(result.total).toBe(1);
    expect(result.invoicedPaise).toBe(1_180_000);
    expect(result.outstandingPaise).toBe(1_180_000);
  });

  it('filters by standing, clientId and outstanding', async () => {
    await service.list(
      ACCOUNTS,
      {
        page: 1,
        pageSize: 10,
        standing: 'OVERDUE',
        clientId: CLIENT,
        outstanding: true,
      },
      NOW,
    );

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: expect.arrayContaining([
            { clientId: CLIENT },
            expect.objectContaining({ status: 'ISSUED' }),
            expect.objectContaining({
              status: 'ISSUED',
              settledPaise: expect.anything(),
            }),
          ]),
        },
      }),
    );
  });

  it('filters by date range from and to', async () => {
    await service.list(
      ACCOUNTS,
      {
        page: 1,
        pageSize: 10,
        from: '2026-10-01',
        to: '2026-10-15',
      },
      NOW,
    );

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: expect.arrayContaining([
            { invoiceDate: { gte: expect.any(Date) } },
            { invoiceDate: { lte: expect.any(Date) } },
          ]),
        },
      }),
    );
  });

  it('filters by search q matching client or line details', async () => {
    await service.list(
      ACCOUNTS,
      {
        page: 1,
        pageSize: 10,
        q: 'Telecaller',
      },
      NOW,
    );

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: expect.arrayContaining([
            expect.objectContaining({
              OR: expect.arrayContaining([
                { clientName: { contains: 'Telecaller', mode: 'insensitive' } },
              ]),
            }),
          ]),
        },
      }),
    );
  });

  it('filters by search q with the statutory number as text', async () => {
    await service.list(
      ACCOUNTS,
      { page: 1, pageSize: 10, q: 'FA/26-27/0042' },
      NOW,
    );

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: expect.arrayContaining([
            expect.objectContaining({
              OR: expect.arrayContaining([
                { number: { contains: 'FA/26-27/0042', mode: 'insensitive' } },
              ]),
            }),
          ]),
        },
      }),
    );
  });

  it('filters by search q with invoice code', async () => {
    await service.list(
      ACCOUNTS,
      {
        page: 1,
        pageSize: 10,
        q: 'INV-0042',
      },
      NOW,
    );

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: expect.arrayContaining([
            expect.objectContaining({
              OR: expect.arrayContaining([{ code: 42 }]),
            }),
          ]),
        },
      }),
    );
  });
});

describe('InvoicesService.findOne', () => {
  let findFirst: ReturnType<typeof vi.fn>;
  let paymentAggregate: ReturnType<typeof vi.fn>;
  let prisma: PrismaService;
  let service: InvoicesService;

  const detailItem = {
    id: id(100),
    code: 42,
    clientId: CLIENT,
    clientName: 'Deepa Textiles',
    clientGstin: '27BBBBB1111B1Z5',
    companyGstin: COMPANY_GSTIN,
    interState: false,
    invoiceDate: new Date('2026-10-01T00:00:00.000Z'),
    dueDate: new Date('2026-10-31T00:00:00.000Z'),
    subtotalPaise: 1_000_000,
    gstRatePercent: 18,
    cgstPaise: 90_000,
    sgstPaise: 90_000,
    igstPaise: 0,
    totalPaise: 1_180_000,
    settledPaise: 500_000,
    status: 'ISSUED' as const,
    notes: 'Payment within 30 days',
    createdAt: new Date('2026-10-01T05:00:00.000Z'),
    createdBy: { id: ME, name: 'Deepa' },
    _count: { lines: 1 },
    lines: [
      {
        id: id(200),
        joiningId: id(1),
        submissionId: null,
        candidateName: 'Deepa',
        requirementTitle: 'Telecaller',
        joiningDate: new Date('2026-09-01T00:00:00.000Z'),
        selectedOn: null,
        feePaise: 1_000_000,
      },
    ],
    voided: null,
    eligibilityOverride: null,
  };

  beforeEach(() => {
    findFirst = vi.fn().mockResolvedValue(detailItem);
    paymentAggregate = vi.fn().mockResolvedValue({
      _sum: { amountPaise: 400_000, tdsPaise: 100_000 },
    });
    prisma = {
      invoice: { findFirst },
      payment: { aggregate: paymentAggregate },
      invoiceNote: {
        aggregate: vi.fn().mockResolvedValue({ _sum: { totalPaise: 25_000 } }),
      },
    } as unknown as PrismaService;
    service = new InvoicesService(prisma, settings, noRevisions);
  });

  it('returns invoice detail including line items and payment totals', async () => {
    const result = await service.findOne(ACCOUNTS, id(100), NOW);
    expect(result).toMatchObject({
      id: id(100),
      code: 42,
      receivedPaise: 400_000,
      tdsPaise: 100_000,
      debitOwedPaise: 25_000,
      voided: null,
      lines: [
        expect.objectContaining({
          candidateName: 'Deepa',
          joiningDate: '2026-09-01',
          feePaise: 1_000_000,
        }),
      ],
    });
  });

  it('formats voided details when invoice is void', async () => {
    findFirst.mockResolvedValueOnce({
      ...detailItem,
      status: 'VOID',
      voided: {
        reason: 'Wrong fee',
        voidedBy: { id: ME, name: 'Deepa' },
        createdAt: new Date('2026-10-05T12:00:00.000Z'),
      },
    });

    const result = await service.findOne(ACCOUNTS, id(100), NOW);
    expect(result.status).toBe('VOID');
    expect(result.debitOwedPaise).toBe(0);
    expect(result.voided).toEqual({
      reason: 'Wrong fee',
      voidedBy: { id: ME, name: 'Deepa' },
      voidedAt: '2026-10-05T12:00:00.000Z',
    });
  });

  it('throws 404 when invoice is not found or out of scope', async () => {
    findFirst.mockResolvedValueOnce(null);
    await expect(service.findOne(ACCOUNTS, id(999), NOW)).rejects.toThrow(
      NotFoundException,
    );
  });
});

describe('InvoicesService.billable', () => {
  it('returns mapped billable joinings and selections', async () => {
    const joiningRow = {
      id: id(10),
      submissionId: id(100),
      joiningDate: new Date('2026-09-01T00:00:00.000Z'),
      billingDays: 0,
      submission: {
        candidate: { id: id(1), name: 'Candidate 1' },
        requirement: {
          id: id(2),
          title: 'Dev',
          approvalStatus: 'APPROVED',
          commercialStatus: 'APPROVED',
          feePaise: 500_000,
          client: {
            id: CLIENT,
            name: 'Acme',
            billingDays: 0,
            gstin: '27BBBBB1111B1Z5',
            feeModel: 'PER_JOINING' as const,
            feePaise: 500_000,
          },
        },
      },
    };

    const selectionRow = {
      id: id(20),
      candidate: { id: id(3), name: 'Candidate 2' },
      requirement: {
        id: id(4),
        title: 'QA',
        feePaise: 400_000,
        client: {
          id: CLIENT,
          name: 'Acme',
          billingDays: 0,
          gstin: '27BBBBB1111B1Z5',
          feeModel: 'PER_SELECTION' as const,
          feePaise: 400_000,
        },
      },
      stageChanges: [{ createdAt: new Date('2026-09-05T05:00:00.000Z') }],
    };

    const queryRaw = vi
      .fn()
      .mockResolvedValueOnce([{ total: 2 }])
      .mockResolvedValueOnce([
        { kind: 'JOINING', id: id(10) },
        { kind: 'SELECTION', id: id(20) },
      ]);

    const tx = {
      $queryRaw: queryRaw,
      joining: { findMany: vi.fn().mockResolvedValue([joiningRow]) },
      submission: { findMany: vi.fn().mockResolvedValue([selectionRow]) },
    };

    const prisma = {
      $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
    } as unknown as PrismaService;

    const service = new InvoicesService(prisma, settings, noRevisions);
    const result = await service.billable(
      ACCOUNTS,
      { page: 1, pageSize: 10 },
      NOW,
    );

    expect(result.items).toHaveLength(2);
    expect(result.items[0]).toMatchObject({
      feeModel: 'PER_JOINING',
      joiningId: id(10),
      feePaise: 500_000,
    });
    expect(result.items[1]).toMatchObject({
      feeModel: 'PER_SELECTION',
      submissionId: id(20),
      feePaise: 400_000,
    });
    expect(result.total).toBe(2);
  });

  it('marks blockedReason when fee is missing, zero, or client gstin is missing', async () => {
    const unbillableJoining = {
      id: id(30),
      submissionId: id(130),
      joiningDate: new Date('2026-09-01T00:00:00.000Z'),
      billingDays: 0,
      submission: {
        candidate: { id: id(31), name: 'Candidate 31' },
        requirement: {
          id: id(32),
          title: 'Dev',
          approvalStatus: 'APPROVED',
          commercialStatus: 'APPROVED',
          feePaise: null,
          client: {
            id: CLIENT,
            name: 'NoFee Client',
            billingDays: 0,
            gstin: '27BBBBB1111B1Z5',
            feeModel: 'PER_JOINING' as const,
            feePaise: null,
          },
        },
      },
    };

    const zeroFeeJoining = {
      id: id(40),
      submissionId: id(140),
      joiningDate: new Date('2026-09-01T00:00:00.000Z'),
      billingDays: 0,
      submission: {
        candidate: { id: id(41), name: 'Candidate 41' },
        requirement: {
          id: id(42),
          title: 'Dev',
          approvalStatus: 'APPROVED',
          commercialStatus: 'APPROVED',
          feePaise: 0,
          client: {
            id: CLIENT,
            name: 'ZeroFee Client',
            billingDays: 0,
            gstin: '27BBBBB1111B1Z5',
            feeModel: 'PER_JOINING' as const,
            feePaise: null,
          },
        },
      },
    };

    const noGstinJoining = {
      id: id(50),
      submissionId: id(150),
      joiningDate: new Date('2026-09-01T00:00:00.000Z'),
      billingDays: 0,
      submission: {
        candidate: { id: id(51), name: 'Candidate 51' },
        requirement: {
          id: id(52),
          title: 'Dev',
          approvalStatus: 'APPROVED',
          commercialStatus: 'APPROVED',
          feePaise: 100_000,
          client: {
            id: CLIENT,
            name: 'NoGstin Client',
            billingDays: 0,
            gstin: null,
            feeModel: 'PER_JOINING' as const,
            feePaise: null,
          },
        },
      },
    };

    const queryRaw = vi
      .fn()
      .mockResolvedValueOnce([{ total: 3 }])
      .mockResolvedValueOnce([
        { kind: 'JOINING', id: id(30) },
        { kind: 'JOINING', id: id(40) },
        { kind: 'JOINING', id: id(50) },
      ]);

    const tx = {
      $queryRaw: queryRaw,
      joining: {
        findMany: vi
          .fn()
          .mockResolvedValue([
            unbillableJoining,
            zeroFeeJoining,
            noGstinJoining,
          ]),
      },
      submission: { findMany: vi.fn().mockResolvedValue([]) },
    };

    const prisma = {
      $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
    } as unknown as PrismaService;

    const service = new InvoicesService(prisma, settings, noRevisions);
    const result = await service.billable(
      ACCOUNTS,
      { page: 1, pageSize: 10 },
      NOW,
    );

    expect(result.items).toHaveLength(3);
    expect(result.items[0].blockedReason).toBe(
      'No fee is agreed. Set one on the requirement or the client.',
    );
    expect(result.items[1].blockedReason).toBe('The agreed fee is zero.');
    expect(result.items[2].blockedReason).toBe(
      "Add NoGstin Client's GSTIN on the client.",
    );
  });
});

describe('InvoicesService.raise: statutory details (T-518, D-098)', () => {
  const joinings = [billableJoining(1, { fee: 1_000_000 })];
  const dto = { clientId: CLIENT, joiningIds: [id(1)] };

  it('copies the company values and writes the derived ones onto the invoice', async () => {
    const prisma = raiseMock({
      joinings,
      client: clientRow({ gstin: OTHER_STATE_GSTIN }),
    });
    const result = await raiseService(prisma).raise(ACCOUNTS, dto, NOW);
    // Subtotal 10,000.00 + 1,800.00 IGST.
    expect(written(prisma)).toMatchObject({
      companyName: 'Deepa Staffing Private Limited',
      companyAddress: '12 Test Road, Pune, Maharashtra 411001',
      companyPan: 'AAPFU0939F',
      clientAddress: '7 Sample Lane, Pune',
      clientPan: 'BBBBB1111B',
      placeOfSupply: 'Karnataka (29)',
      sacCode: '998512',
      totalInWords: 'Rupees Eleven Thousand Eight Hundred Only',
      bankHolder: 'Deepa Staffing Private Limited',
      bankName: 'Test Bank',
      bankBranch: 'Pune Main',
      bankAccountNumber: '000123456789',
      bankIfsc: 'TEST0000001',
      terms: 'Payment within 30 days.',
      signatoryName: 'Deepa',
      signatoryTitle: 'Director',
    });
    expect(result.statutory).toMatchObject({
      companyPan: 'AAPFU0939F',
      placeOfSupply: 'Karnataka (29)',
      totalInWords: 'Rupees Eleven Thousand Eight Hundred Only',
    });
  });

  it('is a 400 naming the missing company values, and writes nothing', async () => {
    const prisma = raiseMock({
      joinings,
      company: { legalName: null, bankIfsc: null, sacCode: null },
    });
    await expect(
      raiseService(prisma).raise(ACCOUNTS, dto, NOW),
    ).rejects.toThrow(
      "Add First Attempt's legal name, IFSC, HSN/SAC code in Settings",
    );
    expect(prisma.invoice.create).not.toHaveBeenCalled();
  });

  it('is a 400 naming the client when it has no address, and writes nothing', async () => {
    const prisma = raiseMock({
      joinings,
      client: clientRow({ address: null }),
    });
    await expect(
      raiseService(prisma).raise(ACCOUNTS, dto, NOW),
    ).rejects.toThrow(
      new BadRequestException(
        "Add Deepa Textiles's address on the client before raising an invoice.",
      ),
    );
    expect(prisma.invoice.create).not.toHaveBeenCalled();
  });

  it('reads the company address and bank from the settings row, never from the request', async () => {
    const prisma = raiseMock({ joinings });
    await raiseService(prisma).raise(
      ACCOUNTS,
      {
        ...dto,
        companyName: 'Someone Else',
        totalInWords: 'Rupees One Only',
        bankIfsc: 'EVIL0000001',
      } as typeof dto,
      NOW,
    );
    expect(written(prisma)).toMatchObject({
      companyName: 'Deepa Staffing Private Limited',
      bankIfsc: 'TEST0000001',
      totalInWords: 'Rupees Eleven Thousand Eight Hundred Only',
    });
  });
});

describe('InvoicesService.accountingExport', () => {
  const query = {
    kind: 'SALES' as const,
    target: 'TALLY' as const,
    from: '2026-04-01',
    to: '2026-04-30',
  };
  const row = {
    number: 'FA/26-27/0001',
    code: 1,
    invoiceDate: new Date('2026-04-05T00:00:00Z'),
    dueDate: new Date('2026-05-05T00:00:00Z'),
    clientName: 'Deepa Textiles',
    clientGstin: '27BBBBB1111B1Z5',
    placeOfSupply: null,
    sacCode: null,
    costCentre: null,
    taxTreatment: 'STANDARD',
    subtotalPaise: 100_000,
    cgstPaise: 9_000,
    sgstPaise: 9_000,
    igstPaise: 0,
    totalPaise: 118_000,
    status: 'ISSUED',
  };
  const accounts = {
    agencyId: '00000000-0000-4000-8000-000000000001',
    id: ME,
    role: 'ACCOUNTS' as const,
  };
  const run = (
    found: unknown[],
    q: Partial<typeof query> = {},
    caller: {
      agencyId: string;
      id: string;
      role: 'ACCOUNTS' | 'MANAGER';
    } = accounts,
  ) => {
    const findMany = vi.fn().mockResolvedValue(found);
    const svc = new InvoicesService(
      { invoice: { findMany } } as unknown as PrismaService,
      settings,
      noRevisions,
    );
    return {
      findMany,
      result: () => svc.accountingExport(caller, { ...query, ...q }),
    };
  };

  it('refuses more than the row cap with a sentence, never a cut-short file', async () => {
    const { result } = run(Array(ACCOUNTING_EXPORT_MAX_ROWS + 1).fill(row));
    await expect(result()).rejects.toThrow(/more than 5000 rows/);
  });

  it('accepts exactly the row cap', async () => {
    const { result } = run(Array(ACCOUNTING_EXPORT_MAX_ROWS).fill(row));
    expect((await result()).rowCount).toBe(ACCOUNTING_EXPORT_MAX_ROWS);
  });

  it('accepts 366 days and refuses 367', async () => {
    const ok = run([], { from: '2026-01-01', to: '2026-12-31' });
    await expect(ok.result()).resolves.toMatchObject({ rowCount: 0 });
    const long = run([], { from: '2026-01-01', to: '2027-01-02' });
    await expect(long.result()).rejects.toThrow(/at most 366 days/);
  });

  it('refuses a reversed range', async () => {
    await expect(
      run([], { from: '2026-05-01', to: '2026-04-01' }).result(),
    ).rejects.toThrow(/cannot be before/);
  });

  it('writes a void invoice with every amount 0.00', async () => {
    const { result } = run([{ ...row, status: 'VOID' }]);
    const [, line] = (await result()).csv.split('\r\n');
    expect(line).toContain(',0.00,0.00,0.00,0.00,');
    expect(line.endsWith(',Cancelled,,Taxable at the standard rate,0.00')).toBe(
      true,
    );
  });

  it('reads under the invoice scope of the caller', async () => {
    const { findMany, result } = run(
      [],
      {},
      {
        agencyId: '00000000-0000-4000-8000-000000000001',
        id: ME,
        role: 'MANAGER',
      },
    );
    await result();
    const where = JSON.stringify(findMany.mock.calls[0][0].where);
    expect(where).toContain(ME);
  });
});

describe('InvoicesService eligibility (T-855, D-240, D-241)', () => {
  const dto = { clientId: CLIENT, joiningIds: [id(1)] };
  const OWNER = {
    agencyId: '00000000-0000-4000-8000-000000000001',
    id: ME,
    role: 'BOSS' as const,
  };
  // 13 Sep + 60 days = 12 Nov: still inside the billing period on NOW (13 Oct).
  const openPeriod = () =>
    billableJoining(1, { joiningDate: '2026-09-13', billingDays: 60 });

  it('lists what fails per candidate and says soft failures need the Owner', async () => {
    const prisma = raiseMock({ joinings: [openPeriod()] });
    const result = await raiseService(prisma).checkEligibility(
      ACCOUNTS,
      dto,
      NOW,
    );
    expect(result).toMatchObject({
      blocked: false,
      needsOverride: true,
      canOverride: false,
      items: [
        {
          submissionId: id(1001),
          candidateName: 'Deepa 1',
          failures: [{ code: 'BILLING_PERIOD_OPEN', severity: 'SOFT' }],
        },
      ],
    });
    expect(prisma.invoice.create).not.toHaveBeenCalled();
  });

  it('reports a candidate that passes with no failures, and an Owner as able to override', async () => {
    const prisma = raiseMock({ joinings: [billableJoining(1)] });
    const result = await raiseService(prisma).checkEligibility(OWNER, dto, NOW);
    expect(result).toMatchObject({
      blocked: false,
      needsOverride: false,
      canOverride: true,
      items: [{ failures: [] }],
    });
  });

  it('marks a hard failure as blocked, with every failure of the candidate', async () => {
    const prisma = raiseMock({
      joinings: [billableJoining(1, { stage: 'SELECTED', fee: null })],
    });
    const result = await raiseService(prisma).checkEligibility(OWNER, dto, NOW);
    expect(result.blocked).toBe(true);
    expect(result.items[0]?.failures.map((f) => f.code)).toEqual([
      'NOT_CONFIRMED',
      'FEE_NOT_AGREED',
    ]);
  });

  it('refuses a soft failure without a reason, and says which', async () => {
    const prisma = raiseMock({ joinings: [openPeriod()] });
    await expect(
      raiseService(prisma).raise(OWNER, dto, NOW),
    ).rejects.toMatchObject({
      status: 400,
      response: {
        code: 'INVOICE_NOT_ELIGIBLE',
        failures: [{ code: 'BILLING_PERIOD_OPEN' }],
      },
    });
    expect(prisma.invoice.create).not.toHaveBeenCalled();
  });

  it('lets the Owner bill past a soft failure with a reason and writes the audit row with the invoice', async () => {
    const prisma = raiseMock({ joinings: [openPeriod()] });
    await raiseService(prisma).raise(
      OWNER,
      { ...dto, overrideReason: 'Client agreed in writing to bill early.' },
      NOW,
    );
    const data = written(prisma) as unknown as {
      eligibilityOverride: { create: object };
    };
    expect(data.eligibilityOverride.create).toEqual({
      reason: 'Client agreed in writing to bill early.',
      failures: [
        {
          code: 'BILLING_PERIOD_OPEN',
          message:
            'Deepa 1 can be billed from 12 Nov 2026, when the billing period ends.',
        },
      ],
      overriddenById: ME,
    });
  });

  it('is 403 when anyone but the Owner gives an override reason', async () => {
    const prisma = raiseMock({ joinings: [openPeriod()] });
    await expect(
      raiseService(prisma).raise(
        ACCOUNTS,
        { ...dto, overrideReason: 'Please.' },
        NOW,
      ),
    ).rejects.toMatchObject({ status: 403 });
    expect(prisma.invoice.create).not.toHaveBeenCalled();
  });

  it('never overrides a hard failure, not even for the Owner', async () => {
    const prisma = raiseMock({ joinings: [billableJoining(1, { fee: null })] });
    await expect(
      raiseService(prisma).raise(
        OWNER,
        { ...dto, overrideReason: 'Bill it anyway.' },
        NOW,
      ),
    ).rejects.toMatchObject({
      status: 400,
      response: { failures: [{ code: 'FEE_NOT_AGREED', severity: 'HARD' }] },
    });
    expect(prisma.invoice.create).not.toHaveBeenCalled();
  });

  it('treats a client on hold as a soft failure the Owner can override', async () => {
    const prisma = raiseMock({
      joinings: [billableJoining(1, { clientStatus: 'ON_HOLD' })],
    });
    await expect(
      raiseService(prisma).raise(OWNER, dto, NOW),
    ).rejects.toMatchObject({
      response: { failures: [{ code: 'CLIENT_NOT_ACTIVE' }] },
    });
    await raiseService(prisma).raise(
      OWNER,
      { ...dto, overrideReason: 'On hold only for new jobs.' },
      NOW,
    );
    expect(prisma.invoice.create).toHaveBeenCalledTimes(1);
  });

  it('writes no audit row when the reason was not needed', async () => {
    const prisma = raiseMock({ joinings: [billableJoining(1)] });
    await raiseService(prisma).raise(
      OWNER,
      { ...dto, overrideReason: 'Not needed.' },
      NOW,
    );
    expect(written(prisma)).not.toHaveProperty('eligibilityOverride');
  });

  it('flags a joining date still ahead, ahead of the billing period', async () => {
    const prisma = raiseMock({
      joinings: [
        billableJoining(1, { joiningDate: '2026-10-20', billingDays: 30 }),
      ],
    });
    const result = await raiseService(prisma).checkEligibility(OWNER, dto, NOW);
    expect(result.items[0]?.failures.map((f) => f.code)).toEqual([
      'JOINING_DATE_NOT_REACHED',
    ]);
  });
});
