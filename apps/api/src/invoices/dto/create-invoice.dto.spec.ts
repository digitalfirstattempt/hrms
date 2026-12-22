import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateInvoiceDraftDto } from '../../invoice-drafts/dto/create-invoice-draft.dto.js';
import { IssueInvoiceDraftDto } from '../../invoice-drafts/dto/issue-invoice-draft.dto.js';
import { CreateInvoiceDto } from './create-invoice.dto.js';

const CLIENT = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';

async function failing(
  type: new () => object,
  body: Record<string, unknown>,
): Promise<string[]> {
  const errors = await validate(plainToInstance(type, body), {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return errors.map((error) => error.property);
}

describe('confirmReplacementBilling (T-2506)', () => {
  const raise = { clientId: CLIENT, joiningIds: [CLIENT] };

  it.each([true, false, undefined])('takes %s on a raise', async (value) => {
    expect(
      await failing(CreateInvoiceDto, {
        ...raise,
        confirmReplacementBilling: value,
      }),
    ).toEqual([]);
  });

  it.each(['true', 1, {}])(
    'refuses %j: only a real yes confirms',
    async (value) => {
      expect(
        await failing(CreateInvoiceDto, {
          ...raise,
          confirmReplacementBilling: value,
        }),
      ).toEqual(['confirmReplacementBilling']);
    },
  );

  it('is taken when a draft is issued, not when it is saved', async () => {
    const flag = { confirmReplacementBilling: true };
    expect(await failing(IssueInvoiceDraftDto, flag)).toEqual([]);
    expect(await failing(CreateInvoiceDraftDto, { ...raise, ...flag })).toEqual(
      ['confirmReplacementBilling'],
    );
  });
});
