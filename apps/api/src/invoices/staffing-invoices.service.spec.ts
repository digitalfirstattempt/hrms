import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import {
  APP_SETTINGS,
  CLIENT_NOT_APPROVED_MESSAGE,
  MAX_INVOICE_LINES,
  NO_BILLING_MINIMUM,
  type AppSettingKey,
  type CommercialTerms,
} from '@fa/shared';
import type { AppSettingsService } from '../app-settings/app-settings.service.js';
import type { ClientBillingMinimumService } from '../clients/client-billing-minimum.service.js';
import type { ClientSiteBillingService } from '../clients/client-site-billing.service.js';
import type { FeeRevisionsService } from '../clients/fee-revisions.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { offsetAdvancesAgainstInvoice } from '../client-deposits/advance-offset.js';
import { InvoicesService } from './invoices.service.js';
import type { StaffingExtrasService } from './staffing-extras.service.js';
import { StaffingInvoicesService } from './staffing-invoices.service.js';

vi.mock('../client-deposits/advance-offset.js', () => ({
  offsetAdvancesAgainstInvoice: vi.fn().mockResolvedValue(undefined),
}));

/**
 * The client checks every staffing route runs before it reads the month (T-2397, T-2399, D-22397): an archived client is
 * a 404 on the sites, the preview, the draft check and the raise; an unapproved client is a 409 already at the preview.
 * The real `InvoicesService.clientForBilling` runs on a mocked Prisma, so the `where` it sends is asserted too.
 */

const AGENCY = '00000000-0000-4000-8000-000000000001';
const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const CLIENT = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
// 19:00 UTC: already the next day in India, so a UTC/India mix-up in the month check would show.
const NOW = new Date('2026-10-13T19:00:00Z');
const OWNER = {
  agencyId: AGENCY,
  id: ME,
  role: 'BOSS' as const,
  reportsToId: null,
};
const MANAGER = { ...OWNER, role: 'MANAGER' as const };
const DTO = { clientId: CLIENT, month: '2026-09' };
const COMPANY = {
  gstin: '27AAPFU0939F1ZV',
  legalName: 'Deepa Staffing',
  agency: { name: 'First Attempt' },
};

const settings = {
  get: vi.fn((key: AppSettingKey) =>
    Promise.resolve(APP_SETTINGS[key].default),
  ),
} as unknown as AppSettingsService;

function clientRow(over: { approvalStatus?: string; gstin?: string | null }) {
  return {
    id: CLIENT,
    name: 'Deepa Textiles',
    approvalStatus: over.approvalStatus ?? 'APPROVED',
    gstin: over.gstin === undefined ? '27BBBBB1111B1Z5' : over.gstin,
    address: null,
    feeModel: 'PAYROLL_STAFFING',
    creditDays: null,
  };
}

function setup(client: ReturnType<typeof clientRow> | null) {
  const prisma = {
    companySettings: { findFirst: vi.fn().mockResolvedValue(COMPANY) },
    client: { findFirst: vi.fn().mockResolvedValue(client) },
    invoice: { findFirst: vi.fn(), findMany: vi.fn() },
  };
  const revisions = {
    partsOf: vi.fn().mockResolvedValue(null),
  } as unknown as FeeRevisionsService;
  const siteBilling = {
    modeOf: vi.fn(),
    allDetails: vi.fn(),
  } as unknown as ClientSiteBillingService;
  const invoices = new InvoicesService(
    prisma as unknown as PrismaService,
    settings,
    revisions,
  );
  const service = new StaffingInvoicesService(
    prisma as unknown as PrismaService,
    invoices,
    revisions,
    {} as unknown as ClientBillingMinimumService,
    settings,
    {} as unknown as StaffingExtrasService,
    siteBilling,
  );
  return { prisma, revisions, siteBilling, service };
}

function whereOf(prisma: ReturnType<typeof setup>['prisma']) {
  const args = prisma.client.findFirst.mock.calls[0] as
    [{ where: { AND: object[] } }] | undefined;
  expect(args).toBeDefined();
  return args ? args[0].where.AND : [];
}

describe('StaffingInvoicesService: an archived client (T-2397)', () => {
  it('is 404 on the preview, before the fee terms are read', async () => {
    const { prisma, revisions, service } = setup(null);
    await expect(service.preview(OWNER, DTO, NOW)).rejects.toThrow(
      new NotFoundException('This client was not found.'),
    );
    expect(whereOf(prisma)).toContainEqual({ archivedAt: null });
    expect(whereOf(prisma)[0]).toEqual({ id: CLIENT });
    expect(revisions.partsOf).not.toHaveBeenCalled();
  });

  it('is 404 on the raise', async () => {
    const { prisma, revisions, service } = setup(null);
    await expect(service.raise(OWNER, DTO, NOW)).rejects.toThrow(
      NotFoundException,
    );
    expect(whereOf(prisma)).toContainEqual({ archivedAt: null });
    expect(revisions.partsOf).not.toHaveBeenCalled();
  });

  it('is 404 on the draft check, so a staffing draft is refused too', async () => {
    const { service } = setup(null);
    await expect(service.assertDraftable(OWNER, DTO, NOW)).rejects.toThrow(
      NotFoundException,
    );
  });

  it('is 404 on the sites, before the site billing is read', async () => {
    const { prisma, siteBilling, service } = setup(null);
    await expect(service.sites(OWNER, DTO)).rejects.toThrow(NotFoundException);
    expect(whereOf(prisma)).toContainEqual({ archivedAt: null });
    expect(siteBilling.modeOf).not.toHaveBeenCalled();
  });

  it('keeps the Manager scope beside the archive filter (out of scope is the same 404)', async () => {
    const { prisma, service } = setup(null);
    await expect(service.preview(MANAGER, DTO, NOW)).rejects.toThrow(
      NotFoundException,
    );
    expect(whereOf(prisma)).toEqual([
      { id: CLIENT },
      { managerId: ME },
      { archivedAt: null },
    ]);
  });
});

describe('StaffingInvoicesService: a client not approved yet (T-2399, D-22397a)', () => {
  it.each(['PENDING', 'REJECTED'])(
    'is 409 on the preview for a %s client, before Raise is pressed',
    async (approvalStatus) => {
      const { revisions, service } = setup(clientRow({ approvalStatus }));
      await expect(service.preview(OWNER, DTO, NOW)).rejects.toThrow(
        new ConflictException(CLIENT_NOT_APPROVED_MESSAGE),
      );
      expect(revisions.partsOf).not.toHaveBeenCalled();
    },
  );

  it('is 409 on the draft check', async () => {
    const { service } = setup(clientRow({ approvalStatus: 'PENDING' }));
    await expect(service.assertDraftable(OWNER, DTO, NOW)).rejects.toThrow(
      new ConflictException(CLIENT_NOT_APPROVED_MESSAGE),
    );
  });

  it('is 409 on the raise', async () => {
    const { service } = setup(clientRow({ approvalStatus: 'PENDING' }));
    await expect(service.raise(OWNER, DTO, NOW)).rejects.toThrow(
      new ConflictException(CLIENT_NOT_APPROVED_MESSAGE),
    );
  });

  it('comes before the missing-GSTIN check, so the pending approval is what the screen shows', async () => {
    const { service } = setup(
      clientRow({ approvalStatus: 'PENDING', gstin: null }),
    );
    await expect(service.preview(OWNER, DTO, NOW)).rejects.toThrow(
      ConflictException,
    );
  });

  it('lets an approved client past the check (the next check, the GSTIN, answers)', async () => {
    const { service } = setup(clientRow({ gstin: null }));
    await expect(service.preview(OWNER, DTO, NOW)).rejects.toThrow(
      new BadRequestException(
        "Add Deepa Textiles's GSTIN on the client before raising an invoice.",
      ),
    );
  });

  it('lets an approved client with a GSTIN reach the fee terms', async () => {
    const { revisions, service } = setup(clientRow({}));
    await expect(service.preview(OWNER, DTO, NOW)).rejects.toThrow(
      new BadRequestException('No fee terms were in force in that month.'),
    );
    expect(revisions.partsOf).toHaveBeenCalledWith(CLIENT, '2026-09');
  });

  it("says to set the agency's GSTIN without naming First Attempt when there is no company profile (T-2403)", async () => {
    const { prisma, service } = setup(clientRow({}));
    prisma.companySettings.findFirst.mockResolvedValue(null);
    const error: unknown = await service
      .preview(OWNER, DTO, NOW)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as Error).message).toBe(
      "Set your agency's GSTIN and state before raising an invoice. The Owner can do this on the Invoices page.",
    );
    expect(prisma.client.findFirst).not.toHaveBeenCalled();
  });
});

/**
 * The month's rules end to end on mocked collaborators (T-901 to T-2074): what is refused and why, the people and extras a
 * site invoice may take, the re-checks under the client lock, and what is written. Only the cost sheet's SQL, the fee
 * terms, the minimum and the site billing are stubbed; the planning, the notes and the extras logic are the real ones.
 */

const PER_HEAD: CommercialTerms = {
  model: 'PER_HEAD',
  feePaise: 200_000,
  feeBasisPoints: null,
  minFeePaise: null,
  feeBase: null,
  slabs: [],
  milestones: [],
};
const NO_MIN = {
  standing: NO_BILLING_MINIMUM,
  quarterlyPaise: null,
  exception: null,
  effective: NO_BILLING_MINIMUM,
};
const DEPLOYED_CLIENT = {
  id: CLIENT,
  name: 'Deepa Textiles',
  approvalStatus: 'APPROVED',
  gstin: '27BBBBB1111B1Z5',
  address: '7 Sample Lane',
  feeModel: 'PAYROLL_STAFFING',
  creditDays: null,
};
const OCT = { ...DTO, month: '2026-10' };

function rawGroup(site: string, over: Partial<Record<string, unknown>> = {}) {
  return {
    site,
    userIds: ['u1', 'u2', 'u3'],
    billedUserIds: ['u1', 'u2'],
    headcount: 2,
    excluded: 1,
    grossPaise: 9_000_000n,
    employerContributionsPaise: 1_000_000n,
    ...over,
  };
}

function extraRow(id: string, over: Record<string, unknown> = {}) {
  return {
    id,
    kind: 'OVERTIME',
    description: `Extra ${id}`,
    costPaise: 10_000,
    treatment: 'PASS_THROUGH',
    markupBasisPoints: null,
    pureAgent: false,
    employeeId: null,
    employee: null,
    ...over,
  };
}

