import { MAX_LEAVE_NAME_LENGTH } from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsInt,
  IsISO8601,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';
import { trim } from '../../common/text.js';

/** `POST /leave-policy/holidays`: a company holiday on a business date; one per date. */
export class CreateHolidayDto {
  @ApiProperty({ type: String, format: 'date', example: '2026-10-20' })
  @Transform(trim)
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Enter the date as YYYY-MM-DD.' })
  @IsISO8601({ strict: true }, { message: 'Enter a real date.' })
  date: string;

  @ApiProperty({ example: 'Diwali' })
  @Transform(trim)
  @IsString({ message: 'Enter a name for the holiday.' })
  @IsNotEmpty({ message: 'Enter a name for the holiday.' })
  @MaxLength(MAX_LEAVE_NAME_LENGTH)
  name: string;
}

/** `GET /leave-policy/holidays`: oldest date first; `year` keeps one calendar year. */
export class ListHolidaysQuery extends PaginationQuery {
  @ApiPropertyOptional({ minimum: 2000, maximum: 2100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Enter a year such as 2026.' })
  @Min(2000, { message: 'Enter a year such as 2026.' })
  @Max(2100, { message: 'Enter a year such as 2026.' })
  year?: number;
}
