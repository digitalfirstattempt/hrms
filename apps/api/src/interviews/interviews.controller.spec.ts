import type { SessionUser } from '../auth/dto/session-user.response.js';
import type { PaginationQuery } from '../common/pagination.query.js';
import type { CreateInterviewDto } from './dto/create-interview.dto.js';
import type { ListInterviewsQuery } from './dto/list-interviews.query.js';
import type { UpdateInterviewDto } from './dto/update-interview.dto.js';
import { InterviewsController } from './interviews.controller.js';
import type { InterviewsService } from './interviews.service.js';

const recruiter: SessionUser = {
  id: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
  name: 'Deepa',
  email: 'deepa@example.com',
  role: 'RECRUITER',
  reportsToId: null,
};

const interviewId = '3b2a1c0d-9e8f-4a7b-8c6d-5e4f3a2b1c0d';

describe('InterviewsController', () => {
  let service: Record<string, ReturnType<typeof vi.fn>>;
  let controller: InterviewsController;

  beforeEach(() => {
    service = {
      list: vi.fn().mockResolvedValue({ items: [] }),
      findOne: vi.fn().mockResolvedValue({ id: interviewId }),
      changes: vi.fn().mockResolvedValue({ items: [] }),
      create: vi.fn().mockResolvedValue({ id: interviewId }),
      update: vi.fn().mockResolvedValue({ id: interviewId, round: 2 }),
    };
    controller = new InterviewsController(
      service as unknown as InterviewsService,
    );
  });

  it('list passes the session user and query to the service', async () => {
    const query = { page: 1, pageSize: 20 } as ListInterviewsQuery;
    const page = await controller.list(recruiter, query);
    expect(service.list).toHaveBeenCalledWith(recruiter, query);
    expect(page).toEqual({ items: [] });
  });

  it('findOne passes the session user and parsed id to the service', async () => {
    const result = await controller.findOne(recruiter, interviewId);
    expect(service.findOne).toHaveBeenCalledWith(recruiter, interviewId);
    expect(result).toEqual({ id: interviewId });
  });

  it('findOne propagates not found for an interview outside scope', async () => {
    service.findOne.mockRejectedValue(new Error('not found'));
    await expect(controller.findOne(recruiter, interviewId)).rejects.toThrow(
      'not found',
    );
  });

  it('changes passes the session user, id and pagination query to the service', async () => {
    const query = { page: 1, pageSize: 10 } as PaginationQuery;
    const page = await controller.changes(recruiter, interviewId, query);
    expect(service.changes).toHaveBeenCalledWith(recruiter, interviewId, query);
    expect(page).toEqual({ items: [] });
  });

  it('create passes the session user and body to the service', async () => {
    const body = {
      candidateId: 'cand-1',
      round: 1,
    } as unknown as CreateInterviewDto;
    const result = await controller.create(recruiter, body);
    expect(service.create).toHaveBeenCalledWith(recruiter, body);
    expect(result).toEqual({ id: interviewId });
  });

  it('create propagates a conflict when the round already exists', async () => {
    service.create.mockRejectedValue(new Error('round exists'));
    await expect(
      controller.create(recruiter, {} as unknown as CreateInterviewDto),
    ).rejects.toThrow('round exists');
  });

  it('update passes the session user, parsed id and body to the service', async () => {
    const body = { round: 2 } as unknown as UpdateInterviewDto;
    const result = await controller.update(recruiter, interviewId, body);
    expect(service.update).toHaveBeenCalledWith(recruiter, interviewId, body);
    expect(result).toEqual({ id: interviewId, round: 2 });
  });

  it('update propagates a conflict when someone changed it meanwhile', async () => {
    service.update.mockRejectedValue(new Error('changed meanwhile'));
    await expect(
      controller.update(
        recruiter,
        interviewId,
        {} as unknown as UpdateInterviewDto,
      ),
    ).rejects.toThrow('changed meanwhile');
  });
});
