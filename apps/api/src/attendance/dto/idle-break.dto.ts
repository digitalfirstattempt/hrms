import { ApiProperty } from '@nestjs/swagger';
import { IsDateString } from 'class-validator';

/** `POST /attendance/idle`: when the browser last saw keyboard, mouse or touch input. */
export class IdleBreakDto {
  /** An ISO instant. The API holds it between the check-in or last break and now. */
  @ApiProperty({ type: String, format: 'date-time' })
  @IsDateString({}, { message: 'Enter when the idle time began.' })
  idleSince: string;
}
