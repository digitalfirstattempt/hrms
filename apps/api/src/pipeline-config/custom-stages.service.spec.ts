import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { CUSTOM_STAGE_IN_USE, CUSTOM_STAGES_MAX } from '@fa/shared';
import { Prisma } from '../generated/prisma/client.js';
import {
  CUSTOM_STAGE_DUPLICATE,
  CUSTOM_STAGE_NOT_FOUND,
  CUSTOM_STAGE_REORDER_MISMATCH,
  CUSTOM_STAGE_SAME_NAME,
  CUSTOM_STAGES_FULL,
  CustomStagesService,
  customStageInUse,
  sortCustomStages,
} from './custom-stages.service.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const CALLER = { id: 'owner-1', role: 'BOSS' as const, agencyId: AGENCY };

const ROUND2 = {
  id: 'c1',
  kind: 'INTERVIEW_SCHEDULED' as const,
  label: 'Client round 2',
  position: 0,
};

function setup() {
  const stage = {
    findMany: vi.fn().mockResolvedValue([]),
    findFirst: vi.fn().mockResolvedValue(null),
    count: vi.fn().mockResolvedValue(0),
    aggregate: vi.fn().mockResolvedValue({ _max: { position: null } }),
    create: vi.fn().mockResolvedValue(ROUND2),
    update: vi.fn().mockResolvedValue(ROUND2),
    updateMany: vi.fn().mockResolvedValue({ count: 1 }),
  };
  const change = { create: vi.fn().mockResolvedValue({}) };
  const submission = { count: vi.fn().mockResolvedValue(0) };
  const tx = {
    pipelineCustomStage: stage,
    pipelineCustomStageChange: change,
    submission,
    $executeRaw: vi.fn(),
    $queryRaw: vi.fn().mockResolvedValue([{ id: 'c1' }]),
  };
  const prisma = {
    pipelineCustomStage: stage,
    $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
  };
  return {
    stage,
    change,
    submission,
    tx,
    service: new CustomStagesService(prisma as never),
  };
}

const unique = () =>
  new Prisma.PrismaClientKnownRequestError('x', {
    code: 'P2002',
    clientVersion: '7',
  });

