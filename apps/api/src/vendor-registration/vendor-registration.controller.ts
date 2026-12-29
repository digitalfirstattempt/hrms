import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  StreamableFile,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
  applyDecorators,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConsumes,
  ApiExtraModels,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiProduces,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import { VENDOR_REGISTRATION_DOCUMENT_FIELDS } from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Public } from '../auth/public.decorator.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { IntakeThrottleGuard } from '../client-onboarding/intake-throttle.guard.js';
import { ParseOnboardingTokenPipe } from '../client-onboarding/onboarding-token.js';
import { storedFileDownload } from '../common/stored-file-download.js';
import { AGREEMENT_MIME_TYPES } from '../vendors/agreement-file.js';
import {
  CreateVendorRegistrationLinkDto,
  ListVendorRegistrationLinksQuery,
  RegisterVendorDto,
  RegisterVendorFormDto,
  registrationFrom,
  ResumeVendorRegistrationDraftDto,
  SaveVendorRegistrationDraftDto,
  UpdateVendorRegistrationDraftDto,
} from './dto/vendor-registration.dto.js';
import {
  CreatedVendorPublicPageDraftResponse,
  CreatedVendorPublicRegistrationPageResponse,
  CreatedVendorRegistrationDraftResponse,
  CreatedVendorRegistrationLinkResponse,
  PublicVendorRegistrationDraftResponse,
  PublicVendorRegistrationAgencyResponse,
  VendorPublicRegistrationPageResponse,
  PublicVendorRegistrationLinkResponse,
  PublicVendorRegistrationReceiptResponse,
  VendorRegistrationLinkPage,
  VendorRegistrationLinkResponse,
} from './dto/vendor-registration.response.js';
import type { RegistrationFiles } from './registration-documents.js';
import {
  OpenAgencyPageGuard,
  OpenRegistrationLinkGuard,
} from './registration-token.guard.js';
import { RegistrationUploadInterceptor } from './registration-upload.interceptor.js';
import { VendorRegistrationDraftsService } from './vendor-registration-drafts.service.js';
import { VendorRegistrationLinksService } from './vendor-registration-links.service.js';
import { VendorRegistrationPublicService } from './vendor-registration-public.service.js';

const TOO_MANY =
  'Too many requests from this address. `Retry-After` gives the wait in seconds.';

/**
 * A registration form (T-2065, D-2142): multipart with `data` (the JSON of `RegisterVendorDto`) and the KYC files the
 * vendor type needs (`VENDOR_REGISTRATION_DOCUMENTS`), PDF, JPG or PNG, 2 MB each.
 */
const RegistrationForm = () =>
  applyDecorators(
    UseInterceptors(RegistrationUploadInterceptor),
    ApiExtraModels(RegisterVendorDto),
    ApiConsumes('multipart/form-data'),
    ApiBody({
      schema: {
        type: 'object',
        required: ['data'],
        properties: {
          data: {
            type: 'string',
            description: 'JSON of RegisterVendorDto.',
          },
          ...Object.fromEntries(
            VENDOR_REGISTRATION_DOCUMENT_FIELDS.map((field) => [
              field,
              { type: 'string', format: 'binary' },
            ]),
          ),
        },
      },
    }),
  );

/** Staff side of vendor self-registration (T-1905, D-1930): Owner and Managers issue and close links. */
@Controller('vendor-registration/links')
export class VendorRegistrationController {
  constructor(private readonly links: VendorRegistrationLinksService) {}

  @Post()
  @RequirePermission('vendor_registration_links', 'create')
  @ApiCreatedResponse({ type: CreatedVendorRegistrationLinkResponse })
  create(
    @CurrentUser() user: SessionUser,
    @Body() body: CreateVendorRegistrationLinkDto,
  ): Promise<CreatedVendorRegistrationLinkResponse> {
    return this.links.create(user, body);
  }

