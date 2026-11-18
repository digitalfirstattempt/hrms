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
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { EmployeeAssetsService } from './employee-assets.service.js';
import {
  AssetAssignmentPage,
  AssetAssignmentResponse,
} from './dto/asset-assignment.response.js';
import { AssignAssetDto } from './dto/assign-asset.dto.js';
import { ReturnAssetDto } from './dto/return-asset.dto.js';

/**
 * An employee's assets (T-774, F-053, D-105), the Assets tab of the employee sheet. Assign and
 * take back are `assets` assign (default `ASSET_ROLES`: Owner, Manager; T-2125, D-2340). The list
 * has no permission: the service lets those
 * roles read and everyone else only their own (403 for another person's).
 */
@Controller('employees/:id/assets')
export class EmployeeAssetsController {
  constructor(private readonly assets: EmployeeAssetsService) {}

  @Get()
  @ApiOkResponse({ type: AssetAssignmentPage })
  @ApiForbiddenResponse({
    description: 'Not your own assets, and not the Owner or a Manager.',
  })
  @ApiNotFoundResponse({
    description: "This person was not found, or is outside a Manager's reach.",
  })
  list(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PaginationQuery,
  ): Promise<AssetAssignmentPage> {
    return this.assets.list(user, id, query);
  }

  @Post()
  @RequirePermission('assets', 'assign')
  @ApiCreatedResponse({ type: AssetAssignmentResponse })
  @ApiBadRequestResponse({ description: 'No asset chosen, or a bad date.' })
  @ApiConflictResponse({ description: 'Someone holds this asset already.' })
  @ApiForbiddenResponse({ description: 'Only the Owner and Managers.' })
  @ApiNotFoundResponse({
    description: 'No such active person in your reach, or no such asset.',
  })
  assign(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AssignAssetDto,
  ): Promise<AssetAssignmentResponse> {
    return this.assets.assign(user, id, dto);
  }

  @Post(':assignmentId/return')
  @RequirePermission('assets', 'assign')
  @HttpCode(200)
  @ApiOkResponse({ type: AssetAssignmentResponse })
  @ApiBadRequestResponse({ description: 'A bad return date.' })
  @ApiConflictResponse({ description: 'The asset was already taken back.' })
  @ApiForbiddenResponse({ description: 'Only the Owner and Managers.' })
  @ApiNotFoundResponse({
    description: 'No such person in your reach, or no such assignment.',
  })
  takeBack(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('assignmentId', ParseUUIDPipe) assignmentId: string,
    @Body() dto: ReturnAssetDto,
  ): Promise<AssetAssignmentResponse> {
    return this.assets.takeBack(user, id, assignmentId, dto);
  }
}