function noteRow(id: string, over: Record<string, unknown> = {}) {
  return {
    id,
    number: `CN-${id}`,
    kind: 'DEBIT',
    subtotalPaise: 5_000,
    totalPaise: 5_900,
    excessPaise: 0,
    invoice: { number: 'FA/26-27/0001' },
    ...over,
  };
}

function deep(
  over: {
    groups?: unknown[];
    mode?: 'CONSOLIDATED' | 'PER_SITE';
    terms?: CommercialTerms;
    parts?: {
      from: string;
      days: number;
      terms: CommercialTerms;
      revisionId: string | null;
    }[];
    modelChanges?: boolean;
    requireApproval?: boolean;
    minimum?: unknown;
  } = {},
) {
  const terms = over.terms ?? PER_HEAD;
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([{ id: CLIENT }]),
    invoice: {
      findMany: vi.fn().mockResolvedValue([]),
      findFirst: vi.fn().mockResolvedValue({ id: 'm' }),
    },
    invoiceNote: {
      findMany: vi.fn().mockResolvedValue([]),
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    staffingExtra: { updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
    staffingExtraChange: {
      createMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
  };
  const prisma = {
    $queryRaw: vi.fn().mockResolvedValue(over.groups ?? [rawGroup('Pune')]),
    invoice: {
      findMany: vi.fn().mockResolvedValue([]),
      findFirst: vi.fn().mockResolvedValue({ id: 'm' }),
    },
    invoiceNote: { findMany: vi.fn().mockResolvedValue([]) },
  };
  const invoices = {
    companyForRaise: vi.fn().mockResolvedValue(COMPANY),
    clientForBilling: vi.fn().mockResolvedValue(DEPLOYED_CLIENT),
    datesFor: vi
      .fn()
      .mockResolvedValue({ invoiceDate: '2026-10-14', dueDate: '2026-11-13' }),
    issue: vi.fn(
      async (
        _caller: unknown,
        input: { beforeWrite?: (t: unknown) => Promise<void> },
        after?: (t: unknown, id: string) => Promise<void>,
      ) => {
        await input.beforeWrite?.(tx);
        await after?.(tx, 'inv-new');
        return { id: 'inv-new', number: 'FA/26-27/0010' };
      },
    ),
  };
  const revisions = {
    partsOf: vi.fn().mockResolvedValue({
      first: { revisionId: 'rev1', effectiveFrom: '2026-04-01', terms },
      parts: over.parts ?? [
        { from: '2026-10-01', days: 31, terms, revisionId: 'rev1' },
      ],
      modelChanges: over.modelChanges ?? false,
    }),
  };
  const minimums = {
    forMonth: vi.fn().mockResolvedValue(over.minimum ?? NO_MIN),
  };
  const extras = { billable: vi.fn().mockResolvedValue([]) };
  const siteBilling = {
    modeOf: vi.fn().mockResolvedValue(over.mode ?? 'CONSOLIDATED'),
    detailsFor: vi.fn().mockResolvedValue(null),
    allDetails: vi.fn().mockResolvedValue([]),
    ratesForMonth: vi.fn().mockResolvedValue(new Map()),
  };
  const appSettings = {
    get: vi.fn((key: AppSettingKey) =>
      Promise.resolve(
        key === 'invoices.requireApproval'
          ? (over.requireApproval ?? false)
          : APP_SETTINGS[key].default,
      ),
    ),
  };
  const service = new StaffingInvoicesService(
    prisma as unknown as PrismaService,
    invoices as unknown as InvoicesService,
    revisions as unknown as FeeRevisionsService,
    minimums as unknown as ClientBillingMinimumService,
    appSettings as unknown as AppSettingsService,
    extras as unknown as StaffingExtrasService,
    siteBilling as unknown as ClientSiteBillingService,
  );
  return {
    tx,
    prisma,
    invoices,
    revisions,
    minimums,
    extras,
    siteBilling,
    service,
    appSettings,
  };
}

type Deep = ReturnType<typeof deep>;

/** Routes `invoice.findMany` by what it selects: the month's invoices, the quarter's bases, or the quarter's live months. */
function route(
  mock: {
    mockImplementation: (
      f: (a: { select: object }) => Promise<unknown>,
    ) => unknown;
  },
  rows: { state?: object[]; quarter?: object[]; live?: object[] },
) {
  mock.mockImplementation((a) =>
    Promise.resolve(
      'billingMonth' in a.select
        ? (rows.live ?? [])
        : 'id' in a.select
          ? (rows.state ?? [])
          : (rows.quarter ?? []),
    ),
  );
}
const issued = (d: Deep) =>
  d.invoices.issue.mock.calls[0]?.[1] as Record<string, any>;

describe('StaffingInvoicesService.preview: the refusals', () => {
  it('refuses a month after the India month before any read, and takes the current one', async () => {
    const d = deep();
    await expect(
      d.service.preview(OWNER, { ...DTO, month: '2026-11' }, NOW),
    ).rejects.toThrow(
      new BadRequestException(
        "A month that has not started can't be invoiced.",
      ),
    );
    expect(d.invoices.companyForRaise).not.toHaveBeenCalled();
    await expect(d.service.preview(OWNER, OCT, NOW)).resolves.toMatchObject({
      billingMonth: '2026-10-01',
    });
  });

  it('refuses a month with a model change inside it', async () => {
    const d = deep({ modelChanges: true });
    await expect(d.service.preview(OWNER, OCT, NOW)).rejects.toThrow(
      BadRequestException,
    );
    expect(d.prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it('refuses a placement fee model and names the client', async () => {
    const flat: CommercialTerms = { ...PER_HEAD, model: 'FLAT' };
    const d = deep({
      terms: flat,
      parts: [{ from: '2026-10-01', days: 31, terms: flat, revisionId: null }],
    });
    await expect(d.service.preview(OWNER, OCT, NOW)).rejects.toThrow(
      new BadRequestException(
        'Set a payroll staffing fee model for Deepa Textiles first.',
      ),
    );
  });

  it('refuses a month with no approved cost and explains the rule', async () => {
    const d = deep({ groups: [] });
    await expect(d.service.preview(OWNER, OCT, NOW)).rejects.toThrow(
      new BadRequestException(
        'Deepa Textiles has no approved cost for October 2026: nobody has both a client-approved timesheet and a payslip.',
      ),
    );
  });

  it('counts a site whose people are all unbilled as no approved cost', async () => {
    const d = deep({
      groups: [rawGroup('Pune', { headcount: 0, billedUserIds: [] })],
    });
    await expect(d.service.preview(OWNER, OCT, NOW)).rejects.toThrow(
      /no approved cost/,
    );
  });

  it.each([
    ['a site', { supplementary: true, site: 'Pune' }],
    [
      'an adjustment',
      {
        supplementary: true,
        adjustments: [{ description: 'x', amountPaise: 1 }],
      },
    ],
  ])('refuses a supplementary invoice with %s', async (_n, extra) => {
    const d = deep();
    await expect(
      d.service.preview(OWNER, { ...OCT, ...extra }, NOW),
    ).rejects.toThrow(
      new BadRequestException(
        'A supplementary invoice bills approved amounts only: leave the site and the adjustments out.',
      ),
    );
  });

  it('refuses a supplementary invoice that carries notes', async () => {
    const d = deep();
    await expect(
      d.service.preview(
        OWNER,
        { ...OCT, supplementary: true, noteIds: ['n1'] },
        NOW,
      ),
    ).rejects.toThrow(
      new BadRequestException(
        'A supplementary invoice carries no credit or debit notes: leave the notes out.',
      ),
    );
  });

  it('refuses a supplementary invoice when the month has no invoice of its own yet', async () => {
    const d = deep();
    d.prisma.invoice.findFirst.mockResolvedValue(null);
    await expect(
      d.service.preview(OWNER, { ...OCT, supplementary: true }, NOW),
    ).rejects.toThrow(/has no staffing invoice for October 2026 yet/);
  });

  it('refuses a supplementary invoice with no approved amount left', async () => {
    const d = deep();
    await expect(
      d.service.preview(OWNER, { ...OCT, supplementary: true }, NOW),
    ).rejects.toThrow(
      new BadRequestException(
        'Deepa Textiles has no client-approved amount waiting to be billed for October 2026.',
      ),
    );
  });

  it('refuses terms that cannot price the month', async () => {
    const bad: CommercialTerms = {
      ...PER_HEAD,
      model: 'COST_PLUS',
      feePaise: null,
      feeBasisPoints: 500,
      feeBase: null,
    };
    const d = deep({
      terms: bad,
      parts: [{ from: '2026-10-01', days: 31, terms: bad, revisionId: null }],
    });
    await expect(d.service.preview(OWNER, OCT, NOW)).rejects.toThrow(
      new BadRequestException('These terms cannot price this month.'),
    );
  });

  it('refuses an invoice of more than MAX_INVOICE_LINES lines and accepts exactly that many', async () => {
    const sites = (n: number) =>
      Array.from({ length: n }, (_, i) =>
        rawGroup(`Site ${String(i).padStart(3, '0')}`, {
          headcount: 1,
          billedUserIds: [`u${i}`],
        }),
      );
    const over = deep({ groups: sites(MAX_INVOICE_LINES + 1) });
    await expect(over.service.preview(OWNER, OCT, NOW)).rejects.toThrow(
      new BadRequestException(
        `This invoice would have over ${MAX_INVOICE_LINES} lines. Group the sites on the deployments first.`,
      ),
    );
    const exact = deep({ groups: sites(MAX_INVOICE_LINES) });
    await expect(exact.service.preview(OWNER, OCT, NOW)).resolves.toMatchObject(
      { subtotalPaise: 200_000 * MAX_INVOICE_LINES },
    );
  });

  it('refuses a total of zero after the adjustments, and accepts one paisa', async () => {
    // One head at 2,000.00: -200,000 leaves 0, -199,999 leaves 1.
    const zero = deep({ groups: [rawGroup('Pune', { headcount: 1 })] });
    await expect(
      zero.service.preview(
        OWNER,
        {
          ...OCT,
          adjustments: [{ description: 'Credit', amountPaise: -200_000 }],
        },
        NOW,
      ),
    ).rejects.toThrow(
      new BadRequestException(
        'The invoice total must be above zero after the adjustments.',
      ),
    );
    const one = deep({ groups: [rawGroup('Pune', { headcount: 1 })] });
    const out = await one.service.preview(
      OWNER,
      {
        ...OCT,
        adjustments: [{ description: 'Credit', amountPaise: -199_999 }],
      },
      NOW,
    );
    expect(out.subtotalPaise).toBe(1);
  });

  it('refuses adjustments that take the invoice below its pure-agent reimbursement, and accepts equal', async () => {
    const pure = extraRow('x1', {
      kind: 'REIMBURSEMENT',
      costPaise: 6_000,
      pureAgent: true,
    });
    const make = () => {
      const d = deep({ groups: [rawGroup('Pune', { headcount: 1 })] });
      d.extras.billable.mockResolvedValue([pure]);
      return d;
    };
    await expect(
      make().service.preview(
        OWNER,
        {
          ...OCT,
          adjustments: [{ description: 'Credit', amountPaise: -201_000 }],
        },
        NOW,
      ),
    ).rejects.toThrow(/below its pure-agent reimbursement/);
    const equal = await make().service.preview(
      OWNER,
      {
        ...OCT,
        adjustments: [{ description: 'Credit', amountPaise: -200_000 }],
      },
      NOW,
    );
    expect(equal.subtotalPaise).toBe(6_000);
    expect(equal.exemptPaise).toBe(6_000);
  });
});

describe('StaffingInvoicesService.preview: what it shows', () => {
  it('prices every site on the contract, counts the excluded and describes the month', async () => {
    const d = deep({
      groups: [
        rawGroup('Pune'),
        rawGroup('Chennai', { headcount: 3, excluded: 0 }),
      ],
    });
    const out = await d.service.preview(OWNER, OCT, NOW);
    expect(out.subtotalPaise).toBe(200_000 * 5);
    expect(out.basis).toMatchObject({
      month: '2026-10',
      model: 'PER_HEAD',
      ratePaise: 200_000,
      rateBasisPoints: null,
      headcount: 5,
      excludedHeadcount: 1,
      effectiveFrom: '2026-04-01',
    });
    // 18% GST, same state: CGST and SGST.
    expect(out).toMatchObject({
      interState: false,
      gstRatePercent: 18,
      igstPaise: 0,
    });
    expect(out.cgstPaise + out.sgstPaise + out.subtotalPaise).toBe(
      out.totalPaise,
    );
    expect(out.existingInvoice).toBeNull();
    expect(out.warning).toBeNull();
  });

  it('stores a percent model by its basis points and a per-head model by its rate', async () => {
    const markup: CommercialTerms = {
      ...PER_HEAD,
      model: 'MARKUP',
      feePaise: null,
      feeBasisPoints: 1250,
      feeBase: 'GROSS_PAY',
    };
    const d = deep({
      terms: markup,
      parts: [
        { from: '2026-10-01', days: 31, terms: markup, revisionId: null },
      ],
    });
    const out = await d.service.preview(OWNER, OCT, NOW);
    expect(out.basis).toMatchObject({
      ratePaise: null,
      rateBasisPoints: 1250,
      feeBase: 'GROSS_PAY',
    });
  });

  it('records the rate parts only when a revision splits the month, and warns about it', async () => {
    const later: CommercialTerms = { ...PER_HEAD, feePaise: 300_000 };
    const d = deep({
      parts: [
        { from: '2026-10-01', days: 15, terms: PER_HEAD, revisionId: 'r1' },
        { from: '2026-10-16', days: 16, terms: later, revisionId: 'r2' },
      ],
    });
    const out = await d.service.preview(OWNER, OCT, NOW);
    expect(out.basis.rateParts).toEqual([
      { from: '2026-10-01', days: 15, revisionId: 'r1' },
      { from: '2026-10-16', days: 16, revisionId: 'r2' },
    ]);
    expect(out.warning).toContain('The fee terms changed during this month');
    expect(out.warning).toContain('16 Oct 2026');
    const plain = await deep().service.preview(OWNER, OCT, NOW);
    expect(plain.basis).not.toHaveProperty('rateParts');
  });

  it('merges two spellings of one site into one group, counting only what the SQL called billable', async () => {
    const d = deep({
      groups: [
        rawGroup('Pune', {
          headcount: 2,
          excluded: 1,
          grossPaise: 100n,
          employerContributionsPaise: 10n,
        }),
        rawGroup('pune ', {
          headcount: 3,
          excluded: 0,
          grossPaise: 200n,
          employerContributionsPaise: 20n,
        }),
      ],
    });
    const out = await d.service.preview(OWNER, OCT, NOW);
    expect(out.basis).toMatchObject({
      headcount: 5,
      excludedHeadcount: 1,
      grossPaise: 300,
      employerContributionsPaise: 30,
    });
    expect(out.lines.filter((l) => l.lineKind === 'STAFFING_FEE')).toHaveLength(
      1,
    );
  });

  it('reports an existing live invoice without throwing on a preview, and 409 on a raise', async () => {
    const d = deep();
    d.prisma.invoice.findMany.mockResolvedValue([
      {
        id: 'i3',
        number: 'FA/26-27/0003',
        site: null,
        siteKey: '',
        staffingBasis: null,
      },
    ]);
    const out = await d.service.preview(OWNER, OCT, NOW);
    expect(out.existingInvoice).toEqual({ id: 'i3', number: 'FA/26-27/0003' });
    await expect(
      d.service.raise(OWNER, { ...OCT, extraIds: [] }, NOW),
    ).rejects.toThrow(
      new ConflictException(
        'Deepa Textiles already has staffing invoice FA/26-27/0003 for October 2026. Void it first to raise another.',
      ),
    );
    expect(d.invoices.issue).not.toHaveBeenCalled();
  });

  it('reads the month state under the client, staffing kind, ISSUED status, never supplementary', async () => {
    const d = deep();
    await d.service.preview(OWNER, OCT, NOW);
    expect(d.prisma.invoice.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          clientId: CLIENT,
          kind: 'STAFFING',
          status: 'ISSUED',
          supplementary: false,
          billingMonth: new Date('2026-10-01T00:00:00Z'),
        },
      }),
    );
  });

  it('warns that the minimum waits, and warns of an overbilled minimum on the completing site', async () => {
    const d = deep({
      mode: 'PER_SITE',
      groups: [
        rawGroup('Pune'),
        rawGroup('Chennai', {
          userIds: ['u9'],
          billedUserIds: ['u9'],
          headcount: 1,
        }),
      ],
      minimum: {
        ...NO_MIN,
        standing: { minMonthlyPaise: 5_000_000, minHeadcount: null },
        effective: { minMonthlyPaise: 5_000_000, minHeadcount: null },
      },
    });
    const out = await d.service.preview(OWNER, { ...OCT, site: 'Pune' }, NOW);
    expect(out.warning).toContain(
      'charged on the invoice that completes the month',
    );
    expect(out.warning).toContain('(1 site left)');
  });
});

describe('StaffingInvoicesService: how a client is billed by site', () => {
  it('refuses a site for a client billed one invoice for every site', async () => {
    const d = deep();
    await expect(
      d.service.preview(OWNER, { ...OCT, site: 'Pune' }, NOW),
    ).rejects.toThrow(
      new BadRequestException(
        'Deepa Textiles is billed one invoice for every site. Leave the site out.',
      ),
    );
  });

  it('refuses no site for a client billed per site', async () => {
    const d = deep({ mode: 'PER_SITE' });
    await expect(d.service.preview(OWNER, OCT, NOW)).rejects.toThrow(
      new BadRequestException('Choose the site to invoice.'),
    );
  });

  it('refuses per-site billing on a retainer', async () => {
    const retainer: CommercialTerms = {
      ...PER_HEAD,
      model: 'RETAINER',
      feePaise: 100,
    };
    const d = deep({
      mode: 'PER_SITE',
      terms: retainer,
      parts: [
        { from: '2026-10-01', days: 31, terms: retainer, revisionId: null },
      ],
    });
    await expect(
      d.service.preview(OWNER, { ...OCT, site: 'Pune' }, NOW),
    ).rejects.toThrow(/retainer/);
  });

  it('refuses a site with nobody billable this month, naming it', async () => {
    const d = deep({ mode: 'PER_SITE', groups: [rawGroup('Chennai')] });
    await expect(
      d.service.preview(OWNER, { ...OCT, site: 'Pune' }, NOW),
    ).rejects.toThrow(
      new BadRequestException(
        'Deepa Textiles has nobody to bill at Pune for October 2026: nobody there has both a client-approved timesheet and a payslip.',
      ),
    );
  });

  it('matches the site by its key, whatever the spelling', async () => {
    const d = deep({ mode: 'PER_SITE', groups: [rawGroup('Pune')] });
    const out = await d.service.preview(OWNER, { ...OCT, site: ' PUNE ' }, NOW);
    expect(out.siteBilling?.site).toBe('Pune');
    expect(out.basis.headcount).toBe(2);
  });

  it("refuses a site that includes someone already billed on another site's live invoice", async () => {
    const d = deep({
      mode: 'PER_SITE',
      groups: [
        rawGroup('Pune'),
        rawGroup('Chennai', {
          userIds: ['u9'],
          billedUserIds: ['u9'],
          headcount: 1,
        }),
      ],
    });
    d.prisma.invoice.findMany.mockResolvedValue([
      {
        id: 's1',
        number: 'FA/26-27/0005',
        site: 'Chennai',
        siteKey: 'chennai',
        staffingBasis: { ...basisOf(), billedUserIds: ['u1'] },
      },
    ]);
    await expect(
      d.service.preview(OWNER, { ...OCT, site: 'Pune' }, NOW),
    ).rejects.toThrow(
      new ConflictException(
        'Pune includes someone already billed on FA/26-27/0005 (Chennai) for October 2026. Void that invoice first, or correct the deployment sites.',
      ),
    );
  });

  it("settles the month on the last site and carries the siblings' headcount and fee into the minimum", async () => {
    const d = deep({
      mode: 'PER_SITE',
      groups: [
        rawGroup('Pune', { billedUserIds: ['u1', 'u2'] }),
        rawGroup('Chennai', {
          userIds: ['u9'],
          billedUserIds: ['u9'],
          headcount: 1,
        }),
      ],
      minimum: {
        ...NO_MIN,
        standing: { minMonthlyPaise: 1_000_000, minHeadcount: null },
        effective: { minMonthlyPaise: 1_000_000, minHeadcount: null },
      },
    });
    d.prisma.invoice.findMany.mockResolvedValue([
      {
        id: 's1',
        number: 'FA/26-27/0005',
        site: 'Chennai',
        siteKey: 'chennai',
        staffingBasis: {
          ...basisOf(),
          headcount: 1,
          serviceFeePaise: 200_000,
          billedUserIds: ['u9'],
        },
      },
    ]);
    const out = await d.service.preview(OWNER, { ...OCT, site: 'Pune' }, NOW);
    // Whole month: 3 heads, 600,000 of fee; the 1,000,000 minimum tops up 400,000 on the settling site.
    expect(
      out.lines.find((l) => l.title === 'Minimum monthly charge')?.amountPaise,
    ).toBe(400_000);
    expect(out.basis.minimum?.topUpPaise).toBe(400_000);
  });

  it("reads a site invoice's extras: its own people's, and client-level ones only when it completes the month", async () => {
    const d = deep({
      mode: 'PER_SITE',
      groups: [
        rawGroup('Pune'),
        rawGroup('Chennai', {
          userIds: ['u9'],
          billedUserIds: ['u9'],
          headcount: 1,
        }),
      ],
    });
    d.extras.billable.mockResolvedValue([
      extraRow('mine', { employeeId: 'u1' }),
      extraRow('theirs', { employeeId: 'u9' }),
      extraRow('nobody'),
    ]);
    const out = await d.service.preview(OWNER, { ...OCT, site: 'Pune' }, NOW);
    // Chennai is not invoiced, so Pune does not complete the month: the client-level amount waits.
    expect(out.availableExtras.map((e) => e.id)).toEqual(['mine']);
    expect(d.extras.billable.mock.calls[0]?.[3]).toBeUndefined();
  });

  it('bounds the extras read to MAX_INVOICE_LINES for an invoice of every site', async () => {
    const d = deep();
    await d.service.preview(OWNER, OCT, NOW);
    expect(d.extras.billable.mock.calls[0]?.[3]).toBe(MAX_INVOICE_LINES);
  });
});

/** A stored basis a sibling invoice carries. */
function basisOf() {
  return {
    month: '2026-10',
    model: 'PER_HEAD',
    ratePaise: 200_000,
    rateBasisPoints: null,
    feeBase: null,
    effectiveFrom: null,
    headcount: 1,
    excludedHeadcount: 0,
    grossPaise: 0,
    employerContributionsPaise: 0,
    basePaise: 0,
    serviceFeePaise: 200_000,
    passThroughPaise: 0,
    adjustmentsPaise: 0,
    minimum: null,
  };
}

describe('StaffingInvoicesService: the approved extras', () => {
  it('ticks every available amount on a preview and marks them included', async () => {
    const d = deep();
    d.extras.billable.mockResolvedValue([
      extraRow('x1'),
      extraRow('x2', { kind: 'INCENTIVE', costPaise: 500 }),
    ]);
    const out = await d.service.preview(OWNER, OCT, NOW);
    expect(
      out.availableExtras.map((e) => [e.id, e.included, e.billedPaise]),
    ).toEqual([
      ['x1', true, 10_000],
      ['x2', true, 500],
    ]);
    expect(out.subtotalPaise).toBe(400_000 + 10_500);
  });

  it('bills only the chosen ids and leaves the rest unticked', async () => {
    const d = deep();
    d.extras.billable
      .mockResolvedValueOnce([extraRow('x1'), extraRow('x2')])
      .mockResolvedValueOnce([extraRow('x2')]);
    const out = await d.service.preview(
      OWNER,
      { ...OCT, extraIds: ['x2'] },
      NOW,
    );
    expect(out.availableExtras.map((e) => [e.id, e.included])).toEqual([
      ['x1', false],
      ['x2', true],
    ]);
    expect(d.extras.billable.mock.calls[1]?.slice(0, 2)).toEqual([
      CLIENT,
      '2026-10',
    ]);
    expect(d.extras.billable.mock.calls[1]?.[4]).toEqual(['x2']);
  });

  it('keeps the chosen extras in the order the caller sent', async () => {
    const d = deep();
    d.extras.billable
      .mockResolvedValueOnce([extraRow('a'), extraRow('b')])
      .mockResolvedValueOnce([extraRow('a'), extraRow('b')]);
    const out = await d.service.preview(
      OWNER,
      { ...OCT, extraIds: ['b', 'a'] },
      NOW,
    );
    const extraLines = out.lines.filter((l) => l.lineKind === 'STAFFING_EXTRA');
    expect(extraLines.map((l) => l.description)).toEqual([
      expect.stringContaining('Extra b'),
      expect.stringContaining('Extra a'),
    ]);
  });

  it('refuses an id that is not approved for the month or already billed', async () => {
    const d = deep();
    d.extras.billable
      .mockResolvedValueOnce([extraRow('x1')])
      .mockResolvedValueOnce([extraRow('x1')]);
    await expect(
      d.service.preview(OWNER, { ...OCT, extraIds: ['x1', 'x2'] }, NOW),
    ).rejects.toThrow(
      new BadRequestException(
        'One of the chosen amounts is not approved by the client for this month, or is already billed.',
      ),
    );
  });

  it('refuses a chosen extra of another site, with its description', async () => {
    const d = deep({
      mode: 'PER_SITE',
      groups: [
        rawGroup('Pune'),
        rawGroup('Chennai', {
          userIds: ['u9'],
          billedUserIds: ['u9'],
          headcount: 1,
        }),
      ],
    });
    const theirs = extraRow('x1', {
      employeeId: 'u9',
      description: 'Night shift',
    });
    d.extras.billable
      .mockResolvedValueOnce([theirs])
      .mockResolvedValueOnce([theirs]);
    await expect(
      d.service.preview(OWNER, { ...OCT, site: 'Pune', extraIds: ['x1'] }, NOW),
    ).rejects.toThrow(/"Night shift" belongs to another site/);
  });

  it('refuses a raise that names no extras while amounts are available, but not a preview', async () => {
    const d = deep();
    d.extras.billable.mockResolvedValue([extraRow('x1')]);
    await expect(d.service.raise(OWNER, OCT, NOW)).rejects.toThrow(
      new BadRequestException(
        'Say which approved amounts to bill (extraIds), as the preview shows them.',
      ),
    );
    await expect(d.service.preview(OWNER, OCT, NOW)).resolves.toBeDefined();
    expect(d.invoices.issue).not.toHaveBeenCalled();
  });

  it('lets a raise with no extras available go without extraIds', async () => {
    const d = deep();
    await expect(d.service.raise(OWNER, OCT, NOW)).resolves.toMatchObject({
      id: 'inv-new',
    });
  });
});

describe('StaffingInvoicesService.raise', () => {
  it('is 409 when approval is required and there is no draft step, before any read', async () => {
    const d = deep({ requireApproval: true });
    await expect(d.service.raise(OWNER, OCT, NOW)).rejects.toThrow(
      new ConflictException(
        'Invoices need approval before they are issued. Make a draft, get it approved, then issue it.',
      ),
    );
    expect(d.invoices.companyForRaise).not.toHaveBeenCalled();
    expect(d.appSettings.get).toHaveBeenCalledWith(
      'invoices.requireApproval',
      AGENCY,
    );
  });

  it('lets a draft step raise it, running inside the invoice transaction', async () => {
    const d = deep({ requireApproval: true });
    const fromDraft = vi.fn().mockResolvedValue(undefined);
    await d.service.raise(OWNER, OCT, NOW, fromDraft);
    expect(fromDraft).toHaveBeenCalledWith(d.tx, 'inv-new');
  });

  it('writes the lines, the month, the revision, the site and the sorted billed people', async () => {
    const d = deep({
      groups: [rawGroup('Pune', { billedUserIds: ['u2', 'u1'] })],
    });
    await d.service.raise(OWNER, OCT, NOW);
    const input = issued(d);
    expect(input).toMatchObject({
      today: '2026-10-14',
      invoiceDate: '2026-10-14',
      dueDate: '2026-11-13',
      notes: null,
      conflict: expect.stringContaining('was just invoiced for October 2026'),
    });
    expect(input.extra).toMatchObject({
      kind: 'STAFFING',
      billingMonth: new Date('2026-10-01T00:00:00Z'),
      feeRevisionId: 'rev1',
      site: null,
      siteKey: '',
      supplementary: false,
      costCentre: null,
      taxTreatment: 'STANDARD',
    });
    expect(input.extra.staffingBasis.billedUserIds).toEqual(['u1', 'u2']);
    expect(input.lines).toEqual([
      expect.objectContaining({
        candidateName: 'Pune',
        lineKind: 'STAFFING_FEE',
        feePaise: 400_000,
        site: 'Pune',
        headcount: 2,
        noteId: null,
        pureAgent: false,
      }),
    ]);
  });

  it('writes a per-site invoice with its site and key', async () => {
    const d = deep({ mode: 'PER_SITE', groups: [rawGroup('Pune')] });
    await d.service.raise(OWNER, { ...OCT, site: 'Pune' }, NOW);
    expect(issued(d).extra).toMatchObject({ site: 'Pune', siteKey: 'pune' });
  });

  it('adds a default note on a supplementary invoice and takes no minimum into it', async () => {
    const d = deep({
      minimum: {
        ...NO_MIN,
        standing: { minMonthlyPaise: 9_000_000, minHeadcount: null },
        effective: { minMonthlyPaise: 9_000_000, minHeadcount: null },
      },
    });
    d.extras.billable.mockResolvedValue([extraRow('x1')]);
    d.tx.staffingExtra.updateMany.mockResolvedValue({ count: 1 });
    await d.service.raise(
      OWNER,
      { ...OCT, supplementary: true, extraIds: ['x1'] },
      NOW,
    );
    const input = issued(d);
    expect(input.notes).toBe(
      'Supplementary invoice for October 2026: amounts approved after the month was invoiced.',
    );
    expect(input.lines.map((l: { lineKind: string }) => l.lineKind)).toEqual([
      'STAFFING_EXTRA',
    ]);
    expect(input.extra.supplementary).toBe(true);
    // The month's groups are never read for a supplementary invoice.
    expect(d.prisma.$queryRaw).not.toHaveBeenCalled();
    expect(d.prisma.invoice.findMany).not.toHaveBeenCalled();
  });

  it("keeps the caller's own notes on a supplementary invoice", async () => {
    const d = deep();
    d.extras.billable.mockResolvedValue([extraRow('x1')]);
    d.tx.staffingExtra.updateMany.mockResolvedValue({ count: 1 });
    await d.service.raise(
      OWNER,
      { ...OCT, supplementary: true, extraIds: ['x1'], notes: 'Hello' },
      NOW,
    );
    expect(issued(d).notes).toBe('Hello');
  });

  it('marks the billed extras in the invoice transaction and logs one BILLED row each', async () => {
    const d = deep();
    d.extras.billable.mockResolvedValue([extraRow('x1'), extraRow('x2')]);
    d.tx.staffingExtra.updateMany.mockResolvedValue({ count: 2 });
    await d.service.raise(OWNER, { ...OCT, extraIds: ['x1', 'x2'] }, NOW);
    expect(d.tx.staffingExtra.updateMany).toHaveBeenCalledWith({
      where: {
        id: { in: ['x1', 'x2'] },
        clientId: CLIENT,
        status: 'CLIENT_APPROVED',
        invoiceId: null,
      },
      data: { invoiceId: 'inv-new' },
    });
    expect(d.tx.staffingExtraChange.createMany).toHaveBeenCalledWith({
      data: ['x1', 'x2'].map((extraId) => ({
        extraId,
        clientId: CLIENT,
        action: 'BILLED',
        note: '2026-10',
        changedById: ME,
      })),
    });
    expect(offsetAdvancesAgainstInvoice).toHaveBeenCalledWith(d.tx, {
      clientId: CLIENT,
      invoiceId: 'inv-new',
      invoiceDay: '2026-10-14',
      userId: ME,
    });
  });

  it('is 409 and writes no log when an amount was cancelled or billed in the meantime', async () => {
    const d = deep();
    d.extras.billable.mockResolvedValue([extraRow('x1'), extraRow('x2')]);
    d.tx.staffingExtra.updateMany.mockResolvedValue({ count: 1 });
    await expect(
      d.service.raise(OWNER, { ...OCT, extraIds: ['x1', 'x2'] }, NOW),
    ).rejects.toThrow(
      new ConflictException(
        'An overtime, incentive or reimbursement was cancelled or billed while the invoice was being raised. Refresh and try again.',
      ),
    );
    expect(d.tx.staffingExtraChange.createMany).not.toHaveBeenCalled();
  });

  it('touches no extras when none are billed', async () => {
    const d = deep();
    await d.service.raise(OWNER, OCT, NOW);
    expect(d.tx.staffingExtra.updateMany).not.toHaveBeenCalled();
  });
});

describe('StaffingInvoicesService.raise: the re-checks under the client lock', () => {
  const minimumOf = (n: number | null, over: object = {}) => ({
    ...NO_MIN,
    effective: { minMonthlyPaise: n, minHeadcount: null },
    ...over,
  });

  it('takes the client lock first', async () => {
    const d = deep();
    await d.service.raise(OWNER, OCT, NOW);
    expect(d.tx.$queryRaw).toHaveBeenCalled();
  });

  it('is 409 when the minimum changed since the preview', async () => {
    const d = deep({ minimum: minimumOf(null) });
    d.minimums.forMonth
      .mockResolvedValueOnce(minimumOf(null))
      .mockResolvedValueOnce(minimumOf(1_000_000));
    await expect(d.service.raise(OWNER, OCT, NOW)).rejects.toThrow(
      new ConflictException(
        'The minimum billing for this month changed while the invoice was being raised. Refresh and try again.',
      ),
    );
  });

  it('reads a null and an absent retainer as the same minimum', async () => {
    const d = deep();
    d.minimums.forMonth
      .mockResolvedValueOnce({
        ...NO_MIN,
        effective: {
          minMonthlyPaise: null,
          minHeadcount: null,
          retainerPaise: null,
        },
      })
      .mockResolvedValueOnce({
        ...NO_MIN,
        effective: { minMonthlyPaise: null, minHeadcount: null },
      });
    await expect(d.service.raise(OWNER, OCT, NOW)).resolves.toBeDefined();
  });

  it('is 409 when an exception was added or the quarterly commitment changed', async () => {
    const a = deep();
    a.minimums.forMonth.mockResolvedValueOnce(NO_MIN).mockResolvedValueOnce({
      ...NO_MIN,
      exception: { kind: 'WAIVED', reason: 'x' },
    });
    await expect(a.service.raise(OWNER, OCT, NOW)).rejects.toThrow(
      /minimum billing for this month changed/,
    );
    const b = deep();
    b.minimums.forMonth
      .mockResolvedValueOnce(NO_MIN)
      .mockResolvedValueOnce({ ...NO_MIN, quarterlyPaise: 5 });
    await expect(b.service.raise(OWNER, OCT, NOW)).rejects.toThrow(
      /minimum billing for this month changed/,
    );
  });

  it('is 409 when a site rate changed, and not when only the map order did', async () => {
    const rate = (n: number) => ({ ratePaise: n, rateBasisPoints: null });
    const changed = deep();
    changed.siteBilling.ratesForMonth
      .mockResolvedValueOnce(new Map([['pune', rate(1)]]))
      .mockResolvedValueOnce(new Map([['pune', rate(2)]]));
    await expect(changed.service.raise(OWNER, OCT, NOW)).rejects.toThrow(
      new ConflictException(
        'A site rate changed while the invoice was being raised. Refresh and try again.',
      ),
    );
    const reordered = deep();
    reordered.siteBilling.ratesForMonth
      .mockResolvedValueOnce(
        new Map([
          ['pune', rate(1)],
          ['chennai', rate(2)],
        ]),
      )
      .mockResolvedValueOnce(
        new Map([
          ['chennai', rate(2)],
          ['pune', rate(1)],
        ]),
      );
    await expect(
      reordered.service.raise(OWNER, OCT, NOW),
    ).resolves.toBeDefined();
  });

  it("is 409 when the quarter's billed figures moved since the preview", async () => {
    const q = (billed: number) => ({
      ...NO_MIN,
      quarterlyPaise: 9_000_000,
      effective: NO_BILLING_MINIMUM,
      billed,
    });
    const d = deep({ minimum: q(0) });
    // December is a quarter end: the quarter's invoices are read for the preview and again under the lock.
    const earlier = [
      { billingMonth: new Date('2026-10-01T00:00:00Z'), siteKey: '' },
      { billingMonth: new Date('2026-11-01T00:00:00Z'), siteKey: '' },
    ];
    route(d.prisma.invoice.findMany, { live: earlier });
    route(d.tx.invoice.findMany, {
      quarter: [
        {
          number: 'FA/26-27/0001',
          staffingBasis: { ...basisOf(), serviceFeePaise: 1000 },
        },
      ],
    });
    await expect(
      d.service.raise(
        OWNER,
        { ...OCT, month: '2026-12', extraIds: [] },
        new Date('2026-12-20T00:00:00Z'),
      ),
    ).rejects.toThrow(
      new ConflictException(
        'Another invoice of this quarter changed while the invoice was being raised. Refresh and try again.',
      ),
    );
  });

  it('is 409 when another site raised in the meantime (the month state changed)', async () => {
    const d = deep({ mode: 'PER_SITE', groups: [rawGroup('Pune')] });
    d.tx.invoice.findMany.mockResolvedValue([
      {
        id: 's1',
        number: 'FA/26-27/0007',
        site: 'Chennai',
        siteKey: 'chennai',
        staffingBasis: basisOf(),
      },
    ]);
    await expect(
      d.service.raise(OWNER, { ...OCT, site: 'Pune' }, NOW),
    ).rejects.toThrow(/changed while the invoice was being raised/);
  });

  it('is 409 naming the invoice when this month was invoiced in the meantime', async () => {
    const d = deep();
    d.tx.invoice.findMany.mockResolvedValue([
      {
        id: 'i9',
        number: 'FA/26-27/0009',
        site: null,
        siteKey: '',
        staffingBasis: null,
      },
    ]);
    await expect(d.service.raise(OWNER, OCT, NOW)).rejects.toThrow(
      /already has staffing invoice FA\/26-27\/0009 for October 2026/,
    );
  });

  it('is 409 when the how-billed mode changed in the meantime', async () => {
    const d = deep();
    d.siteBilling.modeOf
      .mockResolvedValueOnce('CONSOLIDATED')
      .mockResolvedValueOnce('PER_SITE');
    await expect(d.service.raise(OWNER, OCT, NOW)).rejects.toThrow(
      /changed while the invoice was being raised/,
    );
  });

  it("needs the month's own invoice under the lock for a supplementary raise", async () => {
    const d = deep();
    d.extras.billable.mockResolvedValue([extraRow('x1')]);
    d.tx.invoice.findFirst.mockResolvedValue(null);
    await expect(
      d.service.raise(
        OWNER,
        { ...OCT, supplementary: true, extraIds: ['x1'] },
        NOW,
      ),
    ).rejects.toThrow(/has no staffing invoice for October 2026 yet/);
    // The minimum is not re-read for a supplementary raise.
    expect(d.minimums.forMonth).toHaveBeenCalledTimes(1);
  });
});

describe('StaffingInvoicesService: notes carried on the invoice', () => {
  it("offers the carryable notes, in the caller's agency and the client's issued invoices", async () => {
    const d = deep();
    d.prisma.invoiceNote.findMany.mockResolvedValue([noteRow('n1')]);
    const out = await d.service.preview(OWNER, OCT, NOW);
    expect(
      d.prisma.invoiceNote.findMany.mock.calls[0]?.[0].where,
    ).toMatchObject({
      agencyId: AGENCY,
      invoice: { clientId: CLIENT, status: 'ISSUED' },
      carriedLines: { none: { archivedAt: null } },
    });
    expect(out.availableNotes).toEqual([
      expect.objectContaining({
        id: 'n1',
        amountPaise: 5_000,
        included: false,
      }),
    ]);
  });

  it('refuses a chosen note that is not carryable', async () => {
    const d = deep();
    d.prisma.invoiceNote.findMany
      .mockResolvedValueOnce([noteRow('n1')])
      .mockResolvedValueOnce([noteRow('n1')]);
    await expect(
      d.service.preview(OWNER, { ...OCT, noteIds: ['n1', 'n2'] }, NOW),
    ).rejects.toThrow(
      new BadRequestException(
        "One of the chosen notes is not this client's, is already carried, is a debit note already paid, or has no held credit left to carry.",
      ),
    );
  });

  it('carries the chosen notes in the order sent, as note lines, credits negative', async () => {
    const d = deep();
    const rows = [
      noteRow('n1'),
      noteRow('n2', {
        kind: 'CREDIT',
        subtotalPaise: 100_000,
        totalPaise: 118_000,
        excessPaise: 59_000,
      }),
    ];
    d.prisma.invoiceNote.findMany
      .mockResolvedValueOnce(rows)
      .mockResolvedValueOnce(rows);
    const out = await d.service.preview(
      OWNER,
      { ...OCT, noteIds: ['n2', 'n1'] },
      NOW,
    );
    const carried = out.lines.filter((l) => l.lineKind === 'ADJUSTMENT');
    expect(
      carried.map((l) => [(l as { noteId?: string }).noteId, l.amountPaise]),
    ).toEqual([
      ['n2', -50_000],
      ['n1', 5_000],
    ]);
    expect(out.availableNotes.every((n) => n.included)).toBe(true);
  });

  it('is 409 under the lock when a chosen note was carried, paid or changed since the preview', async () => {
    const d = deep();
    d.prisma.invoiceNote.findMany.mockResolvedValue([noteRow('n1')]);
    d.tx.invoiceNote.findMany.mockResolvedValue([]);
    d.tx.invoiceNote.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      d.service.raise(OWNER, { ...OCT, noteIds: ['n1'] }, NOW),
    ).rejects.toThrow(
      new ConflictException(
        'A credit or debit note was carried, paid or changed while the invoice was being raised. Refresh and try again.',
      ),
    );
    expect(d.tx.invoiceNote.updateMany.mock.calls[0]?.[0].where).toMatchObject({
      id: { in: ['n1'] },
      agencyId: AGENCY,
    });
  });

  it('raises when the notes are still carryable under the lock', async () => {
    const d = deep();
    d.prisma.invoiceNote.findMany.mockResolvedValue([noteRow('n1')]);
    d.tx.invoiceNote.findMany.mockResolvedValue([noteRow('n1')]);
    d.tx.invoiceNote.updateMany.mockResolvedValue({ count: 1 });
    await expect(
      d.service.raise(OWNER, { ...OCT, noteIds: ['n1'] }, NOW),
    ).resolves.toBeDefined();
    expect(issued(d).lines.at(-1)).toMatchObject({
      lineKind: 'ADJUSTMENT',
      noteId: 'n1',
    });
  });

  it('does not touch the note rows when none were chosen', async () => {
    const d = deep();
    await d.service.raise(OWNER, OCT, NOW);
    expect(d.tx.invoiceNote.updateMany).not.toHaveBeenCalled();
    expect(d.tx.invoiceNote.findMany).not.toHaveBeenCalled();
  });
});

describe('StaffingInvoicesService: a quarter-end raise', () => {
  const QUARTER_MIN = {
    ...NO_MIN,
    quarterlyPaise: 5_000_000,
  };
  const DEC = { ...DTO, month: '2026-12' };
  const DEC_NOW = new Date('2026-12-20T00:00:00Z');
  const live = (month: string, siteKey = '') => ({
    billingMonth: new Date(`${month}-01T00:00:00Z`),
    siteKey,
  });

  it("adds the true-up line on the quarter's last month, and not in another month", async () => {
    const q = deep({ minimum: QUARTER_MIN });
    const out = await q.service.preview(OWNER, DEC, DEC_NOW);
    expect(
      out.lines.find((l) => l.title === 'Quarterly minimum true-up')
        ?.amountPaise,
    ).toBe(5_000_000 - 400_000);
    const other = deep({ minimum: QUARTER_MIN });
    const none = await other.service.preview(
      OWNER,
      { ...DTO, month: '2026-11' },
      DEC_NOW,
    );
    expect(
      none.lines.some((l) => l.title === 'Quarterly minimum true-up'),
    ).toBe(false);
  });

  it("sums the quarter's service fee, commitment and top-up, never the pass-through, and the true-up already billed", async () => {
    const d = deep({ minimum: QUARTER_MIN });
    route(d.prisma.invoice.findMany, {
      quarter: [
        {
          number: 'FA/26-27/0001',
          staffingBasis: {
            ...basisOf(),
            serviceFeePaise: 1000,
            passThroughPaise: 777_777,
            quarterTrueUpPaise: 300,
            minimum: {
              minMonthlyPaise: 1,
              minHeadcount: null,
              commitmentHeads: 0,
              commitmentPaise: 200,
              topUpPaise: 50,
              retainerPaise: 0,
              exception: null,
            },
          },
        },
        {
          number: 'FA/26-27/0002',
          staffingBasis: { ...basisOf(), serviceFeePaise: 500 },
        },
      ],
    });
    const out = await d.service.preview(OWNER, DEC, DEC_NOW);
    // 1000+200+50 + 500 already billed, 300 true-up already, 400,000 on this invoice.
    expect(
      out.lines.find((l) => l.title === 'Quarterly minimum true-up')
        ?.amountPaise,
    ).toBe(5_000_000 - (1_750 + 400_000) - 300);
  });

  it('refuses a raise when an invoice of the quarter has no readable basis, naming it', async () => {
    const d = deep({ minimum: QUARTER_MIN });
    route(d.prisma.invoice.findMany, {
      quarter: [{ number: 'FA/26-27/0007', staffingBasis: null }],
    });
    await expect(
      d.service.raise(OWNER, { ...DEC, extraIds: [] }, DEC_NOW),
    ).rejects.toThrow(
      new ConflictException(
        "FA/26-27/0007 has no readable billing basis, so this quarter's true-up can't be worked out. Void and re-raise it first.",
      ),
    );
  });

  it('uses the plural wording for two unreadable invoices', async () => {
    const d = deep({ minimum: QUARTER_MIN });
    route(d.prisma.invoice.findMany, {
      quarter: [
        { number: 'A', staffingBasis: null },
        { number: 'B', staffingBasis: 'x' },
      ],
    });
    await expect(d.service.raise(OWNER, DEC, DEC_NOW)).rejects.toThrow(
      /A, B have no readable billing basis.*Void and re-raise them first\./,
    );
  });

  it('does not check the earlier months on a preview', async () => {
    const d = deep({ minimum: QUARTER_MIN });
    route(d.prisma.invoice.findMany, {
      quarter: [{ number: 'X', staffingBasis: null }],
    });
    await expect(d.service.preview(OWNER, DEC, DEC_NOW)).resolves.toBeDefined();
  });

  it('refuses a raise when an earlier month with approved cost has no invoice', async () => {
    const d = deep({ minimum: QUARTER_MIN });
    const rows = [live('2026-10')];
    route(d.prisma.invoice.findMany, { live: rows });
    await expect(d.service.raise(OWNER, DEC, DEC_NOW)).rejects.toThrow(
      new ConflictException(
        'November 2026 has approved cost but no invoice. Raise it before the quarter-end invoice, so the quarterly true-up counts it.',
      ),
    );
  });

  it('lets the raise go when every earlier month with cost is invoiced for every site', async () => {
    const d = deep({ minimum: QUARTER_MIN });
    const rows = [live('2026-10'), live('2026-11')];
    route(d.prisma.invoice.findMany, { live: rows });
    d.tx.invoice.findMany.mockResolvedValue([]);
    await expect(
      d.service.raise(OWNER, { ...DEC, extraIds: [] }, DEC_NOW),
    ).resolves.toBeDefined();
  });

  it('skips an earlier month that has nobody billable', async () => {
    const d = deep({ minimum: QUARTER_MIN });
    // December is read first (this invoice); October and November have no cost.
    d.prisma.$queryRaw
      .mockResolvedValueOnce([rawGroup('Pune')])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);
    await expect(
      d.service.raise(OWNER, { ...DEC, extraIds: [] }, DEC_NOW),
    ).resolves.toBeDefined();
  });

  it('names the sites of an earlier month that have no invoice, for a client billed per site', async () => {
    const d = deep({ mode: 'PER_SITE', minimum: QUARTER_MIN });
    d.prisma.$queryRaw.mockResolvedValue([
      rawGroup('Pune'),
      rawGroup('Chennai', {
        userIds: ['u9'],
        billedUserIds: ['u9'],
        headcount: 1,
      }),
    ]);
    const rows = [
      live('2026-10', 'pune'),
      live('2026-11', 'pune'),
      live('2026-11', 'chennai'),
      live('2026-10', 'chennai'),
    ];
    route(d.prisma.invoice.findMany, { live: rows.slice(0, 2) });
    await expect(
      d.service.raise(OWNER, { ...DEC, site: 'Pune' }, DEC_NOW),
    ).rejects.toThrow(
      new ConflictException(
        'October 2026 has no invoice for Chennai. Raise it before the quarter-end invoice, so the quarterly true-up counts it.',
      ),
    );
  });

  it('accepts a single invoice for every site as covering a month, whatever the mode', async () => {
    const d = deep({ mode: 'PER_SITE', minimum: QUARTER_MIN });
    d.prisma.$queryRaw.mockResolvedValue([
      rawGroup('Pune'),
      rawGroup('Chennai', {
        userIds: ['u9'],
        billedUserIds: ['u9'],
        headcount: 1,
      }),
    ]);
    const rows = [live('2026-10', ''), live('2026-11', '')];
    route(d.prisma.invoice.findMany, { live: rows });
    d.tx.invoice.findMany.mockResolvedValue([]);
    await expect(
      d.service.raise(OWNER, { ...DEC, site: 'Pune', extraIds: [] }, DEC_NOW),
    ).resolves.toBeDefined();
  });

  it('wraps from December to January when walking a quarter (never loops past the month)', async () => {
    const d = deep({ minimum: QUARTER_MIN });
    // March: October-to-December is not the quarter; quarterStart of March is January.
    const out = await d.service.preview(
      OWNER,
      { ...DTO, month: '2026-03' },
      new Date('2026-03-20T00:00:00Z'),
    );
    expect(out.lines.some((l) => l.title === 'Quarterly minimum true-up')).toBe(
      true,
    );
    const bill = d.prisma.invoice.findMany.mock.calls.find(
      (c) =>
        (c[0] as { where: { billingMonth: { gte?: Date } } }).where.billingMonth
          .gte,
    );
    expect(bill).toBeDefined();
    const arg = bill?.[0] as { where: { billingMonth: { gte: Date } } };
    expect(arg.where.billingMonth.gte).toEqual(
      new Date('2026-01-01T00:00:00Z'),
    );
  });
});