describe('CustomStagesService', () => {
  describe('list', () => {
    it('reads the live stages of the caller agency, bounded by the cap, in stage order', async () => {
      const { stage, service } = setup();
      stage.findMany.mockResolvedValue([
        { id: 'b', kind: 'SELECTED', label: 'Offer sent', position: 0 },
        { id: 'a', kind: 'CV_SUBMITTED', label: 'Shortlisted', position: 1 },
        { id: 'z', kind: 'CV_SUBMITTED', label: 'Sent', position: 0 },
      ]);
      const res = await service.list(CALLER);
      expect(stage.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { agencyId: AGENCY, archivedAt: null },
          take: CUSTOM_STAGES_MAX,
        }),
      );
      expect(res.items.map((i) => i.id)).toEqual(['z', 'a', 'b']);
    });

    it('is empty for an agency with none', async () => {
      const { service } = setup();
      expect(await service.list(CALLER)).toEqual({ items: [] });
    });
  });

  describe('sortCustomStages', () => {
    it('breaks a position tie by name', () => {
      const rows = sortCustomStages([
        { kind: 'SCREENING' as const, position: 0, label: 'B' },
        { kind: 'SCREENING' as const, position: 0, label: 'A' },
      ]);
      expect(rows.map((r) => r.label)).toEqual(['A', 'B']);
    });
  });

  describe('create', () => {
    it('adds at the end of its kind, under the table lock, with a CREATED change row', async () => {
      const { stage, change, tx, service } = setup();
      stage.aggregate.mockResolvedValue({ _max: { position: 2 } });
      await service.create(CALLER, {
        kind: 'INTERVIEW_SCHEDULED',
        label: 'Client round 2',
      });
      const [strings, key] = tx.$executeRaw.mock.calls[0] as [string[], string];
      expect(strings.join('?')).toContain('pg_advisory_xact_lock');
      expect(strings.join('?')).not.toContain('LOCK TABLE');
      expect(key).toBe(`pipeline_custom_stages:${AGENCY}`);
      expect(stage.count).toHaveBeenCalledWith({
        where: { agencyId: AGENCY, archivedAt: null },
      });
      expect(stage.aggregate).toHaveBeenCalledWith({
        where: {
          agencyId: AGENCY,
          kind: 'INTERVIEW_SCHEDULED',
          archivedAt: null,
        },
        _max: { position: true },
      });
      expect(stage.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            agencyId: AGENCY,
            kind: 'INTERVIEW_SCHEDULED',
            label: 'Client round 2',
            position: 3,
            createdById: 'owner-1',
            updatedById: 'owner-1',
          },
        }),
      );
      expect(change.create).toHaveBeenCalledWith({
        data: {
          agencyId: AGENCY,
          customStageId: 'c1',
          changedById: 'owner-1',
          action: 'CREATED',
          fromSnapshot: undefined,
          toSnapshot: {
            kind: 'INTERVIEW_SCHEDULED',
            label: 'Client round 2',
            position: 0,
            archivedAt: null,
          },
        },
      });
    });

    it('starts a kind at position 0', async () => {
      const { stage, service } = setup();
      await service.create(CALLER, { kind: 'SCREENING', label: 'L1' });
      expect(stage.create.mock.calls[0][0].data.position).toBe(0);
    });

    it('allows the 30th and refuses the 31st with a 422 sentence', async () => {
      const { stage, change, service } = setup();
      stage.count.mockResolvedValue(CUSTOM_STAGES_MAX - 1);
      await expect(
        service.create(CALLER, { kind: 'SCREENING', label: 'L1' }),
      ).resolves.toBeDefined();
      stage.count.mockResolvedValue(CUSTOM_STAGES_MAX);
      change.create.mockClear();
      const err = await service
        .create(CALLER, { kind: 'SCREENING', label: 'L2' })
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(UnprocessableEntityException);
      expect((err as Error).message).toBe(CUSTOM_STAGES_FULL);
      expect(change.create).not.toHaveBeenCalled();
    });

    it('refuses a name the kind already has, ignoring case (409)', async () => {
      const { stage, service } = setup();
      stage.findFirst.mockResolvedValue({ id: 'other' });
      await expect(
        service.create(CALLER, {
          kind: 'INTERVIEW_SCHEDULED',
          label: 'client ROUND 2',
        }),
      ).rejects.toThrow(new ConflictException(CUSTOM_STAGE_DUPLICATE));
      expect(stage.findFirst).toHaveBeenCalledWith({
        where: {
          agencyId: AGENCY,
          kind: 'INTERVIEW_SCHEDULED',
          archivedAt: null,
          label: { equals: 'client ROUND 2', mode: 'insensitive' },
        },
        select: { id: true },
      });
      expect(stage.create).not.toHaveBeenCalled();
    });

    it('maps a racing duplicate (P2002) to the same 409', async () => {
      const { stage, service } = setup();
      stage.create.mockRejectedValue(unique());
      await expect(
        service.create(CALLER, { kind: 'SCREENING', label: 'L1' }),
      ).rejects.toThrow(CUSTOM_STAGE_DUPLICATE);
    });

    it('rethrows any other error', async () => {
      const { stage, service } = setup();
      stage.create.mockRejectedValue(new Error('boom'));
      await expect(
        service.create(CALLER, { kind: 'SCREENING', label: 'L1' }),
      ).rejects.toThrow('boom');
    });
  });

  describe('rename', () => {
    it('renames within the agency and logs RENAMED with from and to', async () => {
      const { stage, change, service } = setup();
      stage.findFirst.mockResolvedValueOnce(ROUND2).mockResolvedValueOnce(null);
      stage.update.mockResolvedValue({ ...ROUND2, label: 'Round 2' });
      const res = await service.rename(CALLER, 'c1', { label: 'Round 2' });
      expect(res.label).toBe('Round 2');
      expect(stage.findFirst.mock.calls[0][0].where).toEqual({
        id: 'c1',
        agencyId: AGENCY,
        archivedAt: null,
      });
      expect(stage.findFirst.mock.calls[1][0].where).toMatchObject({
        id: { not: 'c1' },
        kind: 'INTERVIEW_SCHEDULED',
      });
      expect(stage.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'c1' },
          data: { label: 'Round 2', updatedById: 'owner-1' },
        }),
      );
      const data = change.create.mock.calls[0][0].data;
      expect(data.action).toBe('RENAMED');
      expect(data.fromSnapshot.label).toBe('Client round 2');
      expect(data.toSnapshot.label).toBe('Round 2');
    });

    it('is 404 for another agency, a missing or an archived stage', async () => {
      const { stage, service } = setup();
      await expect(service.rename(CALLER, 'x', { label: 'A' })).rejects.toThrow(
        new NotFoundException(CUSTOM_STAGE_NOT_FOUND),
      );
      expect(stage.update).not.toHaveBeenCalled();
    });

    it('is 400 for the same name', async () => {
      const { stage, service } = setup();
      stage.findFirst.mockResolvedValueOnce(ROUND2);
      await expect(
        service.rename(CALLER, 'c1', { label: 'Client round 2' }),
      ).rejects.toThrow(new BadRequestException(CUSTOM_STAGE_SAME_NAME));
    });

    it('lets a name change only its case', async () => {
      const { stage, service } = setup();
      stage.findFirst.mockResolvedValueOnce(ROUND2).mockResolvedValueOnce(null);
      await expect(
        service.rename(CALLER, 'c1', { label: 'Client Round 2' }),
      ).resolves.toBeDefined();
    });

    it('is 409 for a name another live stage of the kind has, and for P2002', async () => {
      const { stage, service } = setup();
      stage.findFirst
        .mockResolvedValueOnce(ROUND2)
        .mockResolvedValueOnce({ id: 'c2' });
      await expect(
        service.rename(CALLER, 'c1', { label: 'Round 3' }),
      ).rejects.toThrow(CUSTOM_STAGE_DUPLICATE);
      stage.findFirst.mockResolvedValueOnce(ROUND2).mockResolvedValueOnce(null);
      stage.update.mockRejectedValueOnce(unique());
      await expect(
        service.rename(CALLER, 'c1', { label: 'Round 3' }),
      ).rejects.toThrow(CUSTOM_STAGE_DUPLICATE);
    });
  });

  describe('reorder', () => {
    const live = [
      { ...ROUND2, id: 'a', position: 0, label: 'A' },
      { ...ROUND2, id: 'b', position: 1, label: 'B' },
      { ...ROUND2, id: 'c', position: 2, label: 'C' },
    ];

    it('writes the new positions of the kind and one change row per moved stage', async () => {
      const { stage, change, service } = setup();
      stage.findMany.mockResolvedValueOnce(live).mockResolvedValueOnce([]);
      await service.reorder(CALLER, 'INTERVIEW_SCHEDULED', ['b', 'a', 'c']);
      expect(stage.findMany.mock.calls[0][0].where).toEqual({
        agencyId: AGENCY,
        kind: 'INTERVIEW_SCHEDULED',
        archivedAt: null,
      });
      expect(stage.updateMany).toHaveBeenCalledTimes(2);
      expect(stage.updateMany).toHaveBeenCalledWith({
        where: {
          id: 'b',
          agencyId: AGENCY,
          kind: 'INTERVIEW_SCHEDULED',
          archivedAt: null,
        },
        data: { position: 0, updatedById: 'owner-1' },
      });
      expect(change.create).toHaveBeenCalledTimes(2);
      const first = change.create.mock.calls[0][0].data;
      expect(first).toMatchObject({ action: 'REORDERED', customStageId: 'b' });
      expect(first.fromSnapshot.position).toBe(1);
      expect(first.toSnapshot.position).toBe(0);
    });

    it('writes nothing when the order is unchanged', async () => {
      const { stage, change, service } = setup();
      stage.findMany.mockResolvedValueOnce(live).mockResolvedValueOnce(live);
      const res = await service.reorder(CALLER, 'INTERVIEW_SCHEDULED', [
        'a',
        'b',
        'c',
      ]);
      expect(stage.updateMany).not.toHaveBeenCalled();
      expect(change.create).not.toHaveBeenCalled();
      expect(res.items).toHaveLength(3);
    });

    it.each([
      ['a missing id', ['a', 'b']],
      ['a repeat', ['a', 'b', 'b']],
      ['an id of another kind or agency', ['a', 'b', 'x']],
      ['an empty list', []],
    ])('is 400 for %s', async (_, ids) => {
      const { stage, service } = setup();
      stage.findMany.mockResolvedValueOnce(live);
      await expect(
        service.reorder(CALLER, 'INTERVIEW_SCHEDULED', ids),
      ).rejects.toThrow(new BadRequestException(CUSTOM_STAGE_REORDER_MISMATCH));
      expect(stage.updateMany).not.toHaveBeenCalled();
    });

    it('accepts an empty list for a kind with none', async () => {
      const { service } = setup();
      await expect(service.reorder(CALLER, 'SCREENING', [])).resolves.toEqual({
        items: [],
      });
    });
  });

  describe('archive', () => {
    it('locks the row in the agency, archives it and logs ARCHIVED', async () => {
      const { stage, change, submission, tx, service } = setup();
      await service.archive(CALLER, 'c1');
      const sql = (tx.$queryRaw.mock.calls[0][0] as string[]).join('?');
      expect(sql).toContain('FOR UPDATE');
      expect(tx.$queryRaw.mock.calls[0].slice(1)).toEqual(['c1', AGENCY]);
      expect(submission.count).toHaveBeenCalledWith({
        where: { customStageId: 'c1', archivedAt: null },
      });
      expect(stage.update.mock.calls[0][0].data.archivedAt).toBeInstanceOf(
        Date,
      );
      const data = change.create.mock.calls[0][0].data;
      expect(data.action).toBe('ARCHIVED');
      expect(data.fromSnapshot.archivedAt).toBeNull();
      expect(typeof data.toSnapshot.archivedAt).toBe('string');
    });

    it('is 404 for another agency, a missing or an already archived stage', async () => {
      const { tx, stage, service } = setup();
      tx.$queryRaw.mockResolvedValue([]);
      await expect(service.archive(CALLER, 'c1')).rejects.toThrow(
        new NotFoundException(CUSTOM_STAGE_NOT_FOUND),
      );
      expect(stage.update).not.toHaveBeenCalled();
    });

    it.each([
      [1, 'One candidate is still in this stage.'],
      [3, '3 candidates are still in this stage.'],
    ])(
      'is 409 CUSTOM_STAGE_IN_USE while %i live submissions sit in it',
      async (count, start) => {
        const { submission, stage, change, service } = setup();
        submission.count.mockResolvedValue(count);
        const err = (await service
          .archive(CALLER, 'c1')
          .catch((e: unknown) => e)) as ConflictException;
        expect(err).toBeInstanceOf(ConflictException);
        expect(err.getResponse()).toEqual({
          statusCode: 409,
          error: 'Conflict',
          code: CUSTOM_STAGE_IN_USE,
          message: customStageInUse(count),
        });
        expect(customStageInUse(count)).toContain(start);
        expect(stage.update).not.toHaveBeenCalled();
        expect(change.create).not.toHaveBeenCalled();
      },
    );
  });
});
