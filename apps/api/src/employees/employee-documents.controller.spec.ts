import { Readable } from 'node:stream';
import { NotFoundException, StreamableFile } from '@nestjs/common';
import { EMPLOYEE_DOCUMENT_ROLES } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { ROLES_KEY } from '../auth/roles.decorator.js';
import { attachmentDisposition } from '../common/content-disposition.js';
import type { PaginationQuery } from '../common/pagination.query.js';
import type { EmployeeDocumentsService } from './employee-documents.service.js';
import { EmployeeDocumentsController } from './employee-documents.controller.js';

const owner: SessionUser = {
  id: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
  name: 'Deepa',
  email: 'deepa@example.com',
  role: 'BOSS',
  reportsToId: null,
};

const PERSON_ID = '1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed';
const DOCUMENT_ID = '3f2504e0-4f89-11d3-9a0c-0305e82c3301';

describe('EmployeeDocumentsController', () => {
  let documents: Record<string, ReturnType<typeof vi.fn>>;
  let controller: EmployeeDocumentsController;

  beforeEach(() => {
    documents = {
      list: vi.fn(),
      upload: vi.fn(),
      download: vi.fn(),
      archive: vi.fn(),
    };
    controller = new EmployeeDocumentsController(
      documents as unknown as EmployeeDocumentsService,
    );
  });

  it('list passes the user, person id and pagination query', async () => {
    const page = { items: [], total: 0 };
    documents.list.mockResolvedValue(page);
    const query = { page: 1, pageSize: 20 } as PaginationQuery;

    await expect(controller.list(owner, PERSON_ID, query)).resolves.toBe(page);
    expect(documents.list).toHaveBeenCalledWith(owner, PERSON_ID, query);
  });

  it('upload passes the uploaded file to the service with the person id', async () => {
    const file = {
      originalname: 'offer.pdf',
      size: 4,
      buffer: Buffer.from('%PDF'),
    };
    documents.upload.mockResolvedValue({ id: DOCUMENT_ID, name: 'offer.pdf' });

    await expect(controller.upload(owner, PERSON_ID, file)).resolves.toEqual({
      id: DOCUMENT_ID,
      name: 'offer.pdf',
    });
    expect(documents.upload).toHaveBeenCalledWith(owner, PERSON_ID, file);
  });

  it('upload passes an undefined file through so the service can reject it', async () => {
    documents.upload.mockRejectedValue(new Error('No file.'));

    await expect(
      controller.upload(owner, PERSON_ID, undefined),
    ).rejects.toThrow('No file.');
    expect(documents.upload).toHaveBeenCalledWith(owner, PERSON_ID, undefined);
  });

  it('download returns the stored file as an attachment with its type and size', async () => {
    const stream = Readable.from([Buffer.from('%PDF-1.7')]);
    documents.download.mockResolvedValue({
      stream,
      fileName: 'Offer letter.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 8,
    });

    const result = await controller.download(owner, PERSON_ID, DOCUMENT_ID);

    expect(result).toBeInstanceOf(StreamableFile);
    expect(result.getStream()).toBe(stream);
    expect(result.getHeaders()).toEqual(
      expect.objectContaining({
        type: 'application/pdf',
        length: 8,
        disposition: attachmentDisposition('Offer letter.pdf'),
      }),
    );
    expect(documents.download).toHaveBeenCalledWith(
      owner,
      PERSON_ID,
      DOCUMENT_ID,
    );
  });

  it('download propagates a missing or archived document as a 404', async () => {
    const error = new NotFoundException('No such document.');
    documents.download.mockRejectedValue(error);

    await expect(
      controller.download(owner, PERSON_ID, DOCUMENT_ID),
    ).rejects.toBe(error);
  });

  it('archive passes the user, person id and document id and returns nothing', async () => {
    documents.archive.mockResolvedValue(undefined);

    await expect(
      controller.archive(owner, PERSON_ID, DOCUMENT_ID),
    ).resolves.toBeUndefined();
    expect(documents.archive).toHaveBeenCalledWith(
      owner,
      PERSON_ID,
      DOCUMENT_ID,
    );
  });

  it('limits upload and archive to the document roles, and leaves list and download to the service scope', () => {
    const roles = (handler: unknown) =>
      Reflect.getMetadata(ROLES_KEY, handler as object) as unknown;

    expect(roles(EmployeeDocumentsController.prototype.upload)).toEqual([
      ...EMPLOYEE_DOCUMENT_ROLES,
    ]);
    expect(roles(EmployeeDocumentsController.prototype.archive)).toEqual([
      ...EMPLOYEE_DOCUMENT_ROLES,
    ]);
    expect(roles(EmployeeDocumentsController.prototype.list)).toBeUndefined();
    expect(
      roles(EmployeeDocumentsController.prototype.download),
    ).toBeUndefined();
  });
});
