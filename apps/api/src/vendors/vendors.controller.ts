import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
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
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { CreateVendorDto } from './dto/create-vendor.dto.js';
import { ListVendorsQuery } from './dto/list-vendors.query.js';
import { UpdateVendorDto } from './dto/update-vendor.dto.js';
import { VendorPage, VendorResponse } from './dto/vendor.response.js';
import { VendorsService } from './vendors.service.js';

/**
 * Vendors, the partner agencies (T-307, D-038), for staff. Roles match the Vendors `NavItem`:
 * Owner, Manager and Accounts read; Accounts is read-only, so writes are Owner and Manager.
 * Rows follow `vendorScope` (a Manager's own vendors); out of scope = 404.
 */
@Controller('vendors')
export class VendorsController {
  constructor(private readonly vendors: VendorsService) {}

  @Get()
  @Roles('BOSS', 'MANAGER', 'ACCOUNTS')
  @ApiOkResponse({ type: VendorPage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListVendorsQuery,
  ): Promise<VendorPage> {
    return this.vendors.list(user, query);
  }

  @Get(':id')
  @Roles('BOSS', 'MANAGER', 'ACCOUNTS')
  @ApiOkResponse({ type: VendorResponse })
  @ApiNotFoundResponse({ description: 'Not found or outside your vendors.' })
  findOne(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<VendorResponse> {
    return this.vendors.findOne(user, id);
  }

  @Post()
  @Roles('BOSS', 'MANAGER')
  @ApiCreatedResponse({ type: VendorResponse })
  @ApiBadRequestResponse({ description: 'Invalid input or manager.' })
  @ApiForbiddenResponse({ description: 'A Manager named another manager.' })
  create(
    @CurrentUser() user: SessionUser,
    @Body() body: CreateVendorDto,
  ): Promise<VendorResponse> {
    return this.vendors.create(user, body);
  }

  @Patch(':id')
  @Roles('BOSS', 'MANAGER')
  @ApiOkResponse({ type: VendorResponse })
  @ApiBadRequestResponse({ description: 'Invalid input or manager.' })
  @ApiForbiddenResponse({ description: 'A Manager named another manager.' })
  @ApiNotFoundResponse({ description: 'Not found or outside your vendors.' })
  update(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateVendorDto,
  ): Promise<VendorResponse> {
    return this.vendors.update(user, id, body);
  }

  @Post(':id/archive')
  @Roles('BOSS', 'MANAGER')
  @HttpCode(200)
  @ApiOkResponse({ type: VendorResponse })
  @ApiNotFoundResponse({ description: 'Not found or outside your vendors.' })
  archive(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<VendorResponse> {
    return this.vendors.archive(user, id);
  }
}
