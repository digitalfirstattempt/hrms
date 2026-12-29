import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import {
  ACCOUNTING_EXPORT_MAX_ROWS,
  APP_SETTINGS,
  CLIENT_NOT_APPROVED_MESSAGE,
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
  joiningFee,
  selectedOn,
  selectionBillableFrom,
} from './invoices.service.js';
import { STATUTORY_SELECT } from './statutory.js';
import {
  billableSelectionTotal,
  DROPPED_BILLABLE_JOINING,
} from './billable-page.js';
import { billingDueIds, billingDuePage } from './billing-due-page.js';
import { receivablesAgingPage } from './receivables-aging.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import {
  billableJoiningScope,
  billableSubmissionScope,
  paymentScope,
} from '../common/data-scope.js';

/** Settings at their registry defaults, like an Owner who changed nothing. */
const settings = {
  get: vi.fn((key: AppSettingKey) =>
    Promise.resolve(APP_SETTINGS[key].default),
  ),
} as unknown as AppSettingsService;

vi.mock('./billable-page.js', async (original) => ({
  ...(await original<typeof import('./billable-page.js')>()),
  billableSelectionTotal: vi.fn(),
}));
vi.mock('./billing-due-page.js', async (original) => ({
  ...(await original<typeof import('./billing-due-page.js')>()),
  billingDueIds: vi.fn(),
  billingDuePage: vi.fn(),
}));
vi.mock('./receivables-aging.js', () => ({ receivablesAgingPage: vi.fn() }));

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
        approvalStatus: 'APPROVED',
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
  agency: { name: 'First Attempt' },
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
      approvalStatus: 'APPROVED',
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

type Replacements = Record<string, { credited?: boolean }>;

/** `replacementCase` for the already-billed walk (T-2506): each key replaces "Deepa K", billed on FA/26-27/0001. */
function caseTable(replacements: Replacements = {}, openCases: unknown[] = []) {
  return {
    findMany: vi.fn(
      (args: {
        where: { replacementJoiningId: { in: string[] }; OR?: unknown };
      }): Promise<unknown[]> => {
        // The open cases of the page's clients (T-2525).
        if (args.where.OR) return Promise.resolve(openCases);
        return Promise.resolve(
          args.where.replacementJoiningId.in
            .filter((key) => key in replacements)
            .map((key) => ({
              replacementJoiningId: key,
              originalJoiningId: `original of ${key}`,
              originalJoining: {
                invoiceLines: [
                  {
                    id: `line of ${key}`,
                    candidateName: 'Deepa K',
                    feePaise: 1_000_000,
                    invoice: {
                      number: 'FA/26-27/0001',
                      creditDebitNotes: replacements[key]?.credited
                        ? [{ subtotalPaise: 1_000_000, invoiceLineId: null }]
                        : [],
                      lines: [{ id: `line of ${key}`, feePaise: 1_000_000 }],
                    },
                  },
                ],
                submission: { invoiceLines: [] },
              },
            })),
        );
      },
    ),
  };
}

