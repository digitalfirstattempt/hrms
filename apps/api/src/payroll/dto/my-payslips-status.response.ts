import { ApiProperty } from '@nestjs/swagger';

/** Whether the caller may open their own payslips now (T-508). Drives the "My payslips" menu entry. */
export class MyPayslipsStatusResponse {
  @ApiProperty()
  enabled: boolean;
}
