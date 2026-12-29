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
} from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import {
  ClearVisibilityOverrideDto,
  SetVisibilityOverrideDto,
  VendorRankingQuery,
  VisibilityOverridesQuery,
} from './dto/vendor-visibility.dto.js';
import {
  JobVisibilityResponse,
  VendorRankingPage,
} from './dto/vendor-visibility.response.js';
import { VendorVisibilityService } from './vendor-visibility.service.js';

/**
 * Performance-based job visibility, staff side (T-883, F-150, D-360 to D-362): the ranking behind
 * the Owner's rule, and the overrides of one published job. Owner and Manager; a Manager only
 * inside their own clients' jobs and their own vendors (404 outside). The vendor portal has no route here.
 */
@ApiTags('vendor-visibility')
@Controller()
export class VendorVisibilityController {
  constructor(private readonly visibility: VendorVisibilityService) {}

  /** Vendors by success rate with their tier under the current rule. */
  @Get('vendor-visibility/ranking')
  @RequirePermission('vendor_visibility', 'view')
  @ApiOkResponse({ type: VendorRankingPage })
  ranking(
    @CurrentUser() user: SessionUser,
    @Query() query: VendorRankingQuery,
  ): Promise<VendorRankingPage> {
    return this.visibility.ranking(user, query);
  }

  /** The rule, the publication time and the overrides of one job. */
  @Get('requirements/:id/vendor-visibility')
  @RequirePermission('vendor_visibility', 'view')
  @ApiOkResponse({ type: JobVisibilityResponse })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  forJob(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: VisibilityOverridesQuery,
  ): Promise<JobVisibilityResponse> {
    return this.visibility.forJob(user, id, query);
  }

  /** Show a published job to a vendor (or all) now, or hold it back, with a reason. */
  @Put('requirements/:id/vendor-visibility')
  @RequirePermission('vendor_visibility', 'edit')
  @ApiOkResponse({ type: JobVisibilityResponse })
  @ApiNotFoundResponse({
    description: 'Job or vendor not found or outside your scope.',
  })
  @ApiConflictResponse({
    description:
      'The job is not published, or the override is already in place.',
  })
  set(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: SetVisibilityOverrideDto,
  ): Promise<JobVisibilityResponse> {
    return this.visibility.set(user, id, body);
  }

  /** Remove an override, with a reason. */
  @Post('requirements/:id/vendor-visibility/clear')
  @RequirePermission('vendor_visibility', 'edit')
  @HttpCode(200)
  @ApiOkResponse({ type: JobVisibilityResponse })
  @ApiNotFoundResponse({
    description: 'Job or vendor not found or outside your scope.',
  })
  @ApiConflictResponse({ description: 'There is no override to clear.' })
  clear(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ClearVisibilityOverrideDto,
  ): Promise<JobVisibilityResponse> {
    return this.visibility.clear(user, id, body);
  }
}
