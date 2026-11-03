import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { MAX_INVOICE_PAISE } from '@fa/shared';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  billableFrom,
  feeFor,
  InvoicesService,
  selectedOn,
  selectionBillableFrom,
} from './invoices.service.js';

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

// ---------------------------------------------------------------------------------------------
// raise(): the success path and its refusals (D-038, D-052), and void() (D-038, D-039).
// ---------------------------------------------------------------------------------------------

const ACCOUNTS = { id: ME, role: 'ACCOUNTS' as const };
const COMPANY_GSTIN = '27AAPFU0939F1ZV'; // Maharashtra
const SAME_STATE_GSTIN = '27BBBBB1111B1Z5';
const OTHER_STATE_GSTIN = '29BBBBB1111B1Z5'; // Karnataka
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

type ClientRow = {
  id: string;
  name: string;
  gstin: string | null;
  feeModel: 'PER_JOINING' | 'PER_SELECTION';
};
const clientRow = (over: Partial<ClientRow> = {}): ClientRow => ({
  id: CLIENT,
  name: 'Deepa Textiles',
  gstin: SAME_STATE_GSTIN,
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
    liveInvoiceCode?: number;
  } = {},
) {
  const live = over.liveInvoiceCode
    ? [{ invoice: { code: over.liveInvoiceCode } }]
    : [];
  return {
    id: id(n),
    submissionId: id(n + 1000),
    joiningDate: new Date(`${over.joiningDate ?? '2026-09-01'}T00:00:00.000Z`),
    submission: {
      stage: over.stage ?? 'JOINED',
      archivedAt: null,
      candidate: { id: id(n + 2000), name: `Deepa ${n}` },
      requirement: {
        id: id(n + 3000),
        title: 'Telecaller',
        feePaise: over.fee === undefined ? 1_000_000 : over.fee,
        clientId: over.clientId ?? CLIENT,
        client: {
          id: over.clientId ?? CLIENT,
          name: 'Deepa Textiles',
          gstin: SAME_STATE_GSTIN,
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
      feePaise: over.fee ?? 800_000,
      clientId: CLIENT,
      client: {
        id: CLIENT,
        name: 'Deepa Textiles',
        gstin: SAME_STATE_GSTIN,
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
    clientGstin: data.clientGstin,
    companyGstin: data.companyGstin,
    interState: data.interState,
    gstRatePercent: data.gstRatePercent,
    notes: data.notes,
    createdBy: { id: ME, name: 'Deepa' },
    voided: null,
  };
}

/** A Prisma mock that lets `raise` reach the write; `over` swaps any piece. */
function raiseMock(
  over: {
    company?: { gstin: string } | null;
    client?: ClientRow | null;
    joinings?: unknown[];
    submissions?: unknown[];
    create?: ReturnType<typeof vi.fn>;
  } = {},
) {
  return {
    companySettings: {
      findFirst: vi
        .fn()
        .mockResolvedValue(
          over.company === undefined ? { gstin: COMPANY_GSTIN } : over.company,
        ),
    },
    client: {
      findFirst: vi
        .fn()
        .mockResolvedValue(
          over.client === undefined ? clientRow() : over.client,
        ),
    },
    joining: { findMany: vi.fn().mockResolvedValue(over.joinings ?? []) },
    submission: {
      findMany: vi.fn().mockResolvedValue(over.submissions ?? []),
    },
    invoice: {
      create:
        over.create ??
        vi
          .fn()
          .mockImplementation(async (args: CreateArgs) => createdInvoice(args)),
    },
  };
}

const raiseService = (prisma: object) =>
  new InvoicesService(prisma as unknown as PrismaService);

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
      { id: ME, role: 'MANAGER' },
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
    await expect(run()).rejects.toThrow(
      new BadRequestException(
        'Deepa 1 was placed with another client. One invoice bills one client.',
      ),
    );
  });

  it('refuses a candidate who has not reached Joined', async () => {
    const { run } = raiseWith(billableJoining(1, { stage: 'SELECTED' }));
    await expect(run()).rejects.toThrow(
      new BadRequestException(
        'Deepa 1 has not joined. Move them to Joined in the pipeline first.',
      ),
    );
  });

  it('refuses a joining still inside its billing period, naming the day it ends', async () => {
    // Joined 20 Sep, 30 billing days: billable from 20 Oct, today is 13 Oct.
    const { run } = raiseWith(
      billableJoining(1, { joiningDate: '2026-09-20', billingDays: 30 }),
    );
    await expect(run()).rejects.toThrow(
      new BadRequestException(
        'Deepa 1 can be billed from 20 Oct 2026, when the billing period ends.',
      ),
    );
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
    await expect(run()).rejects.toThrow(
      new BadRequestException(
        'No fee is agreed for Deepa 1. Set one on the requirement or the client first.',
      ),
    );
  });

  it('refuses a zero fee', async () => {
    const { run } = raiseWith(billableJoining(1, { fee: 0 }));
    await expect(run()).rejects.toThrow(
      new BadRequestException('The agreed fee for Deepa 1 is zero.'),
    );
  });

  it('is 409 when the joining is already on a live invoice, naming it', async () => {
    const { run } = raiseWith(billableJoining(1, { liveInvoiceCode: 12 }));
    await expect(run()).rejects.toThrow(
      new ConflictException('Deepa 1 is already billed on INV-0012.'),
    );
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
    ).rejects.toThrow(
      new BadRequestException(
        'Deepa 5 is not selected. Move them to Selected in the pipeline first.',
      ),
    );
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
        if (Object.keys(args.select).length === 1) {
          return status === null ? null : { status };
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
      raiseService(prisma).void({ id: ME, role: 'MANAGER' }, INVOICE, 'x', NOW),
    ).rejects.toThrow(new NotFoundException('This invoice was not found.'));
    const args = findFirst.mock.calls[0]?.[0] as { where: { AND: object[] } };
    expect(args.where.AND).toEqual([
      { id: INVOICE },
      { client: { managerId: ME } },
    ]);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('is 409 when the invoice is already void, without opening a transaction', async () => {
    const { prisma } = voidMock({ status: 'VOID' });
    await expect(
      raiseService(prisma).void(ACCOUNTS, INVOICE, 'again', NOW),
    ).rejects.toThrow(new ConflictException('This invoice is already void.'));
    expect(prisma.$transaction).not.toHaveBeenCalled();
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
      { id: id(42), role: 'BOSS' },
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

// ---------------------------------------------------------------------------------------------
// list(), findOne(): the invoice list's filters, paging and totals, and the detail read.
// ---------------------------------------------------------------------------------------------

const MANAGER = { id: ME, role: 'MANAGER' as const };
const BOSS = { id: id(42), role: 'BOSS' as const };

/** A summary row as `SUMMARY_SELECT` returns it. */
function summaryRow(over: Record<string, unknown> = {}) {
  return {
    id: id(500),
    code: 12,
    clientId: CLIENT,
    clientName: 'Deepa Textiles',
    invoiceDate: new Date('2026-10-01T00:00:00.000Z'),
    dueDate: new Date('2026-10-31T00:00:00.000Z'),
    subtotalPaise: 1_000_000,
    cgstPaise: 90_000,
    sgstPaise: 90_000,
    igstPaise: 0,
    totalPaise: 1_180_000,
    settledPaise: 300_000,
    status: 'ISSUED',
    createdAt: new Date('2026-10-01T06:00:00Z'),
    _count: { lines: 2 },
    lines: [{ candidateName: 'Deepa 1', requirementTitle: 'Telecaller' }],
    ...over,
  };
}

/** A detail row as `DETAIL_SELECT` returns it. */
function detailRow(over: Record<string, unknown> = {}) {
  return {
    ...summaryRow(),
    clientGstin: SAME_STATE_GSTIN,
    companyGstin: COMPANY_GSTIN,
    interState: false,
    gstRatePercent: 18,
    notes: 'Net 30',
    createdBy: { id: ME, name: 'Deepa' },
    lines: [
      {
        id: id(950),
        joiningId: id(1),
        submissionId: id(1001),
        candidateName: 'Deepa 1',
        requirementTitle: 'Telecaller',
        joiningDate: new Date('2026-09-01T00:00:00.000Z'),
        selectedOn: new Date('2026-08-20T00:00:00.000Z'),
        feePaise: 1_000_000,
      },
    ],
    voided: null,
    ...over,
  };
}

/** The Prisma calls `list` makes: `findMany`, `count` and `aggregate` inside one `$transaction`. */
function listMock(
  over: {
    rows?: unknown[];
    total?: number;
    sum?: { totalPaise: number | null; settledPaise: number | null };
  } = {},
) {
  const invoice = {
    // Stand-ins for the column references `standingWhere` compares against.
    fields: { totalPaise: 'TOTAL_REF' },
    findMany: vi.fn().mockResolvedValue(over.rows ?? []),
    count: vi.fn().mockResolvedValue(over.total ?? 0),
    aggregate: vi.fn().mockResolvedValue({
      _sum: over.sum ?? { totalPaise: null, settledPaise: null },
    }),
  };
  const prisma = {
    invoice,
    $transaction: vi
      .fn()
      .mockImplementation(async (ops: Promise<unknown>[]) => Promise.all(ops)),
  };
  return prisma;
}

type WhereArg = { where: { AND: unknown[] } };

/** The argument of the first call of a Prisma mock, which must have been called. */
function whereOf(mock: { mock: { calls: unknown[][] } }): WhereArg {
  const args = mock.mock.calls[0]?.[0] as WhereArg | undefined;
  if (!args) throw new Error('the Prisma mock was not called');
  return args;
}

describe('InvoicesService.list', () => {
  const page = (query: Record<string, unknown> = {}) => ({
    page: 1,
    pageSize: 10,
    ...query,
  });

  it('scopes the list to the caller: a Manager sees only their clients, the Owner an unrestricted match', async () => {
    const managerPrisma = listMock();
    await raiseService(managerPrisma).list(MANAGER, page(), NOW);
    const managerWhere = whereOf(managerPrisma.invoice.findMany);
    expect(managerWhere.where.AND[0]).toEqual({
      client: { managerId: ME },
    });

    const ownerPrisma = listMock();
    await raiseService(ownerPrisma).list(BOSS, page(), NOW);
    const ownerWhere = whereOf(ownerPrisma.invoice.findMany);
    expect(ownerWhere.where.AND[0]).toEqual({ client: {} });
  });

  it('pages with skip and take from the page and page size, newest invoice first, and reports them back', async () => {
    const prisma = listMock({ total: 57 });
    const result = await raiseService(prisma).list(
      ACCOUNTS,
      page({ page: 3, pageSize: 25 }),
      NOW,
    );
    expect(prisma.invoice.findMany.mock.calls[0]?.[0]).toMatchObject({
      skip: 50,
      take: 25,
      orderBy: [{ invoiceDate: 'desc' }, { code: 'desc' }],
    });
    expect(result).toMatchObject({ total: 57, page: 3, pageSize: 25 });
  });

  it('filters by client and by an inclusive invoice-date range (from and to)', async () => {
    const prisma = listMock();
    await raiseService(prisma).list(
      ACCOUNTS,
      page({ clientId: CLIENT, from: '2026-09-01', to: '2026-09-30' }),
      NOW,
    );
    const where = whereOf(prisma.invoice.findMany).where;
    expect(where.AND).toEqual([
      { client: {} },
      { clientId: CLIENT },
      { invoiceDate: { gte: new Date('2026-09-01T00:00:00.000Z') } },
      { invoiceDate: { lte: new Date('2026-09-30T00:00:00.000Z') } },
    ]);
  });

  it('a standing filter uses the same rule as the standing column: overdue is unpaid and past due', async () => {
    // Today is 13 Oct 2026 in India (NOW is 06:00 UTC).
    const prisma = listMock();
    await raiseService(prisma).list(
      ACCOUNTS,
      page({ standing: 'OVERDUE' }),
      NOW,
    );
    const where = whereOf(prisma.invoice.findMany).where;
    expect(where.AND[1]).toEqual({
      status: 'ISSUED',
      settledPaise: { lt: 'TOTAL_REF' },
      dueDate: { lt: new Date('2026-10-13T00:00:00.000Z') },
    });
  });

  it('outstanding=true keeps issued invoices that still owe money, and drops paid and void ones', async () => {
    const prisma = listMock();
    await raiseService(prisma).list(ACCOUNTS, page({ outstanding: true }), NOW);
    const where = whereOf(prisma.invoice.findMany).where;
    expect(where.AND[1]).toEqual({
      status: 'ISSUED',
      settledPaise: { lt: 'TOTAL_REF' },
    });
  });

  it('a code search (INV-0012, 12, inv 12) also matches the invoice number, and a text search does not', async () => {
    const byCode = listMock();
    await raiseService(byCode).list(ACCOUNTS, page({ q: 'INV-0012' }), NOW);
    const codeOr = (
      whereOf(byCode.invoice.findMany).where.AND[1] as {
        OR: unknown[];
      }
    ).OR;
    expect(codeOr).toEqual([
      { clientName: { contains: 'INV-0012', mode: 'insensitive' } },
      {
        lines: {
          some: {
            OR: [
              { candidateName: { contains: 'INV-0012', mode: 'insensitive' } },
              {
                requirementTitle: { contains: 'INV-0012', mode: 'insensitive' },
              },
            ],
          },
        },
      },
      { code: 12 },
    ]);

    const byText = listMock();
    await raiseService(byText).list(ACCOUNTS, page({ q: 'Deepa' }), NOW);
    const textOr = (
      whereOf(byText.invoice.findMany).where.AND[1] as {
        OR: unknown[];
      }
    ).OR;
    // Only the client, candidate and job clauses: no invoice-number clause for a name.
    expect(textOr).toHaveLength(2);
  });

  it('does not read a ten-digit number as an invoice code (codes are at most nine digits)', async () => {
    const prisma = listMock();
    await raiseService(prisma).list(ACCOUNTS, page({ q: '1234567890' }), NOW);
    const or = (
      whereOf(prisma.invoice.findMany).where.AND[1] as {
        OR: unknown[];
      }
    ).OR;
    expect(or).toHaveLength(2);
  });

  it('maps each row to its summary: money in paise, the outstanding balance, the standing, the line count and the first line', async () => {
    const prisma = listMock({
      rows: [summaryRow()],
      total: 1,
      sum: { totalPaise: 1_180_000, settledPaise: 300_000 },
    });
    const result = await raiseService(prisma).list(ACCOUNTS, page(), NOW);
    expect(result.items).toEqual([
      {
        id: id(500),
        code: 12,
        client: { id: CLIENT, name: 'Deepa Textiles' },
        invoiceDate: '2026-10-01',
        dueDate: '2026-10-31',
        subtotalPaise: 1_000_000,
        cgstPaise: 90_000,
        sgstPaise: 90_000,
        igstPaise: 0,
        totalPaise: 1_180_000,
        settledPaise: 300_000,
        outstandingPaise: 880_000,
        status: 'ISSUED',
        // Part paid and not yet due (due 31 Oct, today 13 Oct).
        standing: 'PART_PAID',
        lineCount: 2,
        firstLine: { candidateName: 'Deepa 1', requirementTitle: 'Telecaller' },
        createdAt: '2026-10-01T06:00:00.000Z',
      },
    ]);
  });

  it('a void invoice shows zero outstanding and the VOID standing, even with a settled amount', async () => {
    const prisma = listMock({
      rows: [summaryRow({ status: 'VOID', settledPaise: 0, lines: [] })],
      total: 1,
    });
    const [item] = (await raiseService(prisma).list(ACCOUNTS, page(), NOW))
      .items;
    expect(item).toMatchObject({
      outstandingPaise: 0,
      standing: 'VOID',
      firstLine: null,
    });
  });

  it('the totals are the aggregate over every issued match, not the page: invoiced less settled', async () => {
    const prisma = listMock({
      rows: [summaryRow()],
      total: 40,
      sum: { totalPaise: 9_000_000, settledPaise: 2_500_000 },
    });
    const result = await raiseService(prisma).list(ACCOUNTS, page(), NOW);
    expect(result).toMatchObject({
      total: 40,
      invoicedPaise: 9_000_000,
      outstandingPaise: 6_500_000,
    });
    // The totals count issued invoices only, under the same filters.
    const sumWhere = whereOf(prisma.invoice.aggregate).where;
    expect(sumWhere.AND).toEqual([
      { AND: [{ client: {} }] },
      { status: 'ISSUED' },
    ]);
  });

  it('totals of nothing are zero, not null', async () => {
    const prisma = listMock({ total: 0 });
    const result = await raiseService(prisma).list(ACCOUNTS, page(), NOW);
    expect(result).toMatchObject({
      items: [],
      total: 0,
      invoicedPaise: 0,
      outstandingPaise: 0,
    });
  });
});

describe('InvoicesService.findOne', () => {
  it('is 404 outside the caller scope, with the scope in the query', async () => {
    const findFirst = vi.fn().mockResolvedValue(null);
    const prisma = {
      invoice: { findFirst },
      payment: { aggregate: vi.fn() },
    };
    await expect(
      raiseService(prisma).findOne(MANAGER, id(500), NOW),
    ).rejects.toThrow(new NotFoundException('This invoice was not found.'));
    const args = findFirst.mock.calls[0]?.[0] as { where: { AND: unknown[] } };
    expect(args.where.AND).toEqual([
      { id: id(500) },
      { client: { managerId: ME } },
    ]);
    expect(prisma.payment.aggregate).not.toHaveBeenCalled();
  });

  it('returns the detail with what was received and the TDS withheld over live payments only', async () => {
    const prisma = {
      // The stored settled amount is cash plus TDS: 500,000 + 20,000.
      invoice: {
        findFirst: vi
          .fn()
          .mockResolvedValue(detailRow({ settledPaise: 520_000 })),
      },
      payment: {
        aggregate: vi.fn().mockResolvedValue({
          _sum: { amountPaise: 500_000, tdsPaise: 20_000 },
        }),
      },
    };
    const result = await raiseService(prisma).findOne(ACCOUNTS, id(500), NOW);

    expect(prisma.payment.aggregate.mock.calls[0]?.[0]).toMatchObject({
      where: { invoiceId: id(500), archivedAt: null },
    });
    expect(result).toMatchObject({
      receivedPaise: 500_000,
      tdsPaise: 20_000,
      settledPaise: 520_000,
      outstandingPaise: 660_000,
      clientGstin: SAME_STATE_GSTIN,
      companyGstin: COMPANY_GSTIN,
      interState: false,
      gstRatePercent: 18,
      notes: 'Net 30',
      createdBy: { id: ME, name: 'Deepa' },
      voided: null,
    });
    // Line dates travel as plain YYYY-MM-DD days, not timestamps.
    expect(result.lines).toEqual([
      {
        id: id(950),
        joiningId: id(1),
        submissionId: id(1001),
        candidateName: 'Deepa 1',
        requirementTitle: 'Telecaller',
        joiningDate: '2026-09-01',
        selectedOn: '2026-08-20',
        feePaise: 1_000_000,
      },
    ]);
  });

  it('a void invoice with its audit row returns the reason, the voider and the voiding instant', async () => {
    const voidedAt = new Date('2026-10-12T04:00:00Z');
    const prisma = {
      invoice: {
        findFirst: vi.fn().mockResolvedValue(
          detailRow({
            status: 'VOID',
            voided: {
              reason: 'Duplicate',
              createdAt: voidedAt,
              voidedBy: { id: ME, name: 'Deepa' },
            },
          }),
        ),
      },
      payment: {
        aggregate: vi
          .fn()
          .mockResolvedValue({ _sum: { amountPaise: null, tdsPaise: null } }),
      },
    };
    const result = await raiseService(prisma).findOne(ACCOUNTS, id(500), NOW);
    expect(result).toMatchObject({
      status: 'VOID',
      standing: 'VOID',
      outstandingPaise: 0,
      receivedPaise: 0,
      tdsPaise: 0,
      voided: {
        reason: 'Duplicate',
        voidedBy: { id: ME, name: 'Deepa' },
        voidedAt: voidedAt.toISOString(),
      },
    });
  });
});

// ---------------------------------------------------------------------------------------------
// billable(): the list of candidates ready to bill (D-038, D-052), with its blocked reasons.
// ---------------------------------------------------------------------------------------------

/** The client's GSTIN removed, so the item is blocked for a missing GSTIN. */
function withoutGstin<
  T extends { submission: { requirement: { client: object } } },
>(row: T): T {
  return {
    ...row,
    submission: {
      ...row.submission,
      requirement: {
        ...row.submission.requirement,
        client: { ...row.submission.requirement.client, gstin: null },
      },
    },
  };
}

/**
 * A transaction mock for `billable`: the first `$queryRaw` is the count, the second the page of
 * refs (`billablePage`), then the scoped Prisma reads of the joinings and submissions.
 */
function billableMock(
  refs: { kind: 'JOINING' | 'SELECTION'; id: string }[],
  rows: { joinings?: unknown[]; selections?: unknown[] } = {},
  total = refs.length,
) {
  const tx = {
    $queryRaw: vi
      .fn()
      .mockResolvedValueOnce([{ total }])
      .mockResolvedValueOnce(refs),
    joining: { findMany: vi.fn().mockResolvedValue(rows.joinings ?? []) },
    submission: { findMany: vi.fn().mockResolvedValue(rows.selections ?? []) },
  };
  const prisma = {
    $transaction: vi
      .fn()
      .mockImplementation(async (fn: (t: typeof tx) => Promise<unknown>) =>
        fn(tx),
      ),
  };
  return { prisma, tx };
}

describe('InvoicesService.billable', () => {
  const query = { page: 1, pageSize: 10 };

  it('lists joinings and selections in the order the page query returned, each with its fee model and billable day', async () => {
    const { prisma } = billableMock(
      [
        { kind: 'SELECTION', id: id(2) },
        { kind: 'JOINING', id: id(1) },
      ],
      {
        joinings: [
          billableJoining(1, {
            joiningDate: '2026-09-01',
            billingDays: 30,
          }),
        ],
        selections: [
          selectedSubmission(2, { selectedAt: '2026-09-05T05:00:00Z' }),
        ],
      },
    );
    const result = await raiseService(prisma).billable(ACCOUNTS, query, NOW);

    expect(result.items).toHaveLength(2);
    expect(result.items[0]).toMatchObject({
      feeModel: 'PER_SELECTION',
      submissionId: id(2),
      joiningId: null,
      joiningDate: null,
      // 05:00 UTC is 10:30 in India on 5 Sep.
      selectedOn: '2026-09-05',
      billableFrom: '2026-09-05',
      feePaise: 800_000,
      blockedReason: null,
    });
    expect(result.items[1]).toMatchObject({
      feeModel: 'PER_JOINING',
      submissionId: id(1001),
      joiningId: id(1),
      joiningDate: '2026-09-01',
      selectedOn: null,
      // Joined 1 Sep plus 30 billing days.
      billableFrom: '2026-10-01',
      feePaise: 1_000_000,
      blockedReason: null,
      client: { id: CLIENT, name: 'Deepa Textiles', billingDays: 30 },
    });
    expect(result).toMatchObject({ total: 2, page: 1, pageSize: 10 });
  });

  it('reads the page in a repeatable-read transaction', async () => {
    const { prisma } = billableMock([]);
    await raiseService(prisma).billable(ACCOUNTS, query, NOW);
    expect(prisma.$transaction.mock.calls[0]?.[1]).toBe(READ_TRANSACTION);
  });

  it("scopes both reads to the caller's clients: a Manager's clients only, Accounts all of them", async () => {
    const managed = billableMock([
      { kind: 'JOINING', id: id(1) },
      { kind: 'SELECTION', id: id(2) },
    ]);
    await raiseService(managed.prisma).billable(MANAGER, query, NOW);
    const joiningWhere = whereOf(managed.tx.joining.findMany);
    expect(joiningWhere.where.AND[1]).toEqual({
      submission: { requirement: { client: { managerId: ME } } },
    });
    const selectionWhere = whereOf(managed.tx.submission.findMany);
    expect(selectionWhere.where.AND[1]).toEqual({
      requirement: { client: { managerId: ME } },
    });

    const all = billableMock([{ kind: 'JOINING', id: id(1) }]);
    await raiseService(all.prisma).billable(ACCOUNTS, query, NOW);
    const allWhere = whereOf(all.tx.joining.findMany);
    expect(allWhere.where.AND[1]).toEqual({
      submission: { requirement: { client: {} } },
    });
  });

  it('drops an item the scoped read did not return, yet still counts it in the total', async () => {
    const { prisma } = billableMock(
      [
        { kind: 'JOINING', id: id(1) },
        { kind: 'SELECTION', id: id(2) },
      ],
      { joinings: [], selections: [selectedSubmission(2)] },
    );
    const result = await raiseService(prisma).billable(ACCOUNTS, query, NOW);
    expect(result.items.map((item) => item.submissionId)).toEqual([id(2)]);
    expect(result.total).toBe(2);
  });

  it('a page past the end reads no rows, returns no items and still reports the total', async () => {
    const { prisma, tx } = billableMock([], {}, 2);
    const result = await raiseService(prisma).billable(
      ACCOUNTS,
      { page: 5, pageSize: 10 },
      NOW,
    );
    // skip is 40, past the 2 matches: the page query is not run at all.
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(tx.joining.findMany).not.toHaveBeenCalled();
    expect(tx.submission.findMany).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      items: [],
      total: 2,
      page: 5,
      pageSize: 10,
    });
  });

  it('an empty list reads no joinings or submissions', async () => {
    const { prisma, tx } = billableMock([], {}, 0);
    const result = await raiseService(prisma).billable(ACCOUNTS, query, NOW);
    expect(tx.joining.findMany).not.toHaveBeenCalled();
    expect(tx.submission.findMany).not.toHaveBeenCalled();
    expect(result).toMatchObject({ items: [], total: 0 });
  });

  it('says why each item cannot be billed yet: no fee, a zero fee, or no client GSTIN (the fee wins over the GSTIN)', async () => {
    const { prisma } = billableMock(
      [
        { kind: 'JOINING', id: id(1) },
        { kind: 'JOINING', id: id(2) },
        { kind: 'JOINING', id: id(3) },
        { kind: 'JOINING', id: id(4) },
        { kind: 'JOINING', id: id(5) },
      ],
      {
        joinings: [
          billableJoining(1, { fee: null, clientFee: null }),
          billableJoining(2, { fee: 0 }),
          withoutGstin(billableJoining(3)),
          withoutGstin(billableJoining(4, { fee: null, clientFee: null })),
          // The requirement has no fee, the client's applies: billable, no reason.
          billableJoining(5, { fee: null, clientFee: 2_500_000 }),
        ],
      },
    );
    const result = await raiseService(prisma).billable(ACCOUNTS, query, NOW);
    expect(result.items.map((item) => item.blockedReason)).toEqual([
      'No fee is agreed. Set one on the requirement or the client.',
      'The agreed fee is zero.',
      "Add Deepa Textiles's GSTIN on the client.",
      'No fee is agreed. Set one on the requirement or the client.',
      null,
    ]);
    expect(result.items[4]?.feePaise).toBe(2_500_000);
  });
});

// ---------------------------------------------------------------------------------------------
// raise(): a client billed per selection (D-052), the refusals and the line it writes.
// ---------------------------------------------------------------------------------------------

describe('InvoicesService.raise: the selection lines it refuses or writes', () => {
  const dto = { clientId: CLIENT, submissionIds: [id(1)] };
  const perSelection = () => clientRow({ feeModel: 'PER_SELECTION' });

  /** Raises one selection, with the submission row as the scoped read returns it. */
  const raiseOne = (row: unknown) => {
    const prisma = raiseMock({ client: perSelection(), submissions: [row] });
    return {
      prisma,
      run: () => raiseService(prisma).raise(ACCOUNTS, dto, NOW),
    };
  };

  it('is 404 for a submission the billable scope did not return', async () => {
    const prisma = raiseMock({ client: perSelection(), submissions: [] });
    await expect(
      raiseService(prisma).raise(ACCOUNTS, dto, NOW),
    ).rejects.toThrow(new NotFoundException('A candidate was not found.'));
  });

  it('refuses a selection placed with another client', async () => {
    const row = selectedSubmission(1);
    const { run } = raiseOne({
      ...row,
      requirement: { ...row.requirement, clientId: id(77) },
    });
    await expect(run()).rejects.toThrow(
      new BadRequestException(
        'Deepa 1 was placed with another client. One invoice bills one client.',
      ),
    );
  });

  it('refuses an archived submission even though it was selected', async () => {
    const { run } = raiseOne({
      ...selectedSubmission(1),
      archivedAt: new Date(),
    });
    await expect(run()).rejects.toThrow(
      new BadRequestException(
        'Deepa 1 is not selected. Move them to Selected in the pipeline first.',
      ),
    );
  });

  it('refuses a selection still inside its billing period, naming the day it ends', async () => {
    // Selected 1 Oct, 30 billing days: billable from 31 Oct, today is 13 Oct.
    const row = selectedSubmission(1, { selectedAt: '2026-10-01T05:00:00Z' });
    const { run } = raiseOne({
      ...row,
      requirement: {
        ...row.requirement,
        client: { ...row.requirement.client, billingDays: 30 },
      },
    });
    await expect(run()).rejects.toThrow(
      new BadRequestException(
        'Deepa 1 can be billed from 31 Oct 2026, when the billing period ends.',
      ),
    );
  });

  it('refuses a selection with no fee on the requirement or the client', async () => {
    const row = selectedSubmission(1);
    const { run } = raiseOne({
      ...row,
      requirement: { ...row.requirement, feePaise: null },
    });
    await expect(run()).rejects.toThrow(
      new BadRequestException(
        'No fee is agreed for Deepa 1. Set one on the requirement or the client first.',
      ),
    );
  });

  it('refuses a selection whose agreed fee is zero', async () => {
    const { run } = raiseOne(selectedSubmission(1, { fee: 0 }));
    await expect(run()).rejects.toThrow(
      new BadRequestException('The agreed fee for Deepa 1 is zero.'),
    );
  });

  it('is 409 when the candidate is already on a live invoice line, naming the invoice', async () => {
    const row = selectedSubmission(1);
    const { run } = raiseOne({
      ...row,
      invoiceLines: [{ invoice: { code: 12 } }],
    });
    await expect(run()).rejects.toThrow(
      new ConflictException('Deepa 1 is already billed on INV-0012.'),
    );
  });

  it('is 409 when the candidate is billed through their joining (the joining is on a live line)', async () => {
    const row = selectedSubmission(1, { stage: 'JOINED' });
    const { run } = raiseOne({
      ...row,
      joining: { invoiceLines: [{ invoice: { code: 13 } }] },
    });
    await expect(run()).rejects.toThrow(
      new ConflictException('Deepa 1 is already billed on INV-0013.'),
    );
  });

  it('writes a selection line at the client fee when the job has none, dated by the selection day', async () => {
    const row = selectedSubmission(1, { selectedAt: '2026-09-01T05:00:00Z' });
    const prisma = raiseMock({
      client: perSelection(),
      submissions: [
        {
          ...row,
          requirement: {
            ...row.requirement,
            feePaise: null,
            client: { ...row.requirement.client, feePaise: 600_000 },
          },
        },
      ],
    });
    const result = await raiseService(prisma).raise(ACCOUNTS, dto, NOW);

    expect(written(prisma).lines.create).toEqual([
      {
        joiningId: null,
        submissionId: id(1),
        candidateName: 'Deepa 1',
        requirementTitle: 'Telecaller',
        joiningDate: null,
        selectedOn: new Date('2026-09-01T00:00:00.000Z'),
        feePaise: 600_000,
      },
    ]);
    expect(written(prisma)).toMatchObject({
      subtotalPaise: 600_000,
      cgstPaise: 54_000,
      sgstPaise: 54_000,
      totalPaise: 708_000,
    });
    expect(result.lines[0]).toMatchObject({
      submissionId: id(1),
      joiningId: null,
      selectedOn: '2026-09-01',
      joiningDate: null,
    });
  });
});
