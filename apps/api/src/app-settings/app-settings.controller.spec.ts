import type { SessionUser } from '../auth/dto/session-user.response.js';
import type { UpdateAppSettingDto } from './dto/update-app-setting.dto.js';
import { AppSettingsController } from './app-settings.controller.js';
import type { AppSettingsService } from './app-settings.service.js';

const owner: SessionUser = {
  id: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
  name: 'Deepa',
  email: 'deepa@example.com',
  role: 'BOSS',
  reportsToId: null,
};

describe('AppSettingsController', () => {
  let service: Record<string, ReturnType<typeof vi.fn>>;
  let controller: AppSettingsController;

  beforeEach(() => {
    service = {
      getAll: vi
        .fn()
        .mockResolvedValue([{ key: 'payslip.selfService', value: true }]),
      set: vi
        .fn()
        .mockResolvedValue({ key: 'payslip.selfService', value: false }),
    };
    controller = new AppSettingsController(
      service as unknown as AppSettingsService,
    );
  });

  it('getAll returns every setting from the service', async () => {
    await expect(controller.getAll()).resolves.toEqual([
      { key: 'payslip.selfService', value: true },
    ]);
    expect(service.getAll).toHaveBeenCalledWith();
  });

  it('set passes the session user, key and only the value from the body', async () => {
    const body = {
      value: false,
      extra: 'ignored',
    } as unknown as UpdateAppSettingDto;
    const result = await controller.set(owner, 'payslip.selfService', body);
    expect(service.set).toHaveBeenCalledWith(
      owner,
      'payslip.selfService',
      false,
    );
    expect(result).toEqual({ key: 'payslip.selfService', value: false });
  });

  it('set propagates not found for an unknown key', async () => {
    service.set.mockRejectedValue(new Error('no such setting'));
    await expect(
      controller.set(owner, 'nope', {
        value: 1,
      } as unknown as UpdateAppSettingDto),
    ).rejects.toThrow('no such setting');
  });
});
