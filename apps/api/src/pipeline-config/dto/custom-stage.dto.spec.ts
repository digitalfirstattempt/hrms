import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CUSTOM_STAGE_LABEL_MAX, CUSTOM_STAGES_MAX } from '@fa/shared';
import {
  CreateCustomStageDto,
  RenameCustomStageDto,
  ReorderCustomStagesDto,
} from './custom-stage.dto.js';

const ID = '5b0e4d0a-1c0a-4a52-9d50-0f0f0f0f0f0f';
const ids = (n: number) =>
  Array.from(
    { length: n },
    (_, i) => `5b0e4d0a-1c0a-4a52-9d50-0f0f0f0f00${String(i).padStart(2, '0')}`,
  );

async function errorsOf(cls: new () => object, plain: object) {
  const errors = await validate(plainToInstance(cls, plain) as object, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return errors.map((e) => e.property).sort();
}

describe('custom stage DTOs (T-2456)', () => {
  it('create takes a fixed stage as kind and a trimmed name', async () => {
    const dto = plainToInstance(CreateCustomStageDto, {
      kind: 'INTERVIEW_SCHEDULED',
      label: '  Client round 2  ',
    });
    expect(await validate(dto)).toEqual([]);
    expect(dto.label).toBe('Client round 2');
  });

  it('create refuses an unknown kind, an empty or blank name, and a missing one', async () => {
    expect(
      await errorsOf(CreateCustomStageDto, { kind: 'OFFERED', label: '' }),
    ).toEqual(['kind', 'label']);
    expect(
      await errorsOf(CreateCustomStageDto, { kind: 'SCREENING', label: '   ' }),
    ).toEqual(['label']);
    expect(await errorsOf(CreateCustomStageDto, {})).toEqual(['kind', 'label']);
  });

  it('a name may be the maximum length, not one more', async () => {
    const max = 'a'.repeat(CUSTOM_STAGE_LABEL_MAX);
    expect(
      await errorsOf(CreateCustomStageDto, { kind: 'SCREENING', label: max }),
    ).toEqual([]);
    expect(
      await errorsOf(CreateCustomStageDto, {
        kind: 'SCREENING',
        label: `${max}a`,
      }),
    ).toEqual(['label']);
  });

  it('rename takes only a name', async () => {
    expect(await errorsOf(RenameCustomStageDto, { label: 'L2' })).toEqual([]);
    expect(
      await errorsOf(RenameCustomStageDto, { label: 'L2', kind: 'SCREENING' }),
    ).toEqual(['kind']);
    expect(await errorsOf(RenameCustomStageDto, { label: 5 })).toEqual([
      'label',
    ]);
  });

  it('reorder needs a kind and unique ids, at most the cap', async () => {
    expect(
      await errorsOf(ReorderCustomStagesDto, { kind: 'SCREENING', ids: [ID] }),
    ).toEqual([]);
    expect(
      await errorsOf(ReorderCustomStagesDto, { kind: 'SCREENING', ids: [] }),
    ).toEqual([]);
    expect(
      await errorsOf(ReorderCustomStagesDto, {
        kind: 'SCREENING',
        ids: ids(CUSTOM_STAGES_MAX),
      }),
    ).toEqual([]);
    expect(
      await errorsOf(ReorderCustomStagesDto, {
        kind: 'SCREENING',
        ids: ids(CUSTOM_STAGES_MAX + 1),
      }),
    ).toEqual(['ids']);
    expect(
      await errorsOf(ReorderCustomStagesDto, {
        kind: 'SCREENING',
        ids: [ID, ID],
      }),
    ).toEqual(['ids']);
    expect(
      await errorsOf(ReorderCustomStagesDto, { kind: 'NOPE', ids: ['x'] }),
    ).toEqual(['ids', 'kind']);
    expect(
      await errorsOf(ReorderCustomStagesDto, { kind: 'SCREENING', ids: 'x' }),
    ).toEqual(['ids']);
  });
});
