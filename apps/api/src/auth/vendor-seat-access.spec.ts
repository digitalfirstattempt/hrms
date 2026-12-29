import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { VendorPortalBroadcastsController } from '../vendor-broadcasts/vendor-portal-broadcasts.controller.js';
import { VendorPortalJobOpenNoticesController } from '../vendor-broadcasts/vendor-portal-job-open-notices.controller.js';
import { VendorPortalDocumentRequestsController } from '../vendor-document-requests/vendor-portal-document-requests.controller.js';
import { VendorPortalFilesController } from '../vendor-files/vendor-portal-files.controller.js';
import { VendorPortalPayoutsController } from '../vendor-payouts/vendor-portal-payouts.controller.js';
import { VendorPortalRequirementsController } from '../vendor-portal/vendor-portal-requirements.controller.js';
import { VendorPortalNotificationsController } from '../vendor-portal/vendor-portal-notifications.controller.js';
import { VendorPortalIdentityController } from '../vendor-portal/vendor-portal-identity.controller.js';
import { VendorPortalProfileController } from '../vendor-portal/vendor-portal-profile.controller.js';
import { VendorPortalSlaController } from '../vendor-portal/vendor-portal-sla.controller.js';
import { VendorPortalTrendsController } from '../vendor-portal/vendor-portal-trends.controller.js';
import { VendorPortalSeatsController } from '../vendor-portal/vendor-portal-seats.controller.js';
import { VendorPortalVerificationController } from '../vendor-portal/vendor-portal-verification.controller.js';
import { VendorPortalController } from '../vendor-portal/vendor-portal.controller.js';
import { VendorPortalTicketsController } from '../vendor-tickets/vendor-portal-tickets.controller.js';
import { AUDIENCE_KEY, VENDOR_SEAT_ALLOWED_KEY } from './audience.decorator.js';
import { VendorAuthController } from './vendor-auth.controller.js';

type Ctor = abstract new (...args: never[]) => object;

// T-886 (D-370): a recruiter seat gets 403 on every `@VendorPortal()` route that is not
// `@VendorSeatAllowed()`. This list is the allowlist: adding a route to it is a decision, and a
// new portal controller or route that nobody lists is closed to seats.
const CONTROLLERS: Ctor[] = [
  VendorAuthController,
  VendorPortalController,
  VendorPortalRequirementsController,
  VendorPortalProfileController,
  VendorPortalIdentityController,
  VendorPortalSlaController,
  VendorPortalTrendsController,
  VendorPortalSeatsController,
  VendorPortalVerificationController,
  VendorPortalTicketsController,
  VendorPortalDocumentRequestsController,
  VendorPortalBroadcastsController,
  VendorPortalJobOpenNoticesController,
  VendorPortalNotificationsController,
  VendorPortalPayoutsController,
  // T-2461 (D-22461): the vendor's own files are for the main login only.
  VendorPortalFilesController,
];

const SEAT_ALLOWED = [
  'VendorAuthController.changePassword',
  'VendorAuthController.login',
  'VendorAuthController.logout',
  'VendorAuthController.me',
  // T-2511 (D-22511): a seat submits candidates, so it reads the questions of that form (label, type, choices; no answers).
  'VendorPortalController.form',
  'VendorPortalController.limits',
  // T-2471 (D-22471): a seat sees its own candidates' Lineups (no payout) and writes its remark by reference.
  'VendorPortalController.lineups',
  'VendorPortalController.list',
  'VendorPortalController.scheduleInterview',
  'VendorPortalController.setReferenceRemark',
  'VendorPortalController.statusHistory',
  'VendorPortalController.submit',
  'VendorPortalController.submitToRequirement',
  'VendorPortalController.uploadResume',
  'VendorPortalRequirementsController.findOne',
  'VendorPortalRequirementsController.jd',
  'VendorPortalRequirementsController.jdFile',
  'VendorPortalRequirementsController.jdZip',
  'VendorPortalRequirementsController.list',
  'VendorPortalSlaController.list',
  // T-2375d (D-22427): the dashboard's charts; a seat counts only the candidates it added.
  'VendorPortalTrendsController.get',
].sort();

function routes(controller: Ctor): { name: string; seat: boolean }[] {
  const proto = controller.prototype as Record<string, unknown>;
  return Object.getOwnPropertyNames(proto)
    .filter(
      (key) =>
        key !== 'constructor' &&
        typeof proto[key] === 'function' &&
        Reflect.getMetadata('path', proto[key] as object) !== undefined,
    )
    .map((key) => {
      const handler = proto[key] as object;
      return {
        name: `${controller.name}.${key}`,
        seat:
          (Reflect.getMetadata(VENDOR_SEAT_ALLOWED_KEY, handler) ??
            Reflect.getMetadata(VENDOR_SEAT_ALLOWED_KEY, controller)) === true,
      };
    });
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return path.endsWith('.controller.ts') ? [path] : [];
  });
}

describe('vendor seat access (D-370)', () => {
  it('lists every @VendorPortal() controller in this spec', () => {
    const files = sourceFiles(join(__dirname, '..')).filter((path) =>
      readFileSync(path, 'utf8').includes('\n@VendorPortal()\n'),
    );
    expect(files.length).toBe(CONTROLLERS.length);
    // It reads every controller file, which can pass 5 s on a busy machine.
  }, 60_000);

  it('marks every portal controller as a vendor audience', () => {
    for (const controller of CONTROLLERS) {
      expect(
        Reflect.getMetadata(AUDIENCE_KEY, controller),
        controller.name,
      ).toBe('vendor');
    }
  });

  it('lets a seat reach exactly the allowlist, and nothing else', () => {
    const all = CONTROLLERS.flatMap(routes);
    expect(all.length).toBeGreaterThan(SEAT_ALLOWED.length);
    expect(
      all
        .filter((r) => r.seat)
        .map((r) => r.name)
        .sort(),
    ).toEqual(SEAT_ALLOWED);
  });
});
