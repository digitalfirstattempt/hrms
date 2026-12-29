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
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { SetVendorRecruiterDto } from './dto/vendor-recruiter.dto.js';
import {
  MappedVendorPage,
  RecruiterVendorCountPage,
  VendorRecruiterResponse,
} from './dto/vendor-recruiter.response.js';
import { VendorRecruitersService } from './vendor-recruiters.service.js';

/**
 * Vendor to recruiter mapping (T-1902, D-1735). Its own path, so the static `counts` and `mine` never meet the vendor
 * controller's `:id`. The Owner and Managers map and count (the vendor through `vendorScope`, a Manager's recruiters
 * through `peopleScope`); a Recruiter reads only the vendors mapped to them.
 */
@Controller('vendor-recruiters')
export class VendorRecruitersController {
  constructor(private readonly recruiters: VendorRecruitersService) {}

  /** Each recruiter with the number of vendors they hold, and how many vendors are unmapped. */
  @Get('counts')
  @RequirePermission('vendor_recruiters', 'view')
  @ApiOkResponse({ type: RecruiterVendorCountPage })
  @ApiForbiddenResponse({ description: 'Only the Owner and Managers.' })
  counts(
    @CurrentUser() user: SessionUser,
    @Query() query: PaginationQuery,
  ): Promise<RecruiterVendorCountPage> {
    return this.recruiters.counts(user, query);
  }

  /** The vendors mapped to the signed-in recruiter, with their submissions, interviews, selections and joinings. */
  @Get('mine')
  @Roles('RECRUITER')
  @ApiOkResponse({ type: MappedVendorPage })
  @ApiForbiddenResponse({ description: 'Only Recruiters.' })
  mine(
    @CurrentUser() user: SessionUser,
    @Query() query: PaginationQuery,
  ): Promise<MappedVendorPage> {
    return this.recruiters.mine(user, query);
  }

  /** Maps the vendor to a recruiter, or takes the mapping off with `recruiterId: null`. */
  @Put(':vendorId')
  @RequirePermission('vendor_recruiters', 'assign')
  @ApiOkResponse({ type: VendorRecruiterResponse })
  @ApiBadRequestResponse({
    description:
      'Not an active recruiter in your team, or the vendor is not approved.',
  })
  @ApiForbiddenResponse({ description: 'Only the Owner and Managers.' })
  @ApiNotFoundResponse({ description: 'Not found or outside your vendors.' })
  @ApiConflictResponse({ description: 'Changed by someone else.' })
  set(
    @CurrentUser() user: SessionUser,
    @Param('vendorId', ParseUUIDPipe) vendorId: string,
    @Body() body: SetVendorRecruiterDto,
  ): Promise<VendorRecruiterResponse> {
    return this.recruiters.set(user, vendorId, body);
  }
}