describe('StaffingInvoicesService.sites', () => {
  function sitesSetup(live: object[], groups: unknown[] = [rawGroup('Pune')]) {
    const d = deep({ groups, mode: 'PER_SITE' });
    d.prisma.invoice.findMany.mockResolvedValue(live);
    d.siteBilling.allDetails.mockResolvedValue([
      { siteKey: 'pune', costCentre: 'CC-1', gstin: '27ZZZZZ0000Z1Z0' },
    ]);
    return d;
  }

  it("lists the month's sites with headcount, excluded, the saved details and no invoice yet", async () => {
    const d = sitesSetup([]);
    await expect(
      d.service.sites(OWNER, { clientId: CLIENT, month: '2026-10' }),
    ).resolves.toEqual({
      mode: 'PER_SITE',
      consolidatedInvoice: null,
      sites: [
        {
          site: 'Pune',
          headcount: 2,
          excludedHeadcount: 1,
          costCentre: 'CC-1',
          gstin: '27ZZZZZ0000Z1Z0',
          invoice: null,
        },
      ],
    });
  });

  it('lists an invoiced site with nobody billable now, with its invoice', async () => {
    const d = sitesSetup([
      { id: 'i4', number: 'INV-4', site: 'Delhi', siteKey: 'delhi' },
    ]);
    const out = await d.service.sites(OWNER, {
      clientId: CLIENT,
      month: '2026-10',
    });
    expect(out.sites).toContainEqual({
      site: 'Delhi',
      headcount: 0,
      excludedHeadcount: 0,
      costCentre: null,
      gstin: null,
      invoice: { id: 'i4', number: 'INV-4' },
    });
  });

  it('shows the consolidated invoice on every site', async () => {
    const d = sitesSetup([
      { id: 'i9', number: 'INV-9', site: null, siteKey: '' },
    ]);
    const out = await d.service.sites(OWNER, {
      clientId: CLIENT,
      month: '2026-10',
    });
    expect(out.consolidatedInvoice).toEqual({ id: 'i9', number: 'INV-9' });
    expect(out.sites.every((s) => s.invoice?.number === 'INV-9')).toBe(true);
  });

  it("reads the month's live non-supplementary staffing invoices of the client", async () => {
    const d = sitesSetup([]);
    await d.service.sites(OWNER, { clientId: CLIENT, month: '2026-10' });
    expect(d.prisma.invoice.findMany.mock.calls[0]?.[0].where).toEqual({
      clientId: CLIENT,
      kind: 'STAFFING',
      status: 'ISSUED',
      supplementary: false,
      billingMonth: new Date('2026-10-01T00:00:00Z'),
    });
  });
});

