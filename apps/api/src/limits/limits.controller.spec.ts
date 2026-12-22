import { describe, expect, it, vi } from 'vitest';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { describeRoutes } from '../clients/route-metadata.helper-spec.js';
import { LimitsController } from './limits.controller.js';
import type { LimitsService } from './limits.service.js';

describeRoutes(LimitsController, [
  {
    handler: 'usage',
    method: 'GET',
    path: 'subscription/usage',
    roles: ['BOSS'],
    args: ['user'],
    service: 'snapshot',
    serviceArgs: () => [undefined],
  },
]);

describe('LimitsController agency', () => {
  it('reads the usage of the session agency, never a parameter', async () => {
    const snapshot = vi.fn().mockResolvedValue({ plan: 'x' });
    const controller = new LimitsController({
      snapshot,
    } as unknown as LimitsService);
    const out = await controller.usage({ agencyId: 'agency-1' } as SessionUser);
    expect(snapshot).toHaveBeenCalledWith('agency-1');
    expect(out).toEqual({ plan: 'x' });
  });
});
