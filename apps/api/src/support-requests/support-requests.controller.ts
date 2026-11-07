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
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { AllowWhenLapsed } from '../subscriptions/agency-access.js';
import { SUPPORT_REQUEST_ROLES } from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { isPlatformOperator } from '../common/agency.js';
import {
  AssignSupportRequestDto,
  ListPlatformSupportRequestsQuery,
  ListSupportRequestsQuery,
  RaiseSupportRequestDto,
  ResolveSupportRequestDto,
  SupportRequestNoteDto,
} from './dto/support-request.dto.js';
import {
  SupportAccessResponse,
  SupportPerson,
  SupportRequestPage,
  SupportRequestResponse,
} from './dto/support-request.response.js';
import { PlatformSupportService } from './platform-support.service.js';
import { SupportRequestsService } from './support-requests.service.js';

/**
 * SaaS support desk, agency side (T-828, F-095, D-700). `SUPPORT_REQUEST_ROLES` (Owner, Manager, Accounts) raise,
 * read and withdraw; `supportRequestScope` narrows what each sees to the agency (a Manager or Accounts person: their
 * own). A request outside it is 404.
 */
@Controller('support-requests')
@AllowWhenLapsed()
@Roles(...SUPPORT_REQUEST_ROLES)
export class SupportRequestsController {
  constructor(private readonly requests: SupportRequestsService) {}

  /** Which views to offer; declared before `:id`. */
  @Get('access')
  @ApiOkResponse({ type: SupportAccessResponse })
  access(@CurrentUser() user: SessionUser): SupportAccessResponse {
    return { agency: true, platform: isPlatformOperator(user) };
  }

  @Get()
  @ApiOkResponse({ type: SupportRequestPage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListSupportRequestsQuery,
  ): Promise<SupportRequestPage> {
    return this.requests.list(user, query);
  }

  @Get(':id')
  @ApiOkResponse({ type: SupportRequestResponse })
  @ApiNotFoundResponse({ description: 'Request not found or not yours.' })
  get(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<SupportRequestResponse> {
    return this.requests.get(user, id);
  }

  @Post()
  @ApiCreatedResponse({ type: SupportRequestResponse })
  @ApiConflictResponse({ description: 'Too many open requests.' })
  raise(
    @CurrentUser() user: SessionUser,
    @Body() body: RaiseSupportRequestDto,
  ): Promise<SupportRequestResponse> {
    return this.requests.raise(user, body);
  }

  @Post(':id/withdraw')
  @HttpCode(200)
  @ApiOkResponse({ type: SupportRequestResponse })
  @ApiNotFoundResponse({ description: 'Request not found or not yours.' })
  @ApiConflictResponse({ description: 'Already ended.' })
  withdraw(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: SupportRequestNoteDto,
  ): Promise<SupportRequestResponse> {
    return this.requests.withdraw(user, id, body);
  }
}

/**
 * The platform's side of the same desk: every agency's requests. `@Roles('BOSS')` is the first gate; the service then
 * requires a platform admin (`isPlatformOperator`, D-770), so an agency's own Owner, and an unflagged Owner of the platform agency, get 403 here.
 */
@Controller('platform/support-requests')
@Roles('BOSS')
export class PlatformSupportController {
  constructor(private readonly platform: PlatformSupportService) {}

  /** The people a request can be assigned to; declared before `:id`. */
  @Get('operators')
  @ApiOkResponse({ type: [SupportPerson] })
  @ApiForbiddenResponse({ description: 'Not a platform operator.' })
  operators(@CurrentUser() user: SessionUser): Promise<SupportPerson[]> {
    return this.platform.operators(user);
  }

  @Get()
  @ApiOkResponse({ type: SupportRequestPage })
  @ApiForbiddenResponse({ description: 'Not a platform operator.' })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListPlatformSupportRequestsQuery,
  ): Promise<SupportRequestPage> {
    return this.platform.list(user, query);
  }

  @Get(':id')
  @ApiOkResponse({ type: SupportRequestResponse })
  @ApiForbiddenResponse({ description: 'Not a platform operator.' })
  @ApiNotFoundResponse({ description: 'No such request.' })
  get(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<SupportRequestResponse> {
    return this.platform.get(user, id);
  }

  @Post(':id/start')
  @HttpCode(200)
  @ApiOkResponse({ type: SupportRequestResponse })
  @ApiConflictResponse({ description: 'Not open any more.' })
  start(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: SupportRequestNoteDto,
  ): Promise<SupportRequestResponse> {
    return this.platform.start(user, id, body);
  }

  @Post(':id/assign')
  @HttpCode(200)
  @ApiOkResponse({ type: SupportRequestResponse })
  @ApiConflictResponse({ description: 'Ended, or no change.' })
  assign(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: AssignSupportRequestDto,
  ): Promise<SupportRequestResponse> {
    return this.platform.assign(user, id, body);
  }

  @Post(':id/resolve')
  @HttpCode(200)
  @ApiOkResponse({ type: SupportRequestResponse })
  @ApiConflictResponse({ description: 'Already ended.' })
  resolve(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ResolveSupportRequestDto,
  ): Promise<SupportRequestResponse> {
    return this.platform.resolve(user, id, body);
  }
}
