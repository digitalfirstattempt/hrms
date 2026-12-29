import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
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
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiProduces,
} from '@nestjs/swagger';
import { EMPLOYEE_DOCUMENT_MIME_TYPES } from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { storedFileDownload } from '../common/stored-file-download.js';
import type { UploadedDocument } from '../employees/document-file.js';
import { DocumentUploadInterceptor } from '../employees/document-upload.interceptor.js';
import { ApproveTimesheetDto } from './dto/approve-timesheet.dto.js';
import { CreateTimesheetDto } from './dto/create-timesheet.dto.js';
import { ListTimesheetsQuery } from './dto/list-timesheets.query.js';
import { MissingTimesheetsQuery } from './dto/missing-timesheets.query.js';
import { SaveTimesheetDaysDto } from './dto/save-timesheet-days.dto.js';
import {
  ReopenTimesheetDto,
  ReverseTimesheetApprovalDto,
  VerifyTimesheetDto,
} from './dto/timesheet-step.dto.js';
import {
  MissingTimesheetPage,
  TimesheetEvidenceFile,
  TimesheetPage,
  TimesheetResponse,
} from './dto/timesheet.response.js';
import { TimesheetsService } from './timesheets.service.js';

/**
 * Approved attendance and timesheets (T-898, F-165, D-309 to D-311). Owner, Manager and Accounts read
 * (Manager: the clients they run, out of scope is 404); only the Owner and Managers write. TL and
 * Recruiter get 403. Clients never sign in: staff record the client's approval with evidence.
 */
@Controller('timesheets')
export class TimesheetsController {
  constructor(private readonly timesheets: TimesheetsService) {}

  @Get()
  @RequirePermission('timesheets', 'view')
  @ApiOkResponse({ type: TimesheetPage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListTimesheetsQuery,
  ): Promise<TimesheetPage> {
    return this.timesheets.list(user, query);
  }

  /** Deployed staff with no approved timesheet for a month (T-982). Owner and Manager only. */
  @Get('missing')
  @RequirePermission('timesheets', 'create')
  @ApiOkResponse({ type: MissingTimesheetPage })
  @ApiBadRequestResponse({ description: 'The month has not begun.' })
  missing(
    @CurrentUser() user: SessionUser,
    @Query() query: MissingTimesheetsQuery,
  ): Promise<MissingTimesheetPage> {
    return this.timesheets.missing(user, query);
  }

  @Get(':id')
  @RequirePermission('timesheets', 'view')
  @ApiOkResponse({ type: TimesheetResponse })
  @ApiNotFoundResponse({ description: 'Timesheet not found, or not yours.' })
  get(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<TimesheetResponse> {
    return this.timesheets.get(user, id);
  }

  @Post()
  @RequirePermission('timesheets', 'create')
  @ApiCreatedResponse({ type: TimesheetResponse })
  @ApiBadRequestResponse({
    description: 'The deployment does not run that month.',
  })
  @ApiNotFoundResponse({ description: 'Deployment not found, or not yours.' })
  @ApiConflictResponse({ description: 'The month already has a timesheet.' })
  create(
    @CurrentUser() user: SessionUser,
    @Body() body: CreateTimesheetDto,
  ): Promise<TimesheetResponse> {
    return this.timesheets.create(user, body);
  }

  @Put(':id/days')
  @RequirePermission('timesheets', 'edit')
  @ApiOkResponse({ type: TimesheetResponse })
  @ApiBadRequestResponse({
    description:
      'A day is outside the month or the deployment, or listed twice.',
  })
  @ApiNotFoundResponse({ description: 'Timesheet not found, or not yours.' })
  @ApiConflictResponse({ description: 'The timesheet is not a draft.' })
  saveDays(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: SaveTimesheetDaysDto,
  ): Promise<TimesheetResponse> {
    return this.timesheets.saveDays(user, id, body);
  }

  @Post(':id/verify')
  @RequirePermission('timesheets', 'approve')
  @ApiCreatedResponse({ type: TimesheetResponse })
  @ApiNotFoundResponse({ description: 'Timesheet not found, or not yours.' })
  @ApiConflictResponse({
    description: 'Not a draft, or a day is not recorded yet.',
  })
  verify(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: VerifyTimesheetDto,
  ): Promise<TimesheetResponse> {
    return this.timesheets.verify(user, id, body);
  }

  @Post(':id/reopen')
  @RequirePermission('timesheets', 'edit')
  @ApiCreatedResponse({ type: TimesheetResponse })
  @ApiNotFoundResponse({ description: 'Timesheet not found, or not yours.' })
  @ApiConflictResponse({ description: 'The timesheet is not verified.' })
  reopen(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ReopenTimesheetDto,
  ): Promise<TimesheetResponse> {
    return this.timesheets.reopen(user, id, body);
  }

  @Post(':id/reverse-approval')
  @RequirePermission('timesheets', 'approve')
  @ApiCreatedResponse({ type: TimesheetResponse })
  @ApiNotFoundResponse({ description: 'Timesheet not found, or not yours.' })
  @ApiConflictResponse({
    description:
      'The timesheet is not client approved, or a live staffing invoice already bills the month.',
  })
  reverseApproval(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ReverseTimesheetApprovalDto,
  ): Promise<TimesheetResponse> {
    return this.timesheets.reverseApproval(user, id, body);
  }

  @Post(':id/evidence')
  @RequirePermission('timesheets', 'edit')
  @UseInterceptors(DocumentUploadInterceptor)
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    description: 'PDF, JPG or PNG, at most 2 MB.',
    schema: {
      type: 'object',
      required: ['file'],
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @ApiCreatedResponse({ type: TimesheetEvidenceFile })
  @ApiBadRequestResponse({
    description: 'No file, not a PDF/JPG/PNG, or larger than 2 MB.',
  })
  @ApiNotFoundResponse({ description: 'Timesheet not found, or not yours.' })
  @ApiConflictResponse({
    description: 'The timesheet is not verified, or holds the most files.',
  })
  uploadEvidence(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file: UploadedDocument | undefined,
  ): Promise<TimesheetEvidenceFile> {
    return this.timesheets.uploadEvidence(user, id, file);
  }

  @Get(':id/evidence/:evidenceId')
  @RequirePermission('timesheets', 'view')
  @ApiProduces(...EMPLOYEE_DOCUMENT_MIME_TYPES)
  @ApiOkResponse({
    description: 'The evidence file, as an attachment.',
    schema: { type: 'string', format: 'binary' },
  })
  @ApiNotFoundResponse({
    description: 'No such timesheet or file, or not yours.',
  })
  async downloadEvidence(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('evidenceId', ParseUUIDPipe) evidenceId: string,
  ): Promise<StreamableFile> {
    return storedFileDownload(
      await this.timesheets.downloadEvidence(user, id, evidenceId),
    );
  }

  @Post(':id/client-approval')
  @RequirePermission('timesheets', 'approve')
  @ApiCreatedResponse({ type: TimesheetResponse })
  @ApiBadRequestResponse({
    description: 'No evidence attached, or the approval date is out of range.',
  })
  @ApiNotFoundResponse({ description: 'Timesheet not found, or not yours.' })
  @ApiConflictResponse({ description: 'The timesheet is not verified.' })
  approve(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ApproveTimesheetDto,
  ): Promise<TimesheetResponse> {
    return this.timesheets.approve(user, id, body);
  }
}
