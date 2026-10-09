import { ApiProperty } from '@nestjs/swagger';
import { IsUUID } from 'class-validator';

/** A vote in an announcement's poll (T-413, D-024). Votes are final. */
export class VoteAnnouncementDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('all', { message: "Choose one of the poll's options." })
  optionId: string;
}
