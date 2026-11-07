import {
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { AllowWhenLapsed } from '../subscriptions/agency-access.js';
import { OWNER_ROLE } from '@fa/shared';
import { CurrentSessionId, CurrentUser } from './current-user.decorator.js';
import {
  DeviceSessionPage,
  ListLoginRecordsQuery,
  LoginRecordPage,
} from './dto/session-security.dto.js';
import { SessionUser } from './dto/session-user.response.js';
import { Roles } from './roles.decorator.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { SessionSecurityService } from './session-security.service.js';

/**
 * Active devices and login records (T-867, D-174, D-175). Devices and the sign-in history are
 * the caller's own, any role; the company-wide history is the Owner's.
 */
@Controller()
@AllowWhenLapsed()
export class SessionSecurityController {
  constructor(private readonly security: SessionSecurityService) {}

  @Get('auth/sessions')
  @ApiOkResponse({ type: DeviceSessionPage })
  sessions(
    @CurrentUser() user: SessionUser,
    @CurrentSessionId() sessionId: string,
    @Query() query: PaginationQuery,
  ): Promise<DeviceSessionPage> {
    return this.security.listSessions(user, sessionId, query);
  }

  /** Signs every other device out; this one stays. */
  @Post('auth/sessions/revoke-others')
  @HttpCode(204)
  @ApiNoContentResponse()
  revokeOthers(
    @CurrentUser() user: SessionUser,
    @CurrentSessionId() sessionId: string,
  ): Promise<void> {
    return this.security.revokeOthers(user, sessionId);
  }

  @Post('auth/sessions/:id/revoke')
  @HttpCode(204)
  @ApiNoContentResponse()
  @ApiBadRequestResponse({ description: 'The id is this device: sign out.' })
  @ApiNotFoundResponse({ description: 'Not one of your signed-in devices.' })
  revoke(
    @CurrentUser() user: SessionUser,
    @CurrentSessionId() sessionId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    return this.security.revoke(user, sessionId, id);
  }

  @Get('auth/login-records')
  @ApiOkResponse({ type: LoginRecordPage })
  ownRecords(
    @CurrentUser() user: SessionUser,
    @Query() query: ListLoginRecordsQuery,
  ): Promise<LoginRecordPage> {
    return this.security.ownRecords(user, query);
  }

  @Get('login-records')
  @Roles(OWNER_ROLE)
  @ApiOkResponse({ type: LoginRecordPage })
  allRecords(
    @CurrentUser() user: SessionUser,
    @Query() query: ListLoginRecordsQuery,
  ): Promise<LoginRecordPage> {
    return this.security.allRecords(user, query);
  }
}
