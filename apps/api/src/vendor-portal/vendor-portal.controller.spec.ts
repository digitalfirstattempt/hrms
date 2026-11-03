import { AUDIENCE_KEY } from '../auth/audience.decorator.js';
import type { VendorSession } from '../auth/vendor-session.js';
import { VendorPortalController } from './vendor-portal.controller.js';
import type { VendorPortalService } from './vendor-portal.service.js';

const vendor = { id: 'vendor-1' } as unknown as VendorSession;
const ID = '00000000-0000-4000-8000-0000000000c1';

function setup() {
  const portal = {
    list: vi.fn().mockResolvedValue('page'),
    submit: vi.fn().mockResolvedValue('saved'),
    submitToRequirement: vi.fn().mockResolvedValue('forward'),
    uploadResume: vi.fn().mockResolvedValue('resume'),
  };
  return {
    portal,
    controller: new VendorPortalController(
      portal as unknown as VendorPortalService,
    ),
  };
}

describe('VendorPortalController', () => {
  it('belongs to the vendor audience, so a staff session is refused by the session guard', () => {
    expect(Reflect.getMetadata(AUDIENCE_KEY, VendorPortalController)).toBe(
      'vendor',
    );
  });

  it('lists the signed-in vendor’s submissions', async () => {
    const { controller, portal } = setup();
    const query = { page: 2, pageSize: 20 };
    await expect(controller.list(vendor, query as never)).resolves.toBe('page');
    expect(portal.list).toHaveBeenCalledWith(vendor, query);
  });

  it('submits the body for the signed-in vendor', async () => {
    const { controller, portal } = setup();
    const body = { name: 'Deepa' };
    await expect(controller.submit(vendor, body as never)).resolves.toBe(
      'saved',
    );
    expect(portal.submit).toHaveBeenCalledWith(vendor, body);
  });

  it('puts one of the vendor’s own candidates forward for a requirement', async () => {
    const { controller, portal } = setup();
    const body = { requirementId: ID };
    await expect(
      controller.submitToRequirement(vendor, ID, body as never),
    ).resolves.toBe('forward');
    expect(portal.submitToRequirement).toHaveBeenCalledWith(vendor, ID, body);
  });

  it('uploads a resume for one of the vendor’s own submissions', async () => {
    const { controller, portal } = setup();
    const file = { originalname: 'cv.pdf', buffer: Buffer.from('%PDF') };
    await expect(
      controller.uploadResume(vendor, ID, file as never),
    ).resolves.toBe('resume');
    expect(portal.uploadResume).toHaveBeenCalledWith(vendor, ID, file);
  });
});
