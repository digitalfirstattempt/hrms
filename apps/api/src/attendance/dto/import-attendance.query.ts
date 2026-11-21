import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsOptional } from 'class-validator';

/** `POST /attendance/import` (T-2319, D-22319): `dryRun=true` runs every check and writes nothing. */
export class ImportAttendanceQuery {
  @ApiPropertyOptional({
    type: Boolean,
    description:
      'When true, every row is checked and the same result is returned, but no attendance day is written; `created` is the number that would be added.',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean({ message: 'dryRun must be true or false.' })
  dryRun?: boolean;
}
