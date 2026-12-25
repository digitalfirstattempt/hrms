import { LEAD_IMPORT_MAX_MB, LEAD_IMPORT_MAX_ROWS } from '@fa/shared';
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
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConsumes,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { AssignLeadDto } from './dto/assign-lead.dto.js';
import { CreateLeadDto } from './dto/create-lead.dto.js';
import { LeadAssignResponse } from './dto/lead-assign.response.js';
import { LeadChannelsQuery } from './dto/lead-channels.query.js';
import { LeadChannelsResponse } from './dto/lead-channels.response.js';
import { LeadImportResponse } from './dto/lead-import.response.js';
import { LeadPage, LeadResponse } from './dto/lead.response.js';
import { ListLeadsQuery } from './dto/list-leads.query.js';
import { UpdateLeadDto } from './dto/update-lead.dto.js';
import { LeadImportInterceptor } from './lead-import.interceptor.js';
import { LeadsService, type UploadedCsv } from './leads.service.js';

/**
 * Leads, the sourcing inbox (T-306, D-031). Module `leads` of the permission builder (T-2071, D-2330), by
 * default the `leads` `NavItem` roles (Owner, Manager, TL); rows are limited by `leadScope` (out of scope = 404,
 * archived = 404 on writes). A new lead is owned by the caller; a converted lead's candidate is owned by whoever
 * converted it.
 */
@Controller('leads')
export class LeadsController {
  constructor(private readonly leads: LeadsService) {}

  @Get()
  @RequirePermission('leads', 'view')
  @ApiOkResponse({ type: LeadPage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListLeadsQuery,
  ): Promise<LeadPage> {
    return this.leads.list(user, query);
  }

  /** Before the `:id` routes, so `channels` is not read as an id. */
  @Get('channels')
  @RequirePermission('leads', 'view')
  @ApiOkResponse({ type: LeadChannelsResponse })
  channels(
    @CurrentUser() user: SessionUser,
    @Query() query: LeadChannelsQuery,
  ): Promise<LeadChannelsResponse> {
    return this.leads.channels(user, query);
  }

  /** Before the `:id` routes, so `import` is not read as an id. */
  @Post('import')
  @RequirePermission('leads', 'create')
  @HttpCode(200)
  @UseInterceptors(LeadImportInterceptor)
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    description: `A UTF-8 CSV file, at most ${LEAD_IMPORT_MAX_MB} MB and ${LEAD_IMPORT_MAX_ROWS} rows. Header row required with name, phone and source; optional email, skills, experience_months, location, notes.`,
    schema: {
      type: 'object',
      required: ['file'],
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @ApiOkResponse({
    type: LeadImportResponse,
    description: 'Good rows are added as leads you own; the rest are listed.',
  })
  @ApiBadRequestResponse({
    description:
      'No file, not a CSV, a required column is missing, or too large or too many rows.',
  })
  importCsv(
    @CurrentUser() user: SessionUser,
    @UploadedFile() file: UploadedCsv | undefined,
  ): Promise<LeadImportResponse> {
    return this.leads.importCsv(user, file);
  }

  @Get(':id')
  @RequirePermission('leads', 'view')
  @ApiOkResponse({ type: LeadResponse })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  findOne(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<LeadResponse> {
    return this.leads.findOne(user, id);
  }

  @Post()
  @RequirePermission('leads', 'create')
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
  @RequirePermission('leads', 'edit')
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
  @RequirePermission('leads', 'delete')
  @HttpCode(200)
  @ApiOkResponse({ type: LeadResponse })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  archive(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<LeadResponse> {
    return this.leads.archive(user, id);
  }

  /** Makes a candidate, so a block on creating candidates closes it too. */
  @Post(':id/convert')
  @RequirePermission('leads', 'edit', {
    module: 'candidates',
    action: 'create',
  })
  @HttpCode(200)
  @ApiOkResponse({ type: LeadResponse })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  @ApiConflictResponse({
    description:
      'Already a candidate, a candidate you may not change has this phone number or email, or that candidate is marked do not contact or was contacted by someone else inside the cool-down.',
  })
  convert(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<LeadResponse> {
    return this.leads.convert(user, id);
  }

  /** Makes (or links, T-2488a) a candidate and makes a submission, so a block on creating candidates closes it too. */
  @Post(':id/assign')
  @RequirePermission('leads', 'assign', {
    module: 'candidates',
    action: 'create',
  })
  @HttpCode(200)
  @ApiOkResponse({ type: LeadAssignResponse })
  @ApiBadRequestResponse({
    description:
      'The requirement is not open or not yours to work on, or the candidate is not yours to put forward.',
  })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  @ApiConflictResponse({
    description:
      'A candidate you cannot work on has this phone number or email, the matching candidate may not be contacted now (do not contact, cool-down, live pipeline), or the candidate is already in the pipeline for this requirement.',
  })
  assign(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: AssignLeadDto,
  ): Promise<LeadAssignResponse> {
    return this.leads.assign(user, id, body);
  }
}
