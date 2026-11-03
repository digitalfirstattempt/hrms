import { COLLECTION_NOTE_MAX } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { trim } from '../../common/text.js';

/** The note that raises an escalation (T-861, D-178). */
export class RaiseCollectionEscalationDto {
  @ApiProperty({
    example: 'Client has missed two promises; needs a call from the Owner.',
    maxLength: COLLECTION_NOTE_MAX,
  })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Say why this needs attention.' })
  @MaxLength(COLLECTION_NOTE_MAX)
  note: string;
}

/** The note that resolves one. */
export class ResolveCollectionEscalationDto {
  @ApiProperty({ maxLength: COLLECTION_NOTE_MAX })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Say how it was resolved.' })
  @MaxLength(COLLECTION_NOTE_MAX)
  note: string;
}