describe('StaffingInvoicesService.assertDraftable', () => {
  it('passes when nothing blocks the month', async () => {
    const d = deep();
    await expect(
      d.service.assertDraftable(OWNER, OCT, NOW),
    ).resolves.toBeUndefined();
  });

  it('is 409 naming the invoice when the month is already invoiced', async () => {
    const d = deep();
    d.prisma.invoice.findMany.mockResolvedValue([
      {
        id: 'i3',
        number: 'FA/26-27/0003',
        site: null,
        siteKey: '',
        staffingBasis: null,
      },
    ]);
    await expect(d.service.assertDraftable(OWNER, OCT, NOW)).rejects.toThrow(
      /already has staffing invoice FA\/26-27\/0003/,
    );
  });
});

describe('StaffingInvoicesService: the sibling and minimum edge cases (D-406)', () => {
  const MIN_1M = {
    ...NO_MIN,
    standing: { minMonthlyPaise: 1_000_000, minHeadcount: null },
    effective: { minMonthlyPaise: 1_000_000, minHeadcount: null },
  };
  const chennai = (over: Record<string, unknown> = {}) =>
    rawGroup('Chennai', {
      userIds: ['u9'],
      billedUserIds: ['u9'],
      headcount: 1,
      ...over,
    });
  const siblingInvoice = (over: Record<string, unknown> = {}) => ({
    id: 's1',
    number: 'FA/26-27/0005',
    site: 'Chennai',
    siteKey: 'chennai',
    staffingBasis: {
      ...basisOf(),
      headcount: 1,
      serviceFeePaise: 200_000,
      billedUserIds: ['u9'],
    },
    ...over,
  });
  const perSite = { ...OCT, site: 'Pune' };

  it.each([null, [], 'x', 7])(
    'counts a sibling whose basis is %j as nobody billed and no fee, so the whole month is only this site',
    async (staffingBasis) => {
      const d = deep({
        mode: 'PER_SITE',
        groups: [rawGroup('Pune'), chennai()],
        minimum: MIN_1M,
      });
      d.prisma.invoice.findMany.mockResolvedValue([
        siblingInvoice({ staffingBasis }),
      ]);
      const out = await d.service.preview(OWNER, perSite, NOW);
      // Pune alone: 2 heads x 2,000 = 4,000 rupees fee; the 10,000 minimum tops up 6,000 (the sibling adds nothing).
      expect(
        out.lines.find((l) => l.title === 'Minimum monthly charge')
          ?.amountPaise,
      ).toBe(600_000);
      expect(out.basis.minimum?.topUpPaise).toBe(600_000);
    },
  );

  it('falls back to the site key when a sibling invoice has no site name, and carries its billed people', async () => {
    const d = deep({
      mode: 'PER_SITE',
      groups: [rawGroup('Pune', { billedUserIds: ['u1', 'u9'] }), chennai()],
    });
    d.prisma.invoice.findMany.mockResolvedValue([
      siblingInvoice({ site: null }),
    ]);
    await expect(d.service.preview(OWNER, perSite, NOW)).rejects.toThrow(
      /\(chennai\) for October 2026/,
    );
  });

  it('splits the excluded head count by the chosen site, and sums it for every site', async () => {
    const groups = [
      rawGroup('Pune', { excluded: 1 }),
      chennai({ excluded: 4 }),
    ];
    const site = await deep({ mode: 'PER_SITE', groups }).service.preview(
      OWNER,
      perSite,
      NOW,
    );
    expect(site.basis.excludedHeadcount).toBe(1);
    const all = await deep({ groups }).service.preview(OWNER, OCT, NOW);
    expect(all.basis.excludedHeadcount).toBe(5);
  });

  it('reads a cost-sheet group with no people lists as having none', async () => {
    const d = deep({
      groups: [rawGroup('Pune', { userIds: null, billedUserIds: null })],
    });
    await d.service.raise(OWNER, OCT, NOW);
    expect(issued(d).extra.staffingBasis.billedUserIds).toEqual([]);
  });

  it('carries a live minimum exception into the preview, and null when there is none', async () => {
    const withException = await deep({
      minimum: {
        ...MIN_1M,
        exception: { kind: 'WAIVED', reason: 'Goodwill month' },
      },
    }).service.preview(OWNER, OCT, NOW);
    expect(withException.minimumException).toEqual({
      kind: 'WAIVED',
      reason: 'Goodwill month',
    });
    const none = await deep({ minimum: MIN_1M }).service.preview(
      OWNER,
      OCT,
      NOW,
    );
    expect(none.minimumException).toBeNull();
  });

  it.each([
    [2, '(2 sites left)'],
    [1, '(1 site left)'],
  ])('says %i other site(s) wait for the minimum: %s', async (others, text) => {
    const groups = [
      rawGroup('Pune'),
      ...Array.from({ length: others }, (_, i) =>
        rawGroup(`Other ${i}`, {
          userIds: [`o${i}`],
          billedUserIds: [`o${i}`],
          headcount: 1,
        }),
      ),
    ];
    const out = await deep({
      mode: 'PER_SITE',
      groups,
      minimum: MIN_1M,
    }).service.preview(OWNER, perSite, NOW);
    expect(out.warning).toContain(text);
    expect(out.warning).toContain('charged on the invoice that completes');
  });

  it('warns how much less of the minimum the month owes when sites billed more of it earlier', async () => {
    const d = deep({
      mode: 'PER_SITE',
      groups: [rawGroup('Pune'), chennai()],
      minimum: MIN_1M,
    });
    d.prisma.invoice.findMany.mockResolvedValue([
      siblingInvoice({
        staffingBasis: {
          ...basisOf(),
          headcount: 1,
          serviceFeePaise: 200_000,
          billedUserIds: ['u9'],
          minimum: {
            minMonthlyPaise: 1_000_000,
            minHeadcount: null,
            commitmentHeads: 0,
            commitmentPaise: 0,
            topUpPaise: 600_000,
            retainerPaise: 0,
            exception: null,
          },
        },
      }),
    ]);
    const out = await d.service.preview(OWNER, perSite, NOW);
    // Whole month fee 6,000 -> owes a 4,000 top-up; 6,000 was billed already: 2,000 less is owed.
    expect(out.warning).toContain('owes ₹2,000 less of it');
    expect(out.lines.some((l) => l.title === 'Minimum monthly charge')).toBe(
      false,
    );
  });

  it('names the site in the already-billed conflict of a raise', async () => {
    const d = deep({ mode: 'PER_SITE', groups: [rawGroup('Pune'), chennai()] });
    d.prisma.invoice.findMany.mockResolvedValue([
      siblingInvoice({
        id: 'p1',
        number: 'FA/26-27/0006',
        site: 'Pune',
        siteKey: 'pune',
      }),
    ]);
    await expect(d.service.raise(OWNER, perSite, NOW)).rejects.toThrow(
      new ConflictException(
        'Deepa Textiles already has staffing invoice FA/26-27/0006 for October 2026 (Pune). Void it first to raise another.',
      ),
    );
    expect(d.invoices.issue).not.toHaveBeenCalled();
  });
});

