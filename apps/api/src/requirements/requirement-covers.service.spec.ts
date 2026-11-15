import { ForbiddenException } from '@nestjs/common';
import { ROLES, type Role } from '@fa/shared';
import { assertCanCover } from './requirement-covers.service.js';

describe('assertCanCover (T-1731, Excel FLOW-052)', () => {
  it.each<Role>(['BOSS', 'MANAGER'])('lets %s through', (role) => {
    expect(() => assertCanCover({ role })).not.toThrow();
  });

  it.each(ROLES.filter((r) => r !== 'BOSS' && r !== 'MANAGER'))(
    'refuses %s with 403',
    (role) => {
      expect(() => assertCanCover({ role })).toThrow(ForbiddenException);
    },
  );
});