/** A Prisma mock that lets `raise` reach the write; `over` swaps any piece. */
function raiseMock(
  over: {
    company?:
      | {
          [K in Exclude<keyof typeof COMPANY, 'agency'>]?: string | null;
        }
      | null;
    client?: ClientRow | null;
    joinings?: unknown[];
    submissions?: unknown[];
    create?: ReturnType<typeof vi.fn>;
    /** Closed replacement cases with a billed original, by the replacement joining's id (T-2506). */
    replacements?: Replacements;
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
    replacementCase: caseTable(over.replacements),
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

  it.each(['abc', '', '-5', '101'])(
    'refuses to raise when the GST rate setting is %j, with a 400 and no write',
    async (rate) => {
      const prisma = raiseMock({ joinings, seq: 7 });
      const custom = {
        get: vi.fn((key: AppSettingKey) =>
          Promise.resolve(
            key === 'invoices.gstRatePercent'
              ? rate
              : APP_SETTINGS[key].default,
          ),
        ),
      } as unknown as AppSettingsService;
      await expect(
        new InvoicesService(
          prisma as unknown as PrismaService,
          custom,
          noRevisions,
        ).raise(ACCOUNTS, dto, NOW),
      ).rejects.toThrow('GST rate in Settings must be a number from 0 to 100');
      expect(prisma.$transaction).not.toHaveBeenCalled();
    },
  );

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

  describe('a dropped placement (D-22470)', () => {
    /** A Dropped joining whose second read (`DROPPED_BILLABLE_JOINING`) returns `late`. */
    const droppedWith = (late: { id: string }[]) => {
      const prisma = raiseMock({});
      prisma.joining.findMany
        .mockResolvedValueOnce([billableJoining(1, { stage: 'DROPPED' })])
        .mockResolvedValueOnce(late);
      return prisma;
    };
    const failuresOf = async (prisma: ReturnType<typeof raiseMock>) =>
      (
        await raiseService(prisma).checkEligibility(ACCOUNTS, dto, NOW)
      ).items[0]?.failures.map((f) => f.code);

    it('bills a drop after the replacement period, read under the one shared definition', async () => {
      const prisma = droppedWith([{ id: id(1) }]);
      expect(await failuresOf(prisma)).toEqual([]);
      expect(prisma.joining.findMany).toHaveBeenNthCalledWith(2, {
        where: {
          AND: [{ id: { in: [id(1)] } }, DROPPED_BILLABLE_JOINING],
        },
        select: { id: true },
      });
    });

    it('bills a drop on a client with no replacement period (no case opened)', async () => {
      // No period means no case is ever opened, so the joining matches the same definition.
      const prisma = droppedWith([{ id: id(1) }]);
      await expect(
        raiseService(prisma).raise(ACCOUNTS, dto, NOW),
      ).resolves.toBeDefined();
      expect(prisma.invoice.create).toHaveBeenCalledTimes(1);
    });

    it("bills a Full client's drop inside the period, under the same read (T-2523)", async () => {
      // `billable-page.spec.ts` pins which drops the read answers with.
      const prisma = droppedWith([{ id: id(1) }]);
      await raiseService(prisma).raise(ACCOUNTS, dto, NOW);
      expect(written(prisma).lines.create[0]).toMatchObject({
        joiningId: id(1),
        feePaise: 1_000_000,
      });
    });

    it('refuses any other drop inside the replacement period: a replacement is owed, not the fee', async () => {
      const prisma = droppedWith([]);
      expect(await failuresOf(prisma)).toEqual(['NOT_CONFIRMED']);
      await expect(
        raiseService(droppedWith([])).raise(ACCOUNTS, dto, NOW),
      ).rejects.toMatchObject({
        status: 400,
        response: { code: 'INVOICE_NOT_ELIGIBLE' },
      });
    });

    it('refuses an archived dropped placement (the shared definition needs a live submission)', async () => {
      const prisma = raiseMock({});
      prisma.joining.findMany
        .mockResolvedValueOnce([
          {
            ...billableJoining(1, { stage: 'DROPPED' }),
            submission: {
              ...billableJoining(1, { stage: 'DROPPED' }).submission,
              archivedAt: new Date('2026-10-01T00:00:00.000Z'),
            },
          },
        ])
        .mockResolvedValueOnce([]);
      expect(await failuresOf(prisma)).toEqual(['NOT_CONFIRMED']);
    });

    it('does not read drops when no row asked for is Dropped', async () => {
      const prisma = raiseMock({ joinings: [billableJoining(1)] });
      expect(await failuresOf(prisma)).toEqual([]);
      expect(prisma.joining.findMany).toHaveBeenCalledTimes(1);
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

  it('says the job fee is waiting for approval, not that none is agreed (T-2508)', async () => {
    const row = billableJoining(1, { fee: 1_000_000 });
    Object.assign(row.submission.requirement, { commercialStatus: 'PENDING' });
    Object.assign(row, { rateSnapshotAt: null });
    const { run } = raiseWith(row);
    await expect(run()).rejects.toMatchObject({
      status: 400,
      message: 'Deepa 1: Fee is waiting for approval.',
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

describe('InvoicesService.raise: a replacement whose original is billed (T-2506, D-22506)', () => {
  const dto = { clientId: CLIENT, joiningIds: [id(1), id(2)] };
  const joinings = [billableJoining(1), billableJoining(2)];
  const marked = { [id(2)]: {} };

  it('is a 409 with the code, the sentence and the candidates, and writes nothing', async () => {
    const prisma = raiseMock({ joinings, replacements: marked });
    const error: unknown = await raiseService(prisma)
      .raise(ACCOUNTS, dto, NOW)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).getResponse()).toEqual({
      message:
        'Deepa 2 is a replacement for Deepa K, already billed on FA/26-27/0001. Confirm to bill the full fee again.',
      code: 'REPLACEMENT_ALREADY_BILLED',
      replacements: [
        {
          submissionId: id(1002),
          candidateName: 'Deepa 2',
          originalCandidateName: 'Deepa K',
          invoiceNumber: 'FA/26-27/0001',
        },
      ],
    });
    expect(prisma.invoice.create).not.toHaveBeenCalled();
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it('counts the other marked candidates in the sentence', async () => {
    const prisma = raiseMock({
      joinings,
      replacements: { [id(1)]: {}, [id(2)]: {} },
    });
    await expect(
      raiseService(prisma).raise(ACCOUNTS, dto, NOW),
    ).rejects.toThrow('(and 1 more like this)');
  });

  it('is refused when the flag is false', async () => {
    const prisma = raiseMock({ joinings, replacements: marked });
    await expect(
      raiseService(prisma).raise(
        ACCOUNTS,
        { ...dto, confirmReplacementBilling: false },
        NOW,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('is refused from an approved draft too, before the draft step runs', async () => {
    const prisma = raiseMock({ joinings, replacements: marked });
    const step = vi.fn();
    await expect(
      raiseService(prisma).raise(ACCOUNTS, dto, NOW, step),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(step).not.toHaveBeenCalled();
  });

  it('bills the full fee once Accounts confirms, and keeps the original line on the marked line only', async () => {
    const prisma = raiseMock({ joinings, replacements: marked });
    await raiseService(prisma).raise(
      ACCOUNTS,
      { ...dto, confirmReplacementBilling: true },
      NOW,
    );
    const { lines, subtotalPaise } = written(prisma);
    expect(subtotalPaise).toBe(2_000_000);
    expect(lines.create[0]).not.toHaveProperty('replacesBilledLineId');
    expect(lines.create[1]).toMatchObject({
      joiningId: id(2),
      feePaise: 1_000_000,
      replacesBilledLineId: `line of ${id(2)}`,
    });
  });

  it('stores nothing when the flag is sent for candidates who replace nobody', async () => {
    const prisma = raiseMock({ joinings });
    await raiseService(prisma).raise(
      ACCOUNTS,
      { ...dto, confirmReplacementBilling: true },
      NOW,
    );
    for (const line of written(prisma).lines.create) {
      expect(line).not.toHaveProperty('replacesBilledLineId');
    }
  });

  it('bills as before once the original is credited for the replacement', async () => {
    const prisma = raiseMock({
      joinings,
      replacements: { [id(2)]: { credited: true } },
    });
    await raiseService(prisma).raise(ACCOUNTS, dto, NOW);
    expect(written(prisma).lines.create[1]).not.toHaveProperty(
      'replacesBilledLineId',
    );
  });

  it('answers an eligibility failure first, confirmed or not', async () => {
    const prisma = raiseMock({
      joinings: [billableJoining(1), billableJoining(2, { fee: null })],
      replacements: marked,
    });
    const error: unknown = await raiseService(prisma)
      .raise(ACCOUNTS, { ...dto, confirmReplacementBilling: true }, NOW)
      .catch((e: unknown) => e);
    expect((error as BadRequestException).getResponse()).toMatchObject({
      code: 'INVOICE_NOT_ELIGIBLE',
    });
    expect(prisma.replacementCase.findMany).not.toHaveBeenCalled();
  });

  it('guards a per-selection candidate through their joining, and skips one with no joining', async () => {
    const client = clientRow({ feeModel: 'PER_SELECTION' });
    const body = { clientId: CLIENT, submissionIds: [id(5), id(6)] };
    const submissions = [
      {
        ...selectedSubmission(5, { stage: 'JOINED' }),
        joining: { id: id(55), invoiceLines: [] },
      },
      selectedSubmission(6),
    ];
    const replacements = { [id(55)]: {} };
    const refused = raiseMock({ client, submissions, replacements });
    await expect(
      raiseService(refused).raise(ACCOUNTS, body, NOW),
    ).rejects.toThrow('Deepa 5 is a replacement for Deepa K');
    expect(
      refused.replacementCase.findMany.mock.calls[0]?.[0].where
        .replacementJoiningId,
    ).toEqual({ in: [id(55)] });

    const prisma = raiseMock({ client, submissions, replacements });
    await raiseService(prisma).raise(
      ACCOUNTS,
      { ...body, confirmReplacementBilling: true },
      NOW,
    );
    const { create } = written(prisma).lines;
    expect(create[0]).toMatchObject({
      submissionId: id(5),
      replacesBilledLineId: `line of ${id(55)}`,
    });
    expect(create[1]).not.toHaveProperty('replacesBilledLineId');
  });
});

describe('InvoicesService.raise: a lost race', () => {
  const dto = { clientId: CLIENT, joiningIds: [id(1)] };
  const joinings = [billableJoining(1)];
  const prismaError = (code: string, meta?: Record<string, unknown>) =>
    new Prisma.PrismaClientKnownRequestError('Database refused', {
      code,
      clientVersion: '7.10.0',
      meta,
    });

  it('turns a unique violation on the write into the "just billed" 409', async () => {
    const create = vi
      .fn()
      .mockRejectedValue(
        prismaError('P2002', { target: 'invoice_lines_joiningId_key' }),
      );
    await expect(
      raiseService(raiseMock({ joinings, create })).raise(ACCOUNTS, dto, NOW),
    ).rejects.toThrow(
      new ConflictException(
        'One of these candidates was just billed on another invoice. Refresh and try again.',
      ),
    );
  });

  it('rethrows a unique violation on another constraint instead of the "just billed" message', async () => {
    const boom = prismaError('P2002', { target: ['agencyId', 'number'] });
    const create = vi.fn().mockRejectedValue(boom);
    await expect(
      raiseService(raiseMock({ joinings, create })).raise(ACCOUNTS, dto, NOW),
    ).rejects.toBe(boom);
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

  it('releases the staffing extras it billed and writes a RELEASED row for each, with the reason', async () => {
    const { prisma, tx } = voidMock();
    tx.staffingExtra.findMany.mockResolvedValue([
      { id: 'x1', clientId: CLIENT },
      { id: 'x2', clientId: CLIENT },
    ]);
    await raiseService(prisma).void(ACCOUNTS, INVOICE, 'Wrong month', NOW);
    expect(tx.staffingExtra.findMany).toHaveBeenCalledWith({
      where: { invoiceId: INVOICE },
      select: { id: true, clientId: true },
    });
    expect(tx.staffingExtra.updateMany).toHaveBeenCalledWith({
      where: { invoiceId: INVOICE },
      data: { invoiceId: null },
    });
    expect(tx.staffingExtraChange.createMany).toHaveBeenCalledWith({
      data: ['x1', 'x2'].map((extraId) => ({
        extraId,
        clientId: CLIENT,
        action: 'RELEASED',
        note: 'Invoice voided: Wrong month',
        changedById: ME,
      })),
    });
  });

  it('writes no extra change row when the invoice billed no extras', async () => {
    const { prisma, tx } = voidMock();
    await raiseService(prisma).void(ACCOUNTS, INVOICE, 'x', NOW);
    expect(tx.staffingExtra.updateMany).not.toHaveBeenCalled();
    expect(tx.staffingExtraChange.createMany).not.toHaveBeenCalled();
  });

  it('is 409 and releases nothing when a racing void got there first (no row updated)', async () => {
    const { prisma, tx } = voidMock({ updated: 0 });
    await expect(
      raiseService(prisma).void(ACCOUNTS, INVOICE, 'x', NOW),
    ).rejects.toThrow(
      new ConflictException(
        'Someone else just voided this invoice. Refresh to see it.',
      ),
    );
    expect(tx.staffingExtra.findMany).not.toHaveBeenCalled();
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

  const whereOf = () => findMany.mock.calls[0]?.[0].where.AND as object[];

  it('always starts with the invoice scope of the caller', async () => {
    await service.list(
      { ...ACCOUNTS, role: 'MANAGER' },
      { page: 1, pageSize: 10 },
      NOW,
    );
    expect(whereOf()[0]).toEqual({ client: { managerId: ME } });
  });

  it('filters the cost centre by an insensitive equals', async () => {
    await service.list(
      ACCOUNTS,
      { page: 1, pageSize: 10, costCentre: 'cc-01' },
      NOW,
    );
    expect(whereOf()).toContainEqual({
      costCentre: { equals: 'cc-01', mode: 'insensitive' },
    });
  });

  it('filters the site by the site key or a line site, insensitively', async () => {
    await service.list(ACCOUNTS, { page: 1, pageSize: 10, site: 'Pune' }, NOW);
    expect(whereOf()).toContainEqual({
      OR: [
        { siteKey: 'pune' },
        { lines: { some: { site: { equals: 'Pune', mode: 'insensitive' } } } },
      ],
    });
  });

  it('filters by the invoice kind', async () => {
    await service.list(
      ACCOUNTS,
      { page: 1, pageSize: 10, kind: 'STAFFING' },
      NOW,
    );
    expect(whereOf()).toContainEqual({ kind: 'STAFFING' });
  });

  it('adds no code clause for plain text, nor for ten digits (the code is at most nine)', async () => {
    for (const q of ['Deepa', '1234567890']) {
      findMany.mockClear();
      await service.list(ACCOUNTS, { page: 1, pageSize: 10, q }, NOW);
      const or = (whereOf().at(-1) as { OR: object[] }).OR;
      expect(or.some((c) => 'code' in c)).toBe(false);
    }
  });

  it('reads a bare number and the INV- form as the invoice code', async () => {
    for (const q of ['42', 'inv 42', 'INV-0042']) {
      findMany.mockClear();
      await service.list(ACCOUNTS, { page: 1, pageSize: 10, q }, NOW);
      expect((whereOf().at(-1) as { OR: object[] }).OR).toContainEqual({
        code: 42,
      });
    }
  });

  it('pages with skip and take and counts on the same where', async () => {
    await service.list(ACCOUNTS, { page: 3, pageSize: 5 }, NOW);
    const args = findMany.mock.calls[0]?.[0];
    expect(args.skip).toBe(10);
    expect(args.take).toBe(5);
    expect(count.mock.calls[0]?.[0].where).toEqual(args.where);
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

  it('names the billed placement a confirmed replacement line stands for, null on other lines (T-2506)', async () => {
    const [line] = detailItem.lines;
    findFirst.mockResolvedValueOnce({
      ...detailItem,
      lines: [
        {
          ...line,
          replacesBilledLine: {
            candidateName: 'Deepa K',
            invoice: { number: 'FA/26-27/0001' },
          },
        },
        { ...line, id: id(201), replacesBilledLine: null },
      ],
    });
    const { lines } = await service.findOne(ACCOUNTS, id(100), NOW);
    expect(lines[0]?.replacementBilling).toEqual({
      originalCandidateName: 'Deepa K',
      invoiceNumber: 'FA/26-27/0001',
    });
    expect(lines[0]).not.toHaveProperty('replacesBilledLine');
    expect(lines[1]?.replacementBilling).toBeNull();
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
  it('reads zero totals when there are no payments and no debit notes, over live payments only', async () => {
    paymentAggregate.mockResolvedValueOnce({
      _sum: { amountPaise: null, tdsPaise: null },
    });
    (
      prisma.invoiceNote.aggregate as ReturnType<typeof vi.fn>
    ).mockResolvedValueOnce({
      _sum: { totalPaise: null },
    });
    const result = await service.findOne(ACCOUNTS, id(100), NOW);
    expect(result).toMatchObject({
      receivedPaise: 0,
      tdsPaise: 0,
      debitOwedPaise: 0,
    });
    expect(paymentAggregate.mock.calls[0]?.[0].where).toEqual({
      invoiceId: id(100),
      archivedAt: null,
    });
    expect(
      (prisma.invoiceNote.aggregate as ReturnType<typeof vi.fn>).mock
        .calls[0]?.[0].where,
    ).toEqual({
      invoiceId: id(100),
      kind: 'DEBIT',
      paidAt: null,
      // A note carried onto a later invoice is owed there, not twice (T-2507).
      carriedLines: { none: { archivedAt: null } },
    });
  });

  it('reads the stored eligibility failures entry by entry, dropping malformed ones', async () => {
    findFirst.mockResolvedValueOnce({
      ...detailItem,
      eligibilityOverride: {
        reason: 'ok',
        overriddenBy: { id: ME, name: 'Deepa' },
        createdAt: new Date('2026-10-02T00:00:00.000Z'),
        failures: [{ code: 'A', message: 'm' }, 5, { code: 2 }, null, ['x']],
      },
    });
    const result = await service.findOne(ACCOUNTS, id(100), NOW);
    expect(result.eligibilityOverride?.failures).toEqual([
      { code: 'A', message: 'm' },
    ]);
    findFirst.mockResolvedValueOnce({
      ...detailItem,
      eligibilityOverride: {
        reason: 'ok',
        overriddenBy: { id: ME, name: 'Deepa' },
        createdAt: new Date('2026-10-02T00:00:00.000Z'),
        failures: 'nope',
      },
    });
    expect(
      (await service.findOne(ACCOUNTS, id(100), NOW)).eligibilityOverride
        ?.failures,
    ).toEqual([]);
  });

  it('looks the invoice up under the invoice scope, by id', async () => {
    await service.findOne({ ...ACCOUNTS, role: 'MANAGER' }, id(100), NOW);
    expect(findFirst.mock.calls[0]?.[0].where).toEqual({
      AND: [{ id: id(100) }, { client: { managerId: ME } }],
    });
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
      replacementCase: caseTable(),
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

  it('marks a replacement whose original is billed, and hides and reprices nothing (T-2506)', async () => {
    const selection = {
      ...selectedSubmission(5, { stage: 'JOINED' }),
      joining: { id: id(55), invoiceLines: [] },
    };
    const tx = {
      $queryRaw: vi
        .fn()
        .mockResolvedValueOnce([{ total: 4 }])
        .mockResolvedValueOnce([
          { kind: 'JOINING', id: id(1) },
          { kind: 'JOINING', id: id(2) },
          { kind: 'JOINING', id: id(3) },
          { kind: 'SELECTION', id: id(5) },
        ]),
      joining: {
        findMany: vi
          .fn()
          .mockResolvedValue([
            billableJoining(1),
            billableJoining(2),
            billableJoining(3),
          ]),
      },
      submission: { findMany: vi.fn().mockResolvedValue([selection]) },
      replacementCase: caseTable({
        [id(2)]: {},
        [id(3)]: { credited: true },
        [id(55)]: {},
      }),
    };
    const prisma = {
      $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
    } as unknown as PrismaService;
    const page = await new InvoicesService(
      prisma,
      settings,
      noRevisions,
    ).billable(ACCOUNTS, { page: 1, pageSize: 10 }, NOW);
    const mark = {
      originalCandidateName: 'Deepa K',
      invoiceNumber: 'FA/26-27/0001',
    };
    expect(page.total).toBe(4);
    expect(page.items.map((item) => item.replacementBilling)).toEqual([
      null,
      mark,
      null,
      mark,
    ]);
    expect(page.items[1]).toMatchObject({
      feePaise: 1_000_000,
      blockedReason: null,
    });
    // One read for the page's four placements; the second is one level up from the credited original.
    expect(
      tx.replacementCase.findMany.mock.calls[0]?.[0].where.replacementJoiningId,
    ).toEqual({ in: [id(1), id(2), id(3), id(55)] });
  });

  it('warns on a joined candidate whose client has an open replacement case, and blocks nothing (T-2525)', async () => {
    const openCase = (candidateId: string, name: string) => ({
      status: 'OPEN',
      replacementJoiningId: null,
      originalJoining: {
        submission: {
          candidateId,
          candidate: { name },
          requirement: { clientId: CLIENT },
        },
      },
    });
    const selections = [
      { ...selectedSubmission(4), joining: null },
      {
        ...selectedSubmission(5, { stage: 'JOINED' }),
        joining: { id: id(55), invoiceLines: [] },
      },
    ];
    const tx = {
      $queryRaw: vi
        .fn()
        .mockResolvedValueOnce([{ total: 4 }])
        .mockResolvedValueOnce([
          { kind: 'JOINING', id: id(1) },
          { kind: 'JOINING', id: id(2) },
          { kind: 'SELECTION', id: id(4) },
          { kind: 'SELECTION', id: id(5) },
        ]),
      joining: {
        findMany: vi
          .fn()
          .mockResolvedValue([
            billableJoining(1),
            billableJoining(2, { stage: 'DROPPED' }),
          ]),
      },
      submission: { findMany: vi.fn().mockResolvedValue(selections) },
      replacementCase: caseTable({}, [openCase('someone', 'Deepa K')]),
    };
    const prisma = {
      $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
    } as unknown as PrismaService;
    const page = await new InvoicesService(
      prisma,
      settings,
      noRevisions,
    ).billable(ACCOUNTS, { page: 1, pageSize: 10 }, NOW);
    const warning = { originalCandidateName: 'Deepa K', moreCount: 0 };
    // Only a joined placement can be linked: not a billable drop, not a selection with no joining.
    expect(page.items.map((item) => item.openReplacementCase)).toEqual([
      warning,
      null,
      null,
      warning,
    ]);
    expect(page.items[0]).toMatchObject({
      blockedReason: null,
      replacementBilling: null,
    });
    const reads = tx.replacementCase.findMany.mock.calls.filter(
      ([args]) => args.where.OR,
    );
    expect(reads).toHaveLength(1);
    expect(reads[0]?.[0].where.OR).toContainEqual({
      replacementJoiningId: { in: [id(1), id(55)] },
    });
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
      replacementCase: caseTable(),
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

  it("names another agency's own name in the missing-details message, read with its settings (T-2508d)", async () => {
    const prisma = raiseMock({ joinings, company: { bankIfsc: null } });
    prisma.companySettings.findFirst.mockResolvedValue({
      ...COMPANY,
      bankIfsc: null,
      agency: { name: 'Deepa Staffing' },
    });
    await expect(
      raiseService(prisma).raise(ACCOUNTS, dto, NOW),
    ).rejects.toThrow("Add Deepa Staffing's IFSC in Settings");
    expect(prisma.companySettings.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { agencyId: ACCOUNTS.agencyId },
        select: expect.objectContaining({ agency: { select: { name: true } } }),
      }),
    );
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

describe('InvoicesService.billingDue', () => {
  /** A joining as `JOINING_SELECT` returns it, with the fee columns the expected-invoice reads. */
  const dueRow = (n: number) => {
    const row = billableJoining(n);
    return {
      ...row,
      annualCtcPaise: null,
      monthlyTakeHomePaise: null,
      submission: {
        ...row.submission,
        requirement: {
          ...row.submission.requirement,
          feePercentBp: null,
          replacementDays: null,
          feeCtcBasis: null,
          feeSlabs: null,
          paymentTermsDays: null,
        },
      },
    };
  };
  const run = (
    ids: string[],
    rows: unknown[],
    counts = { DUE: 3, UPCOMING: 5 },
    total = 8,
  ) => {
    vi.mocked(billingDuePage).mockResolvedValue({ ids, total, counts });
    vi.mocked(billingDueIds).mockReset().mockResolvedValue([]);
    vi.mocked(billableSelectionTotal).mockReset().mockResolvedValue(0);
    const tx = { joining: { findMany: vi.fn().mockResolvedValue(rows) } };
    const prisma = {
      $transaction: vi.fn((fn: (t: typeof tx) => unknown, options: unknown) => {
        void options;
        return fn(tx);
      }),
    };
    const service = new InvoicesService(
      prisma as unknown as PrismaService,
      settings,
      noRevisions,
    );
    return { tx, prisma, service };
  };

  it('keeps the page order, drops a row the caller scope no longer returns, and passes the counts through', async () => {
    const { tx, prisma, service } = run([id(2), id(1)], [dueRow(1)]);
    const out = await service.billingDue(
      { ...ACCOUNTS, role: 'MANAGER' },
      { page: 2, pageSize: 10 },
      new Date('2026-10-13T19:00:00Z'),
    );
    expect(out.items.map((i) => i.joiningId)).toEqual([id(1)]);
    expect(out).toMatchObject({
      total: 8,
      page: 2,
      pageSize: 10,
      dueCount: 3,
      upcomingCount: 5,
    });
    // The page is read for the India day, one page, and the rows again under the caller's billable scope.
    expect(vi.mocked(billingDuePage)).toHaveBeenLastCalledWith(
      tx,
      { ...ACCOUNTS, role: 'MANAGER' },
      expect.objectContaining({ skip: 10, take: 10, today: '2026-10-14' }),
    );
    expect(prisma.$transaction).toHaveBeenCalledWith(
      expect.any(Function),
      READ_TRANSACTION,
    );
    const where = tx.joining.findMany.mock.calls[0]?.[0].where;
    expect(where.AND[0]).toEqual({ id: { in: [id(2), id(1)] } });
    expect(JSON.stringify(where.AND[1])).toContain(ME);
  });

  it('counts the due placements that cannot be invoiced yet and the selections billed elsewhere, over the same filters (T-2508)', async () => {
    const { tx, service } = run([id(1)], [dueRow(1)]);
    const noFee = dueRow(2);
    noFee.submission.requirement.feePaise = null;
    noFee.submission.requirement.client.feePaise = null;
    vi.mocked(billingDueIds).mockResolvedValue([id(1), id(2)]);
    vi.mocked(billableSelectionTotal).mockResolvedValue(2);
    tx.joining.findMany
      .mockResolvedValueOnce([dueRow(1)])
      .mockResolvedValueOnce([dueRow(1), noFee]);
    const out = await service.billingDue(
      ACCOUNTS,
      { page: 1, pageSize: 1, q: 'deepa', status: 'UPCOMING' },
      NOW,
    );
    expect(out.blockedCount).toBe(1);
    expect(out.selectionCount).toBe(2);
    const filters = expect.objectContaining({ q: 'deepa' });
    expect(billingDueIds).toHaveBeenCalledWith(tx, ACCOUNTS, filters);
    expect(billableSelectionTotal).toHaveBeenCalledWith(tx, ACCOUNTS, filters);
    expect(tx.joining.findMany.mock.calls[1]?.[0].where.AND[0]).toEqual({
      id: { in: [id(1), id(2)] },
    });
  });

  it('gives no blocked count over the cap', async () => {
    const { tx, service } = run([id(1)], [dueRow(1)]);
    vi.mocked(billingDueIds).mockResolvedValue(null);
    const out = await service.billingDue(
      ACCOUNTS,
      { page: 1, pageSize: 1 },
      NOW,
    );
    expect(out.blockedCount).toBeNull();
    expect(tx.joining.findMany).toHaveBeenCalledTimes(1);
  });

  it.each([
    [
      'waiting, joined before a decision',
      { commercialStatus: 'PENDING' },
      new Date('2026-09-01T06:00:00Z'),
      'Fee is waiting for approval. It was not approved when the candidate joined, so set a fee on the client.',
    ],
    [
      'waiting, nothing copied yet',
      { commercialStatus: 'PENDING' },
      null,
      'Fee is waiting for approval.',
    ],
    [
      'rejected',
      { commercialStatus: 'REJECTED' },
      null,
      'The job fee was rejected. Set a new one on the requirement, or a fee on the client.',
    ],
  ])(
    'billing due names why a job fee %s is not billed (T-2508)',
    async (_name, over, rateSnapshotAt, reason) => {
      const row = dueRow(1);
      // Nothing was approved to copy at Joined.
      Object.assign(row, {
        rateSnapshotAt,
        rateFeePaise: null,
        rateFeePercentBp: null,
        rateReplacementDays: null,
        rateFeeSlabs: null,
        ratePaymentTermsDays: null,
      });
      Object.assign(row.submission.requirement, over);
      const { service } = run([id(1)], [row]);
      const result = await service.billingDue(
        ACCOUNTS,
        { page: 1, pageSize: 10 },
        NOW,
      );
      expect(result.items[0]).toMatchObject({
        feePaise: null,
        blockedReason: reason,
      });
    },
  );

  it('skips the joining read when the page has no ids', async () => {
    const { tx, service } = run([], [], { DUE: 0, UPCOMING: 0 }, 0);
    const out = await service.billingDue(
      ACCOUNTS,
      { page: 1, pageSize: 10 },
      NOW,
    );
    expect(tx.joining.findMany).not.toHaveBeenCalled();
    expect(out).toMatchObject({
      items: [],
      total: 0,
      dueCount: 0,
      upcomingCount: 0,
    });
  });
});

describe('InvoicesService.serviceTypeReport', () => {
  const run = (groups: unknown[]) => {
    const groupBy = vi.fn().mockResolvedValue(groups);
    const service = new InvoicesService(
      { invoice: { groupBy } } as unknown as PrismaService,
      settings,
      noRevisions,
    );
    return { groupBy, service };
  };

  it('maps the invoice kinds to service types and fills a service type with no invoices with zeros', async () => {
    const { service, groupBy } = run([
      {
        kind: 'PLACEMENT',
        _count: { _all: 2 },
        _sum: { subtotalPaise: 100_000, totalPaise: 118_000 },
      },
    ]);
    const out = await service.serviceTypeReport(ACCOUNTS, {});
    const placement = out.items.find((i) => i.invoiceCount === 2);
    expect(placement).toMatchObject({
      subtotalPaise: 100_000,
      totalPaise: 118_000,
    });
    const other = out.items.filter((i) => i !== placement);
    expect(other.length).toBeGreaterThan(0);
    for (const row of other) {
      expect(row).toMatchObject({
        invoiceCount: 0,
        subtotalPaise: 0,
        totalPaise: 0,
      });
    }
    const where = groupBy.mock.calls[0]?.[0].where.AND;
    expect(where).toContainEqual({ status: 'ISSUED' });
  });

  it('reads a null sum as zero', async () => {
    const { service } = run([
      {
        kind: 'STAFFING',
        _count: { _all: 1 },
        _sum: { subtotalPaise: null, totalPaise: null },
      },
    ]);
    const out = await service.serviceTypeReport(ACCOUNTS, {});
    expect(out.items.find((i) => i.invoiceCount === 1)).toMatchObject({
      subtotalPaise: 0,
      totalPaise: 0,
    });
  });

  it('narrows by client and by the invoice date, both ends included', async () => {
    const { service, groupBy } = run([]);
    await service.serviceTypeReport(
      { ...ACCOUNTS, role: 'MANAGER' },
      { clientId: CLIENT, from: '2026-04-01', to: '2026-06-30' },
    );
    const and = groupBy.mock.calls[0]?.[0].where.AND;
    expect(JSON.stringify(and[0])).toContain(ME);
    expect(and).toContainEqual({ clientId: CLIENT });
    expect(and).toContainEqual({
      invoiceDate: { gte: new Date('2026-04-01T00:00:00Z') },
    });
    expect(and).toContainEqual({
      invoiceDate: { lte: new Date('2026-06-30T00:00:00Z') },
    });
  });
});

describe('InvoicesService.receivablesAging', () => {
  it('passes the paging and the India day into the page query, inside a read transaction', async () => {
    vi.mocked(receivablesAgingPage).mockResolvedValue({
      rows: [],
      total: 12,
      buckets: [
        {
          key: 'D0_30',
          invoiceCount: 1,
          outstandingPaise: 500,
          debitOwedPaise: 0,
        },
      ],
      outstandingPaise: 500,
    });
    const tx = {};
    const prisma = {
      $transaction: vi.fn((fn: (t: object) => unknown, options: unknown) => {
        void options;
        return fn(tx);
      }),
    };
    const service = new InvoicesService(
      prisma as unknown as PrismaService,
      settings,
      noRevisions,
    );
    const out = await service.receivablesAging(
      ACCOUNTS,
      { page: 3, pageSize: 5, clientId: CLIENT, q: 'dee' },
      new Date('2026-10-13T19:00:00Z'),
    );
    expect(vi.mocked(receivablesAgingPage)).toHaveBeenCalledWith(tx, ACCOUNTS, {
      clientId: CLIENT,
      q: 'dee',
      skip: 10,
      take: 5,
      today: '2026-10-14',
    });
    expect(prisma.$transaction).toHaveBeenCalledWith(
      expect.any(Function),
      READ_TRANSACTION,
    );
    expect(out).toEqual({
      items: [],
      total: 12,
      page: 3,
      pageSize: 5,
      buckets: [
        {
          key: 'D0_30',
          invoiceCount: 1,
          outstandingPaise: 500,
          debitOwedPaise: 0,
        },
      ],
      outstandingPaise: 500,
    });
  });
});

describe('InvoicesService.accountingExport: disputes, notes and the unknown kind', () => {
  const base = {
    target: 'ZOHO' as const,
    from: '2026-10-01',
    to: '2026-10-31',
  };
  const make = () => {
    const prisma = {
      billingDispute: { findMany: vi.fn().mockResolvedValue([]) },
      invoiceNote: { findMany: vi.fn().mockResolvedValue([]) },
    };
    return {
      prisma,
      service: new InvoicesService(
        prisma as unknown as PrismaService,
        settings,
        noRevisions,
      ),
    };
  };
  const dispute = {
    createdAt: new Date('2026-10-13T19:00:00Z'),
    kind: 'CREDIT_REQUEST',
    reason: 'WRONG_AMOUNT',
    status: 'OPEN',
    amountPaise: 5000,
    invoice: { number: 'FA/26-27/0001', clientName: 'Deepa Textiles' },
    note: null,
  };

  it('exports disputes under the invoice scope, without withdrawn ones, over the India days, dated in India', async () => {
    const { prisma, service } = make();
    prisma.billingDispute.findMany.mockResolvedValue([dispute]);
    const out = await service.accountingExport(
      { ...ACCOUNTS, role: 'MANAGER' },
      { ...base, kind: 'DISPUTES' },
    );
    expect(out.rowCount).toBe(1);
    expect(out.csv).toContain('2026-10-14');
    expect(out.csv).toContain('50.00');
    const args = prisma.billingDispute.findMany.mock.calls[0]?.[0];
    expect(args.take).toBe(ACCOUNTING_EXPORT_MAX_ROWS + 1);
    expect(args.where.AND).toContainEqual({ status: { not: 'WITHDRAWN' } });
    expect(args.where.AND).toContainEqual({
      createdAt: {
        gte: new Date('2026-09-30T18:30:00.000Z'),
        lt: new Date('2026-10-31T18:30:00.000Z'),
      },
    });
    expect(JSON.stringify(args.where.AND[0])).toContain(ME);
    expect(args.orderBy).toEqual([{ createdAt: 'asc' }, { id: 'asc' }]);
  });

  it('refuses one dispute row over the cap, and accepts exactly the cap', async () => {
    const over = make();
    over.prisma.billingDispute.findMany.mockResolvedValue(
      Array(ACCOUNTING_EXPORT_MAX_ROWS + 1).fill(dispute),
    );
    await expect(
      over.service.accountingExport(ACCOUNTS, { ...base, kind: 'DISPUTES' }),
    ).rejects.toThrow(/more than 5000 rows/);
    const exact = make();
    exact.prisma.billingDispute.findMany.mockResolvedValue(
      Array(ACCOUNTING_EXPORT_MAX_ROWS).fill(dispute),
    );
    await expect(
      exact.service.accountingExport(ACCOUNTS, { ...base, kind: 'DISPUTES' }),
    ).resolves.toMatchObject({ rowCount: ACCOUNTING_EXPORT_MAX_ROWS });
  });

  it('exports notes by note date, scoped through the invoice, in date, kind, serial order', async () => {
    const { prisma, service } = make();
    prisma.invoiceNote.findMany.mockResolvedValue([
      {
        number: 'CN-1',
        kind: 'CREDIT',
        noteDate: new Date('2026-10-01T00:00:00Z'),
        subtotalPaise: 10_000,
        exemptPaise: 0,
        cgstPaise: 900,
        sgstPaise: 900,
        igstPaise: 0,
        totalPaise: 11_800,
        invoice: { number: 'FA/26-27/0001', clientName: 'Deepa Textiles' },
      },
    ]);
    const out = await service.accountingExport(
      { ...ACCOUNTS, role: 'MANAGER' },
      { ...base, kind: 'NOTES' },
    );
    expect(out.rowCount).toBe(1);
    expect(out.csv).toContain('2026-10-01');
    expect(out.csv).toContain('CN-1');
    const args = prisma.invoiceNote.findMany.mock.calls[0]?.[0];
    expect(args.where.AND[0]).toEqual({
      noteDate: {
        gte: new Date('2026-10-01T00:00:00Z'),
        lte: new Date('2026-10-31T00:00:00Z'),
      },
    });
    expect(JSON.stringify(args.where.AND[1])).toContain(ME);
    expect(args.where.AND[1]).toHaveProperty('invoice');
    expect(args.orderBy).toEqual([
      { noteDate: 'asc' },
      { kind: 'asc' },
      { seq: 'asc' },
    ]);
    expect(args.take).toBe(ACCOUNTING_EXPORT_MAX_ROWS + 1);
  });

  it('refuses a note export over the cap', async () => {
    const { prisma, service } = make();
    prisma.invoiceNote.findMany.mockResolvedValue(
      Array(ACCOUNTING_EXPORT_MAX_ROWS + 1).fill({}),
    );
    await expect(
      service.accountingExport(ACCOUNTS, { ...base, kind: 'NOTES' }),
    ).rejects.toThrow(/more than 5000 rows/);
  });

  it('is 400 naming an unknown kind that got past the DTO', async () => {
    const { service } = make();
    await expect(
      service.accountingExport(ACCOUNTS, {
        ...base,
        kind: 'BOGUS' as unknown as 'SALES',
      }),
    ).rejects.toThrow(new BadRequestException('Unknown export kind BOGUS.'));
  });
});

describe('InvoicesService.issue: the write rules shared by every kind', () => {
  const joinings = [billableJoining(1, { fee: 1_000_000 })];
  const dto = { clientId: CLIENT, joiningIds: [id(1)] };
  const withSettings = (values: Partial<Record<AppSettingKey, unknown>>) =>
    ({
      get: vi.fn((key: AppSettingKey) =>
        Promise.resolve(
          key in values ? values[key] : APP_SETTINGS[key].default,
        ),
      ),
    }) as unknown as AppSettingsService;
  const serviceWith = (prisma: object, s: AppSettingsService) =>
    new InvoicesService(prisma as unknown as PrismaService, s, noRevisions);

  it('refuses the placement and staffing series sharing a prefix, before a number is taken', async () => {
    const prisma = raiseMock({ joinings });
    const same = withSettings({
      'invoices.numberPrefix': 'FA',
      'invoices.staffingNumberPrefix': 'FA',
    });
    await expect(
      serviceWith(prisma, same).raise(ACCOUNTS, dto, NOW),
    ).rejects.toThrow(
      new BadRequestException(
        'The placement and staffing invoice prefixes are the same. Change one in Settings before raising this invoice.',
      ),
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it('treats a place of supply in another state as inter-state, and names it', async () => {
    const prisma = raiseMock({ joinings });
    await raiseService(prisma).raise(
      ACCOUNTS,
      { ...dto, placeOfSupplyCode: '29' },
      NOW,
    );
    expect(written(prisma)).toMatchObject({
      interState: true,
      placeOfSupply: 'Karnataka (29)',
      cgstPaise: 0,
      sgstPaise: 0,
      igstPaise: 180_000,
    });
  });

  it('treats a place of supply equal to the company state as intra-state, even for a client elsewhere', async () => {
    const prisma = raiseMock({
      joinings,
      client: clientRow({ gstin: OTHER_STATE_GSTIN }),
    });
    await raiseService(prisma).raise(
      ACCOUNTS,
      { ...dto, placeOfSupplyCode: '27' },
      NOW,
    );
    expect(written(prisma)).toMatchObject({
      interState: false,
      placeOfSupply: 'Maharashtra (27)',
      igstPaise: 0,
      cgstPaise: 90_000,
    });
  });

  it("gives every line the invoice's SAC code when it has none, and keeps a line's own", async () => {
    const prisma = raiseMock({ joinings });
    await raiseService(prisma).raise(ACCOUNTS, dto, NOW);
    expect(written(prisma).lines.create[0]?.sacCode).toBe('998512');
  });

  it('is 409 and takes no number when the client is not approved at write time', async () => {
    const prisma = raiseMock({ joinings });
    prisma.client.findUnique.mockResolvedValue({ approvalStatus: 'PENDING' });
    await expect(
      raiseService(prisma).raise(ACCOUNTS, dto, NOW),
    ).rejects.toThrow(new ConflictException(CLIENT_NOT_APPROVED_MESSAGE));
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
    expect(prisma.invoice.create).not.toHaveBeenCalled();
  });

  it('is 409 when the client is gone at write time', async () => {
    const prisma = raiseMock({ joinings });
    prisma.client.findUnique.mockResolvedValue(null);
    await expect(
      raiseService(prisma).raise(ACCOUNTS, dto, NOW),
    ).rejects.toThrow(ConflictException);
  });

  it('fails the raise, so the transaction rolls back, when the counter returns no row', async () => {
    const prisma = raiseMock({ joinings });
    prisma.$queryRaw.mockResolvedValue([]);
    await expect(
      raiseService(prisma).raise(ACCOUNTS, dto, NOW),
    ).rejects.toThrow('The invoice counter returned no number.');
    expect(prisma.invoice.create).not.toHaveBeenCalled();
  });

  it('falls back to the default due days when the client has no credit days', async () => {
    const prisma = raiseMock({ joinings });
    const s = withSettings({ 'invoices.defaultDueDays': 45 });
    await serviceWith(prisma, s).raise(
      ACCOUNTS,
      { ...dto, invoiceDate: '2026-10-13' },
      NOW,
    );
    expect(written(prisma).dueDate).toEqual(
      new Date('2026-11-27T00:00:00.000Z'),
    );
  });

  it("uses the client's credit days before the setting", async () => {
    const prisma = raiseMock({
      joinings,
      client: { ...clientRow(), creditDays: 10 } as ClientRow,
    });
    await raiseService(prisma).raise(
      ACCOUNTS,
      { ...dto, invoiceDate: '2026-10-13' },
      NOW,
    );
    expect(written(prisma).dueDate).toEqual(
      new Date('2026-10-23T00:00:00.000Z'),
    );
  });

  it('is 400 over the cap for an invoice whose total passes a Postgres integer, with no number taken', async () => {
    const prisma = raiseMock({
      joinings: [billableJoining(1, { fee: 2_000_000_000 })],
    });
    await expect(
      raiseService(prisma).raise(ACCOUNTS, dto, NOW),
    ).rejects.toThrow(/over ₹2.14 crore/);
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });
});

describe('InvoicesService.raise: the Owner override', () => {
  const dto = { clientId: CLIENT, joiningIds: [id(1)] };
  const soft = () =>
    billableJoining(1, { joiningDate: '2026-09-13', billingDays: 60 });

  it('is 403 for a Manager who sends a reason for soft failures only', async () => {
    const prisma = raiseMock({ joinings: [soft()] });
    await expect(
      raiseService(prisma).raise(
        { ...ACCOUNTS, role: 'MANAGER' },
        { ...dto, overrideReason: 'Client agreed' },
        NOW,
      ),
    ).rejects.toThrow(
      new ForbiddenException('Only the Owner can bill past these checks.'),
    );
    expect(prisma.invoice.create).not.toHaveBeenCalled();
  });

  it('is 400 with the INVOICE_NOT_ELIGIBLE code and every failure when a hard failure is present, even with a reason', async () => {
    const prisma = raiseMock({
      joinings: [billableJoining(1, { stage: 'SELECTED', fee: null })],
    });
    const error: unknown = await raiseService(prisma)
      .raise(
        { ...ACCOUNTS, role: 'BOSS' },
        { ...dto, overrideReason: 'please' },
        NOW,
      )
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BadRequestException);
    const body = (error as BadRequestException).getResponse() as {
      code: string;
      failures: { code: string }[];
    };
    expect(body.code).toBe('INVOICE_NOT_ELIGIBLE');
    expect(body.failures.length).toBeGreaterThan(1);
  });

  it('is 409 when the first hard failure is that the joining is already invoiced', async () => {
    const prisma = raiseMock({
      joinings: [billableJoining(1, { liveInvoiceNumber: 'FA/26-27/0004' })],
    });
    const error: unknown = await raiseService(prisma)
      .raise({ ...ACCOUNTS, role: 'BOSS' }, dto, NOW)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictException);
    expect(
      (
        (error as ConflictException).getResponse() as {
          failures: { code: string }[];
        }
      ).failures[0]?.code,
    ).toBe('ALREADY_INVOICED');
  });
});

describe('InvoicesService.raise: the fee in force prices a selection (D-337)', () => {
  const client = clientRow({ feeModel: 'PER_SELECTION' });
  const dto = { clientId: CLIENT, submissionIds: [id(5)] };
  const noFee = () => {
    const row = selectedSubmission(5);
    return { ...row, requirement: { ...row.requirement, feePaise: null } };
  };

  it("bills the client's fee in force, not the stale column, when the requirement has no fee of its own", async () => {
    const prisma = raiseMock({ client, submissions: [noFee()] });
    const revisions = {
      // The reader overwrites each client's `feePaise` with the revision in force on the day.
      applyInForce: vi.fn((clients: { feePaise: number | null }[]) => {
        for (const c of clients) c.feePaise = 650_000;
        return Promise.resolve(new Map());
      }),
    } as unknown as FeeRevisionsService;
    await new InvoicesService(
      prisma as unknown as PrismaService,
      settings,
      revisions,
    ).raise(ACCOUNTS, dto, NOW);
    expect(written(prisma).lines.create[0]?.feePaise).toBe(650_000);
    expect(written(prisma).subtotalPaise).toBe(650_000);
  });

  it('refuses the selection when no fee is in force and none is on the requirement', async () => {
    const prisma = raiseMock({ client, submissions: [noFee()] });
    await expect(
      raiseService(prisma).raise(ACCOUNTS, dto, NOW),
    ).rejects.toThrow(/No fee is agreed/);
    expect(prisma.invoice.create).not.toHaveBeenCalled();
  });
});

describe('joiningFee (exported)', () => {
  const row = (clientFee: number | null) =>
    ({
      annualCtcPaise: null,
      monthlyTakeHomePaise: null,
      rateSnapshotAt: null,
      rateFeePaise: null,
      rateFeePercentBp: null,
      rateReplacementDays: null,
      rateFeeCtcBasis: null,
      rateMonthlyTakeHomePaise: null,
      rateFeeSlabs: null,
      ratePaymentTermsDays: null,
      submission: {
        requirement: {
          approvalStatus: 'APPROVED',
          commercialStatus: 'APPROVED',
          feePaise: null,
          feePercentBp: null,
          replacementDays: null,
          feeCtcBasis: null,
          feeSlabs: null,
          paymentTermsDays: null,
          client: {
            feePaise: clientFee,
            serviceType: 'PLACEMENT',
            sourcingFeePaise: null,
            sourcingFeeBasisPoints: null,
            sourcingFeeCtcBasis: null,
            feeCtcBasis: null,
          },
        },
      },
    }) as unknown as Parameters<typeof joiningFee>[0];

  it('prices a joining at the flat client fee, and null with none', () => {
    expect(joiningFee(row(1_800_000), null)).toBe(1_800_000);
    expect(joiningFee(row(null), null)).toBeNull();
  });
});

describe('InvoicesService.billable: which rows are read', () => {
  const refsOf = (refs: { kind: string; id: string }[]) => {
    const queryRaw = vi
      .fn()
      .mockResolvedValueOnce([{ total: refs.length }])
      .mockResolvedValueOnce(refs);
    return queryRaw;
  };
  const build = (
    refs: { kind: string; id: string }[],
    rows: { joinings?: unknown[]; submissions?: unknown[] } = {},
  ) => {
    const tx = {
      $queryRaw: refsOf(refs),
      joining: { findMany: vi.fn().mockResolvedValue(rows.joinings ?? []) },
      replacementCase: caseTable(),
      submission: {
        findMany: vi.fn().mockResolvedValue(rows.submissions ?? []),
      },
    };
    const prisma = {
      $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
    } as unknown as PrismaService;
    return { tx, service: new InvoicesService(prisma, settings, noRevisions) };
  };
  const query = { page: 1, pageSize: 10 };
  const selection = {
    id: id(20),
    candidate: { id: id(3), name: 'Deepa 3' },
    requirement: {
      id: id(4),
      title: 'QA',
      feePaise: 400_000,
      approvalStatus: 'APPROVED',
      commercialStatus: 'APPROVED',
      paymentTermsDays: null,
      clientId: CLIENT,
      client: {
        id: CLIENT,
        name: 'Acme',
        billingDays: 0,
        gstin: SAME_STATE_GSTIN,
        feeModel: 'PER_SELECTION' as const,
        feePaise: null,
      },
    },
    stageChanges: [{ createdAt: new Date('2026-09-05T05:00:00.000Z') }],
  };

  it('reads no joinings for a page of only selections, under the billable submission scope', async () => {
    const { tx, service } = build([{ kind: 'SELECTION', id: id(20) }], {
      submissions: [selection],
    });
    const result = await service.billable(ACCOUNTS, query, NOW);
    expect(tx.joining.findMany).not.toHaveBeenCalled();
    expect(tx.submission.findMany.mock.calls[0]?.[0].where).toEqual({
      AND: [{ id: { in: [id(20)] } }, billableSubmissionScope(ACCOUNTS)],
    });
    expect(result.items.map((i) => i.submissionId)).toEqual([id(20)]);
  });

  it('reads no selections for a page of only joinings, under the billable joining scope', async () => {
    const { tx, service } = build([{ kind: 'JOINING', id: id(10) }]);
    const result = await service.billable(ACCOUNTS, query, NOW);
    expect(tx.submission.findMany).not.toHaveBeenCalled();
    expect(tx.joining.findMany.mock.calls[0]?.[0].where).toEqual({
      AND: [{ id: { in: [id(10)] } }, billableJoiningScope(ACCOUNTS)],
    });
    // The row is not in scope (the read returned nothing): it is dropped, not an error.
    expect(result.items).toEqual([]);
    expect(result.total).toBe(1);
  });

  it('drops a selection the caller cannot read', async () => {
    const { service } = build([{ kind: 'SELECTION', id: id(20) }]);
    const result = await service.billable(ACCOUNTS, query, NOW);
    expect(result.items).toEqual([]);
  });

  it('names the missing joining value as the reason a percentage fee is blocked', async () => {
    const joiningRow = {
      id: id(10),
      submissionId: id(100),
      joiningDate: new Date('2026-09-01T00:00:00.000Z'),
      billingDays: 0,
      annualCtcPaise: null,
      monthlyTakeHomePaise: null,
      submission: {
        candidate: { id: id(1), name: 'Deepa 1' },
        requirement: {
          id: id(2),
          title: 'Dev',
          approvalStatus: 'APPROVED',
          commercialStatus: 'APPROVED',
          feePaise: null,
          feePercentBp: 1000,
          clientId: CLIENT,
          client: {
            id: CLIENT,
            name: 'Acme',
            billingDays: 0,
            gstin: SAME_STATE_GSTIN,
            feeModel: 'PER_JOINING' as const,
            feePaise: null,
            serviceType: 'PLACEMENT',
          },
        },
      },
    };
    const { service } = build([{ kind: 'JOINING', id: id(10) }], {
      joinings: [joiningRow],
    });
    const result = await service.billable(ACCOUNTS, query, NOW);
    expect(result.items[0]?.blockedReason).toBe(
      'The fee is worked out from the offered CTC, which is not on the joining. Enter it on the joining first.',
    );
  });
});

describe('InvoicesService.accountingExport: receipts', () => {
  const accounts = {
    agencyId: '00000000-0000-4000-8000-000000000001',
    id: ME,
    role: 'ACCOUNTS' as const,
  };
  const query = {
    kind: 'RECEIPTS' as const,
    target: 'ZOHO' as const,
    from: '2026-04-01',
    to: '2026-04-30',
  };
  const payment = (n: number) => ({
    code: n,
    receivedOn: new Date('2026-04-10T00:00:00Z'),
    reference: `UTR${n}`,
    method: 'BANK_TRANSFER',
    amountPaise: 118_000,
    tdsPaise: 0,
    invoice: { number: 'FA/26-27/0001', clientName: 'Deepa Textiles' },
  });
  const run = (found: unknown[]) => {
    const findMany = vi.fn().mockResolvedValue(found);
    const svc = new InvoicesService(
      { payment: { findMany } } as unknown as PrismaService,
      settings,
      noRevisions,
    );
    return { findMany, result: () => svc.accountingExport(accounts, query) };
  };

  it('reads the range under the payment scope, oldest first, one over the cap', async () => {
    const { findMany, result } = run([payment(1)]);
    await result();
    const args = findMany.mock.calls[0]?.[0];
    expect(args.where).toEqual({
      AND: [
        {
          receivedOn: {
            gte: new Date('2026-04-01T00:00:00.000Z'),
            lte: new Date('2026-04-30T00:00:00.000Z'),
          },
        },
        { archivedAt: null },
        paymentScope(accounts),
      ],
    });
    expect(args.orderBy).toEqual([{ receivedOn: 'asc' }, { code: 'asc' }]);
    expect(args.take).toBe(ACCOUNTING_EXPORT_MAX_ROWS + 1);
  });

  it('writes each receipt with its invoice number and client name', async () => {
    const { result } = run([payment(1)]);
    const out = await result();
    expect(out.rowCount).toBe(1);
    const lines = out.csv.split('\r\n').filter((l) => l !== '');
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain('FA/26-27/0001');
    expect(lines[1]).toContain('Deepa Textiles');
    expect(lines[1]).toContain('UTR1');
    expect(lines[1]).toContain('1180.00');
  });

  it('writes the header only for no receipts', async () => {
    const { result } = run([]);
    const out = await result();
    expect(out.rowCount).toBe(0);
    expect(out.csv.split('\r\n').filter((l) => l !== '')).toHaveLength(1);
  });

  it('refuses one receipt over the cap and accepts exactly the cap', async () => {
    await expect(
      run(
        Array.from({ length: ACCOUNTING_EXPORT_MAX_ROWS + 1 }, (_, i) =>
          payment(i),
        ),
      ).result(),
    ).rejects.toThrow(/more than 5000 rows/);
    const ok = await run(
      Array.from({ length: ACCOUNTING_EXPORT_MAX_ROWS }, (_, i) => payment(i)),
    ).result();
    expect(ok.rowCount).toBe(ACCOUNTING_EXPORT_MAX_ROWS);
  });
});

describe('InvoicesService.raise: approval, selection terms and draft checks', () => {
  const OWNER = {
    agencyId: '00000000-0000-4000-8000-000000000001',
    id: ME,
    role: 'BOSS' as const,
  };
  const dto = { clientId: CLIENT, joiningIds: [id(1)] };
  const withSettings = (values: Partial<Record<AppSettingKey, unknown>>) =>
    ({
      get: vi.fn((key: AppSettingKey) =>
        Promise.resolve(
          key in values ? values[key] : APP_SETTINGS[key].default,
        ),
      ),
    }) as unknown as AppSettingsService;
  const serviceWith = (prisma: object, s: AppSettingsService = settings) =>
    new InvoicesService(prisma as unknown as PrismaService, s, noRevisions);

  it('refuses a raise with no draft while invoices need approval, and reads nothing', async () => {
    const prisma = raiseMock({ joinings: [billableJoining(1)] });
    const s = withSettings({ 'invoices.requireApproval': true });
    await expect(serviceWith(prisma, s).raise(OWNER, dto, NOW)).rejects.toThrow(
      new ConflictException(
        'Invoices need approval before they are issued. Make a draft, get it approved, then issue it.',
      ),
    );
    expect(prisma.companySettings.findFirst).not.toHaveBeenCalled();
    expect(prisma.invoice.create).not.toHaveBeenCalled();
  });

  it('raises from an approved draft while invoices need approval, running the draft step in the write', async () => {
    const prisma = raiseMock({ joinings: [billableJoining(1)] });
    const s = withSettings({ 'invoices.requireApproval': true });
    const fromDraft = vi.fn().mockResolvedValue(undefined);
    await serviceWith(prisma, s).raise(OWNER, dto, NOW, fromDraft);
    expect(prisma.invoice.create).toHaveBeenCalledTimes(1);
    expect(fromDraft).toHaveBeenCalledWith(prisma, id(900));
  });

  describe('a selection line with a JD payment term (T-2151, D-2451)', () => {
    const client = clientRow({ feeModel: 'PER_SELECTION' });
    const selDto = {
      clientId: CLIENT,
      submissionIds: [id(5)],
      invoiceDate: '2026-10-13',
    };
    const selection = (
      over: { commercialStatus?: string; approvalStatus?: string } = {},
    ) => {
      const sub = selectedSubmission(5);
      Object.assign(sub.requirement, {
        approvalStatus: over.approvalStatus ?? 'APPROVED',
        commercialStatus: over.commercialStatus ?? 'APPROVED',
        paymentTermsDays: 15,
      });
      // A pending override leaves the client's own fee to price the line.
      Object.assign(sub.requirement.client, { feePaise: 800_000 });
      return sub;
    };

    it('is due the JD days after the invoice date while its override is approved', async () => {
      const prisma = raiseMock({ client, submissions: [selection()] });
      await serviceWith(prisma).raise(ACCOUNTS, selDto, NOW);
      expect(written(prisma).dueDate).toEqual(
        new Date('2026-10-28T00:00:00.000Z'),
      );
    });

    it.each([
      ['override pending', { commercialStatus: 'PENDING' }],
      ['JD not released', { approvalStatus: 'DRAFT' }],
    ])('ignores the JD days when the %s', async (_name, over) => {
      const prisma = raiseMock({ client, submissions: [selection(over)] });
      await serviceWith(prisma).raise(ACCOUNTS, selDto, NOW);
      // The default of 30 days after 13 October.
      expect(written(prisma).dueDate).toEqual(
        new Date('2026-11-12T00:00:00.000Z'),
      );
    });
  });

  describe('assertDraftable', () => {
    it('resolves for a joining still inside its billing period (the issue settles that)', async () => {
      const prisma = raiseMock({
        joinings: [
          billableJoining(1, { joiningDate: '2099-01-01', billingDays: 30 }),
        ],
      });
      await expect(
        serviceWith(prisma).assertDraftable(ACCOUNTS, dto),
      ).resolves.toBeUndefined();
      expect(prisma.invoice.create).not.toHaveBeenCalled();
    });

    it('checks the candidates against the India day of now, not the UTC day', async () => {
      const prisma = raiseMock({ joinings: [billableJoining(1)] });
      const svc = serviceWith(prisma);
      const assess = vi.spyOn(
        svc as unknown as { assess: (...a: unknown[]) => Promise<unknown[]> },
        'assess',
      );
      // 19:00 UTC on 12 October is 00:30 on 13 October in India.
      await svc.assertDraftable(
        ACCOUNTS,
        dto,
        new Date('2026-10-12T19:00:00Z'),
      );
      expect(assess.mock.calls[0]?.[3]).toBe('2026-10-13');
    });

    it('is 404 for a client outside the caller scope', async () => {
      const prisma = raiseMock({ client: null });
      await expect(
        serviceWith(prisma).assertDraftable(ACCOUNTS, dto, NOW),
      ).rejects.toThrow(NotFoundException);
    });

    it('is 404 for a candidate the caller cannot bill', async () => {
      const prisma = raiseMock({ joinings: [] });
      await expect(
        serviceWith(prisma).assertDraftable(ACCOUNTS, dto, NOW),
      ).rejects.toThrow(NotFoundException);
    });
  });
});

describe('InvoicesService.issue: staffing series and GST value', () => {
  const withSettings = (values: Partial<Record<AppSettingKey, unknown>>) =>
    ({
      get: vi.fn((key: AppSettingKey) =>
        Promise.resolve(
          key in values ? values[key] : APP_SETTINGS[key].default,
        ),
      ),
    }) as unknown as AppSettingsService;
  type IssueInput = Parameters<InvoicesService['issue']>[1];
  const input = (over: Partial<IssueInput> = {}): IssueInput => ({
    client: {
      id: CLIENT,
      name: 'Deepa Textiles',
      gstin: SAME_STATE_GSTIN,
      address: '7 Sample Lane, Pune',
    },
    company: COMPANY,
    today: '2026-10-13',
    invoiceDate: '2026-10-13',
    dueDate: '2026-11-12',
    lines: [
      {
        candidateName: 'Pune',
        requirementTitle: 'Service fee',
        feePaise: 100_000,
      },
    ],
    notes: null,
    ...over,
  });

  it('refuses a client with no GSTIN before taking a number', async () => {
    const prisma = raiseMock();
    await expect(
      raiseService(prisma).issue(
        ACCOUNTS,
        input({
          client: {
            id: CLIENT,
            name: 'Deepa Textiles',
            gstin: null,
            address: null,
          },
        }),
      ),
    ).rejects.toThrow(
      new BadRequestException(
        "Add Deepa Textiles's GSTIN on the client before raising an invoice.",
      ),
    );
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
    expect(prisma.invoice.create).not.toHaveBeenCalled();
  });

  it('takes no GST on a pure-agent reimbursement but adds it to the total', async () => {
    const prisma = raiseMock();
    await raiseService(prisma).issue(
      ACCOUNTS,
      input({
        lines: [
          {
            candidateName: 'Pune',
            requirementTitle: 'Service fee',
            feePaise: 100_000,
          },
          {
            candidateName: 'Reimbursement',
            requirementTitle: 'Travel at cost',
            feePaise: 20_000,
            pureAgent: true,
          },
        ],
      }),
    );
    expect(written(prisma)).toMatchObject({
      subtotalPaise: 120_000,
      exemptPaise: 20_000,
      cgstPaise: 9_000,
      sgstPaise: 9_000,
      igstPaise: 0,
      totalPaise: 138_000,
    });
  });

  it('numbers a staffing invoice with the staffing prefix and counts the staffing series', async () => {
    const prisma = raiseMock({ seq: 4 });
    const s = withSettings({
      'invoices.numberPrefix': 'FA',
      'invoices.staffingNumberPrefix': 'FS',
    });
    const get = s.get as unknown as ReturnType<typeof vi.fn>;
    await new InvoicesService(
      prisma as unknown as PrismaService,
      s,
      noRevisions,
    ).issue(
      ACCOUNTS,
      input({ extra: { kind: 'STAFFING', billingMonth: '2026-10' } }),
    );
    expect(written(prisma).number).toBe('FS/26-27/0004');
    expect(written(prisma)).toMatchObject({ kind: 'STAFFING' });
    expect(get).toHaveBeenCalledWith(
      'invoices.staffingNumberPrefix',
      ACCOUNTS.agencyId,
    );
  });

  it('numbers a placement invoice with the placement prefix', async () => {
    const prisma = raiseMock({ seq: 4 });
    const s = withSettings({
      'invoices.numberPrefix': 'FA',
      'invoices.staffingNumberPrefix': 'FS',
    });
    await new InvoicesService(
      prisma as unknown as PrismaService,
      s,
      noRevisions,
    ).issue(ACCOUNTS, input());
    expect(written(prisma).number).toBe('FA/26-27/0004');
  });

  it('refuses equal prefixes on a staffing invoice too, before a number is taken', async () => {
    const prisma = raiseMock();
    const s = withSettings({
      'invoices.numberPrefix': 'FA',
      'invoices.staffingNumberPrefix': 'FA',
    });
    await expect(
      new InvoicesService(
        prisma as unknown as PrismaService,
        s,
        noRevisions,
      ).issue(ACCOUNTS, input({ extra: { kind: 'STAFFING' } })),
    ).rejects.toThrow(/prefixes are the same/);
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });
});

describe('InvoicesService.void: the clock and the override edges', () => {
  it('stamps the archived lines and the audit row with the instant it was given, not the wall clock', async () => {
    const FIXED = new Date('2031-02-03T04:05:06.000Z');
    const INVOICE = id(901);
    const lineCalls: { data: { archivedAt: Date } }[] = [];
    const voidCalls: { data: { createdAt: Date } }[] = [];
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([{ settledPaise: 0 }]),
      invoice: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
      invoiceNote: { count: vi.fn().mockResolvedValue(0) },
      staffingExtra: { findMany: vi.fn().mockResolvedValue([]) },
      invoiceLine: {
        updateMany: vi.fn((a: { data: { archivedAt: Date } }) => {
          lineCalls.push(a);
          return Promise.resolve({ count: 1 });
        }),
      },
      invoiceVoid: {
        create: vi.fn((a: { data: { createdAt: Date } }) => {
          voidCalls.push(a);
          return Promise.resolve({ id: id(1) });
        }),
      },
    };
    const prisma = {
      invoice: {
        findFirst: vi.fn().mockResolvedValue({
          status: 'ISSUED',
          clientId: id(9),
          siteKey: '',
        }),
      },
      $transaction: vi.fn((run: (t: typeof tx) => Promise<unknown>) => run(tx)),
    };
    const real = raiseService(prisma);
    vi.spyOn(real, 'findOne').mockResolvedValue({ status: 'VOID' } as never);
    await real.void(ACCOUNTS, INVOICE, 'Wrong client', FIXED);
    expect(lineCalls[0]?.data.archivedAt).toEqual(FIXED);
    expect(voidCalls[0]?.data.createdAt).toEqual(FIXED);
    expect(real.findOne).toHaveBeenCalledWith(ACCOUNTS, INVOICE, FIXED);
  });
});
