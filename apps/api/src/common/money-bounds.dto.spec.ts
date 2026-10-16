import { MAX_INVOICE_LINES, MAX_INVOICE_PAISE } from '@fa/shared';
import {
  BadRequestException,
  type INestApplication,
  type ValidationPipe,
} from '@nestjs/common';
import { configureApp } from '../app.setup.js';
import {
  CreateExpenseDto,
  MAX_EXPENSE_PAISE,
} from '../expenses/dto/create-expense.dto.js';
import {
  MAX_SALARY_PAISE,
  SetSalaryDto,
} from '../employees/dto/set-salary.dto.js';
import { CreateInvoiceDto } from '../invoices/dto/create-invoice.dto.js';
import { RecordPaymentDto } from '../payments/dto/record-payment.dto.js';

/**
 * The global pipe exactly as `configureApp` builds it (whitelist, forbidNonWhitelisted, transform,
 * `validationException`), captured from a stand-in app, so these tests run the production options
 * and cannot drift from them.
 */
function productionPipe(): ValidationPipe {
  let pipe: ValidationPipe | undefined;
  const app = {
    setGlobalPrefix: () => undefined,
    use: () => undefined,
    useGlobalPipes: (p: ValidationPipe) => {
      pipe = p;
    },
    useGlobalFilters: () => undefined,
  } as unknown as INestApplication;
  configureApp(app);
  if (!pipe) throw new Error('configureApp registered no pipe');
  return pipe;
}

const pipe = productionPipe();

type Ctor<T> = new () => T;

/** The 400's `fields` (property to sentences), or `null` when the body passes. */
async function failures<T>(
  dto: Ctor<T>,
  body: Record<string, unknown>,
): Promise<Record<string, string[]> | null> {
  try {
    await pipe.transform(body, { type: 'body', metatype: dto });
    return null;
  } catch (error) {
    if (!(error instanceof BadRequestException)) throw error;
    const response = error.getResponse() as {
      fields: Record<string, string[]>;
    };
    return response.fields;
  }
}

/** The parsed instance of a body that passes (what the service would receive). */
async function parsed<T>(dto: Ctor<T>, body: Record<string, unknown>) {
  return (await pipe.transform(body, { type: 'body', metatype: dto })) as T;
}

const INVOICE = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';

const BAD_NUMBERS: [string, unknown][] = [
  ['a negative', -1],
  ['a fraction', 1.5],
  ['a tiny fraction', 0.1],
  ['a numeric string', '100'],
  ['a non-numeric string', 'abc'],
  ['an empty string', ''],
  ['NaN', Number.NaN],
  ['Infinity', Number.POSITIVE_INFINITY],
  ['a boolean', true],
  ['an array', [100]],
  ['an object', { value: 100 }],
];

describe('RecordPaymentDto.amountPaise (D-039)', () => {
  const body = (over: Record<string, unknown>) => ({
    invoiceId: INVOICE,
    amountPaise: 45050,
    receivedOn: '2026-10-13',
    method: 'BANK_TRANSFER',
    ...over,
  });

  it('accepts the smallest and the largest amount', async () => {
    expect(
      await failures(RecordPaymentDto, body({ amountPaise: 1 })),
    ).toBeNull();
    expect(
      await failures(
        RecordPaymentDto,
        body({ amountPaise: MAX_INVOICE_PAISE }),
      ),
    ).toBeNull();
  });

  it('refuses zero with the "more than zero" sentence', async () => {
    expect(
      (await failures(RecordPaymentDto, body({ amountPaise: 0 })))?.amountPaise,
    ).toEqual(['The amount must be more than zero.']);
  });

  it('refuses one paisa over the largest invoice', async () => {
    expect(
      (
        await failures(
          RecordPaymentDto,
          body({ amountPaise: MAX_INVOICE_PAISE + 1 }),
        )
      )?.amountPaise,
    ).toEqual(['The amount is too large.']);
  });

  it('refuses a number past what JavaScript holds exactly', async () => {
    expect(
      await failures(RecordPaymentDto, body({ amountPaise: 1e21 })),
    ).toHaveProperty('amountPaise');
    expect(
      await failures(
        RecordPaymentDto,
        body({ amountPaise: Number.MAX_SAFE_INTEGER + 2 }),
      ),
    ).toHaveProperty('amountPaise');
  });

  it.each(BAD_NUMBERS)('refuses %s', async (_label, amountPaise) => {
    expect(
      await failures(RecordPaymentDto, body({ amountPaise })),
    ).toHaveProperty('amountPaise');
  });

  it.each([null, undefined])(
    'refuses %s (an amount is required)',
    async (amountPaise) => {
      expect(
        await failures(RecordPaymentDto, body({ amountPaise })),
      ).toHaveProperty('amountPaise');
    },
  );

  it('refuses a fractional amount with the whole-paise sentence', async () => {
    expect(
      (await failures(RecordPaymentDto, body({ amountPaise: 450.5 })))
        ?.amountPaise,
    ).toContain('Enter the amount in whole paise.');
  });

  describe('tdsPaise', () => {
    it.each([0, 1, MAX_INVOICE_PAISE, null, undefined])(
      'accepts %s',
      async (tdsPaise) => {
        expect(await failures(RecordPaymentDto, body({ tdsPaise }))).toBeNull();
      },
    );

    it('refuses a negative TDS with its own sentence', async () => {
      expect(
        (await failures(RecordPaymentDto, body({ tdsPaise: -1 })))?.tdsPaise,
      ).toEqual(['The TDS cannot be negative.']);
    });

    it('refuses a TDS over the largest invoice', async () => {
      expect(
        (
          await failures(
            RecordPaymentDto,
            body({ tdsPaise: MAX_INVOICE_PAISE + 1 }),
          )
        )?.tdsPaise,
      ).toEqual(['The TDS is too large.']);
    });

    it.each(BAD_NUMBERS.filter(([, v]) => v !== -1))(
      'refuses %s',
      async (_label, tdsPaise) => {
        expect(
          await failures(RecordPaymentDto, body({ tdsPaise })),
        ).toHaveProperty('tdsPaise');
      },
    );
  });

  it('never takes the recorder or a reversal flag from the body', async () => {
    const fields = await failures(
      RecordPaymentDto,
      body({ recordedById: INVOICE, archivedAt: '2026-10-13' }),
    );
    expect(Object.keys(fields ?? {}).sort()).toEqual([
      'archivedAt',
      'recordedById',
    ]);
  });

  it('keeps the number a number (no coercion from the body)', async () => {
    const dto = await parsed(RecordPaymentDto, body({ amountPaise: 45050 }));
    expect(dto.amountPaise).toBe(45050);
  });
});

