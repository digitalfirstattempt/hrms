import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { trim } from '../../common/text.js';

/** Why a requirement is not approved (T-837, D-235). The submitter reads it. */
export class RejectRequirementDto {
  @ApiProperty({ maxLength: 500 })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Give a reason for the rejection.' })
  @MaxLength(500, { message: 'Keep the reason under 500 characters.' })
  reason: string;
}
