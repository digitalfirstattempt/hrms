import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Put,
  Query,
} from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { PaginationQuery } from '../common/pagination.query.js';
import {
  PlatformAdminChangePage,
  PlatformAdminListResponse,
  PlatformAdminResponse,
  SetPlatformAdminDto,
} from './dto/platform-admin.dto.js';
import { PlatformAdminsService } from './platform-admins.service.js';

/** Platform admins (T-1510, D-770). `@Roles('BOSS')` is the first gate; the service then requires a platform admin. */
@Controller('platform/admins')
@Roles('BOSS')
export class PlatformAdminsController {
  constructor(private readonly admins: PlatformAdminsService) {}

  @Get()
  @ApiOkResponse({ type: PlatformAdminListResponse })
  @ApiForbiddenResponse({ description: 'Only a platform admin.' })
  list(@CurrentUser() user: SessionUser): Promise<PlatformAdminListResponse> {
    return this.admins.list(user);
  }

  @Get('changes')
  @ApiOkResponse({ type: PlatformAdminChangePage })
  @ApiForbiddenResponse({ description: 'Only a platform admin.' })
  changes(
    @CurrentUser() user: SessionUser,
    @Query() query: PaginationQuery,
  ): Promise<PlatformAdminChangePage> {
    return this.admins.changes(user, query);
  }

  @Put(':userId')
  @ApiOkResponse({ type: PlatformAdminResponse })
  @ApiForbiddenResponse({ description: 'Only a platform admin.' })
  @ApiNotFoundResponse({ description: 'Person not found.' })
  @ApiConflictResponse({
    description: 'Not an Owner, no change, or the last platform admin.',
  })
  set(
    @CurrentUser() user: SessionUser,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Body() body: SetPlatformAdminDto,
  ): Promise<PlatformAdminResponse> {
    return this.admins.set(user, userId, body);
  }
}
