import { ROLES, type Role } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { ROLES_KEY } from '../auth/roles.decorator.js';
import type { WebhookDeliveryService } from '../integrations/webhook-delivery.service.js';
import type { JoiningConfirmationService } from '../mail/joining-confirmation.service.js';
import type { SelectedConfirmationService } from '../mail/selected-confirmation.service.js';
import { SubmissionsController } from './submissions.controller.js';
import type { SubmissionsService } from './submissions.service.js';

const ID = '33333333-3333-4333-8333-333333333333';
const CLIENT = '44444444-4444-4444-8444-444444444444';
const user = { id: 'u1', role: 'RECRUITER' } as SessionUser;

function handler(name: string): object {
  return Reflect.get(SubmissionsController.prototype, name) as object;
}

/** The roles that pass a route: its own `@Roles`, else the controller's. */
function rolesOf(name: string): Role[] {
  return (Reflect.getMetadata(ROLES_KEY, handler(name)) ??
    Reflect.getMetadata(ROLES_KEY, SubmissionsController)) as Role[];
}

describe('SubmissionsController client tracker and client answers (T-2465)', () => {
  const ALLOWED: Role[] = ['BOSS', 'MANAGER', 'TL', 'RECRUITER'];

  it.each(['clientTracker', 'updateClientAnswers'])(
    '%s is open to the recruiting roles only',
    (name) => {
      expect(rolesOf(name)).toEqual(ALLOWED);
      for (const role of ROLES) {
        expect(rolesOf(name).includes(role)).toBe(ALLOWED.includes(role));
      }
      expect(rolesOf(name)).not.toContain('ACCOUNTS');
    },
  );

  it('declares GET client-tracker before GET :id, so the word is never read as an id', () => {
    const names = Object.getOwnPropertyNames(SubmissionsController.prototype);
    expect(names.indexOf('clientTracker')).toBeGreaterThan(-1);
    expect(names.indexOf('clientTracker')).toBeLessThan(
      names.indexOf('findOne'),
    );
    expect(Reflect.getMetadata('path', handler('clientTracker'))).toBe(
      'client-tracker',
    );
    expect(Reflect.getMetadata('path', handler('updateClientAnswers'))).toBe(
      ':id/client-answers',
    );
  });

  it('passes the caller, the query and the body to the service', async () => {
    const service = {
      clientTracker: vi.fn().mockResolvedValue({ items: [] }),
      updateClientAnswers: vi.fn().mockResolvedValue({ id: ID }),
    };
    const ctrl = new SubmissionsController(
      service as unknown as SubmissionsService,
      {} as WebhookDeliveryService,
      {} as JoiningConfirmationService,
      {} as SelectedConfirmationService,
    );
    const query = { clientId: CLIENT, page: 1, pageSize: 20 };
    await ctrl.clientTracker(user, query);
    expect(service.clientTracker).toHaveBeenCalledWith(user, query);
    const body = { clientFieldAnswers: {} };
    await expect(ctrl.updateClientAnswers(user, ID, body)).resolves.toEqual({
      id: ID,
    });
    expect(service.updateClientAnswers).toHaveBeenCalledWith(user, ID, body);
  });
});
