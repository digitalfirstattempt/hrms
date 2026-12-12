import { StreamableFile } from '@nestjs/common';
import { Readable } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { AgreementUploadInterceptor } from './agreement-upload.interceptor.js';
import { AssignVendorRequirementDto } from './dto/assign-vendor-requirement.dto.js';
import { CreateVendorDto } from './dto/create-vendor.dto.js';
import { ListVendorsQuery } from './dto/list-vendors.query.js';
import { UpdateVendorDto } from './dto/update-vendor.dto.js';
import {
  CreateVendorAgreementDto,
  VoidVendorAgreementDto,
} from './dto/vendor-agreement.dto.js';
import {
  SetVendorDocumentScheduleDto,
  VendorDocumentNoteDto,
} from './dto/vendor-document.dto.js';
import {
  RevealVendorIdentityDto,
  UpdateVendorIdentityDto,
} from './dto/vendor-identity.dto.js';
import {
  CreateVendorLoginDto,
  ResetVendorLoginDto,
} from './dto/vendor-login.dto.js';
import { VendorPerformanceQuery } from './dto/vendor-performance.query.js';
import { VendorStatusChangeDto } from './dto/vendor-status-change.dto.js';
import {
  ApproveVendorDto,
  DecideVendorStepDto,
  VendorVerificationReasonDto,
} from './dto/vendor-verification.dto.js';
import {
  build,
  describeRoutes,
  type RouteSpec,
} from './route-table.helper-spec.js';
import { VendorsController } from './vendors.controller.js';

const DEPS = [
  'vendors',
  'performance',
  'agreements',
  'agreementFiles',
  'documents',
  'sharedRequirements',
  'identity',
  'verification',
  'commercial',
  'agreementTerms',
];

