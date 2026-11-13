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
 * A client inquiry as received (T-1641, D-1641, FLOW-009). The person it goes to is chosen by the
 * routing rule of its source, never sent; the API also opens a prospect for it.
 */
export class CreateClientInquiryDto {
  @ApiProperty({ enum: INQUIRY_SOURCES })
  @IsIn(INQUIRY_SOURCES, { message: 'Choose where the inquiry came from.' })
  source: InquirySource;

  @ApiProperty({ example: 'Deepa' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Enter the name of the person who asked.' })
  @MaxLength(120)
  name: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: 'Deepa Textiles Pvt Ltd',
  })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(160)
  company?: string | null;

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

  @ApiProperty({ maxLength: CLIENT_PROSPECT_TEXT_MAX })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Enter the inquiry message.' })
  @MaxLength(CLIENT_PROSPECT_TEXT_MAX)
  message: string;
}
