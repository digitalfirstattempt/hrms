import { StreamableFile } from '@nestjs/common';
import { Readable } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import {
  AUDIENCE_KEY,
  VENDOR_SEAT_ALLOWED_KEY,
} from '../auth/audience.decorator.js';
import type { VendorSession } from '../auth/vendor-session.js';
import { AcceptVendorAgreementDto } from '../vendors/dto/vendor-agreement-terms.dto.js';
import { PortalUpdateIdentityDto } from '../vendors/dto/vendor-identity.dto.js';
import {
  build,
  describeRoutes,
  type RouteSpec,
} from '../vendors/route-table.helper-spec.js';
import { ListPortalNotificationsQuery } from './dto/list-portal-notifications.query.js';
import { ListVendorSeatsQuery } from './dto/list-vendor-seats.query.js';
import { ListVendorSlaQuery } from './dto/vendor-sla.dto.js';
import {
  CreateVendorSeatDto,
  ResetVendorSeatPasswordDto,
  SetVendorSeatCapDto,
} from './dto/vendor-seat.dto.js';
import { VendorPortalIdentityController } from './vendor-portal-identity.controller.js';
import { VendorPortalNotificationsController } from './vendor-portal-notifications.controller.js';
import { VendorPortalProfileController } from './vendor-portal-profile.controller.js';
import { VendorPortalSeatsController } from './vendor-portal-seats.controller.js';
import { VendorPortalSlaController } from './vendor-portal-sla.controller.js';
import { VendorPortalVerificationController } from './vendor-portal-verification.controller.js';

const VENDOR = { id: 'vendor-1', isMain: true } as unknown as VendorSession;
const ID = '00000000-0000-4000-8000-0000000000c1';

describe('vendor portal controllers: session audience', () => {
  const closedToSeats = [
    VendorPortalIdentityController,
    VendorPortalNotificationsController,
    VendorPortalProfileController,
    VendorPortalSeatsController,
    VendorPortalVerificationController,
  ];

  it('every one uses the vendor session guard, so a staff session is refused', () => {
    for (const controller of [...closedToSeats, VendorPortalSlaController]) {
      expect(Reflect.getMetadata(AUDIENCE_KEY, controller), controller.name).toBe(
        'vendor',
      );
    }
  });

  it('none carries staff roles or a permission (vendors have no role)', () => {
    for (const controller of [...closedToSeats, VendorPortalSlaController]) {
      expect(Reflect.getMetadata('roles', controller), controller.name).toBeUndefined();
      expect(Reflect.getMetadata('permission', controller), controller.name).toBeUndefined();
    }
  });

  it('seats, identity, profile, notifications and verification are main login only: no seat mark at class or route', () => {
    for (const controller of closedToSeats) {
      expect(
        Reflect.getMetadata(VENDOR_SEAT_ALLOWED_KEY, controller),
        controller.name,
      ).toBeUndefined();
      for (const name of Object.getOwnPropertyNames(controller.prototype)) {
        if (name === 'constructor') continue;
        expect(
          Reflect.getMetadata(
            VENDOR_SEAT_ALLOWED_KEY,
            (controller.prototype as unknown as Record<string, object>)[name],
          ),
          `${controller.name}.${name}`,
        ).toBeUndefined();
      }
    }
  });

  it('only the SLA list is open to a recruiter seat', () => {
    expect(
      Reflect.getMetadata(VENDOR_SEAT_ALLOWED_KEY, VendorPortalSlaController),
    ).toBe(true);
  });
});

const V = 'vendor-portal';
const sameId = { uuid: 'id' } as const;

describeRoutes(VendorPortalIdentityController, ['identity'], [
  {
    handler: 'read',
    method: 'GET',
    path: `${V}/identity`,
    args: ['caller'],
    call: ['identity', 'selfRead'],
  },
  {
    handler: 'update',
    method: 'PUT',
    path: `${V}/identity`,
    args: ['caller', { body: PortalUpdateIdentityDto }],
    call: ['identity', 'selfUpdate'],
    // Only the identity fields that were sent reach the service.
    callArgs: ([vendor]) => [vendor, {}],
  },
]);

describeRoutes(VendorPortalNotificationsController, ['notices'], [
  {
    handler: 'list',
    method: 'GET',
    path: `${V}/notifications`,
    args: ['caller', { query: ListPortalNotificationsQuery }],
    call: ['notices', 'list'],
  },
  {
    handler: 'read',
    method: 'POST',
    path: `${V}/notifications/:id/read`,
    code: 204,
    args: ['caller', sameId],
    call: ['notices', 'markRead'],
    own: true,
  },
]);

describeRoutes(VendorPortalProfileController, ['portal', 'terms'], [
  {
    handler: 'read',
    method: 'GET',
    path: `${V}/profile`,
    args: ['caller'],
    call: ['portal', 'profile'],
  },
  {
    handler: 'agreement',
    method: 'GET',
    path: `${V}/agreement`,
    args: ['caller'],
    call: ['portal', 'agreement'],
  },
  {
    handler: 'agreementPdf',
    method: 'GET',
    path: `${V}/agreement/pdf`,
    args: [],
    call: ['terms', 'currentPdf'],
    own: true,
  },
  {
    handler: 'accept',
    method: 'POST',
    path: `${V}/agreement`,
    args: ['caller', { body: AcceptVendorAgreementDto }],
    call: ['terms', 'acceptAsVendor'],
    own: true,
  },
]);

