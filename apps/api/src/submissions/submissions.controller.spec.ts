import type { SessionUser } from '../auth/dto/session-user.response.js';
import type { PaginationQuery } from '../common/pagination.query.js';
import type { CreateSubmissionDto } from './dto/create-submission.dto.js';
import type { ListSubmissionsQuery } from './dto/list-submissions.query.js';
import type { MoveSubmissionDto } from './dto/move-submission.dto.js';
import type { SubmissionsService } from './submissions.service.js';
import { SubmissionsController } from './submissions.controller.js';

const recruiter: SessionUser = {
  id: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
  name: 'Deepa',
  email: 'deepa@example.com',
  role: 'RECRUITER',
  reportsToId: null,
};

const submissionId = '3b2a1c0d-9e8f-4a7b-8c6d-5e4f3a2b1c0d';

describe('SubmissionsController', () => {
  let service: Record<string, ReturnType<typeof vi.fn>>;
  let controller: SubmissionsController;

  beforeEach(() => {
    service = {
      list: vi.fn().mockResolvedValue({ items: [] }),
      findOne: vi.fn().mockResolvedValue({ id: submissionId }),
      stageChanges: vi.fn().mockResolvedValue({ items: [] }),
      create: vi.fn().mockResolvedValue({ id: submissionId }),
      move: vi.fn().mockResolvedValue({ id: submissionId, stage: 'INTERVIEW' }),
    };
    controller = new SubmissionsController(
      service as unknown as SubmissionsService,
    );
  });

  it('list passes the session user and query to the service', async () => {
    const query = { page: 1, pageSize: 20 } as ListSubmissionsQuery;
    const page = await controller.list(recruiter, query);
    expect(service.list).toHaveBeenCalledWith(recruiter, query);
    expect(page).toEqual({ items: [] });
  });

  it('findOne passes the session user and parsed id', async () => {
    const result = await controller.findOne(recruiter, submissionId);
    expect(service.findOne).toHaveBeenCalledWith(recruiter, submissionId);
    expect(result).toEqual({ id: submissionId });
  });

  it('findOne propagates not found for a submission outside scope', async () => {
    service.findOne.mockRejectedValue(new Error('not found'));
    await expect(controller.findOne(recruiter, submissionId)).rejects.toThrow(
      'not found',
    );
  });

  it('stageChanges passes the session user, id and pagination query', async () => {
    const query = { page: 1, pageSize: 10 } as PaginationQuery;
    const page = await controller.stageChanges(recruiter, submissionId, query);
    expect(service.stageChanges).toHaveBeenCalledWith(
      recruiter,
      submissionId,
      query,
    );
    expect(page).toEqual({ items: [] });
  });

  it('create passes the session user and body to the service', async () => {
    const body = {
      candidateId: 'cand-1',
      requirementId: 'req-1',
    } as unknown as CreateSubmissionDto;
    const result = await controller.create(recruiter, body);
    expect(service.create).toHaveBeenCalledWith(recruiter, body);
    expect(result).toEqual({ id: submissionId });
  });

  it('create propagates a duplicate pipeline entry', async () => {
    service.create.mockRejectedValue(new Error('already in pipeline'));
    await expect(
      controller.create(recruiter, {} as unknown as CreateSubmissionDto),
    ).rejects.toThrow('already in pipeline');
  });

  it('move passes the session user, id and body to the service', async () => {
    const body = { stage: 'INTERVIEW' } as unknown as MoveSubmissionDto;
    const result = await controller.move(recruiter, submissionId, body);
    expect(service.move).toHaveBeenCalledWith(recruiter, submissionId, body);
    expect(result).toEqual({ id: submissionId, stage: 'INTERVIEW' });
  });

  it('move propagates a conflict when someone moved it meanwhile', async () => {
    service.move.mockRejectedValue(new Error('moved meanwhile'));
    await expect(
      controller.move(
        recruiter,
        submissionId,
        {} as unknown as MoveSubmissionDto,
      ),
    ).rejects.toThrow('moved meanwhile');
  });
});