describe('StaffingInvoicesService.raise: a quarter-end with idle earlier months', () => {
  it('lets the quarter-end invoice go when the earlier months of the quarter had no approved cost', async () => {
    const d = deep({
      minimum: {
        ...NO_MIN,
        quarterlyPaise: 5_000_000,
      },
    });
    // The month's own cost sheet has people; October and November (read by the quarter check) have nobody.
    d.prisma.$queryRaw
      .mockReset()
      .mockResolvedValueOnce([rawGroup('Pune')])
      .mockResolvedValue([]);
    route(d.prisma.invoice.findMany, { live: [] });
    d.tx.invoice.findMany.mockResolvedValue([]);
    await expect(
      d.service.raise(
        OWNER,
        { clientId: CLIENT, month: '2026-12', extraIds: [] },
        new Date('2026-12-20T00:00:00Z'),
      ),
    ).resolves.toBeDefined();
    expect(d.invoices.issue).toHaveBeenCalledTimes(1);
  });
});

describe('StaffingInvoicesService.raise: a quarter-end after the client changed how it is billed', () => {
  it('counts a month billed per site as invoiced for a client now billed on one invoice', async () => {
    const d = deep({
      minimum: { ...NO_MIN, quarterlyPaise: 5_000_000 },
      mode: 'CONSOLIDATED',
    });
    const live = (month: string) => ({
      billingMonth: new Date(`${month}-01T00:00:00Z`),
      siteKey: 'pune',
    });
    route(d.prisma.invoice.findMany, {
      live: [live('2026-10'), live('2026-11')],
    });
    d.tx.invoice.findMany.mockResolvedValue([]);
    await expect(
      d.service.raise(
        OWNER,
        { clientId: CLIENT, month: '2026-12', extraIds: [] },
        new Date('2026-12-20T00:00:00Z'),
      ),
    ).resolves.toBeDefined();
  });
});