const seats = (
  handler: string,
  method: RouteSpec['method'],
  path: string,
  args: RouteSpec['args'],
  fn: string,
  code?: number,
): RouteSpec => ({
  handler,
  method,
  path: `${V}/seats${path}`,
  code,
  args,
  call: ['seats', fn],
});
describeRoutes(VendorPortalSeatsController, ['seats'], [
  seats('list', 'GET', '', ['caller', { query: ListVendorSeatsQuery }], 'list'),
  seats('create', 'POST', '', ['caller', { body: CreateVendorSeatDto }], 'create'),
  seats(
    'resetPassword',
    'POST',
    '/:id/password',
    ['caller', sameId, { body: ResetVendorSeatPasswordDto }],
    'resetPassword',
    200,
  ),
  seats(
    'setCap',
    'POST',
    '/:id/cap',
    ['caller', sameId, { body: SetVendorSeatCapDto }],
    'setCap',
    200,
  ),
  seats('disable', 'POST', '/:id/disable', ['caller', sameId], 'disable', 200),
  seats('enable', 'POST', '/:id/enable', ['caller', sameId], 'enable', 200),
]);

describeRoutes(VendorPortalSlaController, ['sla'], [
  {
    handler: 'list',
    method: 'GET',
    path: `${V}/sla`,
    args: ['caller', { query: ListVendorSlaQuery }],
    call: ['sla', 'list'],
  },
]);

describeRoutes(VendorPortalVerificationController, ['portal'], [
  {
    handler: 'read',
    method: 'GET',
    path: `${V}/verification`,
    args: ['caller'],
    call: ['portal', 'verification'],
  },
  {
    handler: 'submit',
    method: 'POST',
    path: `${V}/verification/submit`,
    args: ['caller'],
    call: ['portal', 'submitForApproval'],
  },
]);

describe('vendor portal handlers checked on their own', () => {
  it('marks a notification read for the signed-in vendor and returns nothing', async () => {
    const notices = { markRead: vi.fn().mockResolvedValue({ id: ID }) };
    const controller = build(
      VendorPortalNotificationsController,
      ['notices'],
      { notices },
    );
    await expect(controller.read(VENDOR, ID)).resolves.toBeUndefined();
    expect(notices.markRead).toHaveBeenCalledWith(VENDOR, ID);
  });

  it('sends the agreement PDF in force as a stream', async () => {
    const terms = {
      currentPdf: vi.fn().mockResolvedValue({
        stream: Readable.from([Buffer.from('pdf')]),
        fileName: 'terms.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 3,
      }),
    };
    const controller = build(VendorPortalProfileController, ['portal', 'terms'], {
      terms,
    });
    const out = await controller.agreementPdf();
    expect(out).toBeInstanceOf(StreamableFile);
    expect(out.getHeaders()).toMatchObject({ type: 'application/pdf', length: 3 });
  });

  it('accepting records the version for the vendor, then returns the fresh agreement state', async () => {
    const calls: string[] = [];
    const terms = {
      acceptAsVendor: vi.fn().mockImplementation(() => {
        calls.push('accept');
        return Promise.resolve();
      }),
    };
    const portal = {
      agreement: vi.fn().mockImplementation(() => {
        calls.push('agreement');
        return Promise.resolve({ accepted: true });
      }),
    };
    const controller = build(VendorPortalProfileController, ['portal', 'terms'], {
      portal,
      terms,
    });
    const dto = Object.assign(new AcceptVendorAgreementDto(), { version: 3 });
    await expect(controller.accept(VENDOR, dto)).resolves.toEqual({
      accepted: true,
    });
    expect(terms.acceptAsVendor).toHaveBeenCalledWith(VENDOR, 3);
    expect(portal.agreement).toHaveBeenCalledWith(VENDOR);
    expect(calls).toEqual(['accept', 'agreement']);
  });

  it('a refused acceptance does not read the agreement back', async () => {
    const terms = { acceptAsVendor: vi.fn().mockRejectedValue(new Error('no')) };
    const portal = { agreement: vi.fn() };
    const controller = build(VendorPortalProfileController, ['portal', 'terms'], {
      portal,
      terms,
    });
    await expect(
      controller.accept(VENDOR, new AcceptVendorAgreementDto()),
    ).rejects.toThrow('no');
    expect(portal.agreement).not.toHaveBeenCalled();
  });

  it('passes only the identity fields that were sent', async () => {
    const identity = { selfUpdate: vi.fn().mockResolvedValue('ok') };
    const controller = build(VendorPortalIdentityController, ['identity'], {
      identity,
    });
    const dto = Object.assign(new PortalUpdateIdentityDto(), {
      pan: 'ABCDE1234F',
      extra: 'dropped',
    });
    await controller.update(VENDOR, dto);
    const sent = identity.selfUpdate.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(sent.pan).toBe('ABCDE1234F');
    expect(sent).not.toHaveProperty('extra');
  });
});
