import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsOptional, IsUUID } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

/** `GET /attendance-rules`: the live rule sets, or with `archived=true` the replaced and removed ones (the history). */
export class AttendanceRuleQuery extends PaginationQuery {
  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean({ message: 'Archived is true or false.' })
  archived?: boolean;
}

/** `GET /attendance-rules/effective?userId=`: the rules one person works under, and where each comes from. */
export class EffectiveAttendanceRulesQuery {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('all', { message: 'Choose a valid person.' })
  userId: string;
}
