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
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { VendorMainOnly, VendorPortal } from '../auth/audience.decorator.js';
import { CurrentVendor } from '../auth/current-vendor.decorator.js';
import type { VendorSession } from '../auth/vendor-session.js';
import { ListVendorSeatsQuery } from './dto/list-vendor-seats.query.js';
import {
  CreateVendorSeatDto,
  ResetVendorSeatPasswordDto,
} from './dto/vendor-seat.dto.js';
import {
  VendorSeatPage,
  VendorSeatResponse,
} from './dto/vendor-seat.response.js';
import { VendorPortalSeatsService } from './vendor-portal-seats.service.js';

/**
 * The vendor's recruiter seats (T-886, D-369). Main login only: a seat gets 403. A seat signs in
 * with its own email and password and sees only the candidates it added.
 */
@Controller('vendor-portal/seats')
@VendorPortal()
@VendorMainOnly()
@ApiUnauthorizedResponse({ description: 'No valid vendor session.' })
@ApiForbiddenResponse({ description: 'Only the main vendor login.' })
export class VendorPortalSeatsController {
  constructor(private readonly seats: VendorPortalSeatsService) {}

  @Get()
  @ApiOkResponse({ type: VendorSeatPage })
  list(
    @CurrentVendor() vendor: VendorSession,
    @Query() query: ListVendorSeatsQuery,
  ): Promise<VendorSeatPage> {
    return this.seats.list(vendor, query);
  }

  @Post()
  @ApiCreatedResponse({ type: VendorSeatResponse })
  @ApiBadRequestResponse({ description: 'Invalid input.' })
  @ApiConflictResponse({
    description: 'The email is already a login, or the seat limit is reached.',
  })
  create(
    @CurrentVendor() vendor: VendorSession,
    @Body() body: CreateVendorSeatDto,
  ): Promise<VendorSeatResponse> {
    return this.seats.create(vendor, body);
  }

  /** Sets a new password; the seat's open sessions end. */
  @Post(':id/password')
  @HttpCode(200)
  @ApiOkResponse({ type: VendorSeatResponse })
  @ApiNotFoundResponse({ description: 'Not one of your seats.' })
  resetPassword(
    @CurrentVendor() vendor: VendorSession,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ResetVendorSeatPasswordDto,
  ): Promise<VendorSeatResponse> {
    return this.seats.resetPassword(vendor, id, body);
  }

  /** Switches the seat off: it cannot sign in and its sessions end. Its candidates stay. */
  @Post(':id/disable')
  @HttpCode(200)
  @ApiOkResponse({ type: VendorSeatResponse })
  @ApiNotFoundResponse({ description: 'Not one of your seats.' })
  disable(
    @CurrentVendor() vendor: VendorSession,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<VendorSeatResponse> {
    return this.seats.disable(vendor, id);
  }

  @Post(':id/enable')
  @HttpCode(200)
  @ApiOkResponse({ type: VendorSeatResponse })
  @ApiNotFoundResponse({ description: 'Not one of your seats.' })
  enable(
    @CurrentVendor() vendor: VendorSession,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<VendorSeatResponse> {
    return this.seats.enable(vendor, id);
  }
}
