import { CONSENT_SOURCES, type ConsentSource } from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

/** The text fields that ride in the multipart body next to `file` (T-840). */
export class ImportCandidatesDto {
  /** JSON object: candidate field key to the file's header text, for example `{"name":"Full Name","phone":"Mobile"}`. */
  @ApiProperty({ example: '{"name":"Full Name","phone":"Mobile"}' })
  @IsString()
  @IsNotEmpty({ message: 'Choose which columns to import.' })
  @MaxLength(8000)
  mapping: string;

  /** Where the consent in the file's consent column came from; needed when that column is mapped. */
  @ApiPropertyOptional({ enum: CONSENT_SOURCES })
  @IsOptional()
  @IsIn(CONSENT_SOURCES, { message: 'Choose how the consent was given.' })
  consentSource?: ConsentSource;

  /** `true` checks every row and writes nothing. */
  @ApiPropertyOptional({ enum: ['true', 'false'] })
  @Transform(({ value }: { value: unknown }) => {
    const word = typeof value === 'string' ? value.trim().toLowerCase() : value;
    if (word === 'true') return true;
    if (word === 'false') return false;
    return value;
  })
  @IsOptional()
  @IsBoolean({ message: 'Send validateOnly as true or false.' })
  validateOnly?: boolean;
}
