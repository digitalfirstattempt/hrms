import { Readable } from 'node:stream';
import { NotFoundException, StreamableFile } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Role } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { ROLES_KEY } from '../auth/roles.decorator.js';
import { CandidatesController } from './candidates.controller.js';
import type { CandidatesService } from './candidates.service.js';
import type { CreateCandidateDto } from './dto/create-candidate.dto.js';
import type { ListCandidatesQuery } from './dto/list-candidates.query.js';
import type { CheckDuplicatesQuery } from './dto/check-duplicates.query.js';
import type { UpdateCandidateDto } from './dto/update-candidate.dto.js';
import type { UploadedResume } from './resume-file.js';

const deepa: SessionUser = {
  id: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
  name: 'Deepa',
  email: 'deepa@example.com',
  role: 'RECRUITER',
  reportsToId: null,
};

const CANDIDATE_ID = '0b9d6f2e-3a1c-4d8e-8f7a-1c2b3d4e5f60';

const reflector = new Reflector();

/** The roles a route answers to: its own `@Roles`, else the controller's. */
function rolesFor(route: keyof CandidatesController): Role[] | undefined {
  return reflector.getAllAndOverride<Role[] | undefined>(ROLES_KEY, [
    CandidatesController.prototype[route],
    CandidatesController,
  ]);
}

function makeService() {
  return {
    list: vi.fn(),
    checkDuplicates: vi.fn(),
    findOne: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    archive: vi.fn(),
    uploadResume: vi.fn(),
    downloadResume: vi.fn(),
  };
}

describe('CandidatesController', () => {
  let service: ReturnType<typeof makeService>;

  function controller() {
    return new CandidatesController(service as unknown as CandidatesService);
  }

  beforeEach(() => {
    service = makeService();
  });

  it('limits every route to the candidates NavItem roles', () => {
    const expected: Role[] = ['BOSS', 'MANAGER', 'TL', 'RECRUITER'];
    for (const route of [
      'list',
      'checkDuplicates',
      'findOne',
      'create',
      'update',
      'archive',
      'uploadResume',
      'downloadResume',
    ] as const) {
      expect(rolesFor(route)).toEqual(expected);
    }
  });

  it('list passes the caller and the query to the service and returns the page', async () => {
    const page = { items: [], total: 0, page: 1, pageSize: 20 };
    const query = {
      page: 1,
      pageSize: 20,
      ownerId: deepa.id,
    } as ListCandidatesQuery;
    service.list.mockResolvedValue(page);

    await expect(controller().list(deepa, query)).resolves.toBe(page);
    expect(service.list).toHaveBeenCalledWith(deepa, query);
  });

  it('checkDuplicates passes the caller and the phone and email query through', async () => {
    const found = { duplicates: [] };
    const query = { phone: '+91 98765 43210' } as CheckDuplicatesQuery;
    service.checkDuplicates.mockResolvedValue(found);

    await expect(controller().checkDuplicates(deepa, query)).resolves.toBe(
      found,
    );
    expect(service.checkDuplicates).toHaveBeenCalledWith(deepa, query);
  });

  it('findOne passes the caller and the parsed id', async () => {
    const candidate = { id: CANDIDATE_ID, name: 'Deepa' };
    service.findOne.mockResolvedValue(candidate);

    await expect(controller().findOne(deepa, CANDIDATE_ID)).resolves.toBe(
      candidate,
    );
    expect(service.findOne).toHaveBeenCalledWith(deepa, CANDIDATE_ID);
  });

  it('findOne propagates a 404 for a candidate outside the caller scope', async () => {
    const missing = new NotFoundException();
    service.findOne.mockRejectedValue(missing);

    await expect(controller().findOne(deepa, CANDIDATE_ID)).rejects.toBe(
      missing,
    );
  });

  it('create passes the body and the caller, so the service owns the new row', async () => {
    const body = {
      name: 'Deepa',
      phone: '+91 98765 43210',
    } as unknown as CreateCandidateDto;
    const created = { id: CANDIDATE_ID, name: 'Deepa', ownerId: deepa.id };
    service.create.mockResolvedValue(created);

    await expect(controller().create(deepa, body)).resolves.toBe(created);
    expect(service.create).toHaveBeenCalledWith(deepa, body);
  });

  it('update passes the caller, the id and the body', async () => {
    const body = { currentLocation: 'Pune' } as unknown as UpdateCandidateDto;
    const updated = { id: CANDIDATE_ID, currentLocation: 'Pune' };
    service.update.mockResolvedValue(updated);

    await expect(controller().update(deepa, CANDIDATE_ID, body)).resolves.toBe(
      updated,
    );
    expect(service.update).toHaveBeenCalledWith(deepa, CANDIDATE_ID, body);
  });

  it('archive passes the caller and the id and returns the archived row', async () => {
    const archived = {
      id: CANDIDATE_ID,
      archivedAt: '2026-11-03T00:00:00.000Z',
    };
    service.archive.mockResolvedValue(archived);

    await expect(controller().archive(deepa, CANDIDATE_ID)).resolves.toBe(
      archived,
    );
    expect(service.archive).toHaveBeenCalledWith(deepa, CANDIDATE_ID);
  });

  it('uploadResume passes the uploaded file to the service and returns its result', async () => {
    const file: UploadedResume = {
      originalname: 'deepa.pdf',
      size: 4,
      buffer: Buffer.from('%PDF'),
    };
    const stored = { resumeFileName: 'deepa.pdf' };
    service.uploadResume.mockResolvedValue(stored);

    await expect(
      controller().uploadResume(deepa, CANDIDATE_ID, file),
    ).resolves.toBe(stored);
    expect(service.uploadResume).toHaveBeenCalledWith(
      deepa,
      CANDIDATE_ID,
      file,
    );
  });

  it('uploadResume forwards a missing file so the service can reject it', async () => {
    const rejected = new Error('No file');
    service.uploadResume.mockRejectedValue(rejected);

    await expect(
      controller().uploadResume(deepa, CANDIDATE_ID, undefined),
    ).rejects.toBe(rejected);
    expect(service.uploadResume).toHaveBeenCalledWith(
      deepa,
      CANDIDATE_ID,
      undefined,
    );
  });

  it('downloadResume wraps the stored stream as an attachment with its type and size', async () => {
    const stream = Readable.from(['%PDF']);
    service.downloadResume.mockResolvedValue({
      stream,
      fileName: 'Deepa resume.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 4,
    });

    const result = await controller().downloadResume(deepa, CANDIDATE_ID);

    expect(service.downloadResume).toHaveBeenCalledWith(deepa, CANDIDATE_ID);
    expect(result).toBeInstanceOf(StreamableFile);
    expect(result.getStream()).toBe(stream);
    const headers = result.getHeaders();
    expect(headers.type).toBe('application/pdf');
    expect(headers.length).toBe(4);
    expect(headers.disposition).toContain('attachment');
    expect(headers.disposition).toContain('Deepa');
  });

  it('downloadResume propagates a 404 when the candidate has no resume', async () => {
    const missing = new NotFoundException('No resume.');
    service.downloadResume.mockRejectedValue(missing);

    await expect(controller().downloadResume(deepa, CANDIDATE_ID)).rejects.toBe(
      missing,
    );
  });
});
