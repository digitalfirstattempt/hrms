import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { VENDOR_BROADCAST_ROLES } from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { CreateVendorBroadcastDto } from './dto/create-vendor-broadcast.dto.js';
import {
  ListBroadcastRecipientsQuery,
  ListVendorBroadcastsQuery,
} from './dto/list-vendor-broadcasts.query.js';
import {
  VendorBroadcastPage,
  VendorBroadcastRecipientPage,
  VendorBroadcastSummary,
} from './dto/vendor-broadcast.response.js';
import { VendorBroadcastsService } from './vendor-broadcasts.service.js';

/** Staff side of vendor job broadcasts (T-890, D-300 to D-302): Owner and Manager send and read. */
@Controller('vendor-broadcasts')
@Roles(...VENDOR_BROADCAST_ROLES)
@ApiForbiddenResponse({ description: 'Your role may not use broadcasts.' })
export class VendorBroadcastsController {
  constructor(private readonly broadcasts: VendorBroadcastsService) {}

  @Get()
  @ApiOkResponse({ type: VendorBroadcastPage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListVendorBroadcastsQuery,
  ): Promise<VendorBroadcastPage> {
    return this.broadcasts.list(user, query);
  }

  @Post()
  @ApiCreatedResponse({ type: VendorBroadcastSummary })
  @ApiBadRequestResponse({
    description:
      'The job state does not fit the kind, or a vendor cannot be sent it.',
  })
  @ApiNotFoundResponse({
    description: 'The job or a vendor is not found or outside your scope.',
  })
  create(
    @CurrentUser() user: SessionUser,
    @Body() body: CreateVendorBroadcastDto,
  ): Promise<VendorBroadcastSummary> {
    return this.broadcasts.create(user, body);
  }

  @Get(':id')
  @ApiOkResponse({ type: VendorBroadcastSummary })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  findOne(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<VendorBroadcastSummary> {
    return this.broadcasts.findOne(user, id);
  }

  /** Who got this broadcast and who has opened it. */
  @Get(':id/recipients')
  @ApiOkResponse({ type: VendorBroadcastRecipientPage })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  recipients(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: ListBroadcastRecipientsQuery,
  ): Promise<VendorBroadcastRecipientPage> {
    return this.broadcasts.recipients(user, id, query);
  }
}
