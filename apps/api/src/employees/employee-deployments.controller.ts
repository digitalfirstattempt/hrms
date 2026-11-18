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
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { CreateDeploymentDto } from './dto/create-deployment.dto.js';
import {
  DeploymentPage,
  DeploymentResponse,
} from './dto/deployment.response.js';
import { ListDeploymentsQuery } from './dto/list-deployments.query.js';
import {
  BulkExitDeploymentsDto,
  ConfirmJoiningDto,
  ExitDeploymentDto,
  TransferDeploymentDto,
} from './dto/deployment-lifecycle.dto.js';
import {
  BulkExitResponse,
  ContractImpactResponse,
  DeploymentEventPage,
  DeploymentExitResponse,
  DeploymentTransferResponse,
  SettlementResponse,
} from './dto/deployment-lifecycle.response.js';
import { ListDeploymentEventsQuery } from './dto/list-deployment-events.query.js';
import { UpdateDeploymentDto } from './dto/update-deployment.dto.js';
import { EmployeeDeploymentLifecycleService } from './employee-deployment-lifecycle.service.js';
import { EmployeeDeploymentsService } from './employee-deployments.service.js';

/**
 * Deployed employee mapping (T-897, F-164, D-270). Module `deployments` of the permission builder
 * (T-2125, D-2340): by default Owner, Manager and Accounts read (Manager: the clients they run, out of
 * scope is 404); only the Owner and Managers write (`create`, `edit` = edit, confirm joining, transfer,
 * exit, bulk exit). The settlement is `deployment_settlement` (Owner, Accounts). TL and Recruiter get 403.
 */
@Controller('deployments')
export class EmployeeDeploymentsController {
  constructor(
    private readonly deployments: EmployeeDeploymentsService,
    private readonly lifecycle: EmployeeDeploymentLifecycleService,
  ) {}

  @Get()
  @RequirePermission('deployments', 'view')
  @ApiOkResponse({ type: DeploymentPage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListDeploymentsQuery,
  ): Promise<DeploymentPage> {
    return this.deployments.list(user, query);
  }

  @Post()
  @RequirePermission('deployments', 'create')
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

  @Post('bulk-exit')
  @RequirePermission('deployments', 'edit')
  @ApiCreatedResponse({ type: BulkExitResponse })
  @ApiBadRequestResponse({ description: 'Invalid input or dates.' })
  bulkExit(
    @CurrentUser() user: SessionUser,
    @Body() body: BulkExitDeploymentsDto,
  ): Promise<BulkExitResponse> {
    return this.lifecycle.bulkExit(user, body);
  }

  @Patch(':id')
  @RequirePermission('deployments', 'edit')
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

  @Get(':id/events')
  @RequirePermission('deployments', 'view')
  @ApiOkResponse({ type: DeploymentEventPage })
  @ApiNotFoundResponse({ description: 'Deployment not found, or not yours.' })
  events(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: ListDeploymentEventsQuery,
  ): Promise<DeploymentEventPage> {
    return this.lifecycle.events(user, id, query);
  }

  @Get(':id/contract-impact')
  @RequirePermission('deployments', 'view')
  @ApiOkResponse({ type: ContractImpactResponse })
  @ApiNotFoundResponse({ description: 'Deployment not found, or not yours.' })
  contractImpact(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ContractImpactResponse> {
    return this.lifecycle.contractImpact(user, id);
  }

  @Post(':id/confirm-joining')
  @RequirePermission('deployments', 'edit')
  @ApiCreatedResponse({ type: DeploymentResponse })
  @ApiBadRequestResponse({
    description: 'The date is in the future or before the start.',
  })
  @ApiNotFoundResponse({ description: 'Deployment not found, or not yours.' })
  @ApiConflictResponse({ description: 'Not active, or already confirmed.' })
  confirmJoining(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ConfirmJoiningDto,
  ): Promise<DeploymentResponse> {
    return this.lifecycle.confirmJoining(user, id, body);
  }

  @Post(':id/transfer')
  @RequirePermission('deployments', 'edit')
  @ApiCreatedResponse({ type: DeploymentTransferResponse })
  @ApiBadRequestResponse({ description: 'Invalid input or dates.' })
  @ApiNotFoundResponse({
    description: 'Deployment, client or contract not found, or not yours.',
  })
  @ApiConflictResponse({
    description: 'Not active, or timesheets would change.',
  })
  transfer(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: TransferDeploymentDto,
  ): Promise<DeploymentTransferResponse> {
    return this.lifecycle.transfer(user, id, body);
  }

  @Post(':id/exit')
  @RequirePermission('deployments', 'edit')
  @ApiCreatedResponse({ type: DeploymentExitResponse })
  @ApiBadRequestResponse({ description: 'Invalid input or dates.' })
  @ApiNotFoundResponse({ description: 'Deployment not found, or not yours.' })
  @ApiConflictResponse({
    description: 'Already ended, or timesheets would change.',
  })
  exit(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ExitDeploymentDto,
  ): Promise<DeploymentExitResponse> {
    return this.lifecycle.exit(user, id, body);
  }

  @Get(':id/settlement')
  @RequirePermission('deployment_settlement', 'view')
  @ApiOkResponse({ type: SettlementResponse })
  @ApiNotFoundResponse({ description: 'Deployment or settlement not found.' })
  settlement(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<SettlementResponse> {
    return this.lifecycle.settlement(user, id);
  }

  @Post(':id/settlement/calculate')
  @RequirePermission('deployment_settlement', 'create')
  @ApiCreatedResponse({ type: SettlementResponse })
  @ApiNotFoundResponse({ description: 'Deployment not found, or not yours.' })
  @ApiConflictResponse({
    description: 'Not ended, approved already, or no draft can be made.',
  })
  calculate(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<SettlementResponse> {
    return this.lifecycle.calculate(user, id);
  }

  @Post(':id/settlement/approve')
  @RequirePermission('deployment_settlement', 'approve')
  @ApiCreatedResponse({ type: SettlementResponse })
  @ApiNotFoundResponse({ description: 'Deployment or settlement not found.' })
  @ApiConflictResponse({ description: 'Already approved.' })
  approveSettlement(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<SettlementResponse> {
    return this.lifecycle.approve(user, id);
  }
}
