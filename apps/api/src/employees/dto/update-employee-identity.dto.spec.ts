import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { UpdateEmployeeIdentityDto } from './update-employee-identity.dto.js';

async function check(body: Record<string, unknown>) {
  const dto = plainToInstance(UpdateEmployeeIdentityDto, body);
  const errors = await validate(dto, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return { dto, errors };
}

describe('UpdateEmployeeIdentityDto (D-096)', () => {
  it('accepts valid values and normalises them', async () => {
    const { dto, errors } = await check({
      aadhaar: ' 2345 6789-0123 ',
      pan: ' abcde1234f ',
      bankAccount: '1234 5678 9012',
      bankName: '  Example Bank ',
      ifsc: 'hdfc0001234',
      accountHolderName: ' Deepa ',
    });
    expect(errors).toEqual([]);
    expect(dto).toMatchObject({
      aadhaar: '234567890123',
      pan: 'ABCDE1234F',
      bankAccount: '123456789012',
      bankName: 'Example Bank',
      ifsc: 'HDFC0001234',
      accountHolderName: 'Deepa',
    });
  });

  it('accepts an empty body (nothing changes)', async () => {
    expect((await check({})).errors).toEqual([]);
  });

  it('treats null and empty text as "clear", Aadhaar included (it is optional)', async () => {
    const { dto, errors } = await check({
      aadhaar: null,
      pan: '',
      bankAccount: '   ',
      ifsc: null,
    });
    expect(errors).toEqual([]);
    expect(dto).toMatchObject({
      aadhaar: null,
      pan: null,
      bankAccount: null,
      ifsc: null,
    });
  });

  it.each([
    ['aadhaar', '123456789012'], // starts with 1
    ['aadhaar', '23456789012'], // 11 digits
    ['aadhaar', '2345678901234'], // 13 digits
    ['aadhaar', '23456789012A'],
    ['aadhaar', 234567890123],
    ['pan', 'ABCD1234EF'],
    ['pan', 'ABCDE12345'],
    ['pan', 'ABCDE1234'],
    ['bankAccount', '12345678'], // 8 digits
    ['bankAccount', '1234567890123456789'], // 19 digits
    ['bankAccount', '12345678A'],
    ['ifsc', 'HDFC1001234'], // fifth char not 0
    ['ifsc', 'HDFC000123'],
    ['ifsc', 'HD1C0001234'],
  ])('refuses %s = %j', async (field, value) => {
    const { errors } = await check({ [field]: value });
    expect(errors.map((e) => e.property)).toEqual([field]);
  });

  it('refuses over-long names and unknown fields', async () => {
    expect((await check({ bankName: 'x'.repeat(81) })).errors).toHaveLength(1);
    expect(
      (await check({ accountHolderName: 'x'.repeat(121) })).errors,
    ).toHaveLength(1);
    expect((await check({ salaryPaise: 1 })).errors).toHaveLength(1);
  });

  it('never repeats the submitted value in a message', async () => {
    const { errors } = await check({
      aadhaar: '9999',
      pan: 'secret-pan',
      bankAccount: '12',
    });
    const text = JSON.stringify(
      errors.map((e) => Object.values(e.constraints ?? {})),
    );
    expect(text).not.toContain('9999');
    expect(text).not.toContain('secret-pan');
  });
});

describe('UpdateEmployeeIdentityDto PAN via the shared rule (T-2441)', () => {
  it('accepts a lower-case PAN and stores it upper-case', async () => {
    const { dto, errors } = await check({ pan: 'aapfu0939f' });
    expect(errors).toEqual([]);
    expect(dto.pan).toBe('AAPFU0939F');
  });

  it('refuses 4 letters and 5 digits, and 9 or 11 characters', async () => {
    for (const pan of ['AAAA99999A', 'AAPFU0939', 'AAPFU0939FF']) {
      const { errors } = await check({ pan });
      expect(errors.map((e) => e.constraints)).toEqual([
        { isPan: 'Enter the PAN as 5 letters, 4 digits and 1 letter.' },
      ]);
    }
  });
});
