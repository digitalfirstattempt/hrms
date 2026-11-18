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
import { JOINING_DOCUMENT_TYPES, type JoiningDocumentType } from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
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
 * The joining kit (T-768, D-121). Reading is `joinings` view (Owner, Manager, TL, Accounts) and ticking
 * `joinings` edit (Owner, Manager, TL; T-2071, D-2330); rows follow `joiningScope` (out of scope = 404).
 */
@Controller('joinings/:id/documents')
export class JoiningDocumentsController {
  constructor(private readonly documents: JoiningDocumentsService) {}

  @Get()
  @RequirePermission('joinings', 'view')
  @ApiOkResponse({ type: JoiningDocumentsResponse })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  list(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<JoiningDocumentsResponse> {
    return this.documents.list(user, id);
  }

  @Patch(':documentType')
  @RequirePermission('joinings', 'edit')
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
