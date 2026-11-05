import { CLIENT_ONBOARDING_MAX_CONTACTS } from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { trim, trimOrNull } from '../../common/text.js';
import { GSTIN_PATTERN } from '../../clients/dto/create-client.dto.js';

/** One person at the client company, as the client types them. The first one is the main contact. */
export class OnboardingContactDto {
  @ApiProperty({ example: 'Deepa' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Enter the contact name.' })
  @MaxLength(120)
  name: string;

  @ApiPropertyOptional({ type: String, nullable: true, example: 'HR Manager' })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(80)
  designation?: string | null;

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

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: '+91 98765 43210',
  })
  @Transform(trimOrNull)
  @IsOptional()
  @Matches(/^\+?[0-9][0-9 ()-]{5,19}$/, {
    message: 'Enter a valid phone number.',
  })
  phone?: string | null;
}

/** What a client sends through an onboarding link (T-830, D-315): company details and contacts. Documents follow, one file at a time. */
export class SubmitOnboardingDto {
  @ApiProperty({ example: 'Deepa Textiles Pvt Ltd' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Enter the company name.' })
  @MaxLength(160)
  companyName: string;

  @ApiPropertyOptional({ type: String, nullable: true, example: 'BFSI' })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(80)
  industry?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: '27AAPFU0939F1ZV',
  })
  @Transform(({ value }: { value: unknown }) => {
    const text = trimOrNull({ value });
    return typeof text === 'string' ? text.toUpperCase() : text;
  })
  @IsOptional()
  @Matches(GSTIN_PATTERN, {
    message: 'Enter a valid 15-character GSTIN, such as 27AAPFU0939F1ZV.',
  })
  gstin?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(500)
  address?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, example: 'Pune' })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(80)
  city?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, example: 'Maharashtra' })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(80)
  state?: string | null;

  @ApiProperty({
    type: [OnboardingContactDto],
    description: 'The first contact is the main one.',
    minItems: 1,
    maxItems: CLIENT_ONBOARDING_MAX_CONTACTS,
  })
  @IsArray({ message: 'Add at least one contact.' })
  @ArrayMinSize(1, { message: 'Add at least one contact.' })
  @ArrayMaxSize(CLIENT_ONBOARDING_MAX_CONTACTS, {
    message: `Add at most ${CLIENT_ONBOARDING_MAX_CONTACTS} contacts.`,
  })
  @ValidateNested({ each: true })
  @Type(() => OnboardingContactDto)
  contacts: OnboardingContactDto[];
}
