import type { SessionUser } from '../auth/dto/session-user.response.js';
import type { CreateFeedbackDto } from './dto/create-feedback.dto.js';
import type { ListFeedbackQuery } from './dto/list-feedback.query.js';
import type { ReviewFeedbackDto } from './dto/review-feedback.dto.js';
import { FeedbackController } from './feedback.controller.js';
import type { FeedbackService } from './feedback.service.js';

const recruiter: SessionUser = {
  id: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
  name: 'Deepa',
  email: 'deepa@example.com',
  role: 'RECRUITER',
  reportsToId: null,
};

const feedbackId = '3b2a1c0d-9e8f-4a7b-8c6d-5e4f3a2b1c0d';

describe('FeedbackController', () => {
  let service: Record<string, ReturnType<typeof vi.fn>>;
  let controller: FeedbackController;

  beforeEach(() => {
    service = {
      list: vi.fn().mockResolvedValue({ items: [] }),
      create: vi.fn().mockResolvedValue({ id: feedbackId }),
      review: vi.fn().mockResolvedValue({ id: feedbackId, reviewed: true }),
    };
    controller = new FeedbackController(service as unknown as FeedbackService);
  });

  it('list passes the session user and query to the service', async () => {
    const query = { page: 1, pageSize: 20 } as ListFeedbackQuery;
    const page = await controller.list(recruiter, query);
    expect(service.list).toHaveBeenCalledWith(recruiter, query);
    expect(page).toEqual({ items: [] });
  });

  it('create passes the session user and body to the service', async () => {
    const body = {
      body: 'Called 12 candidates',
    } as unknown as CreateFeedbackDto;
    const result = await controller.create(recruiter, body);
    expect(service.create).toHaveBeenCalledWith(recruiter, body);
    expect(result).toEqual({ id: feedbackId });
  });

  it('create propagates a second submission for the same day', async () => {
    service.create.mockRejectedValue(new Error('already sent today'));
    await expect(
      controller.create(recruiter, {} as unknown as CreateFeedbackDto),
    ).rejects.toThrow('already sent today');
  });

  it('review passes the session user, parsed id and body to the service', async () => {
    const body = { reply: 'Good work' } as unknown as ReviewFeedbackDto;
    const result = await controller.review(recruiter, feedbackId, body);
    expect(service.review).toHaveBeenCalledWith(recruiter, feedbackId, body);
    expect(result).toEqual({ id: feedbackId, reviewed: true });
  });

  it('review propagates a conflict when already reviewed', async () => {
    service.review.mockRejectedValue(new Error('already reviewed'));
    await expect(
      controller.review(
        recruiter,
        feedbackId,
        {} as unknown as ReviewFeedbackDto,
      ),
    ).rejects.toThrow('already reviewed');
  });
});
