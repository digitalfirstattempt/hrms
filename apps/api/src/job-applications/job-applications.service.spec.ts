import { NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import {
  applicationReference,
  JobApplicationsService,
  MAX_APPLICATIONS_PER_PHONE,
} from './job-applications.service.js';

function setup(existing: number, openJob = true) {
  const create = vi.fn().mockResolvedValue({ code: 8 });
  const prisma = {
    requirement: {
      findFirst: vi.fn().mockResolvedValue(openJob ? { id: 'r-1' } : null),
    },
    jobApplication: {
      count: vi.fn().mockResolvedValue(existing),
      create,
      findFirstOrThrow: vi.fn().mockResolvedValue({ code: 5 }),
    },
  };
  const service = new JobApplicationsService(prisma as unknown as never);
  return { service, create };
}

const dto = { name: 'Deepa', phone: '9876543210' };

describe('JobApplicationsService.apply', () => {
  it('stores a first application and returns its reference', async () => {
    const { service, create } = setup(0);
    await expect(service.apply('t', dto)).resolves.toEqual({
      reference: 'APP-0008',
    });
    expect(create).toHaveBeenCalledOnce();
  });

  it('still stores a repeat for a phone, so an unverified form does not block the real person', async () => {
    const { service, create } = setup(MAX_APPLICATIONS_PER_PHONE - 1);
    await service.apply('t', dto);
    expect(create).toHaveBeenCalledOnce();
  });

  it('past the cap answers like a first application and stores nothing', async () => {
    const { service, create } = setup(MAX_APPLICATIONS_PER_PHONE);
    await expect(service.apply('t', dto)).resolves.toEqual({
      reference: 'APP-0005',
    });
    expect(create).not.toHaveBeenCalled();
  });

  it('a closed or unknown job is a 404', async () => {
    const { service } = setup(0, false);
    await expect(service.apply('t', dto)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});

describe('applicationReference', () => {
  it('pads to four digits', () => {
    expect(applicationReference(7)).toBe('APP-0007');
    expect(applicationReference(12345)).toBe('APP-12345');
  });
});
