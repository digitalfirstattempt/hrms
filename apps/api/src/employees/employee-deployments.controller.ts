import {
  Body,
  Controller,
  Get,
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
import { CreateDeploymentDto } from './dto/create-deployment.dto.js';
import {
  DeploymentPage,
  DeploymentResponse,
} from './dto/deployment.response.js';
import { ListDeploymentsQuery } from './dto/list-deployments.query.js';
import { UpdateDeploymentDto } from './dto/update-deployment.dto.js';
import { EmployeeDeploymentsService } from './employee-deployments.service.js';

/**
 * Deployed employee mapping (T-897, F-164, D-270). Owner, Manager and Accounts read (Manager: the
 * clients they run, out of scope is 404); only the Owner and Managers write. TL and Recruiter get 403.
 */
@Controller('deployments')
@Roles('BOSS', 'MANAGER', 'ACCOUNTS')
export class EmployeeDeploymentsController {
  constructor(private readonly deployments: EmployeeDeploymentsService) {}

  @Get()
  @ApiOkResponse({ type: DeploymentPage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListDeploymentsQuery,
  ): Promise<DeploymentPage> {
    return this.deployments.list(user, query);
  }

  @Post()
  @Roles('BOSS', 'MANAGER')
  @ApiCreatedResponse({ type: DeploymentResponse })
  @ApiBadRequestResponse({ description: 'Invalid input or dates.' })
  @ApiNotFoundResponse({
    description: 'Client, employee or contract not found, or not yours.',
  })
  @ApiConflictResponse({ description: 'The employee is already deployed.' })
  create(
    @CurrentUser() user: SessionUser,
    @Body() body: CreateDeploymentDto,
  ): Promise<DeploymentResponse> {
    return this.deployments.create(user, body);
  }

  @Patch(':id')
  @Roles('BOSS', 'MANAGER')
  @ApiOkResponse({ type: DeploymentResponse })
  @ApiBadRequestResponse({ description: 'Invalid input or dates.' })
  @ApiNotFoundResponse({
    description: 'Deployment or contract not found, or not yours.',
  })
  @ApiConflictResponse({
    description:
      'Already ended, or the employee has another active deployment.',
  })
  update(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateDeploymentDto,
  ): Promise<DeploymentResponse> {
    return this.deployments.update(user, id, body);
  }
}