describe('StaffingInvoicesService: which extras a site invoice offers (D-406)', () => {
  const TWO_SITES = [
    rawGroup('Pune'),
    rawGroup('Chennai', {
      userIds: ['u9'],
      billedUserIds: ['u9'],
      headcount: 1,
    }),
  ];
  const SIBLING = {
    id: 's1',
    number: 'FA/26-27/0005',
    site: 'Chennai',
    siteKey: 'chennai',
    staffingBasis: { ...basisOf(), billedUserIds: ['u9'] },
  };
  const rows = () => [
    extraRow('mine', { employeeId: 'u1' }),
    extraRow('theirs', { employeeId: 'u9' }),
    extraRow('nobody'),
    extraRow('stranger', { employeeId: 'u77' }),
  ];

  it('offers nobody-in-particular and unknown-person amounts only on the invoice that completes the month', async () => {
    const d = deep({ mode: 'PER_SITE', groups: TWO_SITES });
    d.prisma.invoice.findMany.mockResolvedValue([SIBLING]);
    d.extras.billable.mockResolvedValue(rows());
    const out = await d.service.preview(OWNER, { ...OCT, site: 'Pune' }, NOW);
    // Chennai is invoiced, so Pune settles: its own people's, the unassigned and the unknown person's amounts, never Chennai's.
    expect(out.availableExtras.map((e) => e.id).sort()).toEqual([
      'mine',
      'nobody',
      'stranger',
    ]);
  });

  it('withholds the unknown-person amount while another site is still to be invoiced', async () => {
    const d = deep({ mode: 'PER_SITE', groups: TWO_SITES });
    d.extras.billable.mockResolvedValue(rows());
    const out = await d.service.preview(OWNER, { ...OCT, site: 'Pune' }, NOW);
    expect(out.availableExtras.map((e) => e.id)).toEqual(['mine']);
  });

  it('refuses a chosen amount of the other site even on the completing invoice', async () => {
    const d = deep({ mode: 'PER_SITE', groups: TWO_SITES });
    d.prisma.invoice.findMany.mockResolvedValue([SIBLING]);
    const theirs = extraRow('theirs', {
      employeeId: 'u9',
      description: 'Chennai overtime',
    });
    d.extras.billable
      .mockResolvedValueOnce([theirs])
      .mockResolvedValueOnce([theirs]);
    await expect(
      d.service.preview(
        OWNER,
        { ...OCT, site: 'Pune', extraIds: ['theirs'] },
        NOW,
      ),
    ).rejects.toThrow(/"Chennai overtime" belongs to another site/);
  });

  it('refuses an amount for nobody in particular on an invoice that does not complete the month', async () => {
    const d = deep({ mode: 'PER_SITE', groups: TWO_SITES });
    const nobody = extraRow('nobody', { description: 'Bonus pool' });
    d.extras.billable
      .mockResolvedValueOnce([nobody])
      .mockResolvedValueOnce([nobody]);
    await expect(
      d.service.preview(
        OWNER,
        { ...OCT, site: 'Pune', extraIds: ['nobody'] },
        NOW,
      ),
    ).rejects.toThrow(
      /"Bonus pool" belongs to another site, or is not for one person/,
    );
  });

  it('looks the chosen ids up directly, without a row cap, and keeps the order sent', async () => {
    const d = deep();
    d.extras.billable
      .mockResolvedValueOnce([extraRow('a'), extraRow('b')])
      .mockResolvedValueOnce([extraRow('a'), extraRow('b')]);
    const out = await d.service.preview(
      OWNER,
      { ...OCT, extraIds: ['b', 'a'] },
      NOW,
    );
    expect(d.extras.billable.mock.calls[1]?.[3]).toBeUndefined();
    expect(d.extras.billable.mock.calls[1]?.[4]).toEqual(['b', 'a']);
    expect(
      out.lines
        .filter((l) => l.lineKind === 'STAFFING_EXTRA')
        .map((l) => l.description),
    ).toEqual([
      expect.stringContaining('Extra b'),
      expect.stringContaining('Extra a'),
    ]);
  });
});

