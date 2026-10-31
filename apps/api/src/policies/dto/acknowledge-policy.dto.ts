import { ApiProperty } from '@nestjs/swagger';
import { IsInt, Min } from 'class-validator';

/** "I have read" names the version that was on screen, so a revision in between is not ticked. */
export class AcknowledgePolicyDto {
  @ApiProperty({ minimum: 1 })
  @IsInt({ message: 'Send the version you have read.' })
  @Min(1, { message: 'Send the version you have read.' })
  version: number;
}
