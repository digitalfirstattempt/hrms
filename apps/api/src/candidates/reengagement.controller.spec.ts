import { Reflector } from '@nestjs/core';
import { ROLES_KEY } from '../auth/roles.decorator.js';
import { ReengagementController } from './reengagement.controller.js';

const USER = { id: 'u1', role: 'RECRUITER', agencyId: 'ag-1' } as never;

describe('ReengagementController bulk log (T-2458)', () => {
  const reflector = new Reflector();

  it('passes the caller and the body to the service', async () => {
    const service = { logMany: vi.fn().mockResolvedValue('done') };
    const controller = new ReengagementController(service as never);
    const body = { candidateIds: ['c1'] } as never;
    expect(await controller.logMany(USER, body)).toBe('done');
    expect(service.logMany).toHaveBeenCalledWith(USER, body);
  });

  it('is open to the roles that log contacts and closed to Accounts', () => {
    const roles = reflector.getAllAndOverride<string[]>(ROLES_KEY, [
      ReengagementController.prototype.logMany,
      ReengagementController,
    ]);
    expect(roles).toEqual(['BOSS', 'MANAGER', 'TL', 'RECRUITER']);
    expect(roles).not.toContain('ACCOUNTS');
  });
});
