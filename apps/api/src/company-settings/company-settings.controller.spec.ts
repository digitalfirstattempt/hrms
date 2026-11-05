import type { SessionUser } from '../auth/dto/session-user.response.js';
import { CompanySettingsController } from './company-settings.controller.js';
import type { CompanySettingsService } from './company-settings.service.js';
import type { UpdateCompanySettingsDto } from './dto/update-company-settings.dto.js';

const owner: SessionUser = {
  id: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
  name: 'Deepa',
  email: 'deepa@example.com',
  role: 'BOSS',
  reportsToId: null,
};

describe('CompanySettingsController', () => {
  let service: Record<string, ReturnType<typeof vi.fn>>;
  let controller: CompanySettingsController;

  beforeEach(() => {
    service = {
      get: vi
        .fn()
        .mockResolvedValue({ gstin: '29ABCDE1234F1Z5', state: 'Karnataka' }),
      update: vi
        .fn()
        .mockResolvedValue({ gstin: '29ABCDE1234F1Z5', state: 'Goa' }),
    };
    controller = new CompanySettingsController(
      service as unknown as CompanySettingsService,
    );
  });

  it('get returns the agency settings from the service', async () => {
    await expect(controller.get()).resolves.toEqual({
      gstin: '29ABCDE1234F1Z5',
      state: 'Karnataka',
    });
    expect(service.get).toHaveBeenCalledWith();
  });

  it('update passes the session user and body to the service', async () => {
    const body = { state: 'Goa' } as unknown as UpdateCompanySettingsDto;
    const result = await controller.update(owner, body);
    expect(service.update).toHaveBeenCalledWith(owner, body);
    expect(result).toEqual({ gstin: '29ABCDE1234F1Z5', state: 'Goa' });
  });

  it('update propagates a rejected GSTIN', async () => {
    service.update.mockRejectedValue(new Error('Invalid GSTIN'));
    await expect(
      controller.update(owner, {} as unknown as UpdateCompanySettingsDto),
    ).rejects.toThrow('Invalid GSTIN');
  });
});
