import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBadGatewayResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { CancelReplacementCaseDto } from './dto/cancel-replacement-case.dto.js';
import { ListReplacementCasesQuery } from './dto/list-replacement-cases.query.js';
import {
  LinkReplacementDto,
  OpenReplacementCaseDto,
} from './dto/open-replacement-case.dto.js';
import {
  ReplacementCasePage,
  ReplacementCaseResponse,
} from './dto/replacement-case.response.js';
import {
  ReplacementReminderAttemptPage,
  ReplacementReminderEmailResponse,
} from './dto/replacement-reminder-email.response.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { ReplacementCasesService } from './replacement-cases.service.js';
import { ReplacementReminderMailService } from './replacement-reminder-mail.service.js';

/**
 * Replacement cases (T-1650, D-1181). Reads: Owner, Manager, TL and the Recruiter (own placements); writes: Owner,
 * Manager and TL, all through the joining's data scope (404 outside it).
 */
@Controller('replacement-cases')
@ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
export class ReplacementCasesController {
  constructor(
    private readonly cases: ReplacementCasesService,
    private readonly reminderMail: ReplacementReminderMailService,
  ) {}

  @Post(':id/email-reminder')
  @HttpCode(200)
  @RequirePermission('replacement_reminders', 'create')
  @ApiOkResponse({ type: ReplacementReminderEmailResponse })
  @ApiConflictResponse({
    description: 'The case is closed, or email is not set up.',
  })
  @ApiBadGatewayResponse({ description: 'The mail server refused the email.' })
  emailReminder(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ReplacementReminderEmailResponse> {
    return this.reminderMail.send(user, id);
  }

  /** Every reminder email attempt of a case, newest first (T-1804). */
  @Get(':id/emails')
  @RequirePermission('replacement_cases', 'view')
  @ApiOkResponse({ type: ReplacementReminderAttemptPage })
  emails(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PaginationQuery,
  ): Promise<ReplacementReminderAttemptPage> {
    return this.cases.emails(user, id, query);
  }

  @Get()
  @RequirePermission('replacement_cases', 'view')
  @ApiOkResponse({ type: ReplacementCasePage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListReplacementCasesQuery,
  ): Promise<ReplacementCasePage> {
    return this.cases.list(user, query);
  }

  @Post()
  @RequirePermission('replacement_cases', 'create')
  @ApiCreatedResponse({ type: ReplacementCaseResponse })
  @ApiConflictResponse({ description: 'A case is already open for it.' })
  open(
    @CurrentUser() user: SessionUser,
    @Body() body: OpenReplacementCaseDto,
  ): Promise<ReplacementCaseResponse> {
    return this.cases.open(user, body.joiningId);
  }

  @Post(':id/link')
  @HttpCode(200)
  @RequirePermission('replacement_cases', 'edit')
  @ApiOkResponse({ type: ReplacementCaseResponse })
  @ApiConflictResponse({ description: 'The case is already closed.' })
  link(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: LinkReplacementDto,
  ): Promise<ReplacementCaseResponse> {
    return this.cases.link(user, id, body.replacementJoiningId);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @RequirePermission('replacement_cases', 'delete')
  @ApiOkResponse({ type: ReplacementCaseResponse })
  @ApiConflictResponse({ description: 'The case is already closed.' })
  cancel(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: CancelReplacementCaseDto,
  ): Promise<ReplacementCaseResponse> {
    return this.cases.cancel(user, id, body);
  }
}
