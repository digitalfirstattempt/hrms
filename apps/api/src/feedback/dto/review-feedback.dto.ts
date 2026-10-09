import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { trimOrNull } from '../../common/text.transform.js';

/** Marks feedback as reviewed, with an optional reply to the recruiter. */
export class ReviewFeedbackDto {
  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 2000 })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(2000, { message: 'Keep your reply to 2000 characters or fewer.' })
  reply?: string | null;
}