describe('StaffingInvoicesService: the chosen notes lookup', () => {
  it('looks the chosen ids up in the agency and the client, issued invoices only', async () => {
    const d = deep();
    d.prisma.invoiceNote.findMany.mockResolvedValue([noteRow('n1')]);
    await d.service.preview(OWNER, { ...OCT, noteIds: ['n1'] }, NOW);
    expect(d.prisma.invoiceNote.findMany).toHaveBeenCalledTimes(2);
    expect(
      d.prisma.invoiceNote.findMany.mock.calls[1]?.[0].where,
    ).toMatchObject({
      agencyId: AGENCY,
      id: { in: ['n1'] },
      invoice: { clientId: CLIENT, status: 'ISSUED' },
      carriedLines: { none: { archivedAt: null } },
    });
  });

  it('refuses a note id that the carryable query did not return, before any raise', async () => {
    const d = deep();
    d.prisma.invoiceNote.findMany.mockResolvedValue([]);
    await expect(
      d.service.raise(OWNER, { ...OCT, noteIds: ['gone'] }, NOW),
    ).rejects.toThrow(BadRequestException);
    expect(d.invoices.issue).not.toHaveBeenCalled();
  });

  it('is 409 under the lock when the re-read finds all notes but one is no longer touched', async () => {
    const d = deep();
    d.prisma.invoiceNote.findMany.mockResolvedValue([
      noteRow('n1'),
      noteRow('n2'),
    ]);
    d.tx.invoiceNote.findMany.mockResolvedValue([noteRow('n1'), noteRow('n2')]);
    d.tx.invoiceNote.updateMany.mockResolvedValue({ count: 1 });
    await expect(
      d.service.raise(OWNER, { ...OCT, noteIds: ['n1', 'n2'] }, NOW),
    ).rejects.toThrow(ConflictException);
  });

  it('is 409 under the lock when one chosen note vanished from the re-read but all were touched', async () => {
    const d = deep();
    d.prisma.invoiceNote.findMany.mockResolvedValue([
      noteRow('n1'),
      noteRow('n2'),
    ]);
    d.tx.invoiceNote.findMany.mockResolvedValue([noteRow('n1')]);
    d.tx.invoiceNote.updateMany.mockResolvedValue({ count: 2 });
    await expect(
      d.service.raise(OWNER, { ...OCT, noteIds: ['n1', 'n2'] }, NOW),
    ).rejects.toThrow(ConflictException);
  });
});

