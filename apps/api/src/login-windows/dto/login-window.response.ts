import type { Page } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

class LoginWindowPerson {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;
}

/** A temporary approval to sign in outside a shift or on leave (T-1635, D-1642). */
export class LoginWindowResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ type: LoginWindowPerson })
  user: LoginWindowPerson;

  @ApiProperty({ type: LoginWindowPerson })
  grantedBy: LoginWindowPerson;

  @ApiProperty({ type: String, format: 'date' })
  startDate: string;

  @ApiProperty({ type: String, format: 'date' })
  endDate: string;

  @ApiProperty()
  reason: string;

  /** Set when the approver withdrew it before its end date. */
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  revokedAt: string | null;

  /** In force today: not withdrawn and today is inside the dates. */
  @ApiProperty()
  active: boolean;
}

export class LoginWindowPage implements Page<LoginWindowResponse> {
  @ApiProperty({ type: [LoginWindowResponse] })
  items: LoginWindowResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
