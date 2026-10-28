import { MAX_ASSISTANT_MESSAGE, MAX_ASSISTANT_MESSAGES } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsString,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { trim } from '../../common/text.js';

export const ASSISTANT_SPEAKERS = ['user', 'assistant'] as const;
export type AssistantSpeaker = (typeof ASSISTANT_SPEAKERS)[number];

export class AssistantMessageDto {
  @ApiProperty({ enum: ASSISTANT_SPEAKERS })
  @IsIn(ASSISTANT_SPEAKERS, { message: 'Choose user or assistant.' })
  role: AssistantSpeaker;

  @ApiProperty({ maxLength: MAX_ASSISTANT_MESSAGE })
  @Transform(trim)
  @IsString()
  @MinLength(1, { message: 'Write a message.' })
  @MaxLength(MAX_ASSISTANT_MESSAGE, {
    message: `A message can be at most ${MAX_ASSISTANT_MESSAGE} characters.`,
  })
  text: string;
}

/**
 * The conversation so far, oldest first, ending with the user's new question. The server keeps
 * nothing between requests; earlier answers are sent back as plain text only.
 */
export class AskAssistantDto {
  @ApiProperty({
    type: [AssistantMessageDto],
    maxItems: MAX_ASSISTANT_MESSAGES,
  })
  @IsArray()
  @ArrayMinSize(1, { message: 'Ask a question.' })
  @ArrayMaxSize(MAX_ASSISTANT_MESSAGES, {
    message: `A conversation can hold at most ${MAX_ASSISTANT_MESSAGES} messages. Start a new one.`,
  })
  @ValidateNested({ each: true })
  @Type(() => AssistantMessageDto)
  messages: AssistantMessageDto[];
}
