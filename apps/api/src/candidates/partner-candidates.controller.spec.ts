import { Reflector } from '@nestjs/core';
import { ROLES_KEY } from '../auth/roles.decorator.js';
import { PartnerCandidatesController } from './partner-candidates.controller.js';

const USER = { id: 'u1', role: 'RECRUITER', agencyId: 'ag-1' } as never;

describe('PartnerCandidatesController (T-2543)', () => {
  it('is open to the Partner applications roles and closed to Accounts', () => {
    const roles = new Reflector().get<string[]>(
      ROLES_KEY,
      PartnerCandidatesController,
    );
    expect(roles).toEqual(['BOSS', 'MANAGER', 'TL', 'RECRUITER']);
  });

  it('passes the caller, the id and the input to the service', async () => {
    const service = {
      list: vi.fn().mockResolvedValue('page'),
      callLog: vi.fn().mockResolvedValue('log'),
      setCallStatus: vi.fn().mockResolvedValue('row'),
    };
    const controller = new PartnerCandidatesController(service as never);
    const query = { page: 1, pageSize: 25 };
    const body = { status: 'INTERESTED' as const };
    expect(await controller.list(USER, query)).toBe('page');
    expect(service.list).toHaveBeenCalledWith(USER, query);
    expect(await controller.callLog(USER, 'c1', query)).toBe('log');
    expect(service.callLog).toHaveBeenCalledWith(USER, 'c1', query);
    expect(await controller.setCallStatus(USER, 'c1', body)).toBe('row');
    expect(service.setCallStatus).toHaveBeenCalledWith(USER, 'c1', body);
  });
});
