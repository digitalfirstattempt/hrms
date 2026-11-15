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
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { ATTENDANCE_LEAD_ROLES } from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import {
  ApproveShortfallDto,
  ListShortfallsQuery,
  RejectShortfallDto,
  ShortfallPage,
  ShortfallResponse,
} from './dto/shortfall.dto.js';
import { ShortfallsService } from './shortfalls.service.js';

/**
 * Active-hours shortfalls (T-1634): leads see the days under target in their attendance scope; the
 * person's manager or the Owner approves (the day counts as a half day, with a remark, D-1726) or rejects them.
 */
@Controller('attendance/shortfalls')
@Roles(...ATTENDANCE_LEAD_ROLES)
export class ShortfallsController {
  constructor(private readonly shortfalls: ShortfallsService) {}

  @Get()
  @ApiOkResponse({ type: ShortfallPage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListShortfallsQuery,
  ): Promise<ShortfallPage> {
    return this.shortfalls.list(user, query);
  }

  @Post(':id/approve')
  @HttpCode(200)
  @ApiOkResponse({ type: ShortfallResponse })
  @ApiForbiddenResponse({ description: 'You may not decide this shortfall.' })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  @ApiConflictResponse({ description: 'No longer pending.' })
  approve(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ApproveShortfallDto,
  ): Promise<ShortfallResponse> {
    return this.shortfalls.decide(user, id, 'APPROVED', body.note);
  }

  @Post(':id/reject')
  @HttpCode(200)
  @ApiOkResponse({ type: ShortfallResponse })
  @ApiForbiddenResponse({ description: 'You may not decide this shortfall.' })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  @ApiConflictResponse({ description: 'No longer pending.' })
  reject(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: RejectShortfallDto,
  ): Promise<ShortfallResponse> {
    return this.shortfalls.decide(user, id, 'REJECTED', body.note);
  }
}
