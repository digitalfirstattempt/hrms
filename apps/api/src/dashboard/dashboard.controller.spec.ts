import type { SessionUser } from '../auth/dto/session-user.response.js';
import { DashboardController } from './dashboard.controller.js';
import type { DashboardService } from './dashboard.service.js';

const tl: SessionUser = {
  id: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
  name: 'Deepa',
  email: 'deepa@example.com',
  role: 'TL',
  reportsToId: null,
};

describe('DashboardController', () => {
  it('get passes the session user so the tiles follow the caller role and scope', async () => {
    const dashboard = { tiles: [{ key: 'open', value: 4 }] };
    const service = { get: vi.fn().mockResolvedValue(dashboard) };
    const controller = new DashboardController(
      service as unknown as DashboardService,
    );

    await expect(controller.get(tl)).resolves.toBe(dashboard);
    expect(service.get).toHaveBeenCalledWith(tl);
  });

  it('get propagates a service failure', async () => {
    const service = { get: vi.fn().mockRejectedValue(new Error('db down')) };
    const controller = new DashboardController(
      service as unknown as DashboardService,
    );
    await expect(controller.get(tl)).rejects.toThrow('db down');
  });
});
