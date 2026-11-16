import { ApiProperty } from '@nestjs/swagger';

/** One row of an attendance import that was not loaded (T-1911, D-1911). */
export class AttendanceImportProblem {
  /** The line of the file (the header is line 1). */
  @ApiProperty()
  line: number;

  @ApiProperty()
  email: string;

  @ApiProperty()
  message: string;
}

/** `POST /attendance/import`: what was loaded and what was left out, with a reason for each. */
export class AttendanceImportResponse {
  @ApiProperty()
  created: number;

  @ApiProperty({ type: [AttendanceImportProblem] })
  rejected: AttendanceImportProblem[];
}
