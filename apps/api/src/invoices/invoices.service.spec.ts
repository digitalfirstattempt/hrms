import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { MAX_INVOICE_PAISE } from '@fa/shared';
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
