import {
  ConflictException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { UpdatePipelineStageDto } from './dto/pipeline-config.dto.js';
import {
  LABEL_TAKEN,
  PipelineConfigService,
} from './pipeline-config.service.js';

const AGENCY = { agencyId: '00000000-0000-4000-8000-000000000001' };
const dto = (over: Partial<UpdatePipelineStageDto> = {}) =>
  ({
    label: null,
    enabled: true,
    allowedFrom: [],
    requiredChecks: [],
    ...over,
  }) as UpdatePipelineStageDto;

describe('PipelineConfigService.update', () => {
  const fn = () => vi.fn();
  let rows: Array<Record<string, unknown>>;
  let tx: {
    $executeRaw: ReturnType<typeof vi.fn>;
    pipelineStageRule: {
      findMany: ReturnType<typeof vi.fn>;
      upsert: ReturnType<typeof vi.fn>;
    };
  };
  let service: PipelineConfigService;

  beforeEach(() => {
    rows = [];
    tx = {
      $executeRaw: fn().mockResolvedValue(1),
      pipelineStageRule: {
        findMany: fn().mockImplementation(() => Promise.resolve(rows)),
        upsert: fn().mockResolvedValue({}),
      },
    };
    const prisma = {
      ...tx,
      $transaction: fn().mockImplementation((cb: (t: unknown) => unknown) =>
        cb(tx),
      ),
    };
    service = new PipelineConfigService(prisma as unknown as PrismaService);
  });

  it('takes the advisory lock before it reads the set', async () => {
    await service.update(AGENCY, 'SCREENING', dto());
    const lock = tx.$executeRaw.mock.invocationCallOrder[0];
    const read = tx.pipelineStageRule.findMany.mock.invocationCallOrder[0];
    expect(lock).toBeLessThan(read);
  });

  it('refuses allowed sources and checks on a stage the system enters (422)', async () => {
    await expect(
      service.update(AGENCY, 'SELECTED', dto({ allowedFrom: ['SCREENING'] })),
    ).rejects.toThrow(UnprocessableEntityException);
    await expect(
      service.update(AGENCY, 'JOINED', dto({ requiredChecks: ['NOTE'] })),
    ).rejects.toThrow(UnprocessableEntityException);
    expect(tx.pipelineStageRule.upsert).not.toHaveBeenCalled();
  });

  it('refuses a set where two stages can only be reached from each other (422)', async () => {
    rows = [
      {
        stage: 'SCREENING',
        label: null,
        enabled: true,
        allowedFrom: ['CV_SUBMITTED'],
        requiredChecks: [],
      },
    ];
    await expect(
      service.update(
        AGENCY,
        'CV_SUBMITTED',
        dto({ allowedFrom: ['SCREENING'] }),
      ),
    ).rejects.toThrow(UnprocessableEntityException);
    expect(tx.pipelineStageRule.upsert).not.toHaveBeenCalled();
  });

  it('checks the default name when the label is left out, and stores null', async () => {
    rows = [
      {
        stage: 'SCREENING',
        label: 'CV submitted',
        enabled: true,
        allowedFrom: [],
        requiredChecks: [],
      },
    ];
    await expect(
      service.update(
        AGENCY,
        'CV_SUBMITTED',
        dto({ label: undefined as unknown as null }),
      ),
    ).rejects.toThrow(new ConflictException(LABEL_TAKEN));
    rows = [];
    await service.update(
      AGENCY,
      'CV_SUBMITTED',
      dto({ label: undefined as unknown as null }),
    );
    expect(tx.pipelineStageRule.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: expect.objectContaining({ label: null }),
      }),
    );
  });
});
