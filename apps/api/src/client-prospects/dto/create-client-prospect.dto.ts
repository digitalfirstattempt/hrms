import {
  CLIENT_PROSPECT_TEXT_MAX,
  INQUIRY_SOURCES,
  PHONE_MESSAGE,
  PHONE_PATTERN,
  type InquirySource,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import { toPhone } from '../../candidates/phone.js';
import { trim, trimOrNull } from '../../common/text.js';

/**
 * A new client prospect (T-1641, D-1641). The owner is the caller and the stage starts at New;
 * neither is sent. The stage moves through `POST /client-prospects/:id/stage`.
 */
export class CreateClientProspectDto {
  @ApiProperty({ example: 'Deepa Textiles Pvt Ltd' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Enter the company name.' })
  @MaxLength(160)
  company: string;

  @ApiPropertyOptional({ type: String, nullable: true, example: 'Deepa' })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(120)
  contactName?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: 'deepa@example.test',
  })
  @Transform(trimOrNull)
  @IsOptional()
  @IsEmail({}, { message: 'Enter a valid email address.' })
  @MaxLength(254)
  email?: string | null;

  /** An Indian mobile number; stored as its 10 digits (D-025). */
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: '+91 98765 43210',
  })
  @Transform(({ value }: { value: unknown }) =>
    toPhone({ value: trimOrNull({ value }) }),
  )
  @IsOptional()
  @Matches(PHONE_PATTERN, { message: PHONE_MESSAGE })
  phone?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, example: 'BFSI' })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(80)
  industry?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, example: 'Pune' })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(80)
  location?: string | null;

  @ApiProperty({ enum: INQUIRY_SOURCES })
  @IsIn(INQUIRY_SOURCES, { message: 'Choose where the prospect came from.' })
  source: InquirySource;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: CLIENT_PROSPECT_TEXT_MAX,
  })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(CLIENT_PROSPECT_TEXT_MAX)
  notes?: string | null;
}
