import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { MAX_ASSIGNEES } from '../requirements.service.js';
import {
  BulkAssignRequirementDto,
  BulkUnassignRequirementDto,
  MAX_BULK_VENDORS,
} from './bulk-assign-requirement.dto.js';
import { CreateRequirementDto } from './create-requirement.dto.js';
import { UpdateRequirementDto } from './update-requirement.dto.js';

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ids = (count: number, from = 100) =>
  Array.from({ length: count }, (_, i) => id(from + i));

/** The body after the global pipe's transform, and the sentences it would answer with. */
async function check(body: unknown) {
  const dto = plainToInstance(BulkAssignRequirementDto, body);
  const errors = await validate(dto, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return {
    dto,
    problems: errors.flatMap((e) => Object.values(e.constraints ?? {})),
  };
}

describe('BulkAssignRequirementDto (T-2445)', () => {
  it('accepts people, vendors, both, or neither (the service refuses an empty send)', async () => {
    for (const body of [
      { userIds: [id(1)] },
      { vendorIds: [id(2)] },
      { userIds: [id(1)], vendorIds: [id(2)] },
      {},
      { userIds: [], vendorIds: [] },
    ]) {
      expect((await check(body)).problems).toEqual([]);
    }
  });

  it('collapses repeated ids, keeping the first order', async () => {
    const { dto } = await check({
      userIds: [id(2), id(1), id(2)],
      vendorIds: [id(3), id(3)],
    });
    expect(dto.userIds).toEqual([id(2), id(1)]);
    expect(dto.vendorIds).toEqual([id(3)]);
  });

  it('refuses ids that are not UUIDs, with the field sentence', async () => {
    expect((await check({ userIds: ['deepa'] })).problems).toContain(
      'Choose a team lead or recruiter.',
    );
    expect((await check({ vendorIds: [id(1), 'x'] })).problems).toContain(
      'Choose a vendor.',
    );
  });

  it('refuses a list that is not an array', async () => {
    expect((await check({ userIds: id(1) })).problems).toContain(
      'Choose the team leads and recruiters as a list.',
    );
    expect((await check({ vendorIds: id(1) })).problems).toContain(
      'Choose the vendors as a list.',
    );
  });

  it('allows exactly the cap and refuses one more (counted after repeats are dropped)', async () => {
    expect((await check({ userIds: ids(MAX_ASSIGNEES) })).problems).toEqual([]);
    expect(
      (await check({ userIds: ids(MAX_ASSIGNEES + 1) })).problems,
    ).toContain(`Choose at most ${MAX_ASSIGNEES} people at a time.`);
    expect(
      (await check({ userIds: [...ids(MAX_ASSIGNEES), id(100)] })).problems,
    ).toEqual([]);
    expect(
      (await check({ vendorIds: ids(MAX_BULK_VENDORS) })).problems,
    ).toEqual([]);
    expect(
      (await check({ vendorIds: ids(MAX_BULK_VENDORS + 1) })).problems,
    ).toContain(`Choose at most ${MAX_BULK_VENDORS} vendors at a time.`);
  });

  it('refuses unknown fields', async () => {
    expect(
      (await check({ userIds: [id(1)], assignedById: id(9) })).problems,
    ).not.toEqual([]);
  });
});

describe('the same lists on remove and on a new requirement (T-2454)', () => {
  const run = async (cls: new () => object, body: unknown) =>
    (
      await validate(plainToInstance(cls, body), {
        whitelist: true,
        forbidNonWhitelisted: true,
      })
    ).flatMap((e) => Object.values(e.constraints ?? {}));

  it('a bulk remove takes the same lists and limits as a bulk send', async () => {
    expect(
      await run(BulkUnassignRequirementDto, {
        userIds: [id(1)],
        vendorIds: [id(2)],
      }),
    ).toEqual([]);
    expect(
      await run(BulkUnassignRequirementDto, { userIds: ['deepa'] }),
    ).toEqual(['Choose a team lead or recruiter.']);
    expect(
      await run(BulkUnassignRequirementDto, {
        userIds: ids(MAX_ASSIGNEES + 1),
      }),
    ).toEqual([`Choose at most ${MAX_ASSIGNEES} people at a time.`]);
  });

  it('a new requirement may name people and vendors, and none', async () => {
    const base = { clientId: id(30), title: 'Deepa', openings: 1 };
    expect(await run(CreateRequirementDto, base)).toEqual([]);
    expect(
      await run(CreateRequirementDto, {
        ...base,
        userIds: [id(1)],
        vendorIds: [id(2)],
      }),
    ).toEqual([]);
    expect(
      await run(CreateRequirementDto, { ...base, vendorIds: ['x'] }),
    ).toEqual(['Choose a vendor.']);
  });

  it('collapses repeated ids on a new requirement', () => {
    const dto = plainToInstance(CreateRequirementDto, {
      userIds: [id(2), id(2)],
    });
    expect(dto.userIds).toEqual([id(2)]);
  });

  it('an edit does not take the lists (they are for a new requirement only)', async () => {
    expect(await run(UpdateRequirementDto, { title: 'Deepa' })).toEqual([]);
    expect(
      (await run(UpdateRequirementDto, { userIds: [id(1)] })).length,
    ).toBeGreaterThan(0);
    expect(
      (await run(UpdateRequirementDto, { vendorIds: [id(1)] })).length,
    ).toBeGreaterThan(0);
  });
});
