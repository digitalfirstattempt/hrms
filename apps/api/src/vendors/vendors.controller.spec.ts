import { Readable } from 'node:stream';
import { NotFoundException, StreamableFile } from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { ROLES_KEY } from '../auth/roles.decorator.js';
import { attachmentDisposition } from '../common/content-disposition.js';
import type { PaginationQuery } from '../common/pagination.query.js';
import type { ListVendorsQuery } from './dto/list-vendors.query.js';
import type { VendorPerformanceQuery } from './dto/vendor-performance.query.js';
import type { VendorAgreementService } from './vendor-agreement.service.js';
import type { VendorPerformanceService } from './vendor-performance.service.js';
import type { VendorRequirementsService } from './vendor-requirements.service.js';
import { VendorsController } from './vendors.controller.js';
import type { VendorsService } from './vendors.service.js';

const deepa: SessionUser = {
  id: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
  name: 'Deepa',
  email: 'deepa@example.com',
  role: 'MANAGER',
  reportsToId: null,
};

const VENDOR_ID = '1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed';
const REQUIREMENT_ID = '3f2504e0-4f89-11d3-9a0c-0305e82c3301';

describe('VendorsController', () => {
  let vendors: Record<string, ReturnType<typeof vi.fn>>;
  let performance: Record<string, ReturnType<typeof vi.fn>>;
  let agreements: Record<string, ReturnType<typeof vi.fn>>;
  let sharedRequirements: Record<string, ReturnType<typeof vi.fn>>;
  let controller: VendorsController;

  beforeEach(() => {
    vendors = {
      list: vi.fn(),
      findOne: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      archive: vi.fn(),
      createLogin: vi.fn(),
      resetLogin: vi.fn(),
    };
    performance = { list: vi.fn() };
    agreements = { upload: vi.fn(), download: vi.fn() };
    sharedRequirements = {
      list: vi.fn(),
      assign: vi.fn(),
      unassign: vi.fn(),
    };
    controller = new VendorsController(
      vendors as unknown as VendorsService,
      performance as unknown as VendorPerformanceService,
      agreements as unknown as VendorAgreementService,
      sharedRequirements as unknown as VendorRequirementsService,
    );
  });

  it('list passes the signed-in user and the query to the service', async () => {
    const page = { items: [], total: 0 };
    vendors.list.mockResolvedValue(page);
    const query = { page: 2, pageSize: 10 } as ListVendorsQuery;

    await expect(controller.list(deepa, query)).resolves.toBe(page);
    expect(vendors.list).toHaveBeenCalledWith(deepa, query);
  });

  it('performanceList passes the user and query to the performance service', async () => {
    const page = { items: [], totals: null };
    performance.list.mockResolvedValue(page);
    const query = { page: 1, pageSize: 20 } as VendorPerformanceQuery;

    await expect(controller.performanceList(deepa, query)).resolves.toBe(page);
    expect(performance.list).toHaveBeenCalledWith(deepa, query);
    expect(vendors.list).not.toHaveBeenCalled();
  });

  it('findOne passes the user and the parsed vendor id', async () => {
    vendors.findOne.mockResolvedValue({ id: VENDOR_ID });

    await expect(controller.findOne(deepa, VENDOR_ID)).resolves.toEqual({
      id: VENDOR_ID,
    });
    expect(vendors.findOne).toHaveBeenCalledWith(deepa, VENDOR_ID);
  });

  it('create passes the signed-in user and the body to the service', async () => {
    const body = {
      name: 'Test Agency',
      ownerId: deepa.id,
    } as Parameters<VendorsController['create']>[1];
    vendors.create.mockResolvedValue({ id: VENDOR_ID });

    await expect(controller.create(deepa, body)).resolves.toEqual({
      id: VENDOR_ID,
    });
    expect(vendors.create).toHaveBeenCalledWith(deepa, body);
  });

  it('update passes the user, the vendor id and the body', async () => {
    const body = { name: 'Renamed Agency' } as Parameters<
      VendorsController['update']
    >[2];
    vendors.update.mockResolvedValue({ id: VENDOR_ID, name: 'Renamed Agency' });

    await expect(controller.update(deepa, VENDOR_ID, body)).resolves.toEqual({
      id: VENDOR_ID,
      name: 'Renamed Agency',
    });
    expect(vendors.update).toHaveBeenCalledWith(deepa, VENDOR_ID, body);
  });

  it('archive passes the user and the vendor id', async () => {
    vendors.archive.mockResolvedValue({ id: VENDOR_ID, archivedAt: 'now' });

    await expect(controller.archive(deepa, VENDOR_ID)).resolves.toEqual({
      id: VENDOR_ID,
      archivedAt: 'now',
    });
    expect(vendors.archive).toHaveBeenCalledWith(deepa, VENDOR_ID);
  });

  it('uploadAgreement passes the user, vendor id and uploaded PDF to the agreement service', async () => {
    const file = {
      originalname: 'agreement.pdf',
      size: 4,
      buffer: Buffer.from('%PDF'),
    };
    agreements.upload.mockResolvedValue({ fileName: 'agreement.pdf' });

    await expect(
      controller.uploadAgreement(deepa, VENDOR_ID, file),
    ).resolves.toEqual({ fileName: 'agreement.pdf' });
    expect(agreements.upload).toHaveBeenCalledWith(deepa, VENDOR_ID, file);
  });

  it('uploadAgreement passes an undefined file through so the service can reject it', async () => {
    agreements.upload.mockRejectedValue(new Error('No file.'));

    await expect(
      controller.uploadAgreement(deepa, VENDOR_ID, undefined),
    ).rejects.toThrow('No file.');
    expect(agreements.upload).toHaveBeenCalledWith(
      deepa,
      VENDOR_ID,
      undefined,
    );
  });

  it('downloadAgreement returns the stored PDF as an attachment with its size and type', async () => {
    const stream = Readable.from([Buffer.from('%PDF-1.4')]);
    agreements.download.mockResolvedValue({
      stream,
      fileName: 'Signed agreement.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 8,
    });

    const result = await controller.downloadAgreement(deepa, VENDOR_ID);

    expect(result).toBeInstanceOf(StreamableFile);
    expect(result.getStream()).toBe(stream);
    expect(result.getHeaders()).toEqual(
      expect.objectContaining({
        type: 'application/pdf',
        length: 8,
        disposition: attachmentDisposition('Signed agreement.pdf'),
      }),
    );
    expect(agreements.download).toHaveBeenCalledWith(deepa, VENDOR_ID);
  });

  it('downloadAgreement propagates a missing agreement as an error', async () => {
    agreements.download.mockRejectedValue(
      new NotFoundException('No agreement.'),
    );

    await expect(
      controller.downloadAgreement(deepa, VENDOR_ID),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('listRequirements passes the user, vendor id and pagination query', async () => {
    const page = { items: [], total: 0 };
    sharedRequirements.list.mockResolvedValue(page);
    const query = { page: 1, pageSize: 20 } as PaginationQuery;

    await expect(
      controller.listRequirements(deepa, VENDOR_ID, query),
    ).resolves.toBe(page);
    expect(sharedRequirements.list).toHaveBeenCalledWith(
      deepa,
      VENDOR_ID,
      query,
    );
  });

  it('assignRequirement passes the requirement id from the body, not from the URL', async () => {
    sharedRequirements.assign.mockResolvedValue({ id: 'share-1' });

    await expect(
      controller.assignRequirement(deepa, VENDOR_ID, {
        requirementId: REQUIREMENT_ID,
      }),
    ).resolves.toEqual({ id: 'share-1' });
    expect(sharedRequirements.assign).toHaveBeenCalledWith(
      deepa,
      VENDOR_ID,
      REQUIREMENT_ID,
    );
  });

  it('unassignRequirement passes the vendor id and the requirement id from the URL', async () => {
    sharedRequirements.unassign.mockResolvedValue({ id: 'share-1' });

    await expect(
      controller.unassignRequirement(deepa, VENDOR_ID, REQUIREMENT_ID),
    ).resolves.toEqual({ id: 'share-1' });
    expect(sharedRequirements.unassign).toHaveBeenCalledWith(
      deepa,
      VENDOR_ID,
      REQUIREMENT_ID,
    );
  });

  it('createLogin passes the user, vendor id and login body to the vendors service', async () => {
    const body = {
      email: 'contact@agency.example',
      password: 'a-long-password',
    };
    vendors.createLogin.mockResolvedValue({ id: VENDOR_ID });

    await expect(
      controller.createLogin(deepa, VENDOR_ID, body),
    ).resolves.toEqual({ id: VENDOR_ID });
    expect(vendors.createLogin).toHaveBeenCalledWith(deepa, VENDOR_ID, body);
  });

  it('resetLogin passes the user, vendor id and new password to the vendors service', async () => {
    const body = { password: 'another-long-password' };
    vendors.resetLogin.mockResolvedValue({ id: VENDOR_ID });

    await expect(
      controller.resetLogin(deepa, VENDOR_ID, body),
    ).resolves.toEqual({ id: VENDOR_ID });
    expect(vendors.resetLogin).toHaveBeenCalledWith(deepa, VENDOR_ID, body);
  });

  it('propagates a service error unchanged', async () => {
    const error = new NotFoundException('Not found or outside your vendors.');
    vendors.findOne.mockRejectedValue(error);

    await expect(controller.findOne(deepa, VENDOR_ID)).rejects.toBe(error);
  });

  it('limits writes to the Owner and Managers, and reads to Owner, Manager and Accounts', () => {
    const roles = (handler: unknown) =>
      Reflect.getMetadata(ROLES_KEY, handler as object) as unknown;

    expect(roles(VendorsController.prototype.list)).toEqual([
      'BOSS',
      'MANAGER',
      'ACCOUNTS',
    ]);
    expect(roles(VendorsController.prototype.performanceList)).toEqual([
      'BOSS',
      'MANAGER',
      'ACCOUNTS',
    ]);
    expect(roles(VendorsController.prototype.findOne)).toEqual([
      'BOSS',
      'MANAGER',
      'ACCOUNTS',
    ]);
    expect(roles(VendorsController.prototype.downloadAgreement)).toEqual([
      'BOSS',
      'MANAGER',
      'ACCOUNTS',
    ]);
    for (const handler of [
      VendorsController.prototype.create,
      VendorsController.prototype.update,
      VendorsController.prototype.archive,
      VendorsController.prototype.uploadAgreement,
      VendorsController.prototype.assignRequirement,
      VendorsController.prototype.unassignRequirement,
      VendorsController.prototype.createLogin,
      VendorsController.prototype.resetLogin,
    ]) {
      expect(roles(handler)).toEqual(['BOSS', 'MANAGER']);
    }
  });
});
