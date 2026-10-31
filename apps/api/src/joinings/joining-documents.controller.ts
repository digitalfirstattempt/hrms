import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  ParseEnumPipe,
  ParseUUIDPipe,
  Patch,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiParam,
} from '@nestjs/swagger';
import {
  JOINING_DOCUMENT_TYPES,
  JOINING_READ_ROLES,
  JOINING_WRITE_ROLES,
  type JoiningDocumentType,
} from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import {
  JoiningDocumentResponse,
  JoiningDocumentsResponse,
} from './dto/joining-document.response.js';
import { SetJoiningDocumentDto } from './dto/set-joining-document.dto.js';
import { JoiningDocumentsService } from './joining-documents.service.js';

const documentPipe = new ParseEnumPipe(JOINING_DOCUMENT_TYPES, {
  exceptionFactory: () =>
    new BadRequestException('Choose one of the documents on the list.'),
});

/**
 * The joining kit (T-768, D-114). Reads follow joinings (Owner, Manager, TL, Accounts) and ticking
 * is Owner, Manager and TL; rows follow `joiningScope` (out of scope = 404).
 */
@Controller('joinings/:id/documents')
export class JoiningDocumentsController {
  constructor(private readonly documents: JoiningDocumentsService) {}

  @Get()
  @Roles(...JOINING_READ_ROLES)
  @ApiOkResponse({ type: JoiningDocumentsResponse })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  list(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<JoiningDocumentsResponse> {
    return this.documents.list(user, id);
  }

  @Patch(':documentType')
  @Roles(...JOINING_WRITE_ROLES)
  @ApiParam({ name: 'documentType', enum: JOINING_DOCUMENT_TYPES })
  @ApiOkResponse({ type: JoiningDocumentResponse })
  @ApiBadRequestResponse({ description: 'Invalid input or unknown document.' })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  set(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('documentType', documentPipe) documentType: JoiningDocumentType,
    @Body() body: SetJoiningDocumentDto,
  ): Promise<JoiningDocumentResponse> {
    return this.documents.set(user, id, documentType, body);
  }
}
