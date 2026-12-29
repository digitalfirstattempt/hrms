import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseEnumPipe,
  ParseUUIDPipe,
  Put,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiParam,
} from '@nestjs/swagger';
import { STAFFING_EXTRA_KINDS, type StaffingExtraKind } from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { SetExtraDefaultDto } from './dto/staffing-extra.dto.js';
import {
  ExtraDefaultList,
  ExtraDefaultResponse,
} from './dto/staffing-extra.response.js';
import { StaffingExtrasService } from './staffing-extras.service.js';

/**
 * A client's standing treatment per kind of extra (T-1201, D-964): only where the record form starts. Reads: Owner, the
 * client's Manager and Accounts; writes: Owner and Accounts. A client outside the caller's scope is 404.
 */
@Controller('clients/:clientId/staffing-extra-defaults')
export class StaffingExtraDefaultsController {
  constructor(private readonly extras: StaffingExtrasService) {}

  @Get()
  @RequirePermission('staffing_extras', 'view')
  @ApiOkResponse({ type: ExtraDefaultList })
  @ApiNotFoundResponse({ description: 'Not found or outside your clients.' })
  list(
    @CurrentUser() user: SessionUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
  ): Promise<ExtraDefaultList> {
    return this.extras.defaults(user, clientId);
  }

  @Put()
  @RequirePermission('staffing_extras', 'edit')
  @ApiOkResponse({ type: ExtraDefaultResponse })
  @ApiBadRequestResponse({ description: 'The treatment does not fit.' })
  @ApiNotFoundResponse({ description: 'Not found or outside your clients.' })
  set(
    @CurrentUser() user: SessionUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Body() body: SetExtraDefaultDto,
  ): Promise<ExtraDefaultResponse> {
    return this.extras.setDefault(user, clientId, body);
  }

  @Delete(':kind')
  @HttpCode(204)
  @RequirePermission('staffing_extras', 'edit')
  @ApiParam({ name: 'kind', enum: STAFFING_EXTRA_KINDS })
  @ApiNoContentResponse({ description: 'The shipped start applies again.' })
  @ApiNotFoundResponse({ description: 'Not found or outside your clients.' })
  async clear(
    @CurrentUser() user: SessionUser,
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Param('kind', new ParseEnumPipe(STAFFING_EXTRA_KINDS))
    kind: StaffingExtraKind,
  ): Promise<void> {
    await this.extras.clearDefault(user, clientId, kind);
  }
}
