import { StreamableFile } from '@nestjs/common';
import { Readable } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import { MANAGEMENT_ROLES } from '@fa/shared';
import { PaginationQuery } from '../common/pagination.query.js';
import { ListVendorSeatsQuery } from '../vendor-portal/dto/list-vendor-seats.query.js';
import { ResetVendorSeatPasswordDto } from '../vendor-portal/dto/vendor-seat.dto.js';
import { AgreementTermsUploadInterceptor } from './agreement-terms-upload.interceptor.js';
import { ListVendorSeatEventsQuery } from './dto/list-vendor-seat-events.query.js';
import { PublishVendorAgreementTermsDto } from './dto/vendor-agreement-terms.dto.js';
import { SubmitVendorDraftDto } from './dto/vendor-agreement-terms.dto.js';
import { CreateVendorCoverDto } from './dto/vendor-cover.dto.js';
import {
  ListVendorDraftsQuery,
  ResumeVendorDraftDto,
  SaveVendorDraftDto,
} from './dto/vendor-draft.dto.js';
import { SetVendorRecruiterDto } from './dto/vendor-recruiter.dto.js';
import {
  build,
  describeRoutes,
  type RouteSpec,
} from './route-table.helper-spec.js';
import { VendorAgreementTermsController } from './vendor-agreement-terms.controller.js';
import { VendorCoversController } from './vendor-covers.controller.js';
import { VendorDraftsController } from './vendor-drafts.controller.js';
import { VendorRecruitersController } from './vendor-recruiters.controller.js';
import { VendorSeatsController } from './vendor-seats.controller.js';

const OWNER_MANAGER = ['BOSS', 'MANAGER'];
const OWNER = ['BOSS'];

describe('management roles stay Owner and Manager', () => {
  it('MANAGEMENT_ROLES is BOSS and MANAGER', () => {
    expect([...MANAGEMENT_ROLES]).toEqual(OWNER_MANAGER);
  });
});

const seat = (
  handler: string,
  method: RouteSpec['method'],
  path: string,
  args: RouteSpec['args'],
  fn: string,
  code?: number,
): RouteSpec => ({
  handler,
  method,
  path: `vendors/:vendorId/seats${path}`,
  roles: OWNER_MANAGER,
  code,
  args,
  call: ['seats', fn],
});
const VID = { uuid: 'vendorId' } as const;
const SID = { uuid: 'seatId' } as const;

describeRoutes(VendorSeatsController, ['seats'], [
  seat('list', 'GET', '', ['caller', VID, { query: ListVendorSeatsQuery }], 'list'),
  seat(
    'events',
    'GET',
    '/events',
    ['caller', VID, { query: ListVendorSeatEventsQuery }],
    'events',
  ),
  seat(
    'resetPassword',
    'POST',
    '/:seatId/password',
    ['caller', VID, SID, { body: ResetVendorSeatPasswordDto }],
    'resetPassword',
    200,
  ),
  seat('disable', 'POST', '/:seatId/disable', ['caller', VID, SID], 'disable', 200),
  seat('enable', 'POST', '/:seatId/enable', ['caller', VID, SID], 'enable', 200),
]);

describe('VendorSeatsController order', () => {
  it('declares events before :seatId routes', () => {
    const names = Object.getOwnPropertyNames(VendorSeatsController.prototype);
    expect(names.indexOf('events')).toBeLessThan(names.indexOf('resetPassword'));
  });
});

const COVER = (path: string) => `vendors/:id/covers${path}`;
describeRoutes(VendorCoversController, ['covers'], [
  {
    handler: 'list',
    method: 'GET',
    path: COVER(''),
    roles: OWNER_MANAGER,
    args: ['caller', { uuid: 'id' }, { query: PaginationQuery }],
    call: ['covers', 'list'],
  },
  {
    handler: 'create',
    method: 'POST',
    path: COVER(''),
    roles: OWNER_MANAGER,
    args: ['caller', { uuid: 'id' }, { body: CreateVendorCoverDto }],
    call: ['covers', 'create'],
  },
  {
    handler: 'cancel',
    method: 'POST',
    path: COVER('/:coverId/cancel'),
    code: 200,
    roles: [...OWNER_MANAGER, 'RECRUITER'],
    args: ['caller', { uuid: 'id' }, { uuid: 'coverId' }],
    call: ['covers', 'cancel'],
  },
]);

