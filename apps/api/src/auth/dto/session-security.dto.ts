import type { Page } from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

export const LOGIN_RESULTS = [
  'SUCCESS',
  'WRONG_PASSWORD',
  'OUTSIDE_SHIFT',
] as const;
export type LoginResultValue = (typeof LOGIN_RESULTS)[number];

/** One device the caller is signed in on (T-867, D-174). */
export class DeviceSessionResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  ip: string;

  @ApiProperty({ description: 'The User-Agent header sent at sign-in.' })
  userAgent: string;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;

  @ApiProperty({ type: String, format: 'date-time' })
  lastSeenAt: string;

  @ApiProperty({ type: String, format: 'date-time' })
  expiresAt: string;

  @ApiProperty({ description: 'True for the device making this request.' })
  current: boolean;
}

export class DeviceSessionPage implements Page<DeviceSessionResponse> {
  @ApiProperty({ type: [DeviceSessionResponse] })
  items: DeviceSessionResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

/** One sign-in attempt (T-867, D-175). */
export class LoginRecordResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ description: 'The email that was typed, lower case.' })
  email: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'The person it was for; null when no active person has the email.',
  })
  userName: string | null;

  @ApiProperty({ enum: LOGIN_RESULTS })
  result: LoginResultValue;

  @ApiProperty()
  ip: string;

  @ApiProperty()
  userAgent: string;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class LoginRecordPage implements Page<LoginRecordResponse> {
  @ApiProperty({ type: [LoginRecordResponse] })
  items: LoginRecordResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

/** Login records, newest first. */
export class ListLoginRecordsQuery extends PaginationQuery {
  /** Only attempts with this result. */
  @ApiPropertyOptional({ enum: LOGIN_RESULTS })
  @IsOptional()
  @IsIn(LOGIN_RESULTS, { message: 'Choose a result from the list.' })
  result?: LoginResultValue;
}
