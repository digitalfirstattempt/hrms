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
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { SubmitVendorDraftDto } from './dto/vendor-agreement-terms.dto.js';
import {
  ListVendorDraftsQuery,
  ResumeVendorDraftDto,
  SaveVendorDraftDto,
} from './dto/vendor-draft.dto.js';
import {
  VendorDraftLinkResponse,
  VendorDraftPage,
  VendorDraftResponse,
} from './dto/vendor-draft.response.js';
import { VendorResponse } from './dto/vendor.response.js';
import { VendorDraftsService } from './vendor-drafts.service.js';

const NOT_FOUND = 'Not found or not yours.';
const ENDED = 'The draft is submitted, discarded or expired.';

/**
 * Save and resume of the add-vendor wizard (T-875, F-142, D-384). Owner and Manager, the roles that can add a
 * vendor; the Owner reaches every draft, a Manager their own. Listed before `VendorsController` in the module so
 * `drafts` is never read as a vendor id.
 */
@Controller('vendors/drafts')
export class VendorDraftsController {
  constructor(private readonly drafts: VendorDraftsService) {}

  @Post()
  @RequirePermission('vendors', 'create')
  @ApiCreatedResponse({ type: VendorDraftResponse })
  @ApiConflictResponse({ description: 'Too many open drafts.' })
  create(
    @CurrentUser() user: SessionUser,
    @Body() body: SaveVendorDraftDto,
  ): Promise<VendorDraftResponse> {
    return this.drafts.create(user, body);
  }

  @Get()
  @RequirePermission('vendors', 'create')
  @ApiOkResponse({ type: VendorDraftPage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListVendorDraftsQuery,
  ): Promise<VendorDraftPage> {
    return this.drafts.list(user, query);
  }

  @Post('resume')
  @RequirePermission('vendors', 'create')
  @HttpCode(200)
  @ApiOkResponse({ type: VendorDraftResponse })
  @ApiNotFoundResponse({ description: 'The link is not valid.' })
  resume(
    @CurrentUser() user: SessionUser,
    @Body() body: ResumeVendorDraftDto,
  ): Promise<VendorDraftResponse> {
    return this.drafts.resume(user, body.token);
  }

  @Get(':id')
  @RequirePermission('vendors', 'create')
  @ApiOkResponse({ type: VendorDraftResponse })
  @ApiNotFoundResponse({ description: NOT_FOUND })
  findOne(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<VendorDraftResponse> {
    return this.drafts.findOne(user, id);
  }

  @Put(':id')
  @RequirePermission('vendors', 'create')
  @ApiOkResponse({ type: VendorDraftResponse })
  @ApiNotFoundResponse({ description: NOT_FOUND })
  @ApiConflictResponse({ description: ENDED })
  save(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: SaveVendorDraftDto,
  ): Promise<VendorDraftResponse> {
    return this.drafts.save(user, id, body);
  }

  @Post(':id/link')
  @RequirePermission('vendors', 'create')
  @HttpCode(200)
  @ApiOkResponse({ type: VendorDraftLinkResponse })
  @ApiNotFoundResponse({ description: NOT_FOUND })
  @ApiConflictResponse({ description: ENDED })
  issueLink(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<VendorDraftLinkResponse> {
    return this.drafts.issueLink(user, id);
  }

  @Post(':id/link/revoke')
  @RequirePermission('vendors', 'create')
  @HttpCode(200)
  @ApiOkResponse({ type: VendorDraftResponse })
  @ApiNotFoundResponse({ description: NOT_FOUND })
  revokeLink(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<VendorDraftResponse> {
    return this.drafts.revokeLink(user, id);
  }

  @Post(':id/discard')
  @RequirePermission('vendors', 'create')
  @HttpCode(200)
  @ApiOkResponse({ type: VendorDraftResponse })
  @ApiNotFoundResponse({ description: NOT_FOUND })
  @ApiConflictResponse({ description: ENDED })
  discard(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<VendorDraftResponse> {
    return this.drafts.discard(user, id);
  }

  @Post(':id/submit')
  @RequirePermission('vendors', 'create')
  @ApiCreatedResponse({ type: VendorResponse })
  @ApiNotFoundResponse({ description: NOT_FOUND })
  @ApiConflictResponse({ description: ENDED })
  submit(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: SubmitVendorDraftDto,
  ): Promise<VendorResponse> {
    return this.drafts.submit(user, id, body);
  }
}