describe('StaffingInvoicesService: a per-site quarter-end with several sites missing', () => {
  const QUARTER_MIN = { ...NO_MIN, quarterlyPaise: 5_000_000 };
  const DEC = { ...DTO, month: '2026-12' };
  const DEC_NOW = new Date('2026-12-20T00:00:00Z');
  const live = (month: string, siteKey = '') => ({
    billingMonth: new Date(`${month}-01T00:00:00Z`),
    siteKey,
  });
  const site = (name: string, user: string) =>
    rawGroup(name, { userIds: [user], billedUserIds: [user], headcount: 1 });

  it('names every missing site of the earlier month, joined by commas', async () => {
    const d = deep({ mode: 'PER_SITE', minimum: QUARTER_MIN });
    d.prisma.$queryRaw.mockResolvedValue([
      rawGroup('Pune'),
      site('Chennai', 'u8'),
      site('Delhi', 'u9'),
    ]);
    route(d.prisma.invoice.findMany, {
      live: [live('2026-10', 'pune'), live('2026-11', 'pune')],
    });
    await expect(
      d.service.raise(OWNER, { ...DEC, site: 'Pune' }, DEC_NOW),
    ).rejects.toThrow(
      new ConflictException(
        'October 2026 has no invoice for Chennai, Delhi. Raise it before the quarter-end invoice, so the quarterly true-up counts it.',
      ),
    );
    expect(d.invoices.issue).not.toHaveBeenCalled();
  });

  it('lets a month with a consolidated invoice cover every site while another month is checked per site', async () => {
    const d = deep({ mode: 'PER_SITE', minimum: QUARTER_MIN });
    d.prisma.$queryRaw.mockResolvedValue([
      rawGroup('Pune'),
      site('Chennai', 'u9'),
    ]);
    route(d.prisma.invoice.findMany, {
      live: [
        live('2026-10', ''),
        live('2026-11', 'pune'),
        live('2026-11', 'chennai'),
      ],
    });
    d.tx.invoice.findMany.mockResolvedValue([]);
    await expect(
      d.service.raise(OWNER, { ...DEC, site: 'Pune', extraIds: [] }, DEC_NOW),
    ).resolves.toBeDefined();
  });

  it('reads the earlier invoices of the quarter by client, live staffing, not supplementary, before the quarter-end month', async () => {
    const d = deep({ minimum: QUARTER_MIN });
    route(d.prisma.invoice.findMany, {
      live: [live('2026-10'), live('2026-11')],
    });
    d.tx.invoice.findMany.mockResolvedValue([]);
    await d.service.raise(OWNER, { ...DEC, extraIds: [] }, DEC_NOW);
    const liveCall = d.prisma.invoice.findMany.mock.calls.find(
      (c) => 'billingMonth' in (c[0] as { select: object }).select,
    );
    expect(liveCall?.[0]).toMatchObject({
      where: {
        clientId: CLIENT,
        kind: 'STAFFING',
        status: 'ISSUED',
        supplementary: false,
        billingMonth: {
          gte: new Date('2026-10-01T00:00:00Z'),
          lt: new Date('2026-12-01T00:00:00Z'),
        },
      },
    });
  });
});
