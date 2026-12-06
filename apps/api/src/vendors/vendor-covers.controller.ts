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
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { MANAGEMENT_ROLES } from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { VendorCoversService } from './vendor-covers.service.js';
import {
  VendorCoverPage,
  VendorCoverResponse,
  CreateVendorCoverDto,
} from './dto/vendor-cover.dto.js';

/** Vendor covers (recruiter cover) (T-2315, D-22315): Owner and Manager; the service checks which vendor and which cover. */
@Controller('vendors/:id/covers')
@Roles(...MANAGEMENT_ROLES)
export class VendorCoversController {
  constructor(private readonly covers: VendorCoversService) {}

  @Get()
  @ApiOkResponse({ type: VendorCoverPage })
  @ApiForbiddenResponse({ description: 'Only the Owner or a Manager.' })
  @ApiNotFoundResponse({ description: 'Not found or not yours.' })
  list(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PaginationQuery,
  ): Promise<VendorCoverPage> {
    return this.covers.list(user, id, query);
  }

  @Post()
  @ApiCreatedResponse({ type: VendorCoverResponse })
  @ApiBadRequestResponse({ description: 'Dates or person not allowed.' })
  @ApiNotFoundResponse({
    description: 'Not found or not a vendor in your scope.',
  })
  @ApiConflictResponse({ description: 'The vendor already has a cover.' })
  create(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: CreateVendorCoverDto,
  ): Promise<VendorCoverResponse> {
    return this.covers.create(user, id, body);
  }

  @Post(':coverId/cancel')
  @HttpCode(200)
  // Widened: the covering and the covered recruiter may end their own cover; the service checks who is involved.
  @Roles(...MANAGEMENT_ROLES, 'RECRUITER')
  @ApiOkResponse({ type: VendorCoverResponse })
  @ApiNotFoundResponse({ description: 'Not found or not your cover.' })
  @ApiConflictResponse({ description: 'Already finished.' })
  cancel(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('coverId', ParseUUIDPipe) coverId: string,
  ): Promise<VendorCoverResponse> {
    return this.covers.cancel(user, id, coverId);
  }
}
