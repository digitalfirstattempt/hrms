import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  ValidateIf,
} from 'class-validator';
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

  /** The client's main contact. Setting it clears it on the client's other contacts (D-012). */
  @ApiPropertyOptional({ default: false })
  @ValidateIf((_: object, value: unknown) => value !== undefined)
  @IsBoolean({ message: 'Primary must be true or false.' })
  isPrimary?: boolean;
}
