import { JOB_DESCRIPTION_INPUT_MAX } from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { trim, trimOrNull } from '../../common/text.js';

const { title, skills, experience, notes } = JOB_DESCRIPTION_INPUT_MAX;

/**
 * What the person typed into "Write with AI", and nothing else: the writer never reads the
 * client, the requirement or any other record (T-801).
 */
export class DraftJobDescriptionDto {
  @ApiProperty({ example: 'Customer support executive', maxLength: title })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Enter the job title.' })
  @MaxLength(title, {
    message: `The job title can be at most ${title} characters.`,
  })
  title: string;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: skills })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(skills, {
    message: `Skills can be at most ${skills} characters.`,
  })
  skills?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: experience })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(experience, {
    message: `Experience can be at most ${experience} characters.`,
  })
  experience?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: notes })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(notes, {
    message: `Client notes can be at most ${notes} characters.`,
  })
  notes?: string | null;
}