describe('SetSalaryDto.salaryPaise (D-014)', () => {
  it.each([0, 1, 3_500_000, MAX_SALARY_PAISE, null])(
    'accepts %s',
    async (salaryPaise) => {
      expect(await failures(SetSalaryDto, { salaryPaise })).toBeNull();
    },
  );

  it('refuses a negative salary', async () => {
    expect(
      (await failures(SetSalaryDto, { salaryPaise: -1 }))?.salaryPaise,
    ).toEqual(["The salary can't be negative."]);
  });

  it('refuses one paisa over the maximum', async () => {
    expect(
      (await failures(SetSalaryDto, { salaryPaise: MAX_SALARY_PAISE + 1 }))
        ?.salaryPaise,
    ).toEqual(['The salary is too large.']);
  });

  it('the maximum fits the Int column the salary is stored in', () => {
    expect(MAX_SALARY_PAISE).toBeLessThanOrEqual(2_147_483_647);
  });

  it.each(BAD_NUMBERS.filter(([, v]) => v !== -1))(
    'refuses %s',
    async (_label, salaryPaise) => {
      expect(await failures(SetSalaryDto, { salaryPaise })).toHaveProperty(
        'salaryPaise',
      );
    },
  );

  it('refuses a missing salary: only an explicit null clears it', async () => {
    expect(await failures(SetSalaryDto, {})).toHaveProperty('salaryPaise');
    expect(
      await failures(SetSalaryDto, { salaryPaise: undefined }),
    ).toHaveProperty('salaryPaise');
  });

  it('refuses an unknown field next to the salary', async () => {
    expect(
      await failures(SetSalaryDto, { salaryPaise: 1, role: 'BOSS' }),
    ).toHaveProperty('role');
  });
});

describe('CreateExpenseDto.amountPaise (D-017)', () => {
  const body = (over: Record<string, unknown>) => ({
    title: 'Cab to client office',
    category: 'TRAVEL',
    amountPaise: 45050,
    spentOn: '2026-10-09',
    ...over,
  });

  it('accepts the smallest and the largest expense', async () => {
    expect(
      await failures(CreateExpenseDto, body({ amountPaise: 1 })),
    ).toBeNull();
    expect(
      await failures(
        CreateExpenseDto,
        body({ amountPaise: MAX_EXPENSE_PAISE }),
      ),
    ).toBeNull();
  });

  it('refuses zero', async () => {
    expect(
      (await failures(CreateExpenseDto, body({ amountPaise: 0 })))?.amountPaise,
    ).toEqual(['The amount must be more than zero.']);
  });

  it('refuses one paisa over ₹1 crore', async () => {
    expect(
      (
        await failures(
          CreateExpenseDto,
          body({ amountPaise: MAX_EXPENSE_PAISE + 1 }),
        )
      )?.amountPaise,
    ).toEqual(['The amount can be at most ₹1 crore.']);
  });

  it('the cap fits the Int column', () => {
    expect(MAX_EXPENSE_PAISE).toBeLessThanOrEqual(2_147_483_647);
  });

  it.each(BAD_NUMBERS)('refuses %s', async (_label, amountPaise) => {
    expect(
      await failures(CreateExpenseDto, body({ amountPaise })),
    ).toHaveProperty('amountPaise');
  });

  it.each([null, undefined])('refuses %s', async (amountPaise) => {
    expect(
      await failures(CreateExpenseDto, body({ amountPaise })),
    ).toHaveProperty('amountPaise');
  });

  it('never takes the submitter or the status from the body', async () => {
    const fields = await failures(
      CreateExpenseDto,
      body({ submittedById: INVOICE, status: 'APPROVED' }),
    );
    expect(Object.keys(fields ?? {}).sort()).toEqual([
      'status',
      'submittedById',
    ]);
  });
});

