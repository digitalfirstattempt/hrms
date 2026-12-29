import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConsumes,
  ApiProduces,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { EMPLOYEE_DOCUMENT_MIME_TYPES } from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { storedFileDownload } from '../common/stored-file-download.js';
import type { UploadedDocument } from '../employees/document-file.js';
import { DocumentUploadInterceptor } from '../employees/document-upload.interceptor.js';
import { BillingDisputesService } from './billing-disputes.service.js';
import {
  BillingDisputeAttachmentResponse,
  BillingDisputeDetailResponse,
  BillingDisputePage,
  BillingDisputeResponse,
} from './dto/billing-disputes.response.js';
import { CreateBillingDisputeDto } from './dto/create-billing-dispute.dto.js';
import {
  ApproveBillingDisputeDto,
  DeclineBillingDisputeDto,
  ProposeBillingDisputeDto,
  WithdrawBillingDisputeDto,
} from './dto/decide-billing-dispute.dto.js';
import { ListBillingDisputesQuery } from './dto/list-billing-disputes.query.js';

/**
 * Billing disputes and adjustments (T-909, F-176, D-378 to D-380). Reads: Owner, Manager (own clients), Accounts.
 * Recording and proposing: Owner and Accounts; withdrawing: the recorder or the Owner, with a reason. Approving or declining: Owner and the client's Manager,
 * never on their own proposal (the Owner excepted). A dispute outside the caller's scope is 404.
 */
@Controller('billing-disputes')
export class BillingDisputesController {
  constructor(private readonly disputes: BillingDisputesService) {}

  @Get()
  @RequirePermission('billing_disputes', 'view')
  @ApiOkResponse({ type: BillingDisputePage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListBillingDisputesQuery,
  ): Promise<BillingDisputePage> {
    return this.disputes.list(user, query);
  }

  @Get(':id')
  @RequirePermission('billing_disputes', 'view')
  @ApiOkResponse({ type: BillingDisputeDetailResponse })
  @ApiNotFoundResponse({ description: 'Dispute not found or not yours.' })
  get(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<BillingDisputeDetailResponse> {
    return this.disputes.get(user, id);
  }

  @Post()
  @RequirePermission('billing_disputes', 'create')
  @ApiCreatedResponse({ type: BillingDisputeResponse })
  @ApiBadRequestResponse({
    description: 'The amount is more than the invoice.',
  })
  @ApiNotFoundResponse({ description: 'Invoice not found or not yours.' })
  @ApiConflictResponse({ description: 'The invoice is void.' })
  record(
    @CurrentUser() user: SessionUser,
    @Body() body: CreateBillingDisputeDto,
  ): Promise<BillingDisputeResponse> {
    return this.disputes.record(user, body);
  }

  @Post(':id/propose')
  @HttpCode(200)
  @RequirePermission('billing_disputes', 'edit')
  @ApiOkResponse({ type: BillingDisputeResponse })
  @ApiBadRequestResponse({
    description: 'The amount does not fit the outcome.',
  })
  @ApiNotFoundResponse({ description: 'Dispute not found or not yours.' })
  @ApiConflictResponse({ description: 'The dispute is not open.' })
  propose(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ProposeBillingDisputeDto,
  ): Promise<BillingDisputeResponse> {
    return this.disputes.propose(user, id, body);
  }

  @Post(':id/approve')
  @HttpCode(200)
  @RequirePermission('billing_disputes', 'approve')
  @ApiOkResponse({ type: BillingDisputeResponse })
  @ApiNotFoundResponse({ description: 'Dispute not found or not yours.' })
  @ApiForbiddenResponse({ description: 'Your own proposal.' })
  @ApiConflictResponse({
    description:
      'Not waiting for approval, or the note does not fit the invoice.',
  })
  approve(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ApproveBillingDisputeDto,
  ): Promise<BillingDisputeResponse> {
    return this.disputes.approve(user, id, body);
  }

  @Post(':id/decline')
  @HttpCode(200)
  @RequirePermission('billing_disputes', 'approve')
  @ApiOkResponse({ type: BillingDisputeResponse })
  @ApiNotFoundResponse({ description: 'Dispute not found or not yours.' })
  @ApiForbiddenResponse({ description: 'Your own proposal.' })
  @ApiConflictResponse({ description: 'Not waiting for approval.' })
  decline(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: DeclineBillingDisputeDto,
  ): Promise<BillingDisputeResponse> {
    return this.disputes.decline(user, id, body);
  }

  @Post(':id/withdraw')
  @HttpCode(200)
  @RequirePermission('billing_disputes', 'edit')
  @ApiOkResponse({ type: BillingDisputeResponse })
  @ApiNotFoundResponse({ description: 'Dispute not found or not yours.' })
  @ApiForbiddenResponse({ description: 'Not the recorder or the Owner.' })
  @ApiConflictResponse({ description: 'Already decided.' })
  withdraw(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: WithdrawBillingDisputeDto,
  ): Promise<BillingDisputeResponse> {
    return this.disputes.withdraw(user, id, body);
  }

  @Post(':id/attachments')
  @RequirePermission('billing_disputes', 'edit')
  @UseInterceptors(DocumentUploadInterceptor)
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    description:
      'The client email or deduction statement: PDF, JPG or PNG, at most 2 MB.',
    schema: {
      type: 'object',
      required: ['file'],
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @ApiCreatedResponse({ type: BillingDisputeAttachmentResponse })
  @ApiBadRequestResponse({
    description: 'No file, not a PDF/JPG/PNG, or larger than 2 MB.',
  })
  @ApiNotFoundResponse({ description: 'Dispute not found or not yours.' })
  @ApiConflictResponse({ description: 'Decided, or already holds five files.' })
  attach(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file: UploadedDocument | undefined,
  ): Promise<BillingDisputeAttachmentResponse> {
    return this.disputes.attach(user, id, file);
  }

  @Get(':id/attachments/:attachmentId')
  @RequirePermission('billing_disputes', 'view')
  @ApiProduces(...EMPLOYEE_DOCUMENT_MIME_TYPES)
  @ApiOkResponse({
    description: 'The file, as an attachment.',
    schema: { type: 'string', format: 'binary' },
  })
  @ApiNotFoundResponse({
    description: 'No such dispute or file, or not yours.',
  })
  async attachment(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('attachmentId', ParseUUIDPipe) attachmentId: string,
  ): Promise<StreamableFile> {
    return storedFileDownload(
      await this.disputes.attachment(user, id, attachmentId),
    );
  }
}
