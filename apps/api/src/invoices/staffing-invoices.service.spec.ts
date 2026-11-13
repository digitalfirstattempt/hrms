import { ConflictException, NotFoundException } from '@nestjs/common';
import {
  NO_BILLING_MINIMUM,
  siteKeyOf,
  type CommercialTerms,
} from '@fa/shared';
import type { AppSettingsService } from '../app-settings/app-settings.service.js';
import type { ClientBillingMinimumService } from '../clients/client-billing-minimum.service.js';
import type { ClientSiteBillingService } from '../clients/client-site-billing.service.js';
import type { FeeRevisionsService } from '../clients/fee-revisions.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { StaffingInvoiceDto } from './dto/staffing-invoice.dto.js';
import type { InvoicesService } from './invoices.service.js';
import type { StaffingExtrasService } from './staffing-extras.service.js';
import { StaffingInvoicesService } from './staffing-invoices.service.js';

const CALLER = {
  id: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
  role: 'ACCOUNTS' as const,
  name: 'Deepa',
  agencyId: '00000000-0000-4000-8000-000000000001',
  reportsToId: null,
};
const CLIENT = '22222222-2222-4222-8222-222222222222';
const NOW = new Date('2026-11-15T06:00:00Z');
const NOW_JAN = new Date('2027-01-10T06:00:00Z');

const PER_HEAD: CommercialTerms = {
  model: 'PER_HEAD',
  feePaise: 200_000,
  feeBasisPoints: null,
  minFeePaise: null,
  feeBase: null,
  slabs: [],
  milestones: [],
};
const RETAINER: CommercialTerms = {
  ...PER_HEAD,
  model: 'RETAINER',
  feePaise: 750_000,
};
const FLAT: CommercialTerms = { ...PER_HEAD, model: 'FLAT' };

const group = (
  site: string,
  users: string[],
  over: Record<string, unknown> = {},
) => ({
  site,
  userIds: users,
  billedUserIds: users,
  headcount: users.length,
  excluded: 0,
  grossPaise: users.length * 1_000_000,
  employerContributionsPaise: users.length * 100_000,
  ...over,
});

const basisOf = (over: Record<string, unknown> = {}) => ({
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
  serviceFeePaise: 100_000,
  passThroughPaise: 0,
  adjustmentsPaise: 0,
  billedUserIds: ['u3'],
  ...over,
});

const extra = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  kind: 'OVERTIME',
  description: `Overtime ${id}`,
  costPaise: 10_000,
  treatment: 'PASS_THROUGH',
  markupBasisPoints: null,
  pureAgent: false,
  employeeId: 'u1',
  employee: { name: 'Deepa' },
  ...over,
});

const noteRow = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  number: `DN/26-27/000${id}`,
  kind: 'DEBIT',
  subtotalPaise: 5_000,
  totalPaise: 5_900,
  excessPaise: 0,
  invoice: { number: 'FA/26-27/0001' },
  ...over,
});

interface Options {
  terms?: CommercialTerms;
  parts?: { from: string; days: number }[];
  priced?: unknown;
  mode?: 'CONSOLIDATED' | 'PER_SITE';
  groups?: ReturnType<typeof group>[];
  companyGstin?: string;
  clientGstin?: string | null;
  requireApproval?: boolean;
}

