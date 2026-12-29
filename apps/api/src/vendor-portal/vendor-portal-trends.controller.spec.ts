import {
  AUDIENCE_KEY,
  VENDOR_SEAT_ALLOWED_KEY,
} from '../auth/audience.decorator.js';
import type { VendorSession } from '../auth/vendor-session.js';
import { VendorPortalTrendsController } from './vendor-portal-trends.controller.js';
import type { VendorPortalTrendsService } from './vendor-portal-trends.service.js';

describe('VendorPortalTrendsController (T-2375d)', () => {
  it('is a vendor route (a staff session is refused) that a recruiter seat may read', () => {
    expect(
      Reflect.getMetadata(AUDIENCE_KEY, VendorPortalTrendsController),
    ).toBe('vendor');
    expect(
      Reflect.getMetadata(
        VENDOR_SEAT_ALLOWED_KEY,
        VendorPortalTrendsController,
      ),
    ).toBe(true);
  });

  it('reads the period for the session’s vendor', async () => {
    const trends = { get: vi.fn().mockResolvedValue('trends') };
    const controller = new VendorPortalTrendsController(
      trends as unknown as VendorPortalTrendsService,
    );
    const vendor = { id: 'vendor-1' } as unknown as VendorSession;
    await expect(controller.get(vendor, { months: 12 })).resolves.toBe(
      'trends',
    );
    expect(trends.get).toHaveBeenCalledWith(vendor, 12);
  });
});
