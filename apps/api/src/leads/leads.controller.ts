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
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { CreateLeadDto } from './dto/create-lead.dto.js';
import { LeadPage, LeadResponse } from './dto/lead.response.js';
import { ListLeadsQuery } from './dto/list-leads.query.js';
import { UpdateLeadDto } from './dto/update-lead.dto.js';
import { LeadsService } from './leads.service.js';

/**
 * Leads, the sourcing inbox (T-306, D-029). Open to the `leads` `NavItem` roles (Owner, Manager,
 * TL); rows are limited by `leadScope` (out of scope = 404, archived = 404 on writes). A new lead
 * is owned by the caller; a converted lead's candidate is owned by whoever converted it.
 */
@Controller('leads')
@Roles('BOSS', 'MANAGER', 'TL')
export class LeadsController {
  constructor(private readonly leads: LeadsService) {}

  @Get()
  @ApiOkResponse({ type: LeadPage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListLeadsQuery,
  ): Promise<LeadPage> {
    return this.leads.list(user, query);
  }

  @Get(':id')
  @ApiOkResponse({ type: LeadResponse })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  findOne(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<LeadResponse> {
    return this.leads.findOne(user, id);
  }

  @Post()
  @ApiCreatedResponse({ type: LeadResponse })
  @ApiBadRequestResponse({ description: 'Invalid input.' })
  @ApiConflictResponse({ description: 'Another lead has this phone number.' })
  create(
    @CurrentUser() user: SessionUser,
    @Body() body: CreateLeadDto,
  ): Promise<LeadResponse> {
    return this.leads.create(user, body);
  }

  @Patch(':id')
  @ApiOkResponse({ type: LeadResponse })
  @ApiBadRequestResponse({ description: 'Invalid input.' })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  @ApiConflictResponse({
    description: 'Already a candidate, or another lead has this phone number.',
  })
  update(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateLeadDto,
  ): Promise<LeadResponse> {
    return this.leads.update(user, id, body);
  }

  @Post(':id/archive')
  @HttpCode(200)
  @ApiOkResponse({ type: LeadResponse })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  archive(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<LeadResponse> {
    return this.leads.archive(user, id);
  }

  @Post(':id/convert')
  @HttpCode(200)
  @ApiOkResponse({ type: LeadResponse })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  @ApiConflictResponse({
    description:
      'Already a candidate, or a candidate has this phone number or email.',
  })
  convert(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<LeadResponse> {
    return this.leads.convert(user, id);
  }
}
