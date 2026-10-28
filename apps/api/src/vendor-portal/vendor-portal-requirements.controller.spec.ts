import { StreamableFile } from '@nestjs/common';
import { AUDIENCE_KEY } from '../auth/audience.decorator.js';
import type { VendorSession } from '../auth/vendor-session.js';
import { jdFileName } from './jd-file.js';
import { VendorPortalRequirementsController } from './vendor-portal-requirements.controller.js';
import type { VendorPortalRequirementsService } from './vendor-portal-requirements.service.js';

const vendor = { id: 'vendor-1' } as unknown as VendorSession;
const ID = '00000000-0000-4000-8000-0000000000b1';

function setup() {
  const service = {
    list: vi.fn().mockResolvedValue('page'),
    findOne: vi.fn().mockResolvedValue('one'),
    jd: vi.fn(),
    jdZip: vi.fn(),
  };
  return {
    service,
    controller: new VendorPortalRequirementsController(
      service as unknown as VendorPortalRequirementsService,
    ),
  };
}

async function bytes(file: StreamableFile): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of file.getStream()) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

describe('VendorPortalRequirementsController', () => {
  it('belongs to the vendor audience, so a staff session is refused by the session guard', () => {
    expect(
      Reflect.getMetadata(AUDIENCE_KEY, VendorPortalRequirementsController),
    ).toBe('vendor');
  });

  it('declares jds.zip before :id, so the archive is never read as a requirement id', () => {
    const routes = Object.getOwnPropertyNames(
      VendorPortalRequirementsController.prototype,
    );
    expect(routes.indexOf('jdZip')).toBeGreaterThan(-1);
    expect(routes.indexOf('jdZip')).toBeLessThan(routes.indexOf('findOne'));
    const path = (name: 'jdZip' | 'findOne') =>
      Reflect.getMetadata(
        'path',
        VendorPortalRequirementsController.prototype[name],
      ) as string;
    expect(path('jdZip')).toBe('jds.zip');
    expect(path('findOne')).toBe(':id');
  });

  it('lists and reads through the signed-in vendor, never an id from the request', async () => {
    const { controller, service } = setup();
    const query = { page: 1, pageSize: 20 };
    await expect(controller.list(vendor, query as never)).resolves.toBe('page');
    await expect(controller.findOne(vendor, ID)).resolves.toBe('one');
    expect(service.list).toHaveBeenCalledWith(vendor, query);
    expect(service.findOne).toHaveBeenCalledWith(vendor, ID);
  });

  it('sends a JD as a UTF-8 text attachment with its length', async () => {
    const { controller, service } = setup();
    const content = Buffer.from('Title\n\nText\n', 'utf8');
    service.jd.mockResolvedValue({ fileName: 'Java Backend-JD.txt', content });
    const file = await controller.jd(vendor, ID);
    expect(service.jd).toHaveBeenCalledWith(vendor, ID);
    expect(file.getHeaders()).toMatchObject({
      type: 'text/plain; charset=utf-8',
      length: content.length,
    });
    expect(file.getHeaders().disposition).toContain('attachment');
    expect(file.getHeaders().disposition).toContain('Java Backend-JD.txt');
    expect(await bytes(file)).toEqual(content);
  });

  it('sends the zip as an application/zip attachment with the archive bytes', async () => {
    const { controller, service } = setup();
    const content = Buffer.from([0x50, 0x4b, 0x05, 0x06]);
    service.jdZip.mockResolvedValue({ fileName: 'Assigned-JDs.zip', content });
    const file = await controller.jdZip(vendor);
    expect(service.jdZip).toHaveBeenCalledWith(vendor);
    expect(file.getHeaders()).toMatchObject({
      type: 'application/zip',
      length: 4,
    });
    expect(file.getHeaders().disposition).toBe(
      `attachment; filename="Assigned-JDs.zip"; filename*=UTF-8''Assigned-JDs.zip`,
    );
    expect(await bytes(file)).toEqual(content);
  });

  it('passes a refusal from the service on, so no archive is sent', async () => {
    const { controller, service } = setup();
    const refusal = new Error('none shared');
    service.jdZip.mockRejectedValue(refusal);
    await expect(controller.jdZip(vendor)).rejects.toBe(refusal);
  });

  it('still sends a JD whose title has an emoji at the file name limit (no 500 from the header)', async () => {
    const { controller, service } = setup();
    service.jd.mockResolvedValue({
      fileName: jdFileName(`${'x'.repeat(119)}😀tail`),
      content: Buffer.from('JD'),
    });
    const file = await controller.jd(vendor, ID);
    expect(file.getHeaders().disposition).toContain('%F0%9F%98%80-JD.txt');
  });
});
