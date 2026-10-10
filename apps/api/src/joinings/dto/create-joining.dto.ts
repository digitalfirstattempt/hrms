import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsDateString,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';
import { trimOrNull } from '../../common/text.js';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** `POST /joinings`: the joining date for a selected candidate (T-305, D-034). */
export class CreateJoiningDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('all', { message: 'Choose a candidate from the pipeline.' })
  submissionId: string;

  /** `YYYY-MM-DD`, India date. */
  @ApiProperty({ example: '2026-11-03' })
  @Matches(DAY, { message: 'Enter the joining date as YYYY-MM-DD.' })
  @IsDateString({ strict: true }, { message: 'Enter a real joining date.' })
  joiningDate: string;

  /** The reason, kept in the change log. */
  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 500 })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(500, { message: 'Keep the note to 500 characters.' })
  note?: string | null;
}