  @Get()
  @RequirePermission('vendor_registration_links', 'view')
  @ApiOkResponse({ type: VendorRegistrationLinkPage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListVendorRegistrationLinksQuery,
  ): Promise<VendorRegistrationLinkPage> {
    return this.links.list(user, query);
  }

  @Post(':id/revoke')
  @RequirePermission('vendor_registration_links', 'delete')
  @HttpCode(200)
  @ApiOkResponse({ type: VendorRegistrationLinkResponse })
  @ApiNotFoundResponse({ description: 'Link not found or not yours.' })
  @ApiConflictResponse({ description: 'The link is already closed.' })
  revoke(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<VendorRegistrationLinkResponse> {
    return this.links.revoke(user, id);
  }
}

/**
 * The public side (T-1905): no session, the secret token in the path is the credential. The per-IP throttle counts
 * every request first (429 with `Retry-After`). Writes need `X-Requested-With` like every other write.
 */
@Public()
@UseGuards(IntakeThrottleGuard)
@Controller('vendor-registration/public/:token')
export class VendorRegistrationPublicController {
  constructor(
    private readonly registration: VendorRegistrationPublicService,
    private readonly drafts: VendorRegistrationDraftsService,
  ) {}

  @Get()
  @ApiOkResponse({ type: PublicVendorRegistrationLinkResponse })
  @ApiNotFoundResponse({ description: 'The link is not valid.' })
  @ApiTooManyRequestsResponse({ description: TOO_MANY })
  link(
    @Param('token', ParseOnboardingTokenPipe) token: string,
  ): Promise<PublicVendorRegistrationLinkResponse> {
    return this.registration.link(token);
  }

  /** The PDF of the agreement in force, to read before ticking it (T-2066, D-2202). Only on an open link. */
  @Get('agreement/pdf')
  @ApiProduces(...AGREEMENT_MIME_TYPES)
  @ApiOkResponse({
    description: 'The PDF, as an attachment.',
    schema: { type: 'string', format: 'binary' },
  })
  @ApiNotFoundResponse({
    description: 'The link is not valid, or the version has no PDF.',
  })
  @ApiTooManyRequestsResponse({ description: TOO_MANY })
  async linkAgreementPdf(
    @Param('token', ParseOnboardingTokenPipe) token: string,
  ): Promise<StreamableFile> {
    return storedFileDownload(
      await this.registration.agreementPdf('link', token),
    );
  }

  @Post()
  // Checked before the form is read, so a bad link never buffers a file (T-2090).
  @UseGuards(OpenRegistrationLinkGuard)
  @RegistrationForm()
  @ApiCreatedResponse({ type: PublicVendorRegistrationReceiptResponse })
  @ApiBadRequestResponse({ description: 'Invalid registration details.' })
  @ApiNotFoundResponse({ description: 'The link is not valid.' })
  @ApiTooManyRequestsResponse({ description: TOO_MANY })
  async register(
    @Param('token', ParseOnboardingTokenPipe) token: string,
    @Body() form: RegisterVendorFormDto,
    @UploadedFiles() files: RegistrationFiles | undefined,
  ): Promise<PublicVendorRegistrationReceiptResponse> {
    return this.registration.register(
      token,
      await registrationFrom(form),
      files,
    );
  }

  /**
   * Saves a half-filled form (T-2150, D-2430) and answers its resume token once. Raw text only: no files, no agreement
   * tick, nothing checked as a vendor.
   */
  @Post('drafts')
  @ApiCreatedResponse({ type: CreatedVendorRegistrationDraftResponse })
  @ApiBadRequestResponse({ description: 'A field is too long or unknown.' })
  @ApiNotFoundResponse({ description: 'The link is not valid.' })
  @ApiConflictResponse({ description: 'The link holds too many saved forms.' })
  @ApiTooManyRequestsResponse({ description: TOO_MANY })
  saveDraft(
    @Param('token', ParseOnboardingTokenPipe) token: string,
    @Body() body: SaveVendorRegistrationDraftDto,
  ): Promise<CreatedVendorRegistrationDraftResponse> {
    return this.drafts.create(token, body);
  }

  /** Saves the form again under the resume token in the body; the token stays the same. */
  @Put('drafts')
  @ApiOkResponse({ type: PublicVendorRegistrationDraftResponse })
  @ApiNotFoundResponse({
    description: 'The link or the saved form is not valid.',
  })
  @ApiTooManyRequestsResponse({ description: TOO_MANY })
  updateDraft(
    @Param('token', ParseOnboardingTokenPipe) token: string,
    @Body() body: UpdateVendorRegistrationDraftDto,
  ): Promise<PublicVendorRegistrationDraftResponse> {
    return this.drafts.save(token, body);
  }

  /** Opens a saved form from its resume link; every refusal is the one 404. */
  @Post('drafts/resume')
  @HttpCode(200)
  @ApiOkResponse({ type: PublicVendorRegistrationDraftResponse })
  @ApiNotFoundResponse({
    description: 'The link or the saved form is not valid.',
  })
  @ApiTooManyRequestsResponse({ description: TOO_MANY })
  resumeDraft(
    @Param('token', ParseOnboardingTokenPipe) token: string,
    @Body() body: ResumeVendorRegistrationDraftDto,
  ): Promise<PublicVendorRegistrationDraftResponse> {
    return this.drafts.resume(token, body.token);
  }
}

/**
 * Staff read the agency's always-on public registration page (T-2049, D-2141): Owner and Managers. The Owner makes its
 * link (T-2090, D-2200).
 */
@Controller('vendor-registration/public-page')
export class VendorRegistrationPublicPageController {
  constructor(private readonly links: VendorRegistrationLinksService) {}

  @Get()
  @RequirePermission('vendor_registration_links', 'view')
  @ApiOkResponse({ type: VendorPublicRegistrationPageResponse })
  page(
    @CurrentUser() user: SessionUser,
  ): Promise<VendorPublicRegistrationPageResponse> {
    return this.links.publicPage(user);
  }

  /** Makes the page's link, shown only in this answer; a link made before stops working. Owner only (T-2090, D-2200). */
  @Post('link')
  @RequirePermission('vendor_registration_links', 'create')
  @ApiCreatedResponse({ type: CreatedVendorPublicRegistrationPageResponse })
  @ApiForbiddenResponse({ description: 'Only the Owner makes the link.' })
  makeLink(
    @CurrentUser() user: SessionUser,
  ): Promise<CreatedVendorPublicRegistrationPageResponse> {
    return this.links.makePublicPageLink(user);
  }
}

/**
 * The agency's public registration page (T-2049, D-2141): no session, the agency's page token in the path. Same
 * per-IP throttle and the same 404 for an unknown token or a page the Owner turned off as the shared link.
 */
@Public()
@UseGuards(IntakeThrottleGuard)
@Controller('vendor-registration/agency/:token')
export class VendorPublicRegistrationController {
  constructor(
    private readonly registration: VendorRegistrationPublicService,
    private readonly drafts: VendorRegistrationDraftsService,
  ) {}

  @Get()
  @ApiOkResponse({ type: PublicVendorRegistrationAgencyResponse })
  @ApiNotFoundResponse({ description: 'The page is not available.' })
  @ApiTooManyRequestsResponse({ description: TOO_MANY })
  agency(
    @Param('token', ParseOnboardingTokenPipe) token: string,
  ): Promise<PublicVendorRegistrationAgencyResponse> {
    return this.registration.agency(token);
  }

  /** The PDF of the agreement in force (T-2066, D-2202). Only while the page is open. */
  @Get('agreement/pdf')
  @ApiProduces(...AGREEMENT_MIME_TYPES)
  @ApiOkResponse({
    description: 'The PDF, as an attachment.',
    schema: { type: 'string', format: 'binary' },
  })
  @ApiNotFoundResponse({
    description: 'The page is not available, or the version has no PDF.',
  })
  @ApiTooManyRequestsResponse({ description: TOO_MANY })
  async agencyAgreementPdf(
    @Param('token', ParseOnboardingTokenPipe) token: string,
  ): Promise<StreamableFile> {
    return storedFileDownload(
      await this.registration.agreementPdf('agency', token),
    );
  }

  @Post()
  // Checked before the form is read, so a bad token or a closed page never buffers a file (T-2090).
  @UseGuards(OpenAgencyPageGuard)
  @RegistrationForm()
  @ApiCreatedResponse({ type: PublicVendorRegistrationReceiptResponse })
  @ApiBadRequestResponse({ description: 'Invalid registration details.' })
  @ApiNotFoundResponse({ description: 'The page is not available.' })
  @ApiTooManyRequestsResponse({ description: TOO_MANY })
  async register(
    @Param('token', ParseOnboardingTokenPipe) token: string,
    @Body() form: RegisterVendorFormDto,
    @UploadedFiles() files: RegistrationFiles | undefined,
  ): Promise<PublicVendorRegistrationReceiptResponse> {
    return this.registration.registerPublicly(
      token,
      await registrationFrom(form),
      files,
    );
  }

  /**
   * Saves a half-filled form on the agency's page (T-2150a, D-22150a) and mails the link to finish to the email typed
   * on it. Counts as a submit on the intake throttle, since it sends a mail. Raw text only, like the shared link's.
   */
  @Post('drafts')
  @ApiCreatedResponse({ type: CreatedVendorPublicPageDraftResponse })
  @ApiBadRequestResponse({
    description: 'No email address, or a field is too long or unknown.',
  })
  @ApiNotFoundResponse({ description: 'The page is not available.' })
  @ApiConflictResponse({ description: 'The page holds too many saved forms.' })
  @ApiTooManyRequestsResponse({ description: TOO_MANY })
  saveDraft(
    @Param('token', ParseOnboardingTokenPipe) token: string,
    @Body() body: SaveVendorRegistrationDraftDto,
  ): Promise<CreatedVendorPublicPageDraftResponse> {
    return this.drafts.createOnPage(token, body);
  }

  /** Saves the form again under the resume token in the body; no mail. */
  @Put('drafts')
  @ApiOkResponse({ type: PublicVendorRegistrationDraftResponse })
  @ApiNotFoundResponse({
    description: 'The page or the saved form is not valid.',
  })
  @ApiTooManyRequestsResponse({ description: TOO_MANY })
  updateDraft(
    @Param('token', ParseOnboardingTokenPipe) token: string,
    @Body() body: UpdateVendorRegistrationDraftDto,
  ): Promise<PublicVendorRegistrationDraftResponse> {
    return this.drafts.saveOnPage(token, body);
  }

  /** Opens a form saved on this page from the mailed link; every refusal is the one 404. */
  @Post('drafts/resume')
  @HttpCode(200)
  @ApiOkResponse({ type: PublicVendorRegistrationDraftResponse })
  @ApiNotFoundResponse({
    description: 'The page or the saved form is not valid.',
  })
  @ApiTooManyRequestsResponse({ description: TOO_MANY })
  resumeDraft(
    @Param('token', ParseOnboardingTokenPipe) token: string,
    @Body() body: ResumeVendorRegistrationDraftDto,
  ): Promise<PublicVendorRegistrationDraftResponse> {
    return this.drafts.resumeOnPage(token, body.token);
  }
}
