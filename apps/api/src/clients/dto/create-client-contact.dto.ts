import {
  CLIENT_CONTACT_ESCALATION_LEVELS,
  CLIENT_CONTACT_FUNCTIONS,
  type ClientContactFunction,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { toPhoneOrNull } from '../../candidates/phone.js';
import {
  IsEmailAddress,
  IsIndianPhone,
} from '../../common/contact-validators.js';
import { trim, trimOrNull } from '../../common/text.js';

export class CreateClientContactDto {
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

  /** Stored as given (not lower-cased): a contact is not a login (D-012). */
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: 'deepa@example.test',
  })
  @Transform(trimOrNull)
  @IsOptional()
  @IsEmailAddress()
  @MaxLength(254)
  email?: string | null;

  /**
   * An Indian mobile number, stored as its 10 digits (T-2441, D-22441). Checked only when sent, so an older landline
   * stays until someone changes it.
   */
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: '+91 98765 43210',
  })
  @Transform(toPhoneOrNull)
  @IsOptional()
  @IsIndianPhone()
  phone?: string | null;

  /** The client's main contact. Setting it clears it on the client's other contacts (D-012). */
  @ApiPropertyOptional({ default: false })
  @ValidateIf((_: object, value: unknown) => value !== undefined)
  @IsBoolean({ message: 'Primary must be true or false.' })
  isPrimary?: boolean;

  /** What the person handles at the client. Defaults to OTHER (D-228). */
  @ApiPropertyOptional({ enum: CLIENT_CONTACT_FUNCTIONS })
  @ValidateIf((_: object, value: unknown) => value !== undefined)
  @IsIn(CLIENT_CONTACT_FUNCTIONS, { message: 'Pick a valid function.' })
  function?: ClientContactFunction;

  /** 1 is the first call, 3 the last resort. Defaults to 1 (D-228). */
  @ApiPropertyOptional({
    type: Number,
    minimum: 1,
    maximum: CLIENT_CONTACT_ESCALATION_LEVELS.length,
  })
  @ValidateIf((_: object, value: unknown) => value !== undefined)
  @IsInt({ message: 'Escalation level must be 1, 2 or 3.' })
  @Min(1, { message: 'Escalation level must be 1, 2 or 3.' })
  @Max(CLIENT_CONTACT_ESCALATION_LEVELS.length, {
    message: 'Escalation level must be 1, 2 or 3.',
  })
  escalationLevel?: number;
}
