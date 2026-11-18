import { ApiProperty, ApiPropertyOptional, OmitType } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { CreateClientInquiryDto } from './create-client-inquiry.dto.js';

/**
 * An inquiry from the agency's public website form (T-1692, D-2251). The source is always Website and the agency is
 * the token's, so neither is sent; no client is named and no file is taken. An email or a mobile number is needed
 * (the service says 400), so someone can answer.
 */
export class PublicClientInquiryDto extends OmitType(CreateClientInquiryDto, [
  'source',
  'clientId',
] as const) {
  /** `formStamp` from `GET` of the form, sent back as is (T-2116, D-2312): the form must be open a few seconds first. */
  @ApiProperty({ maxLength: 100 })
  @IsString({ message: 'Reload the page and send the form again.' })
  @MaxLength(100)
  formStamp: string;

  /**
   * A field hidden from people (T-2116, D-2312). A visitor never fills it; a form with it filled is answered like any
   * other and stored nowhere.
   */
  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  website?: string;
}

/** The staff view of the public inquiry form (T-1692, D-2251). */
export class ClientInquiryPublicPageResponse {
  /** False when the Owner turned the form off (`clients.publicInquiries`); the link then answers 404. */
  @ApiProperty()
  enabled: boolean;

  /** True once the Owner has made the form's link. Only its hash is stored, so the link is shown once. */
  @ApiProperty()
  hasLink: boolean;
}

/** A freshly made form link: the only time the token is shown. */
export class CreatedClientInquiryPublicPageResponse extends ClientInquiryPublicPageResponse {
  /** 43 base64url characters. It never expires; a newer link replaces it. */
  @ApiProperty()
  token: string;

  /** The web path of the form, `/inquire/<token>`. */
  @ApiProperty({ example: '/inquire/abc' })
  path: string;
}

/** What the public form shows before it is filled in: the agency's name. */
export class PublicClientInquiryPageResponse {
  @ApiProperty()
  agencyName: string;

  /** When the form was opened, signed by the server; the form sends it back with the inquiry (T-2116). */
  @ApiProperty()
  formStamp: string;
}

/** The answer to a sent form: when it was received. Nothing about who it went to. */
export class PublicClientInquiryReceiptResponse {
  @ApiProperty({ type: String, format: 'date-time' })
  receivedAt: string;
}
