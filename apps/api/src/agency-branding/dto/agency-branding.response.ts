import { ApiProperty } from '@nestjs/swagger';
import {
  LOGO_MIME_TYPES,
  NOTIFICATION_TEMPLATE_KEYS,
  type LogoMimeType,
  type NotificationTemplateKey,
} from '@fa/shared';

export class AgencyLogoResponse {
  @ApiProperty() fileName!: string;
  @ApiProperty({ enum: LOGO_MIME_TYPES }) mimeType!: LogoMimeType;
  @ApiProperty() sizeBytes!: number;
  @ApiProperty() width!: number;
  @ApiProperty() height!: number;
}

export class AgencyBrandingResponse {
  /** The agency's name (`agencies.name`), the one the mails sign with. */
  @ApiProperty() agencyName!: string;
  @ApiProperty({ nullable: true, type: String }) accentColor!: string | null;
  @ApiProperty({ nullable: true, type: String }) tagline!: string | null;
  @ApiProperty({ nullable: true, type: String }) footerNote!: string | null;
  @ApiProperty({ nullable: true, type: AgencyLogoResponse })
  logo!: AgencyLogoResponse | null;
  @ApiProperty({ nullable: true, type: String }) updatedAt!: string | null;
}

/** What the staff shell shows of the agency (T-1531): its name and whether a logo is set. Open to every signed-in person. */
export class ShellBrandingResponse {
  @ApiProperty() agencyName!: string;
  /** Moves whenever the logo changes, so the shell refetches it; null when there is no logo. */
  @ApiProperty({ nullable: true, type: String }) logoVersion!: string | null;
}

export class TemplatePlaceholderResponse {
  @ApiProperty() name!: string;
  @ApiProperty() description!: string;
}

export class NotificationTemplateResponse {
  @ApiProperty({ enum: NOTIFICATION_TEMPLATE_KEYS })
  key!: NotificationTemplateKey;
  @ApiProperty() label!: string;
  @ApiProperty() purpose!: string;
  @ApiProperty() subject!: string;
  @ApiProperty() body!: string;
  /** True while the agency has not written its own. */
  @ApiProperty() isDefault!: boolean;
  @ApiProperty() defaultSubject!: string;
  @ApiProperty() defaultBody!: string;
  @ApiProperty({ type: [TemplatePlaceholderResponse] })
  placeholders!: TemplatePlaceholderResponse[];
  /** The subject and body filled with sample values. */
  @ApiProperty() previewSubject!: string;
  @ApiProperty() previewBody!: string;
  @ApiProperty({ nullable: true, type: String }) updatedAt!: string | null;
}

export class NotificationTemplateList {
  @ApiProperty({ type: [NotificationTemplateResponse] })
  items!: NotificationTemplateResponse[];
}
