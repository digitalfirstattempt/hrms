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
import { CreateStageRequestDto } from './dto/create-stage-request.dto.js';
import {
  RejectStageRequestDto,
  StageRequestNoteDto,
} from './dto/decide-stage-request.dto.js';
import { ListStageRequestsQuery } from './dto/list-stage-requests.query.js';
import {
  StageRequestPage,
  StageRequestResponse,
} from './dto/stage-request.response.js';
import { JoiningConfirmationService } from '../mail/joining-confirmation.service.js';
import { SelectedConfirmationService } from '../mail/selected-confirmation.service.js';
import { WebhookDeliveryService } from '../integrations/webhook-delivery.service.js';
import { StageRequestsService } from './stage-requests.service.js';

/**
 * Stage-change requests (T-800, D-133). Open to the `candidates` roles; rows follow
 * `stageRequestScope`. A Recruiter, Team Lead or Manager asks for Selected, Joined or Dropped
 * when the move is not theirs to make (T-2363, T-2516). Whoever asked cancels; `canDecideStageRequest` says who decides:
 * the client's Manager or the Owner, for Joined the client's onboarding owner or the Owner. Every status change writes an audit row.
 */
@Controller('stage-change-requests')
export class StageRequestsController {
  constructor(
    private readonly requests: StageRequestsService,
    private readonly webhooks: WebhookDeliveryService,
    private readonly joiningMail: JoiningConfirmationService,
    private readonly selectedMail: SelectedConfirmationService,
  ) {}

  @Get()
  @RequirePermission('stage_requests', 'view')
  @ApiOkResponse({ type: StageRequestPage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListStageRequestsQuery,
  ): Promise<StageRequestPage> {
    return this.requests.list(user, query);
  }

  @Post()
  @RequirePermission('stage_requests', 'create')
  @ApiCreatedResponse({ type: StageRequestResponse })
  @ApiBadRequestResponse({
    description:
      'Not an approval stage, the same stage, no joining date, or a move the caller makes themselves.',
  })
  @ApiNotFoundResponse({ description: 'Not found or not your candidate.' })
  @ApiConflictResponse({ description: 'A request is already pending.' })
  create(
    @CurrentUser() user: SessionUser,
    @Body() body: CreateStageRequestDto,
  ): Promise<StageRequestResponse> {
    return this.requests.create(user, body);
  }

  @Post(':id/approve')
  @RequirePermission('stage_requests', 'approve')
  @HttpCode(200)
  @ApiOkResponse({ type: StageRequestResponse })
  @ApiForbiddenResponse({
    description:
      'You may not decide this request (only the client’s Manager or the Owner; Joined: only the onboarding owner or the Owner), or you sent it.',
  })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  @ApiConflictResponse({
    description: 'No longer pending, or the candidate moved meanwhile.',
  })
  async approve(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: StageRequestNoteDto,
  ): Promise<StageRequestResponse> {
    const decided = await this.requests.decide(
      user,
      id,
      'APPROVED',
      body.note ?? null,
    );
    // An approval is the move (it runs `changeStage`), so it announces it like `POST /submissions/:id/move` (T-872).
    await this.webhooks.emit(
      'submission.stage_changed',
      {
        submissionId: decided.submission.id,
        stage: decided.toStage,
      },
      user.agencyId,
    );
    if (decided.toStage === 'JOINED') {
      await this.joiningMail.send(decided.submission.id);
    }
    if (decided.toStage === 'SELECTED') {
      await this.selectedMail.send(decided.submission.id);
    }
    return decided;
  }

  @Post(':id/reject')
  @RequirePermission('stage_requests', 'approve')
  @HttpCode(200)
  @ApiOkResponse({ type: StageRequestResponse })
  @ApiBadRequestResponse({ description: 'The reason is missing.' })
  @ApiForbiddenResponse({ description: 'You may not decide this request.' })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  @ApiConflictResponse({ description: 'No longer pending.' })
  reject(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: RejectStageRequestDto,
  ): Promise<StageRequestResponse> {
    return this.requests.decide(user, id, 'REJECTED', body.note);
  }

  @Post(':id/cancel')
  @RequirePermission('stage_requests', 'create')
  @HttpCode(200)
  @ApiOkResponse({ type: StageRequestResponse })
  @ApiForbiddenResponse({ description: 'Not your request.' })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  @ApiConflictResponse({ description: 'No longer pending.' })
  cancel(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: StageRequestNoteDto,
  ): Promise<StageRequestResponse> {
    return this.requests.cancel(user, id, body.note ?? null);
  }
}
