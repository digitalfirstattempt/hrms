import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  ParseEnumPipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiConsumes,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiProduces,
} from '@nestjs/swagger';
import {
  VENDOR_AGREEMENT_READ_ROLES,
  VENDOR_AGREEMENT_WRITE_ROLES,
  VENDOR_DOCUMENT_KINDS,
  type VendorDocumentKind,
} from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import type { UploadedResume } from '../candidates/resume-file.js';
import { storedFileDownload } from '../common/stored-file-download.js';
import { AGREEMENT_MIME_TYPES } from './agreement-file.js';
import { AgreementUploadInterceptor } from './agreement-upload.interceptor.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { AssignVendorRequirementDto } from './dto/assign-vendor-requirement.dto.js';
import { CreateVendorDto } from './dto/create-vendor.dto.js';
import { ListVendorsQuery } from './dto/list-vendors.query.js';
import { UpdateVendorDto } from './dto/update-vendor.dto.js';
import {
  CreateVendorLoginDto,
  ResetVendorLoginDto,
} from './dto/vendor-login.dto.js';
import {
  VendorRequirementPage,
  VendorRequirementResponse,
} from './dto/vendor-requirement.response.js';
import { VendorPerformanceQuery } from './dto/vendor-performance.query.js';
import { VendorPerformancePage } from './dto/vendor-performance.response.js';
import {
  VendorAgreementResponse,
  VendorPage,
  VendorResponse,
} from './dto/vendor.response.js';
import {
  SetVendorDocumentScheduleDto,
  VendorDocumentNoteDto,
} from './dto/vendor-document.dto.js';
import {
  VendorDocumentEventPage,
  VendorDocumentResponse,
} from './dto/vendor-document.response.js';
import { VendorStatusChangeDto } from './dto/vendor-status-change.dto.js';
import { VendorStatusChangePage } from './dto/vendor-status-change.response.js';
import { VendorAgreementFileService } from './vendor-agreement-file.service.js';
import { VendorAgreementService } from './vendor-agreement.service.js';
import { VendorDocumentsService } from './vendor-documents.service.js';
import { VendorRequirementsService } from './vendor-requirements.service.js';
import { VendorPerformanceService } from './vendor-performance.service.js';
import { VendorCapsResponse } from './dto/vendor-caps.response.js';
import { VendorsService } from './vendors.service.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import {
  RevealVendorIdentityDto,
  UpdateVendorIdentityDto,
} from './dto/vendor-identity.dto.js';
import {
  ApproveVendorDto,
  DecideVendorStepDto,
  VendorVerificationReasonDto,
} from './dto/vendor-verification.dto.js';
import {
  AcceptVendorAgreementDto,
  VendorAgreementStatusResponse,
} from './dto/vendor-agreement-terms.dto.js';
import {
  RevealedVendorIdentityResponse,
  VendorIdentityResponse,
  VendorVerificationEventPage,
  VendorVerificationResponse,
} from './dto/vendor-verification.response.js';
import { VendorIdentityService } from './vendor-identity.service.js';
import { VendorCommercialService } from './vendor-commercial.service.js';
import {
  CreateVendorAgreementDto,
  VoidVendorAgreementDto,
} from './dto/vendor-agreement.dto.js';
import {
  VendorAgreementFileResponse,
  VendorAgreementVersionPage,
  VendorAgreementVersionResponse,
} from './dto/vendor-agreement-version.response.js';
import { VendorAgreementTermsService } from './vendor-agreement-terms.service.js';
import { VendorVerificationService } from './vendor-verification.service.js';

/**
 * Vendors, the partner agencies (T-307, D-040), for staff. Roles match the Vendors `NavItem`:
 * Owner, Manager and Accounts read; Accounts is read-only, so writes (and the portal login,
 * T-701) are Owner and Manager. Rows follow `vendorScope` (a Manager's own vendors); out of
 * scope = 404. The vendor's own portal is `src/vendor-portal/`, a separate principal.
 */