function setup(opts: Options = {}) {
  const terms = opts.terms ?? PER_HEAD;
  const groupsQueue: unknown[][] = [];
  const defaultGroups = opts.groups ?? [group('Pune', ['u1', 'u2'])];
  const text = (first: unknown) =>
    Array.isArray(first) ? first.join('') : (first as { sql: string }).sql;
  const raw = vi.fn((first: unknown) => {
    const sql = text(first);
    if (sql.includes('FROM "clients"')) return Promise.resolve([{ id: CLIENT }]);
    if (sql.includes('client_deposits')) return Promise.resolve([]);
    return Promise.resolve(groupsQueue.shift() ?? defaultGroups);
  });
  const db = {
    $queryRaw: raw,
    invoice: {
      findMany: vi.fn().mockResolvedValue([]),
      findFirst: vi.fn().mockResolvedValue({ id: 'existing' }),
    },
    invoiceNote: {
      findMany: vi.fn().mockResolvedValue([]),
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    staffingExtra: { updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
    staffingExtraChange: { createMany: vi.fn().mockResolvedValue({ count: 0 }) },
  };
  const prisma = db as unknown as PrismaService;
  const invoices = {
    companyForRaise: vi
      .fn()
      .mockResolvedValue({ gstin: opts.companyGstin ?? '27AAAAA0000A1Z5' }),
    clientForBilling: vi.fn().mockResolvedValue({
      id: CLIENT,
      name: 'Deepa Textiles',
      gstin: opts.clientGstin === undefined ? '27BBBBB0000B1Z5' : opts.clientGstin,
      address: 'Pune',
      creditDays: null,
    }),
    datesFor: vi
      .fn()
      .mockResolvedValue({ invoiceDate: '2026-11-15', dueDate: '2026-12-15' }),
    issue: vi.fn().mockResolvedValue({ id: 'inv-1' }),
  };
  const revisions = {
    partsOf: vi.fn().mockResolvedValue(
      'priced' in opts
        ? opts.priced
        : {
            first: {
              revisionId: 'rev-1',
              effectiveFrom: '2026-04-01',
              effectiveTo: null,
              terms,
              decidedById: null,
            },
            parts: (opts.parts ?? [{ from: '2026-10-01', days: 31 }]).map(
              (p) => ({ ...p, terms, revisionId: 'rev-1' }),
            ),
            modelChanges: false,
          },
    ),
  };
  const minimum = {
    standing: NO_BILLING_MINIMUM,
    quarterlyPaise: null as number | null,
    exception: null as { kind: 'WAIVED' | 'OVERRIDE'; reason: string } | null,
    effective: NO_BILLING_MINIMUM,
  };
  const minimums = { forMonth: vi.fn().mockResolvedValue(minimum) };
  const settings = {
    get: vi.fn((key: string) =>
      Promise.resolve(
        key === 'invoices.requireApproval'
          ? (opts.requireApproval ?? false)
          : 18,
      ),
    ),
  };
  const extras = { billable: vi.fn().mockResolvedValue([]) };
  const siteBilling = {
    modeOf: vi.fn().mockResolvedValue(opts.mode ?? 'CONSOLIDATED'),
    detailsFor: vi.fn().mockResolvedValue({
      siteKey: 'pune',
      site: 'Pune',
      costCentre: 'CC-1',
      gstin: '29CCCCC0000C1Z5',
      address: 'Pune site',
      taxTreatment: 'STANDARD',
    }),
    allDetails: vi.fn().mockResolvedValue([]),
  };
  const service = new StaffingInvoicesService(
    prisma,
    invoices as unknown as InvoicesService,
    revisions as unknown as FeeRevisionsService,
    minimums as unknown as ClientBillingMinimumService,
    settings as unknown as AppSettingsService,
    extras as unknown as StaffingExtrasService,
    siteBilling as unknown as ClientSiteBillingService,
  );
  return {
    service,
    db,
    invoices,
    revisions,
    minimum,
    minimums,
    settings,
    extras,
    siteBilling,
    groupsQueue,
  };
}

const dto = (over: Partial<StaffingInvoiceDto> = {}): StaffingInvoiceDto =>
  ({ clientId: CLIENT, month: '2026-10', ...over }) as StaffingInvoiceDto;

type IssueInput = {
  beforeWrite: (tx: Prisma.TransactionClient) => Promise<void>;
  notes: string | null;
  lines: { lineKind: string }[];
  extra: Record<string, unknown>;
};
type Tx = Prisma.TransactionClient;
const issueCall = (s: ReturnType<typeof setup>) => {
  const [, input, after] = s.invoices.issue.mock.calls[0] as [
    unknown,
    IssueInput,
    (tx: Tx, id: string) => Promise<void>,
  ];
  return { input, after };
};

describe('StaffingInvoicesService.preview', () => {
  it('prices a consolidated month: lines, GST and the basis', async () => {
    const s = setup();
    const out = await s.service.preview(CALLER, dto(), NOW);
    expect(out).toMatchObject({
      billingMonth: '2026-10-01',
      subtotalPaise: 400_000,
      gstRatePercent: 18,
      interState: false,
      cgstPaise: 36_000,
      sgstPaise: 36_000,
      igstPaise: 0,
      totalPaise: 472_000,
      existingInvoice: null,
      siteBilling: null,
      warning: null,
      minimumException: null,
    });
    expect(out.basis).toMatchObject({
      model: 'PER_HEAD',
      ratePaise: 200_000,
      rateBasisPoints: null,
      headcount: 2,
      effectiveFrom: '2026-04-01',
    });
    expect(out.lines.map((l) => l.lineKind)).toEqual(['STAFFING_FEE']);
    expect(out.basis).not.toHaveProperty('rateParts');
  });

  it('charges IGST across states and reads percent models as basis points', async () => {
    const s = setup({
      companyGstin: '29AAAAA0000A1Z5',
      terms: {
        ...PER_HEAD,
        model: 'MARKUP',
        feePaise: null,
        feeBasisPoints: 1000,
        feeBase: 'GROSS_PAY',
      },
    });
    const out = await s.service.preview(CALLER, dto(), NOW);
    expect(out.interState).toBe(true);
    expect(out.igstPaise).toBeGreaterThan(0);
    expect(out.basis).toMatchObject({
      ratePaise: null,
      rateBasisPoints: 1000,
      feeBase: 'GROSS_PAY',
    });
  });

  it('refuses a month that has not started', async () => {
    await expect(
      setup().service.preview(CALLER, dto({ month: '2026-12' }), NOW),
    ).rejects.toThrow('has not started');
  });

  it('wants the client’s GSTIN', async () => {
    await expect(
      setup({ clientGstin: null }).service.preview(CALLER, dto(), NOW),
    ).rejects.toThrow('GSTIN');
  });

  it('refuses a month with no terms, a model change, or a non-staffing model', async () => {
    await expect(
      setup({ priced: null }).service.preview(CALLER, dto(), NOW),
    ).rejects.toThrow('No fee terms were in force');
    await expect(
      setup({
        priced: {
          first: { terms: PER_HEAD, revisionId: null, effectiveFrom: null },
          parts: [],
          modelChanges: true,
        },
      }).service.preview(CALLER, dto(), NOW),
    ).rejects.toThrow('changes the fee model');
    await expect(
      setup({ terms: FLAT }).service.preview(CALLER, dto(), NOW),
    ).rejects.toThrow('Set a payroll staffing fee model');
  });

  it('refuses a month with nobody billable', async () => {
    await expect(
      setup({ groups: [] }).service.preview(CALLER, dto(), NOW),
    ).rejects.toThrow('no approved cost');
  });

  it('refuses more than the line cap', async () => {
    const many = Array.from({ length: 101 }, (_, i) =>
      group(`Site ${i}`, [`u${i}`]),
    );
    await expect(
      setup({ groups: many }).service.preview(CALLER, dto(), NOW),
    ).rejects.toThrow('over 100 lines');
  });

  it('refuses a total that is not above zero after the adjustments', async () => {
    await expect(
      setup().service.preview(
        CALLER,
        dto({ adjustments: [{ description: 'Credit', amountPaise: -500_000 }] }),
        NOW,
      ),
    ).rejects.toThrow('above zero');
  });

  it('warns about a fee split by a revision and about a minimum the model ignores', async () => {
    const s = setup({
      parts: [
        { from: '2026-10-01', days: 10 },
        { from: '2026-10-11', days: 21 },
      ],
    });
    s.minimum.standing = { minMonthlyPaise: 100, minHeadcount: 5 };
    const out = await s.service.preview(CALLER, dto(), NOW);
    expect(out.warning).toContain('The fee terms changed during this month');
    expect(out.basis.rateParts).toHaveLength(2);
    const retainer = setup({ terms: RETAINER });
    retainer.minimum.standing = { minMonthlyPaise: 100, minHeadcount: 5 };
    expect((await retainer.service.preview(CALLER, dto(), NOW)).warning).toContain(
      'saved minimum is not applied',
    );
  });

  it('names a waived or replaced minimum', async () => {
    const s = setup();
    s.minimum.exception = { kind: 'WAIVED', reason: 'Goodwill' };
    const out = await s.service.preview(CALLER, dto(), NOW);
    expect(out.minimumException).toEqual({ kind: 'WAIVED', reason: 'Goodwill' });
  });

  it('names an existing live invoice and refuses to draft or raise over it', async () => {
    const s = setup();
    s.db.invoice.findMany.mockResolvedValue([
      { id: 'i1', number: 'FA/26-27/0005', site: null, siteKey: '', staffingBasis: null },
    ]);
    const out = await s.service.preview(CALLER, dto(), NOW);
    expect(out.existingInvoice).toEqual({ id: 'i1', number: 'FA/26-27/0005' });
    await expect(s.service.assertDraftable(CALLER, dto(), NOW)).rejects.toThrow(
      'already has staffing invoice FA/26-27/0005 for October 2026',
    );
    await expect(s.service.raise(CALLER, dto(), NOW)).rejects.toThrow(
      'already has staffing invoice',
    );
  });

  it('lets a draft through when nothing blocks it', async () => {
    await expect(
      setup().service.assertDraftable(CALLER, dto(), NOW),
    ).resolves.toBeUndefined();
  });
});

describe('StaffingInvoicesService billing by site', () => {
  const two = [group('Pune', ['u1', 'u2']), group('Mumbai', ['u3'])];

  it('refuses a mode the fee model cannot use, a site on a consolidated client, and a missing site', async () => {
    await expect(
      setup({ mode: 'PER_SITE', terms: RETAINER }).service.preview(
        CALLER,
        dto({ site: 'Pune' }),
        NOW,
      ),
    ).rejects.toThrow('retainer');
    await expect(
      setup().service.preview(CALLER, dto({ site: 'Pune' }), NOW),
    ).rejects.toThrow('one invoice for every site');
    await expect(
      setup({ mode: 'PER_SITE', groups: two }).service.preview(CALLER, dto(), NOW),
    ).rejects.toThrow('Choose the site');
    await expect(
      setup({ mode: 'PER_SITE', groups: two }).service.preview(
        CALLER,
        dto({ site: 'Delhi' }),
        NOW,
      ),
    ).rejects.toThrow('nobody to bill at Delhi');
  });

  it('bills one site, takes the site’s details and defers the minimum while another is open', async () => {
    const s = setup({ mode: 'PER_SITE', groups: two });
    s.minimum.effective = { minMonthlyPaise: 5_000_000, minHeadcount: null };
    s.minimum.standing = s.minimum.effective;
    const out = await s.service.preview(CALLER, dto({ site: 'Pune' }), NOW);
    expect(out.siteBilling).toMatchObject({
      site: 'Pune',
      costCentre: 'CC-1',
      gstin: '29CCCCC0000C1Z5',
      sitesLeft: 1,
    });
    expect(out.lines).toHaveLength(1);
    expect(out.warning).toContain('1 site left');
    expect(out.interState).toBe(true);
  });

  it('settles the month once every other site has its invoice, and reads their shares', async () => {
    const s = setup({ mode: 'PER_SITE', groups: two });
    s.db.invoice.findMany.mockResolvedValue([
      {
        id: 'i2',
        number: 'FA/26-27/0006',
        site: 'Mumbai',
        siteKey: siteKeyOf('Mumbai'),
        staffingBasis: basisOf(),
      },
    ]);
    const out = await s.service.preview(CALLER, dto({ site: 'Pune' }), NOW);
    expect(out.siteBilling?.sitesLeft).toBe(0);
    expect(out.existingInvoice).toBeNull();
  });

  it('409s when someone is already billed on another site’s invoice', async () => {
    const s = setup({ mode: 'PER_SITE', groups: two });
    s.db.invoice.findMany.mockResolvedValue([
      {
        id: 'i2',
        number: 'FA/26-27/0006',
        site: null,
        siteKey: 'mumbai',
        staffingBasis: { billedUserIds: ['u1'] },
      },
    ]);
    await expect(
      s.service.preview(CALLER, dto({ site: 'Pune' }), NOW),
    ).rejects.toThrow('already billed on FA/26-27/0006 (mumbai)');
  });

  it('is blocked by the one invoice for every site, with the site in the sentence', async () => {
    const s = setup({ mode: 'PER_SITE', groups: two });
    s.db.invoice.findMany.mockResolvedValue([
      { id: 'i9', number: 'FA/26-27/0009', site: 'Pune', siteKey: 'pune', staffingBasis: null },
    ]);
    await expect(
      s.service.raise(CALLER, dto({ site: 'Pune' }), NOW),
    ).rejects.toThrow('(Pune)');
  });

  it('keeps a site’s extras to its own people until it completes the month', async () => {
    const s = setup({ mode: 'PER_SITE', groups: two });
    s.extras.billable.mockResolvedValue([
      extra('mine', { employeeId: 'u1' }),
      extra('theirs', { employeeId: 'u3' }),
      extra('nobody', { employeeId: null, employee: null }),
    ]);
    const out = await s.service.preview(CALLER, dto({ site: 'Pune' }), NOW);
    expect(out.availableExtras.map((e) => e.id)).toEqual(['mine']);
  });

  it('offers client-level extras on the invoice that completes the month', async () => {
    const s = setup({ mode: 'PER_SITE', groups: two });
    s.db.invoice.findMany.mockResolvedValue([
      { id: 'i2', number: 'N', site: 'Mumbai', siteKey: 'mumbai', staffingBasis: basisOf() },
    ]);
    s.extras.billable.mockResolvedValue([
      extra('nobody', { employeeId: null, employee: null }),
      extra('theirs', { employeeId: 'u3' }),
    ]);
    const out = await s.service.preview(CALLER, dto({ site: 'Pune' }), NOW);
    expect(out.availableExtras.map((e) => e.id)).toEqual(['nobody']);
  });

  it('refuses a chosen extra that belongs to another site', async () => {
    const s = setup({ mode: 'PER_SITE', groups: two });
    s.extras.billable
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([extra('theirs', { employeeId: 'u3' })]);
    await expect(
      s.service.preview(CALLER, dto({ site: 'Pune', extraIds: ['theirs'] }), NOW),
    ).rejects.toThrow('belongs to another site');
  });
});

describe('StaffingInvoicesService supplementary invoices', () => {
  it('refuses a site, adjustments or notes', async () => {
    const s = setup();
    await expect(
      s.service.preview(CALLER, dto({ supplementary: true, site: 'Pune' }), NOW),
    ).rejects.toThrow('leave the site and the adjustments out');
    await expect(
      s.service.preview(
        CALLER,
        dto({
          supplementary: true,
          adjustments: [{ description: 'x', amountPaise: 1 }],
        }),
        NOW,
      ),
    ).rejects.toThrow('leave the site and the adjustments out');
    await expect(
      s.service.preview(
        CALLER,
        dto({ supplementary: true, noteIds: ['n1'] }),
        NOW,
      ),
    ).rejects.toThrow('carries no credit or debit notes');
  });

  it('needs the month’s own invoice first', async () => {
    const s = setup();
    s.db.invoice.findFirst.mockResolvedValue(null);
    await expect(
      s.service.preview(CALLER, dto({ supplementary: true }), NOW),
    ).rejects.toThrow('has no staffing invoice for October 2026 yet');
  });

  it('needs an approved amount to bill', async () => {
    const s = setup();
    await expect(
      s.service.preview(CALLER, dto({ supplementary: true }), NOW),
    ).rejects.toThrow('no client-approved amount waiting');
  });

  it('bills only the approved amounts, with no fee and a supplementary note', async () => {
    const s = setup();
    s.extras.billable.mockResolvedValue([extra('x1')]);
    const out = await s.service.preview(
      CALLER,
      dto({ supplementary: true, extraIds: ['x1'] }),
      NOW,
    );
    expect(out.warning).toContain('Supplementary invoice');
    expect(out.lines.map((l) => l.lineKind)).toEqual(['STAFFING_EXTRA']);
    expect(out.availableExtras[0]).toMatchObject({ included: true, billedPaise: 10_000 });
  });

  it('raises it with a default note and checks the month is still invoiced under the lock', async () => {
    const s = setup();
    s.extras.billable.mockResolvedValue([extra('x1')]);
    await s.service.raise(
      CALLER,
      dto({ supplementary: true, extraIds: ['x1'] }),
      NOW,
    );
    const { input } = issueCall(s);
    expect(input.notes).toContain('Supplementary invoice for October 2026');
    expect(input.extra).toMatchObject({ supplementary: true, siteKey: '' });
    await expect(
      input.beforeWrite(s.db as unknown as Tx),
    ).resolves.toBeUndefined();
  });
});

describe('StaffingInvoicesService carried notes', () => {
  it('offers the notes waiting and carries the chosen ones as adjustments', async () => {
    const s = setup();
    s.db.invoiceNote.findMany.mockResolvedValue([
      noteRow('1'),
      noteRow('2', { kind: 'CREDIT', subtotalPaise: 10_000, totalPaise: 11_800, excessPaise: 5_900 }),
    ]);
    const out = await s.service.preview(CALLER, dto({ noteIds: ['2', '1'] }), NOW);
    expect(out.availableNotes.map((n) => n.included)).toEqual([true, true]);
    expect(out.basis.adjustmentsPaise).toBe(5_000 - 5_000);
    expect(out.lines.filter((l) => l.lineKind === 'ADJUSTMENT')).toHaveLength(2);
  });

  it('refuses a chosen note that cannot be carried', async () => {
    const s = setup();
    s.db.invoiceNote.findMany
      .mockResolvedValueOnce([noteRow('1')])
      .mockResolvedValueOnce([]);
    await expect(
      s.service.preview(CALLER, dto({ noteIds: ['1'] }), NOW),
    ).rejects.toThrow('One of the chosen notes');
  });
});

describe('StaffingInvoicesService chosen extras', () => {
  it('ticks every available amount on a preview that names none', async () => {
    const s = setup();
    s.extras.billable.mockResolvedValue([extra('a'), extra('b')]);
    const out = await s.service.preview(CALLER, dto(), NOW);
    expect(out.availableExtras.every((e) => e.included)).toBe(true);
    expect(out.basis.extrasCostPaise).toBe(20_000);
  });

  it('makes a raise name the amounts when any are available', async () => {
    const s = setup();
    s.extras.billable.mockResolvedValue([extra('a')]);
    await expect(s.service.raise(CALLER, dto(), NOW)).rejects.toThrow(
      'Say which approved amounts to bill',
    );
  });

  it('takes the chosen ones in the order named and refuses one that is not available', async () => {
    const s = setup();
    s.extras.billable
      .mockResolvedValueOnce([extra('a'), extra('b')])
      .mockResolvedValueOnce([extra('a'), extra('b')]);
    const out = await s.service.preview(CALLER, dto({ extraIds: ['b', 'a'] }), NOW);
    expect(out.availableExtras.map((e) => e.included)).toEqual([true, true]);
    const bad = setup();
    bad.extras.billable
      .mockResolvedValueOnce([extra('a')])
      .mockResolvedValueOnce([]);
    await expect(
      bad.service.preview(CALLER, dto({ extraIds: ['a'] }), NOW),
    ).rejects.toThrow('not approved by the client');
  });
});

describe('StaffingInvoicesService.raise', () => {
  it('needs an approved draft when approval is required', async () => {
    const s = setup({ requireApproval: true });
    await expect(s.service.raise(CALLER, dto(), NOW)).rejects.toBeInstanceOf(
      ConflictException,
    );
    await expect(
      s.service.raise(CALLER, dto(), NOW, async () => undefined),
    ).resolves.toEqual({ id: 'inv-1' });
  });

  it('issues the invoice with its lines, basis and site columns', async () => {
    const s = setup();
    await s.service.raise(CALLER, dto({ notes: 'Thanks' }), NOW);
    const { input } = issueCall(s);
    expect(input.notes).toBe('Thanks');
    expect(input.lines[0]).toMatchObject({ lineKind: 'STAFFING_FEE', feePaise: 400_000 });
    expect(input.extra).toMatchObject({
      kind: 'STAFFING',
      feeRevisionId: 'rev-1',
      site: null,
      siteKey: '',
      supplementary: false,
      costCentre: null,
      taxTreatment: 'STANDARD',
    });
    expect(
      (input.extra.staffingBasis as { billedUserIds: string[] }).billedUserIds,
    ).toEqual(['u1', 'u2']);
  });

  it('after the invoice exists: runs the draft step, offsets advances, and does nothing more without extras', async () => {
    const s = setup();
    await s.service.raise(CALLER, dto(), NOW);
    const { after } = issueCall(s);
    const step = vi.fn().mockResolvedValue(undefined);
    s.invoices.issue.mockClear();
    await s.service.raise(CALLER, dto(), NOW, step);
    const second = issueCall(s);
    await second.after(s.db as unknown as Tx, 'inv-1');
    expect(step).toHaveBeenCalledWith(expect.anything(), 'inv-1');
    expect(s.db.staffingExtra.updateMany).not.toHaveBeenCalled();
    expect(after).toBeTypeOf('function');
  });

  it('marks the billed extras and logs them, or rolls back on a count mismatch', async () => {
    const s = setup();
    s.extras.billable.mockResolvedValue([extra('a'), extra('b')]);
    await s.service.raise(CALLER, dto({ extraIds: ['a', 'b'] }), NOW);
    // `billable` answered the same two rows for the list and for the chosen ids
    const { after } = issueCall(s);
    s.db.staffingExtra.updateMany.mockResolvedValue({ count: 2 });
    await after(s.db as unknown as Tx, 'inv-1');
    expect(s.db.staffingExtraChange.createMany.mock.calls[0]?.[0].data).toHaveLength(2);
    s.db.staffingExtra.updateMany.mockResolvedValue({ count: 1 });
    await expect(after(s.db as unknown as Tx, 'inv-1')).rejects.toThrow(
      'cancelled or billed while the invoice was being raised',
    );
  });

  describe('under the client lock', () => {
    it('409s when the minimum changed since the preview', async () => {
      const s = setup();
      await s.service.raise(CALLER, dto(), NOW);
      const { input } = issueCall(s);
      s.minimums.forMonth.mockResolvedValue({
        standing: NO_BILLING_MINIMUM,
        quarterlyPaise: null,
        exception: { kind: 'WAIVED', reason: 'x' },
        effective: NO_BILLING_MINIMUM,
      });
      await expect(input.beforeWrite(s.db as unknown as Tx)).rejects.toThrow(
        'The minimum billing for this month changed',
      );
    });

    it('passes when nothing moved', async () => {
      const s = setup();
      await s.service.raise(CALLER, dto(), NOW);
      const { input } = issueCall(s);
      await expect(
        input.beforeWrite(s.db as unknown as Tx),
      ).resolves.toBeUndefined();
    });

    it('404s a client archived in between', async () => {
      const s = setup();
      await s.service.raise(CALLER, dto(), NOW);
      const { input } = issueCall(s);
      s.db.$queryRaw.mockResolvedValueOnce([]);
      await expect(input.beforeWrite(s.db as unknown as Tx)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('409s when another invoice now blocks the month', async () => {
      const s = setup();
      await s.service.raise(CALLER, dto(), NOW);
      const { input } = issueCall(s);
      s.db.invoice.findMany.mockResolvedValue([
        { id: 'i', number: 'FA/26-27/0007', site: null, siteKey: '', staffingBasis: null },
      ]);
      await expect(input.beforeWrite(s.db as unknown as Tx)).rejects.toThrow(
        'FA/26-27/0007',
      );
    });

    it('409s when the billing mode, a site’s details or the sibling invoices changed', async () => {
      const two = [group('Pune', ['u1']), group('Mumbai', ['u3'])];
      const s = setup({ mode: 'PER_SITE', groups: two });
      await s.service.raise(CALLER, dto({ site: 'Pune' }), NOW);
      const { input } = issueCall(s);
      s.siteBilling.modeOf.mockResolvedValue('CONSOLIDATED');
      await expect(input.beforeWrite(s.db as unknown as Tx)).rejects.toThrow(
        'How this client is billed',
      );
      s.siteBilling.modeOf.mockResolvedValue('PER_SITE');
      s.siteBilling.detailsFor.mockResolvedValue({
        siteKey: 'pune',
        site: 'Pune',
        costCentre: 'OTHER',
        gstin: '29CCCCC0000C1Z5',
        address: 'Pune site',
        taxTreatment: 'STANDARD',
      });
      await expect(input.beforeWrite(s.db as unknown as Tx)).rejects.toThrow(
        'changed while the invoice was being raised',
      );
      s.siteBilling.detailsFor.mockResolvedValue({
        siteKey: 'pune',
        site: 'Pune',
        costCentre: 'CC-1',
        gstin: '29CCCCC0000C1Z5',
        address: 'Pune site',
        taxTreatment: 'STANDARD',
      });
      s.db.invoice.findMany.mockResolvedValue([
        { id: 'i2', number: 'N', site: 'Mumbai', siteKey: 'mumbai', staffingBasis: basisOf() },
      ]);
      await expect(input.beforeWrite(s.db as unknown as Tx)).rejects.toThrow(
        'changed while the invoice was being raised',
      );
    });

    it('checks the carried notes again and touches them', async () => {
      const s = setup();
      s.db.invoiceNote.findMany.mockResolvedValue([noteRow('1')]);
      await s.service.raise(CALLER, dto({ noteIds: ['1'], extraIds: [] }), NOW);
      const { input } = issueCall(s);
      s.db.invoiceNote.updateMany.mockResolvedValue({ count: 1 });
      await expect(
        input.beforeWrite(s.db as unknown as Tx),
      ).resolves.toBeUndefined();
      s.db.invoiceNote.updateMany.mockResolvedValue({ count: 0 });
      await expect(input.beforeWrite(s.db as unknown as Tx)).rejects.toThrow(
        'was carried, paid or changed',
      );
      s.db.invoiceNote.updateMany.mockResolvedValue({ count: 1 });
      s.db.invoiceNote.findMany.mockResolvedValue([]);
      await expect(input.beforeWrite(s.db as unknown as Tx)).rejects.toBeInstanceOf(
        ConflictException,
      );
    });
  });
});

describe('StaffingInvoicesService quarterly commitment', () => {
  const quarterEnd = dto({ month: '2026-12', extraIds: [] });
  const live = (rows: unknown[]) => (args: { where: { billingMonth: unknown } }) => {
    const m = args.where.billingMonth as Record<string, unknown>;
    if (m && typeof m === 'object' && 'lt' in m) return Promise.resolve(rows);
    return Promise.resolve([]);
  };

  it('trues the quarter up on the preview from what its invoices billed', async () => {
    const s = setup();
    s.minimum.quarterlyPaise = 2_000_000;
    s.db.invoice.findMany.mockImplementation(
      (args: { where: { billingMonth: unknown } }) => {
        const m = args.where.billingMonth as Record<string, unknown>;
        if (m && typeof m === 'object' && 'lte' in m) {
          return Promise.resolve([
            { number: 'N1', staffingBasis: basisOf({ serviceFeePaise: 300_000 }) },
          ]);
        }
        return Promise.resolve([]);
      },
    );
    const out = await s.service.preview(CALLER, dto({ month: '2026-12' }), NOW_JAN);
    expect(out.basis.quarterTrueUpPaise).toBeGreaterThan(0);
  });

  it('waits for an unreadable basis', async () => {
    const s = setup();
    s.minimum.quarterlyPaise = 2_000_000;
    s.db.invoice.findMany.mockImplementation(
      (args: { where: { billingMonth: unknown } }) => {
        const m = args.where.billingMonth as Record<string, unknown>;
        return Promise.resolve(
          m && typeof m === 'object' && 'lte' in m
            ? [
                { number: 'A1', staffingBasis: null },
                { number: 'A2', staffingBasis: 'x' },
              ]
            : [],
        );
      },
    );
    await expect(s.service.raise(CALLER, quarterEnd, NOW_JAN)).rejects.toThrow(
      'A1, A2 have no readable billing basis',
    );
    const one = setup();
    one.minimum.quarterlyPaise = 2_000_000;
    one.db.invoice.findMany.mockImplementation(
      (args: { where: { billingMonth: unknown } }) => {
        const m = args.where.billingMonth as Record<string, unknown>;
        return Promise.resolve(
          m && typeof m === 'object' && 'lte' in m
            ? [{ number: 'A1', staffingBasis: null }]
            : [],
        );
      },
    );
    await expect(one.service.raise(CALLER, quarterEnd, NOW_JAN)).rejects.toThrow(
      'A1 has no readable billing basis',
    );
  });

  it('waits for an earlier month that has cost but no invoice', async () => {
    const s = setup();
    s.minimum.quarterlyPaise = 2_000_000;
    s.db.invoice.findMany.mockImplementation(live([]));
    await expect(s.service.raise(CALLER, quarterEnd, NOW_JAN)).rejects.toThrow(
      'October 2026 has approved cost but no invoice',
    );
  });

  it('skips a month with nobody billable, and one covered by the all-sites invoice', async () => {
    const s = setup();
    s.minimum.quarterlyPaise = 2_000_000;
    s.groupsQueue.push(
      [group('Pune', ['u1'])], // the month being raised
      [], // October: nobody
      [group('Pune', ['u1'])], // November
    );
    s.db.invoice.findMany.mockImplementation(
      live([{ billingMonth: new Date('2026-11-01T00:00:00Z'), siteKey: '' }]),
    );
    await s.service.raise(CALLER, quarterEnd, NOW_JAN);
    expect(s.invoices.issue).toHaveBeenCalled();
  });

  it('accepts a consolidated month that has an invoice', async () => {
    const s = setup();
    s.minimum.quarterlyPaise = 2_000_000;
    s.db.invoice.findMany.mockImplementation(
      live([
        { billingMonth: new Date('2026-10-01T00:00:00Z'), siteKey: 'pune' },
        { billingMonth: new Date('2026-11-01T00:00:00Z'), siteKey: 'pune' },
      ]),
    );
    await s.service.raise(CALLER, quarterEnd, NOW_JAN);
    expect(s.invoices.issue).toHaveBeenCalled();
  });

  it('names the sites an earlier month is still missing when billed per site', async () => {
    const s = setup({ mode: 'PER_SITE' });
    s.minimum.quarterlyPaise = 2_000_000;
    s.db.invoice.findMany.mockImplementation(live([]));
    await expect(
      s.service.raise(CALLER, { ...quarterEnd, site: 'Pune' }, NOW_JAN),
    ).rejects.toThrow('October 2026 has no invoice for Pune');
  });

  it('accepts a per-site month where every site has its invoice', async () => {
    const s = setup({ mode: 'PER_SITE' });
    s.minimum.quarterlyPaise = 2_000_000;
    s.db.invoice.findMany.mockImplementation(
      live([
        { billingMonth: new Date('2026-10-01T00:00:00Z'), siteKey: 'pune' },
        { billingMonth: new Date('2026-11-01T00:00:00Z'), siteKey: 'pune' },
      ]),
    );
    await s.service.raise(CALLER, { ...quarterEnd, site: 'Pune' }, NOW_JAN);
    expect(s.invoices.issue).toHaveBeenCalled();
  });

  it('409s under the lock when another invoice of the quarter changed', async () => {
    const s = setup();
    s.minimum.quarterlyPaise = 2_000_000;
    s.db.invoice.findMany.mockImplementation(
      live([
        { billingMonth: new Date('2026-10-01T00:00:00Z'), siteKey: '' },
        { billingMonth: new Date('2026-11-01T00:00:00Z'), siteKey: '' },
      ]),
    );
    await s.service.raise(CALLER, quarterEnd, NOW_JAN);
    const { input } = issueCall(s);
    await expect(
      input.beforeWrite(s.db as unknown as Tx),
    ).resolves.toBeUndefined();
    s.db.invoice.findMany.mockImplementation(
      (args: { where: { billingMonth: unknown } }) => {
        const m = args.where.billingMonth as Record<string, unknown>;
        return Promise.resolve(
          m && typeof m === 'object' && 'lte' in m
            ? [{ number: 'N1', staffingBasis: basisOf({ serviceFeePaise: 5 }) }]
            : [],
        );
      },
    );
    await expect(input.beforeWrite(s.db as unknown as Tx)).rejects.toThrow(
      'Another invoice of this quarter changed',
    );
  });
});

describe('StaffingInvoicesService.sites', () => {
  it('lists the month’s sites with the invoice that bills each, and one that is invoiced but empty now', async () => {
    const s = setup({
      mode: 'PER_SITE',
      groups: [
        group('Pune', ['u1', 'u2'], { excluded: 1 }),
        group('Mumbai', ['u3']),
      ],
    });
    s.siteBilling.allDetails.mockResolvedValue([
      { siteKey: 'pune', costCentre: 'CC-1', gstin: '29X' },
    ]);
    s.db.invoice.findMany.mockResolvedValue([
      { id: 'i1', number: 'N1', site: 'Pune', siteKey: 'pune' },
      { id: 'i2', number: 'N2', site: 'Delhi', siteKey: 'delhi' },
      { id: 'i3', number: 'N3', site: null, siteKey: 'ghost' },
    ]);
    const out = await s.service.sites(CALLER, { clientId: CLIENT, month: '2026-10' });
    expect(out.mode).toBe('PER_SITE');
    expect(out.consolidatedInvoice).toBeNull();
    const byName = Object.fromEntries(out.sites.map((x) => [x.site, x]));
    expect(byName['Pune']).toMatchObject({
      headcount: 2,
      excludedHeadcount: 1,
      costCentre: 'CC-1',
      gstin: '29X',
      invoice: { id: 'i1', number: 'N1' },
    });
    expect(byName['Mumbai']).toMatchObject({ costCentre: null, invoice: null });
    expect(byName['Delhi']).toMatchObject({ headcount: 0, invoice: { number: 'N2' } });
    expect(byName).not.toHaveProperty('ghost');
  });

  it('shows the one invoice for every site against each site', async () => {
    const s = setup();
    s.db.invoice.findMany.mockResolvedValue([
      { id: 'iall', number: 'NA', site: null, siteKey: '' },
    ]);
    const out = await s.service.sites(CALLER, { clientId: CLIENT, month: '2026-10' });
    expect(out.consolidatedInvoice).toEqual({ id: 'iall', number: 'NA' });
    expect(out.sites[0]?.invoice).toEqual({ id: 'iall', number: 'NA' });
  });

  it('merges two spellings of one site and sums the raw bigint figures', async () => {
    const s = setup({
      groups: [
        group('Pune', ['u1']),
        group('pune', ['u2'], { headcount: BigInt(1), grossPaise: BigInt(5) }),
        group('Mumbai', [], { userIds: null, billedUserIds: null, headcount: 0 }),
      ],
    });
    const out = await s.service.preview(CALLER, dto(), NOW);
    expect(out.basis.headcount).toBe(2);
  });
});
