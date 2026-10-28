import { Body, Controller, Get, Post } from '@nestjs/common';
import {
  ApiBadGatewayResponse,
  ApiBadRequestResponse,
  ApiOkResponse,
  ApiServiceUnavailableResponse,
} from '@nestjs/swagger';
import { ASSISTANT_ROLES } from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { AssistantService } from './assistant.service.js';
import { AskAssistantDto } from './dto/ask-assistant.dto.js';
import {
  AssistantReplyResponse,
  AssistantStatusResponse,
} from './dto/assistant.response.js';

/** The AI assistant (T-603, D-084). Roles are the `ai` NavItem's; what it can read is the caller's data scope. */
@Controller('assistant')
@Roles(...ASSISTANT_ROLES)
export class AssistantController {
  constructor(private readonly assistant: AssistantService) {}

  @Get('status')
  @ApiOkResponse({ type: AssistantStatusResponse })
  status(): AssistantStatusResponse {
    return this.assistant.status();
  }

  @Post('ask')
  @ApiOkResponse({ type: AssistantReplyResponse })
  @ApiBadRequestResponse({ description: 'The conversation is not valid.' })
  @ApiServiceUnavailableResponse({
    description: 'No ANTHROPIC_API_KEY is set on the server.',
  })
  @ApiBadGatewayResponse({ description: 'The AI service did not answer.' })
  ask(
    @CurrentUser() user: SessionUser,
    @Body() body: AskAssistantDto,
  ): Promise<AssistantReplyResponse> {
    return this.assistant.ask(user, body);
  }
}
