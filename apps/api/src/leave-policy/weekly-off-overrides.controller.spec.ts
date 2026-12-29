import { ROLES_KEY } from '../auth/roles.decorator.js';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import type { CreateWeeklyOffOverrideDto } from './dto/weekly-off-override.dto.js';
import { WeeklyOffOverridesController } from './weekly-off-overrides.controller.js';
import type { WeeklyOffOverridesService } from './weekly-off-overrides.service.js';

describe('WeeklyOffOverridesController (T-2331a)', () => {
  it('is for the Owner only, and no route widens that', () => {
    expect(
      Reflect.getMetadata(ROLES_KEY, WeeklyOffOverridesController),
    ).toEqual(['BOSS']);
    for (const name of ['list', 'create', 'archive'] as const) {
      expect(
        Reflect.getMetadata(
          ROLES_KEY,
          WeeklyOffOverridesController.prototype[name],
        ),
      ).toBeUndefined();
    }
  });

  it('passes the caller, the query, the body and the id through', async () => {
    const overrides = {
      list: vi.fn().mockResolvedValue('page'),
      create: vi.fn().mockResolvedValue('created'),
      archive: vi.fn().mockResolvedValue('archived'),
    };
    const controller = new WeeklyOffOverridesController(
      overrides as unknown as WeeklyOffOverridesService,
    );
    const user = { id: 'u1', role: 'BOSS' } as SessionUser;
    const query = { page: 1, pageSize: 10 };
    const body = { days: [5], reason: 'x' } as CreateWeeklyOffOverrideDto;
    expect(await controller.list(user, query)).toBe('page');
    expect(await controller.create(user, body)).toBe('created');
    expect(await controller.archive(user, 'id')).toBe('archived');
    expect(overrides.list).toHaveBeenCalledWith(user, query);
    expect(overrides.create).toHaveBeenCalledWith(user, body);
    expect(overrides.archive).toHaveBeenCalledWith(user, 'id');
  });
});
