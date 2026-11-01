import {
  MAX_REWARD_GIFT,
  MAX_REWARD_NOTE,
  MAX_REWARD_TITLE,
  MONTH_PATTERN,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';
import { trim, trimOrNull } from '../../common/text.js';

/** A reward or badge. Who gave it comes from the session, never the body. */
export class CreateRewardDto {
  @ApiProperty({ format: 'uuid', description: 'A team lead or recruiter.' })
  @IsUUID('all', { message: 'Choose who gets the reward.' })
  recipientId: string;

  @ApiProperty({
    type: String,
    example: '2026-10',
    description: 'The month it is for: this month or an earlier one.',
  })
  @Matches(MONTH_PATTERN, {
    message: 'Enter the month as YYYY-MM.',
  })
  month: string;

  @ApiProperty({ maxLength: MAX_REWARD_TITLE, example: 'Top recruiter' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Enter a title for the reward.' })
  @MaxLength(MAX_REWARD_TITLE, {
    message: `Keep the title to ${MAX_REWARD_TITLE} characters.`,
  })
  title: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: MAX_REWARD_NOTE,
  })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(MAX_REWARD_NOTE, {
    message: `Keep the note to ${MAX_REWARD_NOTE} characters.`,
  })
  note?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: MAX_REWARD_GIFT,
    description:
      'A gift to hand over. The recipient claims it, then you hand it over.',
  })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(MAX_REWARD_GIFT, {
    message: `Keep the gift to ${MAX_REWARD_GIFT} characters.`,
  })
  gift?: string | null;
}
