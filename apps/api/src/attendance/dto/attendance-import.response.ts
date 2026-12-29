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
  /** Rows loaded; on a dry run, the rows that would be loaded. */
  @ApiProperty()
  created: number;

  /** Past days left open that got the file's check-out (T-2190b); on a dry run, the ones that would. */
  @ApiProperty()
  completed: number;

  /** True when this was a check only (`?dryRun=true`): nothing was written. */
  @ApiProperty()
  dryRun: boolean;

  @ApiProperty({ type: [AttendanceImportProblem] })
  rejected: AttendanceImportProblem[];
}
