import { Body, Controller, Get, HttpCode, Put, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { PERMISSION_ADMIN_ROLES } from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import {
  ListPermissionsQuery,
  MyPermissionsResponse,
  PermissionChangePage,
  PermissionOverridePage,
  SetPermissionDto,
  SetPermissionResponse,
} from './dto/permissions.dto.js';
import { PermissionsService } from './permissions.service.js';

/**
 * The permission builder (T-864, F-131, D-661). Reading and writing overrides is the Owner only; `GET /permissions/me`
 * is every signed-in person's own effective permissions (the web only hides things with it, the API enforces).
 */
@Controller('permissions')
export class PermissionsController {
  constructor(private readonly permissions: PermissionsService) {}

  @Get('me')
  @ApiOkResponse({ type: MyPermissionsResponse })
  mine(@CurrentUser() user: SessionUser): Promise<MyPermissionsResponse> {
    return this.permissions.mine(user);
  }

  @Get()
  @Roles(...PERMISSION_ADMIN_ROLES)
  @ApiOkResponse({ type: PermissionOverridePage })
  @ApiForbiddenResponse({ description: 'Only the Owner reads the overrides.' })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListPermissionsQuery,
  ): Promise<PermissionOverridePage> {
    return this.permissions.list(user, query);
  }

  @Get('changes')
  @Roles(...PERMISSION_ADMIN_ROLES)
  @ApiOkResponse({ type: PermissionChangePage })
  @ApiForbiddenResponse({ description: 'Only the Owner reads the history.' })
  changes(
    @CurrentUser() user: SessionUser,
    @Query() query: ListPermissionsQuery,
  ): Promise<PermissionChangePage> {
    return this.permissions.changes(user, query);
  }

  @Put()
  @HttpCode(200)
  @Roles(...PERMISSION_ADMIN_ROLES)
  @ApiOkResponse({ type: SetPermissionResponse })
  @ApiBadRequestResponse({
    description: 'Not a controlled action, no or both subjects, or the Owner.',
  })
  @ApiForbiddenResponse({ description: 'Only the Owner changes permissions.' })
  @ApiNotFoundResponse({ description: 'This person was not found.' })
  set(
    @CurrentUser() user: SessionUser,
    @Body() body: SetPermissionDto,
  ): Promise<SetPermissionResponse> {
    return this.permissions.set(user, body);
  }
}
