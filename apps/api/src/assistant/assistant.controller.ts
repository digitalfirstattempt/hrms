import { Body, Controller, Get, Post, Res } from '@nestjs/common';
import type { Response } from 'express';
import {
  ApiBadGatewayResponse,
  ApiGatewayTimeoutResponse,
  ApiTooManyRequestsResponse,
  ApiBadRequestResponse,
  ApiOkResponse,
  ApiServiceUnavailableResponse,
} from '@nestjs/swagger';
import { ASSISTANT_ROLES } from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { AssistantService } from './assistant.service.js';
import { TooManyQuestionsException } from './assistant-throttle.js';
import { AskAssistantDto } from './dto/ask-assistant.dto.js';
import {
  AssistantReplyResponse,
  AssistantStatusResponse,
} from './dto/assistant.response.js';

/** The AI assistant (T-603, D-094). Roles are the `ai` NavItem's; what it can read is the caller's data scope. */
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
  @ApiGatewayTimeoutResponse({
    description: 'The question took longer than its deadline.',
  })
  @ApiTooManyRequestsResponse({
    description:
      'Too many questions, or the last one is still running. `Retry-After` gives the wait in seconds.',
  })
  async ask(
    @CurrentUser() user: SessionUser,
    @Body() body: AskAssistantDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AssistantReplyResponse> {
    // A browser that goes away before the answer was sent stops the question and its spending.
    const gone = new AbortController();
    res.on('close', () => {
      if (!res.writableFinished) gone.abort();
    });
    try {
      return await this.assistant.ask(user, body, new Date(), gone.signal);
    } catch (err) {
      if (err instanceof TooManyQuestionsException) {
        res.setHeader('Retry-After', String(err.retryAfterSeconds));
      }
      throw err;
    }
  }
}
