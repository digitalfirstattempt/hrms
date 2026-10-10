import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsISO8601, IsOptional, IsUUID, Matches } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * `GET /attendance`: days in the caller's scope, newest first. `userId` narrows to one person (the
 * web passes the caller's own id for "My attendance"); someone outside the scope gives an empty
 * page. `from` and `to` bound the day, both inclusive. `q` matches the person's name.
 */
export class ListAttendanceQuery extends PaginationQuery {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid person.' })
  userId?: string;

  @ApiPropertyOptional({ type: String, format: 'date' })
  @IsOptional()
  @Matches(DATE, { message: 'Enter the from date as YYYY-MM-DD.' })
  @IsISO8601({ strict: true }, { message: 'Enter a real from date.' })
  from?: string;

  @ApiPropertyOptional({ type: String, format: 'date' })
  @IsOptional()
  @Matches(DATE, { message: 'Enter the to date as YYYY-MM-DD.' })
  @IsISO8601({ strict: true }, { message: 'Enter a real to date.' })
  to?: string;
}

/** `GET /attendance/team`: everyone in the caller's scope on one day (default today in India), by name. */
export class TeamAttendanceQuery extends PaginationQuery {
  @ApiPropertyOptional({ type: String, format: 'date' })
  @IsOptional()
  @Matches(DATE, { message: 'Enter the date as YYYY-MM-DD.' })
  @IsISO8601({ strict: true }, { message: 'Enter a real date.' })
  date?: string;
}
