import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, Matches, MaxLength } from 'class-validator';
import { GSTIN_PATTERN } from '../../clients/dto/create-client.dto.js';
import { trim } from '../../common/text.js';

/** `PUT /company-settings`: First Attempt's own GSTIN and state, both required. */
export class UpdateCompanySettingsDto {
  @ApiProperty({ example: '27AAPFU0939F1ZV' })
  @Transform(({ value }: { value: unknown }) => {
    const text = trim({ value });
    return typeof text === 'string' ? text.toUpperCase() : text;
  })
  @IsString({ message: "Enter First Attempt's GSTIN." })
  @Matches(GSTIN_PATTERN, {
    message: 'Enter a valid 15-character GSTIN, such as 27AAPFU0939F1ZV.',
  })
  gstin: string;

  @ApiProperty({ example: 'Maharashtra' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: "Enter First Attempt's state." })
  @MaxLength(80)
  state: string;
}