const TABLE: RouteSpec[] = [
  { handler: 'list', method: 'GET', path: 'vendors', permission: { module: 'vendors', action: 'view' }, args: ['caller', { query: ListVendorsQuery }], call: ['vendors', 'list'] },
  { handler: 'performanceList', method: 'GET', path: 'vendors/performance', permission: { module: 'vendors', action: 'view' }, args: ['caller', { query: VendorPerformanceQuery }], call: ['performance', 'list'] },
  { handler: 'findOne', method: 'GET', path: 'vendors/:id', permission: { module: 'vendors', action: 'view' }, args: ['caller', { uuid: 'id' }], call: ['vendors', 'findOne'] },
  { handler: 'caps', method: 'GET', path: 'vendors/:id/caps', permission: { module: 'vendors', action: 'view' }, args: ['caller', { uuid: 'id' }], call: ['vendors', 'caps'] },
  { handler: 'create', method: 'POST', path: 'vendors', permission: { module: 'vendors', action: 'create' }, args: ['caller', { body: CreateVendorDto }], call: ['vendors', 'create'] },
  { handler: 'update', method: 'PATCH', path: 'vendors/:id', permission: { module: 'vendors', action: 'edit' }, args: ['caller', { uuid: 'id' }, { body: UpdateVendorDto }], call: ['vendors', 'update'] },
  { handler: 'archive', method: 'POST', path: 'vendors/:id/archive', permission: { module: 'vendors', action: 'delete' }, code: 200, args: ['caller', { uuid: 'id' }], call: ['vendors', 'archive'] },
  { handler: 'suspend', method: 'POST', path: 'vendors/:id/suspend', permission: { module: 'vendors', action: 'edit' }, code: 200, args: ['caller', { uuid: 'id' }, { body: VendorStatusChangeDto }], call: ['vendors', 'suspend'] },
  { handler: 'reinstate', method: 'POST', path: 'vendors/:id/reinstate', permission: { module: 'vendors', action: 'edit' }, code: 200, args: ['caller', { uuid: 'id' }, { body: VendorStatusChangeDto }], call: ['vendors', 'reinstate'] },
  { handler: 'statusChanges', method: 'GET', path: 'vendors/:id/status-changes', permission: { module: 'vendors', action: 'view' }, args: ['caller', { uuid: 'id' }, { query: PaginationQuery }], call: ['vendors', 'statusChanges'] },
  { handler: 'listDocuments', method: 'GET', path: 'vendors/:id/documents', permission: { module: 'vendors', action: 'view' }, args: ['caller', { uuid: 'id' }], call: ['documents', 'list'] },
  { handler: 'documentEvents', method: 'GET', path: 'vendors/:id/documents/events', permission: { module: 'vendors', action: 'view' }, args: ['caller', { uuid: 'id' }, { query: PaginationQuery }], call: ['documents', 'events'] },
  { handler: 'verifyDocument', method: 'POST', path: 'vendors/:id/documents/:kind/verify', permission: { module: 'vendors', action: 'edit' }, code: 200, args: ['caller', { uuid: 'id' }, { enum: 'kind' }, { body: VendorDocumentNoteDto }], call: ['documents', 'verify'] },
  { handler: 'reportDocumentChange', method: 'POST', path: 'vendors/:id/documents/:kind/change', permission: { module: 'vendors', action: 'edit' }, code: 200, args: ['caller', { uuid: 'id' }, { enum: 'kind' }, { body: VendorDocumentNoteDto }], call: ['documents', 'reportChange'] },
  { handler: 'setDocumentSchedule', method: 'PUT', path: 'vendors/:id/documents/:kind/schedule', permission: { module: 'vendors', action: 'edit' }, args: ['caller', { uuid: 'id' }, { enum: 'kind' }, { body: SetVendorDocumentScheduleDto }], call: ['documents', 'setSchedule'] },
  { handler: 'uploadAgreement', method: 'PUT', path: 'vendors/:id/agreement', permission: { module: 'vendors', action: 'edit' }, args: ['caller', { uuid: 'id' }, 'file'], call: ['agreements', 'upload'] },
  { handler: 'downloadAgreement', method: 'GET', path: 'vendors/:id/agreement', permission: { module: 'vendors', action: 'view' }, args: ['caller', { uuid: 'id' }], call: ['agreements', 'download'], own: true },
  { handler: 'listRequirements', method: 'GET', path: 'vendors/:id/requirements', permission: { module: 'vendors', action: 'assign' }, args: ['caller', { uuid: 'id' }, { query: PaginationQuery }], call: ['sharedRequirements', 'list'] },
  { handler: 'assignRequirement', method: 'POST', path: 'vendors/:id/requirements', permission: { module: 'vendors', action: 'assign' }, args: ['caller', { uuid: 'id' }, { body: AssignVendorRequirementDto, sample: { requirementId: 'req-1' } }], call: ['sharedRequirements', 'assign'], callArgs: ([u, id]) => [u, id, 'req-1'] },
  { handler: 'unassignRequirement', method: 'DELETE', path: 'vendors/:id/requirements/:requirementId', permission: { module: 'vendors', action: 'assign' }, args: ['caller', { uuid: 'id' }, { uuid: 'requirementId' }], call: ['sharedRequirements', 'unassign'] },
  { handler: 'createLogin', method: 'POST', path: 'vendors/:id/login', permission: { module: 'vendors', action: 'edit' }, args: ['caller', { uuid: 'id' }, { body: CreateVendorLoginDto }], call: ['vendors', 'createLogin'] },
  { handler: 'resetLogin', method: 'POST', path: 'vendors/:id/login/reset', permission: { module: 'vendors', action: 'edit' }, code: 200, args: ['caller', { uuid: 'id' }, { body: ResetVendorLoginDto }], call: ['vendors', 'resetLogin'] },
  { handler: 'readIdentity', method: 'GET', path: 'vendors/:id/identity', permission: { module: 'vendors', action: 'view' }, args: ['caller', { uuid: 'id' }], call: ['identity', 'read'] },
  { handler: 'updateIdentity', method: 'PATCH', path: 'vendors/:id/identity', permission: { module: 'vendors', action: 'edit' }, args: ['caller', { uuid: 'id' }, { body: UpdateVendorIdentityDto }], call: ['identity', 'update'] },
  { handler: 'revealIdentity', method: 'POST', path: 'vendors/:id/identity/reveal', permission: { module: 'vendors', action: 'export', also: [{ module: 'vendors', action: 'view' }] }, code: 200, args: ['caller', { uuid: 'id' }, { body: RevealVendorIdentityDto, sample: { field: 'pan' } }], call: ['identity', 'reveal'], callArgs: ([u, id]) => [u, id, 'pan'] },
  { handler: 'agreementVersions', method: 'GET', path: 'vendors/:id/agreements', permission: { module: 'vendors', action: 'view' }, args: ['caller', { uuid: 'id' }, { query: PaginationQuery }], call: ['commercial', 'list'] },
  { handler: 'addAgreement', method: 'POST', path: 'vendors/:id/agreements', permission: { module: 'vendors', action: 'edit' }, args: ['caller', { uuid: 'id' }, { body: CreateVendorAgreementDto }], call: ['commercial', 'create'] },
  { handler: 'uploadAgreementFile', method: 'PUT', path: 'vendors/:id/agreements/:agreementId/file', permission: { module: 'vendors', action: 'edit' }, args: ['caller', { uuid: 'id' }, { uuid: 'agreementId' }, 'file'], call: ['agreementFiles', 'upload'], callArgs: ([u, id, aid, f]) => [u, id, aid, f] },
  { handler: 'downloadAgreementFile', method: 'GET', path: 'vendors/:id/agreements/:agreementId/file', permission: { module: 'vendors', action: 'view' }, args: ['caller', { uuid: 'id' }, { uuid: 'agreementId' }], call: ['agreementFiles', 'download'], own: true },
  { handler: 'voidAgreement', method: 'POST', path: 'vendors/:id/agreements/:agreementId/void', permission: { module: 'vendors', action: 'edit' }, code: 200, args: ['caller', { uuid: 'id' }, { uuid: 'agreementId' }, { body: VoidVendorAgreementDto }], call: ['commercial', 'void'] },
  { handler: 'agreementStatus', method: 'GET', path: 'vendors/:id/agreement-status', permission: { module: 'vendors', action: 'view' }, args: ['caller', { uuid: 'id' }], call: ['agreementTerms', 'status'] },
  { handler: 'readVerification', method: 'GET', path: 'vendors/:id/verification', permission: { module: 'vendors', action: 'view' }, args: ['caller', { uuid: 'id' }], call: ['verification', 'read'] },
  { handler: 'verificationEvents', method: 'GET', path: 'vendors/:id/verification/events', permission: { module: 'vendors', action: 'view' }, args: ['caller', { uuid: 'id' }, { query: PaginationQuery }], call: ['verification', 'events'] },
  { handler: 'decideStep', method: 'POST', path: 'vendors/:id/verification/steps', permission: { module: 'vendors', action: 'edit' }, code: 200, args: ['caller', { uuid: 'id' }, { body: DecideVendorStepDto }], call: ['verification', 'decide'] },
  { handler: 'approveVendor', method: 'POST', path: 'vendors/:id/verification/approve', permission: { module: 'vendors', action: 'approve' }, code: 200, args: ['caller', { uuid: 'id' }, { body: ApproveVendorDto, sample: { note: 'ok' } }], call: ['verification', 'approve'], callArgs: ([u, id]) => [u, id, 'ok'] },
  { handler: 'rejectVendor', method: 'POST', path: 'vendors/:id/verification/reject', permission: { module: 'vendors', action: 'approve' }, code: 200, args: ['caller', { uuid: 'id' }, { body: VendorVerificationReasonDto }], call: ['verification', 'reject'] },
  { handler: 'reopenVendor', method: 'POST', path: 'vendors/:id/verification/reopen', permission: { module: 'vendors', action: 'edit' }, code: 200, args: ['caller', { uuid: 'id' }, { body: VendorVerificationReasonDto }], call: ['verification', 'reopen'] },
];

