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
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { ListVendorSeatsQuery } from '../vendor-portal/dto/list-vendor-seats.query.js';
import { ResetVendorSeatPasswordDto } from '../vendor-portal/dto/vendor-seat.dto.js';
import {
  VendorSeatPage,
  VendorSeatResponse,
} from '../vendor-portal/dto/vendor-seat.response.js';
import { ListVendorSeatEventsQuery } from './dto/list-vendor-seat-events.query.js';
import { VendorSeatEventPage } from './dto/vendor-seat-event.response.js';
import { VendorSeatsService } from './vendor-seats.service.js';

/**
 * Staff view of a vendor's recruiter seats (T-1140, F-153, D-430 to D-432). Owner and Manager; the vendor is read with
 * `vendorScope` (a Manager's own vendors, out of scope 404). Not `@VendorSeatAllowed()`: this is the staff API, a
 * different principal from the vendor portal. Staff cannot make a seat (D-371).
 */
@Controller('vendors/:vendorId/seats')
@ApiForbiddenResponse({ description: 'Only the Owner and Managers.' })
@ApiNotFoundResponse({
  description: 'Vendor or seat not found, or outside your vendors.',
})
export class VendorSeatsController {
  constructor(private readonly seats: VendorSeatsService) {}

  @Get()
  @RequirePermission('vendor_logins', 'view')
  @ApiOkResponse({ type: VendorSeatPage })
  list(
    @CurrentUser() user: SessionUser,
    @Param('vendorId', ParseUUIDPipe) vendorId: string,
    @Query() query: ListVendorSeatsQuery,
  ): Promise<VendorSeatPage> {
    return this.seats.list(user, vendorId, query);
  }

  /** The seat audit trail of this vendor, newest first (`seatId` narrows it to one seat). Declared before `:seatId`. */
  @Get('events')
  @RequirePermission('vendor_logins', 'view')
  @ApiOkResponse({ type: VendorSeatEventPage })
  events(
    @CurrentUser() user: SessionUser,
    @Param('vendorId', ParseUUIDPipe) vendorId: string,
    @Query() query: ListVendorSeatEventsQuery,
  ): Promise<VendorSeatEventPage> {
    return this.seats.events(user, vendorId, query);
  }

  /** Sets a new password; the seat's open sessions end. */
  @Post(':seatId/password')
  @RequirePermission('vendor_logins', 'edit')
  @HttpCode(200)
  @ApiOkResponse({ type: VendorSeatResponse })
  @ApiBadRequestResponse({ description: 'Invalid password.' })
  resetPassword(
    @CurrentUser() user: SessionUser,
    @Param('vendorId', ParseUUIDPipe) vendorId: string,
    @Param('seatId', ParseUUIDPipe) seatId: string,
    @Body() body: ResetVendorSeatPasswordDto,
  ): Promise<VendorSeatResponse> {
    return this.seats.resetPassword(user, vendorId, seatId, body);
  }

  /** Switches the seat off: it cannot sign in and its sessions end. Its candidates stay. */
  @Post(':seatId/disable')
  @RequirePermission('vendor_logins', 'edit')
  @HttpCode(200)
  @ApiOkResponse({ type: VendorSeatResponse })
  disable(
    @CurrentUser() user: SessionUser,
    @Param('vendorId', ParseUUIDPipe) vendorId: string,
    @Param('seatId', ParseUUIDPipe) seatId: string,
  ): Promise<VendorSeatResponse> {
    return this.seats.disable(user, vendorId, seatId);
  }

  @Post(':seatId/enable')
  @RequirePermission('vendor_logins', 'edit')
  @HttpCode(200)
  @ApiOkResponse({ type: VendorSeatResponse })
  enable(
    @CurrentUser() user: SessionUser,
    @Param('vendorId', ParseUUIDPipe) vendorId: string,
    @Param('seatId', ParseUUIDPipe) seatId: string,
  ): Promise<VendorSeatResponse> {
    return this.seats.enable(user, vendorId, seatId);
  }
}
