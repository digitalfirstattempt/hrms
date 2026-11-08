import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { trim, trimOrNull } from '../../common/text.js';

/** `POST /employer-cost-exemptions` (T-1100, D-1101). Owner only. The cost is named, so the exemption holds across its dated versions. */
export class CreateEmployerCostExemptionDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('all', { message: 'Choose a person.' })
  userId: string;

  @ApiProperty({ maxLength: 80, description: 'The name of the employer cost.' })
  @Transform(trim)
  @IsString({ message: 'Choose an employer cost.' })
  @IsNotEmpty({ message: 'Choose an employer cost.' })
  @MaxLength(80, { message: 'The cost name is too long.' })
  componentName: string;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 200 })
  @IsOptional()
  @Transform(trimOrNull)
  @IsString({ message: 'The reason must be text.' })
  @MaxLength(200, { message: 'Keep the reason under 200 characters.' })
  reason?: string | null;
}
