import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { trim } from '../../common/text.js';

/** How many answers a poll offers (T-413, D-024). */
export const MIN_POLL_OPTIONS = 2;
export const MAX_POLL_OPTIONS = 10;

/** Trims each option; anything that is not a list passes through for the validators to reject. */
const trimEach = ({ value }: { value: unknown }) =>
  Array.isArray(value)
    ? value.map((item: unknown) =>
        typeof item === 'string' ? item.trim() : item,
      )
    : value;

/** Who it reaches is not a field: it follows the author's reporting line (D-018). */
export class CreateAnnouncementDto {
  @ApiProperty({ example: 'Office closed on Friday', maxLength: 120 })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Enter a title.' })
  @MaxLength(120, { message: 'Keep the title to 120 characters or fewer.' })
  title: string;

  @ApiProperty({ maxLength: 4000 })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Write the message.' })
  @MaxLength(4000, {
    message: 'Keep the message to 4000 characters or fewer.',
  })
  body: string;

  /**
   * Answers to vote on, in order (T-413, D-024). With options the announcement is a poll and its
   * title is the question. Left out or `null`: no poll.
   */
  @ApiPropertyOptional({
    type: [String],
    nullable: true,
    minItems: MIN_POLL_OPTIONS,
    maxItems: MAX_POLL_OPTIONS,
    example: ['Friday lunch', 'Saturday dinner'],
  })
  @Transform(trimEach)
  @IsOptional()
  @IsArray({ message: 'List the poll options.' })
  @ArrayMinSize(MIN_POLL_OPTIONS, {
    message: `Give the poll at least ${MIN_POLL_OPTIONS} options.`,
  })
  @ArrayMaxSize(MAX_POLL_OPTIONS, {
    message: `Give the poll at most ${MAX_POLL_OPTIONS} options.`,
  })
  @IsString({ each: true, message: 'Each poll option must be text.' })
  @IsNotEmpty({ each: true, message: 'Fill in every poll option.' })
  @MaxLength(100, {
    each: true,
    message: 'Keep each poll option to 100 characters or fewer.',
  })
  @ArrayUnique(
    (option: unknown) =>
      typeof option === 'string' ? option.toLowerCase() : option,
    { message: 'Each poll option must be different.' },
  )
  pollOptions?: string[] | null;
}
