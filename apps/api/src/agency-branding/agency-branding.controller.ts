import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConsumes,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiProduces,
} from '@nestjs/swagger';
import {
  AGENCY_BRANDING_READ_ROLES,
  AGENCY_BRANDING_WRITE_ROLES,
  AGENCY_REGISTRATION_ROLES,
  LOGO_MIME_TYPES,
  isNotificationTemplateKey,
  type NotificationTemplateKey,
} from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import type { UploadedResume } from '../candidates/resume-file.js';
import { storedFileDownload } from '../common/stored-file-download.js';
import { AgencyBrandingService } from './agency-branding.service.js';
import {
  AgencyBrandingResponse,
  NotificationTemplateList,
  NotificationTemplateResponse,
  ShellBrandingResponse,
} from './dto/agency-branding.response.js';
import { UpdateAgencyBrandingDto } from './dto/update-agency-branding.dto.js';
import { UpdateNotificationTemplateDto } from './dto/update-notification-template.dto.js';
import { LogoUploadInterceptor } from './logo-upload.interceptor.js';

const NO_TEMPLATE = 'This mail template was not found.';

function templateKey(value: string): NotificationTemplateKey {
  if (!isNotificationTemplateKey(value))
    throw new NotFoundException(NO_TEMPLATE);
  return value;
}

/**
 * The agency's branding (T-827, F-094, D-690 to D-692): its invoice look and its mail wording, always the
 * caller's own agency's. The Owner and Accounts read, only the Owner writes.
 */
@Controller('agency-branding')
export class AgencyBrandingController {
  constructor(private readonly branding: AgencyBrandingService) {}

  @Get()
  @Roles(...AGENCY_BRANDING_READ_ROLES)
  @ApiOkResponse({ type: AgencyBrandingResponse })
  @ApiForbiddenResponse({ description: 'Only the Owner and Accounts read it.' })
  get(@CurrentUser() user: SessionUser): Promise<AgencyBrandingResponse> {
    return this.branding.get(user);
  }

  @Get('shell')
  @ApiOkResponse({ type: ShellBrandingResponse })
  shell(@CurrentUser() user: SessionUser): Promise<ShellBrandingResponse> {
    return this.branding.shell(user);
  }

  @Get('shell/logo')
  @ApiProduces(...LOGO_MIME_TYPES)
  @ApiOkResponse({
    description: 'The agency logo, for the staff shell.',
    schema: { type: 'string', format: 'binary' },
  })
  @ApiNotFoundResponse({ description: 'No logo has been uploaded.' })
  async shellLogo(@CurrentUser() user: SessionUser): Promise<StreamableFile> {
    return storedFileDownload(await this.branding.readLogo(user));
  }

  @Put()
  @Roles(...AGENCY_BRANDING_WRITE_ROLES)
  @ApiOkResponse({ type: AgencyBrandingResponse })
  @ApiBadRequestResponse({ description: 'A colour or text that is not valid.' })
  @ApiForbiddenResponse({ description: 'Only the Owner sets it.' })
  update(
    @CurrentUser() user: SessionUser,
    @Body() body: UpdateAgencyBrandingDto,
  ): Promise<AgencyBrandingResponse> {
    return this.branding.update(user, body);
  }

  @Get('logo')
  @Roles(...AGENCY_BRANDING_READ_ROLES)
  @ApiProduces(...LOGO_MIME_TYPES)
  @ApiOkResponse({
    description: 'The agency logo, as it was uploaded.',
    schema: { type: 'string', format: 'binary' },
  })
  @ApiNotFoundResponse({ description: 'No logo has been uploaded.' })
  async logo(@CurrentUser() user: SessionUser): Promise<StreamableFile> {
    return storedFileDownload(await this.branding.readLogo(user));
  }

  @Put('logo')
  @Roles(...AGENCY_BRANDING_WRITE_ROLES)
  @UseInterceptors(LogoUploadInterceptor)
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    description:
      'A PNG or JPEG logo, at most 512 KB and 2000 pixels wide or tall.',
    schema: {
      type: 'object',
      required: ['file'],
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @ApiOkResponse({ type: AgencyBrandingResponse })
  @ApiBadRequestResponse({
    description: 'No file, not a usable PNG or JPEG, or too large.',
  })
  @ApiForbiddenResponse({ description: 'Only the Owner sets it.' })
  uploadLogo(
    @CurrentUser() user: SessionUser,
    @UploadedFile() file: UploadedResume | undefined,
  ): Promise<AgencyBrandingResponse> {
    return this.branding.uploadLogo(user, file);
  }

  @Delete('logo')
  @Roles(...AGENCY_BRANDING_WRITE_ROLES)
  @ApiOkResponse({ type: AgencyBrandingResponse })
  @ApiNotFoundResponse({ description: 'No logo has been uploaded.' })
  @ApiForbiddenResponse({ description: 'Only the Owner removes it.' })
  removeLogo(
    @CurrentUser() user: SessionUser,
  ): Promise<AgencyBrandingResponse> {
    return this.branding.removeLogo(user);
  }

  @Get('templates')
  @Roles(...AGENCY_BRANDING_READ_ROLES)
  @ApiOkResponse({ type: NotificationTemplateList })
  @ApiForbiddenResponse({
    description: 'Only the Owner and Accounts read them.',
  })
  templates(
    @CurrentUser() user: SessionUser,
  ): Promise<NotificationTemplateList> {
    return this.branding.templates(user);
  }

  @Put('templates/:key')
  @Roles(...AGENCY_BRANDING_WRITE_ROLES)
  @ApiOkResponse({ type: NotificationTemplateResponse })
  @ApiBadRequestResponse({
    description:
      'A subject on two lines, or a {{name}} the mail does not fill in.',
  })
  @ApiNotFoundResponse({ description: 'This mail template was not found.' })
  @ApiForbiddenResponse({ description: 'Only the Owner sets them.' })
  setTemplate(
    @CurrentUser() user: SessionUser,
    @Param('key') key: string,
    @Body() body: UpdateNotificationTemplateDto,
  ): Promise<NotificationTemplateResponse> {
    return this.branding.setTemplate(user, templateKey(key), body);
  }

  @Post('templates/:key/reset')
  @HttpCode(200)
  @Roles(...AGENCY_BRANDING_WRITE_ROLES)
  @ApiOkResponse({ type: NotificationTemplateResponse })
  @ApiNotFoundResponse({ description: 'This mail template was not found.' })
  @ApiForbiddenResponse({ description: 'Only the Owner resets them.' })
  resetTemplate(
    @CurrentUser() user: SessionUser,
    @Param('key') key: string,
  ): Promise<NotificationTemplateResponse> {
    return this.branding.resetTemplate(user, templateKey(key));
  }
}

/**
 * The platform operator's side of branding (T-1533, D-812): take an agency's logo off. `@Roles` lets the Owner role in;
 * the service then requires the platform operator (403) before it reads anything.
 */
@Controller('platform/agency-branding')
@Roles(...AGENCY_REGISTRATION_ROLES)
export class PlatformAgencyBrandingController {
  constructor(private readonly branding: AgencyBrandingService) {}

  @Delete(':agencyId/logo')
  @ApiOkResponse({ type: AgencyBrandingResponse })
  @ApiNotFoundResponse({ description: 'No such agency, or it has no logo.' })
  @ApiForbiddenResponse({ description: 'Not a platform operator.' })
  removeLogo(
    @CurrentUser() user: SessionUser,
    @Param('agencyId', ParseUUIDPipe) agencyId: string,
  ): Promise<AgencyBrandingResponse> {
    return this.branding.removeLogoAsPlatform(user, agencyId);
  }
}
