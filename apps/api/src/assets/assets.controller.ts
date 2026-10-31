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
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { ASSET_ROLES } from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { AssetsService } from './assets.service.js';
import { AssetPage, AssetResponse } from './dto/asset.response.js';
import { CreateAssetDto } from './dto/create-asset.dto.js';
import { ListAssetsQuery } from './dto/list-assets.query.js';

/**
 * The company's assets (T-774, F-053, D-102): the stock a Manager or the Owner hands out from an
 * employee's Assets tab. No page of its own, so no `NavItem`. `@Roles(...ASSET_ROLES)` on the
 * whole controller (Owner and Manager).
 */
@Controller('assets')
@Roles(...ASSET_ROLES)
export class AssetsController {
  constructor(private readonly assets: AssetsService) {}

  @Get()
  @ApiOkResponse({ type: AssetPage })
  @ApiForbiddenResponse({ description: 'Only the Owner and Managers.' })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListAssetsQuery,
  ): Promise<AssetPage> {
    return this.assets.list(user, query);
  }

  @Post()
  @ApiCreatedResponse({ type: AssetResponse })
  @ApiBadRequestResponse({ description: 'A field is missing or too long.' })
  @ApiConflictResponse({ description: 'A live asset has this tag already.' })
  @ApiForbiddenResponse({ description: 'Only the Owner and Managers.' })
  create(
    @CurrentUser() user: SessionUser,
    @Body() dto: CreateAssetDto,
  ): Promise<AssetResponse> {
    return this.assets.create(user, dto);
  }

  @Post(':id/archive')
  @HttpCode(204)
  @ApiNoContentResponse({ description: 'The asset is archived.' })
  @ApiConflictResponse({ description: 'Someone still holds this asset.' })
  @ApiForbiddenResponse({ description: 'Only the Owner and Managers.' })
  @ApiNotFoundResponse({ description: 'No such asset, or already archived.' })
  archive(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    return this.assets.archive(user, id);
  }
}