describeRoutes(VendorsController, DEPS, TABLE);

const USER = { id: 'caller' } as unknown as SessionUser;
const ID = '00000000-0000-4000-8000-0000000000a1';
const AGREEMENT_ID = '00000000-0000-4000-8000-0000000000a2';

function stored(fileName: string) {
  return {
    stream: Readable.from([Buffer.from('pdf')]),
    fileName,
    mimeType: 'application/pdf',
    sizeBytes: 3,
  };
}

describe('VendorsController wiring beyond the table', () => {
  it('never mixes @Roles with a permission on any route', () => {
    for (const row of TABLE) {
      expect(row.permission, row.handler).toBeDefined();
      expect(row.roles, row.handler).toBeUndefined();
    }
  });

  it('the agreement uploads run through the agreement upload interceptor', () => {
    for (const name of ['uploadAgreement', 'uploadAgreementFile'] as const) {
      const interceptors = Reflect.getMetadata(
        '__interceptors__',
        VendorsController.prototype[name],
      ) as unknown[];
      expect(interceptors, name).toContain(AgreementUploadInterceptor);
    }
  });

  it('the identity routes are never cached', () => {
    for (const name of [
      'readIdentity',
      'updateIdentity',
      'revealIdentity',
    ] as const) {
      const headers = Reflect.getMetadata(
        '__headers__',
        VendorsController.prototype[name],
      ) as { name: string; value: string }[];
      expect(headers, name).toContainEqual({
        name: 'Cache-Control',
        value: 'no-store',
      });
    }
  });

  it('approve passes a missing note as null', async () => {
    const verification = { approve: vi.fn().mockResolvedValue('v') };
    const controller = build(VendorsController, DEPS, { verification });
    await expect(
      controller.approveVendor(USER, ID, new ApproveVendorDto()),
    ).resolves.toBe('v');
    expect(verification.approve).toHaveBeenCalledWith(USER, ID, null);
  });

  it('downloads the signed agreement as a stream of the stored file', async () => {
    const file = stored('agreement.pdf');
    const agreements = { download: vi.fn().mockResolvedValue(file) };
    const controller = build(VendorsController, DEPS, { agreements });
    const out = await controller.downloadAgreement(USER, ID);
    expect(agreements.download).toHaveBeenCalledWith(USER, ID);
    expect(out).toBeInstanceOf(StreamableFile);
    expect(out.getHeaders()).toMatchObject({
      type: 'application/pdf',
      length: 3,
    });
  });

  it('downloads one version file for the vendor and the version asked', async () => {
    const agreementFiles = {
      download: vi.fn().mockResolvedValue(stored('v1.pdf')),
    };
    const controller = build(VendorsController, DEPS, { agreementFiles });
    const out = await controller.downloadAgreementFile(
      USER,
      ID,
      AGREEMENT_ID,
    );
    expect(agreementFiles.download).toHaveBeenCalledWith(
      USER,
      ID,
      AGREEMENT_ID,
    );
    expect(out).toBeInstanceOf(StreamableFile);
  });

  it('a download that the service refuses is not swallowed', async () => {
    const agreements = { download: vi.fn().mockRejectedValue(new Error('no')) };
    const controller = build(VendorsController, DEPS, { agreements });
    await expect(controller.downloadAgreement(USER, ID)).rejects.toThrow('no');
  });
});