describe('CreateInvoiceDto (D-038: the API works the money out)', () => {
  const joiningIds = [INVOICE];

  it('accepts the smallest body', async () => {
    expect(
      await failures(CreateInvoiceDto, { clientId: INVOICE, joiningIds }),
    ).toBeNull();
  });

  it.each([
    'feePaise',
    'subtotalPaise',
    'cgstPaise',
    'sgstPaise',
    'igstPaise',
    'totalPaise',
    'settledPaise',
    'gstRatePercent',
  ])(
    'refuses %s in the body: fee, tax and totals are never sent',
    async (field) => {
      expect(
        await failures(CreateInvoiceDto, {
          clientId: INVOICE,
          joiningIds,
          [field]: 100,
        }),
      ).toHaveProperty(field);
    },
  );

  it('takes at most MAX_INVOICE_LINES joinings', async () => {
    const ids = (n: number) =>
      Array.from(
        { length: n },
        (_, i) => `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`,
      );
    expect(
      await failures(CreateInvoiceDto, {
        clientId: INVOICE,
        joiningIds: ids(MAX_INVOICE_LINES),
      }),
    ).toBeNull();
    expect(
      (
        await failures(CreateInvoiceDto, {
          clientId: INVOICE,
          joiningIds: ids(MAX_INVOICE_LINES + 1),
        })
      )?.joiningIds,
    ).toEqual([`One invoice can bill at most ${MAX_INVOICE_LINES} joinings.`]);
    expect(
      await failures(CreateInvoiceDto, {
        clientId: INVOICE,
        submissionIds: ids(MAX_INVOICE_LINES + 1),
      }),
    ).toHaveProperty('submissionIds');
  });

  it('refuses an empty list, a duplicate and a non-UUID', async () => {
    expect(
      await failures(CreateInvoiceDto, { clientId: INVOICE, joiningIds: [] }),
    ).toHaveProperty('joiningIds');
    expect(
      await failures(CreateInvoiceDto, {
        clientId: INVOICE,
        joiningIds: [INVOICE, INVOICE],
      }),
    ).toHaveProperty('joiningIds');
    expect(
      await failures(CreateInvoiceDto, {
        clientId: INVOICE,
        joiningIds: ['not-a-uuid'],
      }),
    ).toHaveProperty('joiningIds');
  });

  it('refuses a missing or invalid client', async () => {
    expect(await failures(CreateInvoiceDto, { joiningIds })).toHaveProperty(
      'clientId',
    );
    expect(
      await failures(CreateInvoiceDto, { clientId: '123', joiningIds }),
    ).toHaveProperty('clientId');
  });

  it.each(['2026-02-30', '2026-13-01', '13/10/2026', '2026-1-1', '20261013'])(
    'refuses the invoice and due date %s',
    async (day) => {
      const fields = await failures(CreateInvoiceDto, {
        clientId: INVOICE,
        joiningIds,
        invoiceDate: day,
        dueDate: day,
      });
      expect(fields).toHaveProperty('invoiceDate');
      expect(fields).toHaveProperty('dueDate');
    },
  );

  it('lets the dates be left out or cleared to the defaults', async () => {
    expect(
      await failures(CreateInvoiceDto, {
        clientId: INVOICE,
        joiningIds,
        invoiceDate: null,
        dueDate: '',
      }),
    ).toBeNull();
  });

  it('caps the notes at 1000 characters', async () => {
    expect(
      await failures(CreateInvoiceDto, {
        clientId: INVOICE,
        joiningIds,
        notes: 'n'.repeat(1000),
      }),
    ).toBeNull();
    expect(
      await failures(CreateInvoiceDto, {
        clientId: INVOICE,
        joiningIds,
        notes: 'n'.repeat(1001),
      }),
    ).toHaveProperty('notes');
  });
});
