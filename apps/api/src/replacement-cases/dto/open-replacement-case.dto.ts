import { ApiProperty } from '@nestjs/swagger';
import { IsUUID } from 'class-validator';

export class OpenReplacementCaseDto {
  /** The joining of the candidate who dropped. */
  @ApiProperty({ format: 'uuid' })
  @IsUUID('all', { message: 'Choose the joining that dropped.' })
  joiningId: string;
}

export class LinkReplacementDto {
  /** The joining of the candidate who replaces the dropped one. */
  @ApiProperty({ format: 'uuid' })
  @IsUUID('all', { message: 'Choose the replacement joining.' })
  replacementJoiningId: string;
}
