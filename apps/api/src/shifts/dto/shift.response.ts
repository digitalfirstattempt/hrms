import type { Page } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

/** A named shift (T-422, D-082). */
export class ShiftResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  /** `HH:MM` 24-hour, India time. */
  @ApiProperty({ example: '09:30' })
  shiftStart: string;

  /** `HH:MM` 24-hour, India time. An end before the start is an overnight shift. */
  @ApiProperty({ example: '18:30' })
  shiftEnd: string;
}

export class ShiftPage implements Page<ShiftResponse> {
  @ApiProperty({ type: [ShiftResponse] })
  items: ShiftResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

export class AssignShiftResponse {
  /** How many people now have this shift's times. */
  @ApiProperty()
  assigned: number;
}