const DRAFT = (path: string) => `vendors/drafts${path}`;
const draft = (
  handler: string,
  method: RouteSpec['method'],
  path: string,
  args: RouteSpec['args'],
  fn: string,
  code?: number,
  callArgs?: RouteSpec['callArgs'],
): RouteSpec => ({
  handler,
  method,
  path: DRAFT(path),
  roles: OWNER_MANAGER,
  code,
  args,
  call: ['drafts', fn],
  callArgs,
});
const DID = { uuid: 'id' } as const;
describeRoutes(VendorDraftsController, ['drafts'], [
  draft('create', 'POST', '', ['caller', { body: SaveVendorDraftDto }], 'create'),
  draft('list', 'GET', '', ['caller', { query: ListVendorDraftsQuery }], 'list'),
  draft(
    'resume',
    'POST',
    '/resume',
    ['caller', { body: ResumeVendorDraftDto, sample: { token: 'tok' } }],
    'resume',
    200,
    ([u]) => [u, 'tok'],
  ),
  draft('findOne', 'GET', '/:id', ['caller', DID], 'findOne'),
  draft('save', 'PUT', '/:id', ['caller', DID, { body: SaveVendorDraftDto }], 'save'),
  draft('issueLink', 'POST', '/:id/link', ['caller', DID], 'issueLink', 200),
  draft('revokeLink', 'POST', '/:id/link/revoke', ['caller', DID], 'revokeLink', 200),
  draft('discard', 'POST', '/:id/discard', ['caller', DID], 'discard', 200),
  draft(
    'submit',
    'POST',
    '/:id/submit',
    ['caller', DID, { body: SubmitVendorDraftDto }],
    'submit',
  ),
]);

describe('VendorDraftsController order', () => {
  it('declares resume before :id, so it is never read as an id', () => {
    const names = Object.getOwnPropertyNames(VendorDraftsController.prototype);
    expect(names.indexOf('resume')).toBeLessThan(names.indexOf('findOne'));
  });
});

describeRoutes(VendorRecruitersController, ['recruiters'], [
  {
    handler: 'counts',
    method: 'GET',
    path: 'vendor-recruiters/counts',
    roles: OWNER_MANAGER,
    args: ['caller', { query: PaginationQuery }],
    call: ['recruiters', 'counts'],
  },
  {
    handler: 'mine',
    method: 'GET',
    path: 'vendor-recruiters/mine',
    roles: ['RECRUITER'],
    args: ['caller', { query: PaginationQuery }],
    call: ['recruiters', 'mine'],
  },
  {
    handler: 'set',
    method: 'PUT',
    path: 'vendor-recruiters/:vendorId',
    roles: OWNER_MANAGER,
    args: ['caller', { uuid: 'vendorId' }, { body: SetVendorRecruiterDto }],
    call: ['recruiters', 'set'],
  },
]);

const TERMS = 'vendor-agreement-terms';
const PDF = {
  stream: Readable.from([Buffer.from('pdf')]),
  fileName: 'terms.pdf',
  mimeType: 'application/pdf',
  sizeBytes: 3,
};
describeRoutes(VendorAgreementTermsController, ['terms'], [
  {
    handler: 'current',
    method: 'GET',
    path: `${TERMS}/current`,
    roles: OWNER_MANAGER,
    args: [],
    call: ['terms', 'current'],
    callArgs: () => [],
  },
  {
    handler: 'versions',
    method: 'GET',
    path: `${TERMS}/versions`,
    roles: OWNER,
    args: ['caller', { query: PaginationQuery }],
    call: ['terms', 'versions'],
  },
  {
    handler: 'currentPdf',
    method: 'GET',
    path: `${TERMS}/current/pdf`,
    roles: OWNER_MANAGER,
    args: [],
    call: ['terms', 'currentPdf'],
    own: true,
  },
  {
    handler: 'publish',
    method: 'POST',
    path: TERMS,
    roles: OWNER,
    args: ['caller', { body: PublishVendorAgreementTermsDto }, 'file'],
    call: ['terms', 'publish'],
  },
]);

describe('VendorAgreementTermsController extras', () => {
  it('sends the PDF of the version in force as a stream', async () => {
    const terms = { currentPdf: vi.fn().mockResolvedValue(PDF) };
    const controller = build(VendorAgreementTermsController, ['terms'], {
      terms,
    });
    const out = await controller.currentPdf();
    expect(out).toBeInstanceOf(StreamableFile);
    expect(out.getHeaders()).toMatchObject({
      type: 'application/pdf',
      length: 3,
    });
  });

  it('publishing runs through the terms upload interceptor', () => {
    const interceptors = Reflect.getMetadata(
      '__interceptors__',
      VendorAgreementTermsController.prototype.publish,
    ) as unknown[];
    expect(interceptors).toContain(AgreementTermsUploadInterceptor);
  });
});
