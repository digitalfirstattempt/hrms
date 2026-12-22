import { ROLES, type Role } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { ROLES_KEY } from '../auth/roles.decorator.js';
import type { WebhookDeliveryService } from '../integrations/webhook-delivery.service.js';
import type { JoiningConfirmationService } from '../mail/joining-confirmation.service.js';
import type { SelectedConfirmationService } from '../mail/selected-confirmation.service.js';
import type { ClientTrackerOptionsService } from './client-tracker-options.service.js';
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
      {} as ClientTrackerOptionsService,
    );
    const query = {
      clientId: CLIENT,
      page: 1,
      pageSize: 20,
      sort: '-createdAt' as const,
    };
    await ctrl.clientTracker(user, query);
    expect(service.clientTracker).toHaveBeenCalledWith(user, query);
    const body = { clientFieldAnswers: {} };
    await expect(ctrl.updateClientAnswers(user, ID, body)).resolves.toEqual({
      id: ID,
    });
    expect(service.updateClientAnswers).toHaveBeenCalledWith(user, ID, body);
  });
});

describe('SubmissionsController client tracker pickers (T-2503)', () => {
  const PICKERS = [
    ['trackerClients', 'clients'],
    ['trackerRequirements', 'requirements'],
    ['trackerOwners', 'owners'],
  ] as const;

  it.each(PICKERS)(
    '%s has the tracker’s roles, its own path before GET :id, and delegates',
    async (name, part) => {
      expect(rolesOf(name)).toEqual(rolesOf('clientTracker'));
      expect(rolesOf(name)).not.toContain('ACCOUNTS');
      expect(Reflect.getMetadata('path', handler(name))).toBe(
        `client-tracker/${part}`,
      );
      const names = Object.getOwnPropertyNames(SubmissionsController.prototype);
      expect(names.indexOf(name)).toBeLessThan(names.indexOf('findOne'));
      const answer = { items: [], total: 0, page: 1, pageSize: 8 };
      const options = { [part]: vi.fn().mockResolvedValue(answer) };
      const ctrl = new SubmissionsController(
        {} as SubmissionsService,
        {} as WebhookDeliveryService,
        {} as JoiningConfirmationService,
        {} as SelectedConfirmationService,
        options as unknown as ClientTrackerOptionsService,
      );
      const query = { page: 1, pageSize: 8, q: 'deepa' };
      await expect(ctrl[name](user, query)).resolves.toBe(answer);
      expect(options[part]).toHaveBeenCalledExactlyOnceWith(user, query);
    },
  );
});

describe('SubmissionsController partner call status (T-2474)', () => {
  const ALLOWED: Role[] = ['BOSS', 'MANAGER', 'TL', 'RECRUITER'];

  it.each(['setCallStatus', 'callLog'])(
    '%s is open to the recruiting roles only (Accounts gets 403)',
    (name) => {
      expect(rolesOf(name)).toEqual(ALLOWED);
      expect(rolesOf(name)).not.toContain('ACCOUNTS');
    },
  );

  it('wires PUT :id/call-status and GET :id/call-log', () => {
    expect(Reflect.getMetadata('path', handler('setCallStatus'))).toBe(
      ':id/call-status',
    );
    // RequestMethod.PUT = 2, RequestMethod.GET = 0.
    expect(Reflect.getMetadata('method', handler('setCallStatus'))).toBe(2);
    expect(Reflect.getMetadata('path', handler('callLog'))).toBe(
      ':id/call-log',
    );
    expect(Reflect.getMetadata('method', handler('callLog'))).toBe(0);
  });

  it('passes the caller, the id, the body and the page to the service', async () => {
    const service = {
      setCallStatus: vi.fn().mockResolvedValue({ id: ID }),
      callLog: vi.fn().mockResolvedValue({ items: [] }),
    };
    const ctrl = new SubmissionsController(
      service as unknown as SubmissionsService,
      {} as WebhookDeliveryService,
      {} as JoiningConfirmationService,
      {} as SelectedConfirmationService,
      {} as ClientTrackerOptionsService,
    );
    await ctrl.setCallStatus(user, ID, { status: 'CONTACTED', note: 'ok' });
    expect(service.setCallStatus).toHaveBeenCalledWith(user, ID, {
      status: 'CONTACTED',
      note: 'ok',
    });
    await ctrl.callLog(user, ID, { page: 2, pageSize: 10 });
    expect(service.callLog).toHaveBeenCalledWith(user, ID, {
      page: 2,
      pageSize: 10,
    });
  });
});
