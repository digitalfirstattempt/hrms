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
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { AssetsService } from './assets.service.js';
import { AssetPage, AssetResponse } from './dto/asset.response.js';
import { CreateAssetDto } from './dto/create-asset.dto.js';
import { ListAssetsQuery } from './dto/list-assets.query.js';

/**
 * The company's assets (T-774, F-053, D-105): the stock a Manager or the Owner hands out from an
 * employee's Assets tab. No page of its own, so no `NavItem`. Module `assets` of the permission
 * builder (view, create, delete = archive; default `ASSET_ROLES`: Owner and Manager; T-2125, D-2340).
 */
@Controller('assets')
export class AssetsController {
  constructor(private readonly assets: AssetsService) {}

  @Get()
  @RequirePermission('assets', 'view')
  @ApiOkResponse({ type: AssetPage })
  @ApiForbiddenResponse({ description: 'Only the Owner and Managers.' })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListAssetsQuery,
  ): Promise<AssetPage> {
    return this.assets.list(user, query);
  }

  @Post()
  @RequirePermission('assets', 'create')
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
  @RequirePermission('assets', 'delete')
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