@Controller('vendors')
export class VendorsController {
  constructor(
    private readonly vendors: VendorsService,
    private readonly performance: VendorPerformanceService,
    private readonly agreements: VendorAgreementService,
    private readonly agreementFiles: VendorAgreementFileService,
    private readonly documents: VendorDocumentsService,
    private readonly sharedRequirements: VendorRequirementsService,
    private readonly identity: VendorIdentityService,
    private readonly verification: VendorVerificationService,
    private readonly commercial: VendorCommercialService,
    private readonly agreementTerms: VendorAgreementTermsService,
  ) {}

  @Get()
  @RequirePermission('vendors', 'view')
  @ApiOkResponse({ type: VendorPage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListVendorsQuery,
  ): Promise<VendorPage> {
    return this.vendors.list(user, query);
  }

  /**
   * Each vendor's track record (T-703, D-049): candidates supplied, shortlisted and placed, the
   * success rate and the average time to submit. Same filters and scope as the list, plus a sort by
   * a number, a supply window and a totals row (T-707); declared before `:id` so `performance` is
   * not read as an id.
   */
  @Get('performance')
  @RequirePermission('vendors', 'view')
  @ApiOkResponse({ type: VendorPerformancePage })
  @ApiBadRequestResponse({
    description: 'A sort, date or filter is not valid.',
  })
  performanceList(
    @CurrentUser() user: SessionUser,
    @Query() query: VendorPerformanceQuery,
  ): Promise<VendorPerformancePage> {
    return this.performance.list(user, query);
  }

  @Get(':id')
  @RequirePermission('vendors', 'view')
  @ApiOkResponse({ type: VendorResponse })
  @ApiNotFoundResponse({ description: 'Not found or outside your vendors.' })
  findOne(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<VendorResponse> {
    return this.vendors.findOne(user, id);
  }

  /** The vendor's submission caps and what it holds against them (T-880, D-246). */
  @Get(':id/caps')
  @RequirePermission('vendors', 'view')
  @ApiOkResponse({ type: VendorCapsResponse })
  @ApiNotFoundResponse({ description: 'Not found or outside your vendors.' })
  caps(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<VendorCapsResponse> {
    return this.vendors.caps(user, id);
  }

  @Post()
  @RequirePermission('vendors', 'create')
  @ApiCreatedResponse({ type: VendorResponse })
  @ApiBadRequestResponse({ description: 'Invalid input or manager.' })
  @ApiForbiddenResponse({ description: 'A Manager named another manager.' })
  create(
    @CurrentUser() user: SessionUser,
    @Body() body: CreateVendorDto,
  ): Promise<VendorResponse> {
    return this.vendors.create(user, body);
  }

  @Patch(':id')
  @RequirePermission('vendors', 'edit')
  @ApiOkResponse({ type: VendorResponse })
  @ApiBadRequestResponse({ description: 'Invalid input or manager.' })
  @ApiForbiddenResponse({ description: 'A Manager named another manager.' })
  @ApiNotFoundResponse({ description: 'Not found or outside your vendors.' })
  update(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateVendorDto,
  ): Promise<VendorResponse> {
    return this.vendors.update(user, id, body);
  }

  @Post(':id/archive')
  @RequirePermission('vendors', 'delete')
  @HttpCode(200)
  @ApiOkResponse({ type: VendorResponse })
  @ApiNotFoundResponse({ description: 'Not found or outside your vendors.' })
  archive(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<VendorResponse> {
    return this.vendors.archive(user, id);
  }

  /**
   * Suspends the vendor with a reason (T-854, D-168): its portal login and open sessions stop
   * working at once; its submissions stay. Owner and Manager, within their scope.
   */
  @Post(':id/suspend')
  @RequirePermission('vendors', 'edit')
  @HttpCode(200)
  @ApiOkResponse({ type: VendorResponse })
  @ApiBadRequestResponse({
    description: 'No reason, or a reason that is too long.',
  })
  @ApiNotFoundResponse({ description: 'Not found or outside your vendors.' })
  @ApiConflictResponse({ description: 'The vendor is already suspended.' })
  suspend(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: VendorStatusChangeDto,
  ): Promise<VendorResponse> {
    return this.vendors.suspend(user, id, body);
  }

  /** Lifts a suspension with a reason; the vendor goes back to the status it had before (D-168). */
  @Post(':id/reinstate')
  @RequirePermission('vendors', 'edit')
  @HttpCode(200)
  @ApiOkResponse({ type: VendorResponse })
  @ApiBadRequestResponse({
    description: 'No reason, or a reason that is too long.',
  })
  @ApiNotFoundResponse({ description: 'Not found or outside your vendors.' })
  @ApiConflictResponse({ description: 'The vendor is not suspended.' })
  reinstate(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: VendorStatusChangeDto,
  ): Promise<VendorResponse> {
    return this.vendors.reinstate(user, id, body);
  }

  /** The vendor's suspend and reinstate log, latest first. */
  @Get(':id/status-changes')
  @RequirePermission('vendors', 'view')
  @ApiOkResponse({ type: VendorStatusChangePage })
  @ApiNotFoundResponse({ description: 'Not found or outside your vendors.' })
  statusChanges(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PaginationQuery,
  ): Promise<VendorStatusChangePage> {
    return this.vendors.statusChanges(user, id, query);
  }

  /** The vendor's bank, GST, PAN and agreement documents with their review state (T-885, D-249). */
  @Get(':id/documents')
  @RequirePermission('vendors', 'view')
  @ApiOkResponse({ type: [VendorDocumentResponse] })
  @ApiNotFoundResponse({ description: 'Not found or outside your vendors.' })
  listDocuments(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<VendorDocumentResponse[]> {
    return this.documents.list(user, id);
  }

  /** The log of re-verifications, reported changes and schedule changes of the vendor's documents, latest first. */
  @Get(':id/documents/events')
  @RequirePermission('vendors', 'view')
  @ApiOkResponse({ type: VendorDocumentEventPage })
  @ApiNotFoundResponse({ description: 'Not found or outside your vendors.' })
  documentEvents(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PaginationQuery,
  ): Promise<VendorDocumentEventPage> {
    return this.documents.events(user, id, query);
  }

  /** Marks the document re-verified today: its review clock restarts and a waiting change clears. */
  @Post(':id/documents/:kind/verify')
  @RequirePermission('vendors', 'edit')
  @HttpCode(200)
  @ApiOkResponse({ type: VendorDocumentResponse })
  @ApiConflictResponse({ description: 'The document has expired.' })
  @ApiNotFoundResponse({
    description: 'Not found, archived, or outside your vendors.',
  })
  verifyDocument(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('kind', new ParseEnumPipe(VENDOR_DOCUMENT_KINDS))
    kind: VendorDocumentKind,
    @Body() body: VendorDocumentNoteDto,
  ): Promise<VendorDocumentResponse> {
    return this.documents.verify(user, id, kind, body);
  }

  /** Records that the document's detail changed (a new bank account): it is due for review today. */
  @Post(':id/documents/:kind/change')
  @RequirePermission('vendors', 'edit')
  @HttpCode(200)
  @ApiOkResponse({ type: VendorDocumentResponse })
  @ApiNotFoundResponse({
    description: 'Not found, archived, or outside your vendors.',
  })
  reportDocumentChange(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('kind', new ParseEnumPipe(VENDOR_DOCUMENT_KINDS))
    kind: VendorDocumentKind,
    @Body() body: VendorDocumentNoteDto,
  ): Promise<VendorDocumentResponse> {
    return this.documents.reportChange(user, id, kind, body);
  }

  /** Sets the document's review interval and/or expiry day. */
  @Put(':id/documents/:kind/schedule')
  @RequirePermission('vendors', 'edit')
  @ApiOkResponse({ type: VendorDocumentResponse })
  @ApiBadRequestResponse({ description: 'Neither field was given.' })
  @ApiNotFoundResponse({
    description: 'Not found, archived, or outside your vendors.',
  })
  setDocumentSchedule(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('kind', new ParseEnumPipe(VENDOR_DOCUMENT_KINDS))
    kind: VendorDocumentKind,
    @Body() body: SetVendorDocumentScheduleDto,
  ): Promise<VendorDocumentResponse> {
    return this.documents.setSchedule(user, id, kind, body);
  }

  /** Uploads the signed agreement (T-704, D-050), replacing the current one. */
  @Put(':id/agreement')
  @RequirePermission('vendors', 'edit')
  @UseInterceptors(AgreementUploadInterceptor)
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    description: 'A signed PDF, at most 2 MB. Replaces the current agreement.',
    schema: {
      type: 'object',
      required: ['file'],
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @ApiOkResponse({ type: VendorAgreementResponse })
  @ApiBadRequestResponse({
    description: 'No file, not a PDF, or larger than 2 MB.',
  })
  @ApiNotFoundResponse({
    description: 'Not found, archived, or outside your vendors.',
  })
  uploadAgreement(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file: UploadedResume | undefined,
  ): Promise<VendorAgreementResponse> {
    return this.agreements.upload(user, id, file);
  }

  /** The signed agreement as an attachment: Owner, Manager and Accounts who may see the vendor. */
  @Get(':id/agreement')
  @RequirePermission('vendors', 'view')
  @ApiProduces(...AGREEMENT_MIME_TYPES)
  @ApiOkResponse({
    description: 'The agreement file, as an attachment.',
    schema: { type: 'string', format: 'binary' },
  })
  @ApiNotFoundResponse({
    description: 'Not found, outside your vendors, or no agreement.',
  })
  async downloadAgreement(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<StreamableFile> {
    const file = await this.agreements.download(user, id);
    return storedFileDownload(file);
  }

  /** The requirements shared with the vendor (T-705, D-051): Owner and Manager, within their scope. */
  @Get(':id/requirements')
  @RequirePermission('vendors', 'assign')
  @ApiOkResponse({ type: VendorRequirementPage })
  @ApiNotFoundResponse({ description: 'Not found or outside your vendors.' })
  listRequirements(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PaginationQuery,
  ): Promise<VendorRequirementPage> {
    return this.sharedRequirements.list(user, id, query);
  }

  /** Shares a requirement with the vendor, so the portal lists it and lets the vendor download its JD. */
  @Post(':id/requirements')
  @RequirePermission('vendors', 'assign')
  @ApiCreatedResponse({ type: VendorRequirementResponse })
  @ApiBadRequestResponse({ description: 'Invalid requirement id.' })
  @ApiNotFoundResponse({
    description: 'The vendor or the requirement was not found in your scope.',
  })
  @ApiConflictResponse({ description: 'Already shared with this vendor.' })
  assignRequirement(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: AssignVendorRequirementDto,
  ): Promise<VendorRequirementResponse> {
    return this.sharedRequirements.assign(user, id, body.requirementId);
  }

  /** Stops sharing a requirement with the vendor. */
  @Delete(':id/requirements/:requirementId')
  @RequirePermission('vendors', 'assign')
  @ApiOkResponse({ type: VendorRequirementResponse })
  @ApiNotFoundResponse({
    description: 'Not found, or not shared with this vendor.',
  })
  unassignRequirement(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('requirementId', ParseUUIDPipe) requirementId: string,
  ): Promise<VendorRequirementResponse> {
    return this.sharedRequirements.unassign(user, id, requirementId);
  }

  /** Gives the vendor its portal login (T-701). One per vendor. */
  @Post(':id/login')
  @RequirePermission('vendors', 'edit')
  @ApiCreatedResponse({ type: VendorResponse })
  @ApiBadRequestResponse({ description: 'Invalid email or password.' })
  @ApiNotFoundResponse({ description: 'Not found or outside your vendors.' })
  @ApiConflictResponse({
    description: 'The vendor already has a login, or the email is taken.',
  })
  createLogin(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: CreateVendorLoginDto,
  ): Promise<VendorResponse> {
    return this.vendors.createLogin(user, id, body);
  }

  /** Sets a new password on the vendor's login; its open sessions stop working. */
  @Post(':id/login/reset')
  @RequirePermission('vendors', 'edit')
  @HttpCode(200)
  @ApiOkResponse({ type: VendorResponse })
  @ApiBadRequestResponse({ description: 'Invalid password.' })
  @ApiNotFoundResponse({
    description: 'Not found, outside your vendors, or no login yet.',
  })
  resetLogin(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ResetVendorLoginDto,
  ): Promise<VendorResponse> {
    return this.vendors.resetLogin(user, id, body);
  }

  /**
   * Identity, tax and bank details (T-846, D-294), masked. Owner, Manager and Accounts read; the secret values are
   * only ever in `reveal`. Never cached.
   */
  @Get(':id/identity')
  @RequirePermission('vendors', 'view')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ type: VendorIdentityResponse })
  @ApiNotFoundResponse({ description: 'Not found or outside your vendors.' })
  readIdentity(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<VendorIdentityResponse> {
    return this.identity.read(user, id);
  }

  @Patch(':id/identity')
  @RequirePermission('vendors', 'edit')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ type: VendorIdentityResponse })
  @ApiBadRequestResponse({ description: 'A value is not in the right format.' })
  @ApiNotFoundResponse({ description: 'Not found or outside your vendors.' })
  @ApiConflictResponse({ description: 'The review is decided: reopen it.' })
  updateIdentity(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateVendorIdentityDto,
  ): Promise<VendorIdentityResponse> {
    return this.identity.update(user, id, dto);
  }

  /** One secret value in plain text; the reveal is logged. */
  @Post(':id/identity/reveal')
  @RequirePermission('vendors', 'export', { module: 'vendors', action: 'view' })
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ type: RevealedVendorIdentityResponse })
  @ApiNotFoundResponse({
    description: 'No such vendor, or nothing is stored for this field.',
  })
  revealIdentity(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RevealVendorIdentityDto,
  ): Promise<RevealedVendorIdentityResponse> {
    return this.identity.reveal(user, id, dto.field);
  }

  /** Commercial agreement versions (T-847, D-330): the terms by start day, latest first. */
  @Get(':id/agreements')
  @RequirePermission('vendors', 'view')
  @ApiOkResponse({ type: VendorAgreementVersionPage })
  @ApiNotFoundResponse({ description: 'Not found or outside your vendors.' })
  agreementVersions(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PaginationQuery,
  ): Promise<VendorAgreementVersionPage> {
    return this.commercial.list(user, id, query);
  }

  @Post(':id/agreements')
  @RequirePermission('vendors', 'edit')
  @ApiCreatedResponse({ type: VendorAgreementVersionResponse })
  @ApiBadRequestResponse({
    description:
      'The terms do not hold together, or the start day is not after the latest version.',
  })
  @ApiNotFoundResponse({ description: 'Not found or outside your vendors.' })
  addAgreement(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateVendorAgreementDto,
  ): Promise<VendorAgreementVersionResponse> {
    return this.commercial.create(user, id, dto);
  }

  /** Attaches (or replaces) the signed PDF of one version (T-1006, D-961). */
  @Put(':id/agreements/:agreementId/file')
  @RequirePermission('vendors', 'edit')
  @UseInterceptors(AgreementUploadInterceptor)
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    description: 'A signed PDF, at most 2 MB. Replaces the version file.',
    schema: {
      type: 'object',
      required: ['file'],
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @ApiOkResponse({ type: VendorAgreementFileResponse })
  @ApiBadRequestResponse({
    description: 'No file, not a PDF, larger than 2 MB, or a voided version.',
  })
  @ApiNotFoundResponse({ description: 'Not found or outside your vendors.' })
  uploadAgreementFile(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('agreementId', ParseUUIDPipe) agreementId: string,
    @UploadedFile() file: UploadedResume | undefined,
  ): Promise<VendorAgreementFileResponse> {
    return this.agreementFiles.upload(user, id, agreementId, file);
  }

  /** The signed PDF of one version as an attachment (T-1006). */
  @Get(':id/agreements/:agreementId/file')
  @RequirePermission('vendors', 'view')
  @ApiProduces(...AGREEMENT_MIME_TYPES)
  @ApiOkResponse({
    description: 'The signed PDF, as an attachment.',
    schema: { type: 'string', format: 'binary' },
  })
  @ApiNotFoundResponse({
    description: 'Not found, outside your vendors, or no PDF on the version.',
  })
  async downloadAgreementFile(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('agreementId', ParseUUIDPipe) agreementId: string,
  ): Promise<StreamableFile> {
    return storedFileDownload(
      await this.agreementFiles.download(user, id, agreementId),
    );
  }

  @Post(':id/agreements/:agreementId/void')
  @RequirePermission('vendors', 'edit')
  @HttpCode(200)
  @ApiOkResponse({ type: VendorAgreementVersionResponse })
  @ApiConflictResponse({
    description:
      'Already voided, already started, or a payout was raised under it.',
  })
  @ApiNotFoundResponse({ description: 'Not found or outside your vendors.' })
  voidAgreement(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('agreementId', ParseUUIDPipe) agreementId: string,
    @Body() dto: VoidVendorAgreementDto,
  ): Promise<VendorAgreementVersionResponse> {
    return this.commercial.void(user, id, agreementId, dto);
  }

  /** The onboarding review (T-846, D-295): stage and the three steps. */
  /** Where the vendor stands on the agreement version in force (T-1717, D-1710). */
  @Get(':id/agreement-status')
  @RequirePermission('vendors', 'view')
  @ApiOkResponse({ type: VendorAgreementStatusResponse })
  @ApiNotFoundResponse({ description: 'Not found or outside your vendors.' })
  agreementStatus(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<VendorAgreementStatusResponse> {
    return this.agreementTerms.status(user, id);
  }

  /** Records that the vendor accepted the version in force (T-1717, D-1710). */
  @Post(':id/agreement-acceptance')
  @RequirePermission('vendors', 'edit')
  @ApiCreatedResponse({ type: VendorAgreementStatusResponse })
  @ApiConflictResponse({ description: 'The version in force changed.' })
  @ApiNotFoundResponse({ description: 'Not found or outside your vendors.' })
  acceptAgreement(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AcceptVendorAgreementDto,
  ): Promise<VendorAgreementStatusResponse> {
    return this.agreementTerms.acceptForVendor(user, id, dto.version);
  }

  @Get(':id/verification')
  @RequirePermission('vendors', 'view')
  @ApiOkResponse({ type: VendorVerificationResponse })
  @ApiNotFoundResponse({ description: 'Not found or outside your vendors.' })
  readVerification(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<VendorVerificationResponse> {
    return this.verification.read(user, id);
  }

  @Get(':id/verification/events')
  @RequirePermission('vendors', 'view')
  @ApiOkResponse({ type: VendorVerificationEventPage })
  @ApiNotFoundResponse({ description: 'Not found or outside your vendors.' })
  verificationEvents(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PaginationQuery,
  ): Promise<VendorVerificationEventPage> {
    return this.verification.events(user, id, query);
  }

  @Post(':id/verification/steps')
  @RequirePermission('vendors', 'edit')
  @HttpCode(200)
  @ApiOkResponse({ type: VendorVerificationResponse })
  @ApiBadRequestResponse({
    description: 'A detail is missing, or a failure has no note.',
  })
  @ApiConflictResponse({ description: 'The review is decided: reopen it.' })
  decideStep(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: DecideVendorStepDto,
  ): Promise<VendorVerificationResponse> {
    return this.verification.decide(user, id, dto);
  }

  @Post(':id/verification/approve')
  @RequirePermission('vendors', 'approve')
  @HttpCode(200)
  @ApiOkResponse({ type: VendorVerificationResponse })
  @ApiConflictResponse({
    description: 'A step is not verified, or already decided.',
  })
  approveVendor(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ApproveVendorDto,
  ): Promise<VendorVerificationResponse> {
    return this.verification.approve(user, id, dto.note ?? null);
  }

  @Post(':id/verification/reject')
  @RequirePermission('vendors', 'approve')
  @HttpCode(200)
  @ApiOkResponse({ type: VendorVerificationResponse })
  @ApiConflictResponse({ description: 'Already decided.' })
  rejectVendor(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: VendorVerificationReasonDto,
  ): Promise<VendorVerificationResponse> {
    return this.verification.reject(user, id, dto);
  }

  @Post(':id/verification/reopen')
  @RequirePermission('vendors', 'edit')
  @HttpCode(200)
  @ApiOkResponse({ type: VendorVerificationResponse })
  @ApiConflictResponse({
    description: 'The vendor is not approved or rejected.',
  })
  reopenVendor(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: VendorVerificationReasonDto,
  ): Promise<VendorVerificationResponse> {
    return this.verification.reopen(user, id, dto);
  }
}
