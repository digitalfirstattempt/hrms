import { MAX_REPLACEMENT_DAYS, MAX_VENDOR_CAP } from '@fa/shared';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateVendorDto } from './create-vendor.dto.js';

const BASE = {
  name: 'Deepa Staffing',
  city: 'Pune',
  contactName: 'Deepa',
  contactPhone: '9876543210',
};

/** The sentences the global pipe would answer with, by property. */
async function problems(body: object): Promise<Record<string, string[]>> {
  const errors = await validate(
    plainToInstance(CreateVendorDto, { ...BASE, ...body }),
    {
      whitelist: true,
      forbidNonWhitelisted: true,
    },
  );
  return Object.fromEntries(
    errors.map((e) => [e.property, Object.values(e.constraints ?? {})]),
  );
}

// The rules the web wizard repeats from `@fa/shared` (T-2386c): the shared constants keep them identical.
describe('CreateVendorDto formats the add-vendor wizard repeats (T-2386c)', () => {
  it('accepts a filled vendor with valid optional formats', async () => {
    expect(
      await problems({
        contactEmail: 'Deepa@Agency.example',
        gstin: '27aapfu0939f1zv',
        basePin: '411001',
        alternatePhone: '+91 98765 43211',
        maxActiveJobs: 1,
        maxOpenPerJob: MAX_VENDOR_CAP,
        replacementDays: 0,
      }),
    ).toEqual({});
    expect(await problems({ replacementDays: MAX_REPLACEMENT_DAYS })).toEqual(
      {},
    );
  });

  it('refuses a bad email, GSTIN, PIN and alternate mobile with their sentences', async () => {
    const found = await problems({
      contactEmail: 'bad@',
      gstin: 'XYZ',
      basePin: '12',
      alternatePhone: '999',
    });
    expect(found.contactEmail).toContain('Enter a valid email address.');
    expect(found.gstin).toEqual([
      'Enter a valid 15-character GSTIN, such as 27AAPFU0939F1ZV.',
    ]);
    expect(Object.keys(found).sort()).toEqual([
      'alternatePhone',
      'basePin',
      'contactEmail',
      'gstin',
    ]);
  });

  it('refuses limits below 1 and above the cap, and a replacement period out of range', async () => {
    expect((await problems({ maxActiveJobs: -1 })).maxActiveJobs).toEqual([
      'The active-job limit must be at least 1.',
    ]);
    expect(
      (await problems({ maxOpenPerJob: MAX_VENDOR_CAP + 1 })).maxOpenPerJob,
    ).toEqual([`The open-submission limit can be at most ${MAX_VENDOR_CAP}.`]);
    expect((await problems({ replacementDays: -5 })).replacementDays).toEqual([
      'The replacement period cannot be negative.',
    ]);
    expect(
      (await problems({ replacementDays: MAX_REPLACEMENT_DAYS + 1 }))
        .replacementDays,
    ).toEqual([
      `The replacement period can be at most ${MAX_REPLACEMENT_DAYS} days.`,
    ]);
  });
});

describe('CreateVendorDto shared contact rules (T-2441)', () => {
  it('refuses a GSTIN with a bad check character or an unlisted state code', async () => {
    expect((await problems({ gstin: '27AAPFU0939F1ZA' })).gstin).toEqual([
      'This GSTIN does not pass the check: one of its characters is mistyped. Compare it with the GST certificate.',
    ]);
    expect((await problems({ gstin: '00AAPFU0939F1ZV' })).gstin).toHaveLength(
      1,
    );
  });

  it('refuses a PIN starting with 0 and accepts the lowest valid one', async () => {
    expect((await problems({ basePin: '012345' })).basePin).toEqual([
      'Enter a valid 6-digit PIN code.',
    ]);
    expect(await problems({ basePin: '100000' })).toEqual({});
  });

  it('normalises the contact mobile and clears a blank alternate one', async () => {
    const dto = plainToInstance(CreateVendorDto, {
      ...BASE,
      contactPhone: '+91 98765 43210',
      alternatePhone: '  ',
    });
    expect(await validate(dto)).toEqual([]);
    expect(dto.contactPhone).toBe('9876543210');
    expect(dto.alternatePhone).toBeNull();
  });

  it('refuses a contact phone starting with 5', async () => {
    expect(
      (await problems({ contactPhone: '5876543210' })).contactPhone,
    ).toEqual(['Enter a 10-digit mobile number, with or without +91.']);
  });
});
