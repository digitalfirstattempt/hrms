import { applyDecorators } from '@nestjs/common';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsISO8601, IsOptional, Matches } from 'class-validator';
import { trimOrNull } from './text.js';

/** An optional `YYYY-MM-DD` business date; `null` clears it. */
export function OptionalDay(label: string, example: string) {
  return applyDecorators(
    ApiPropertyOptional({
      type: String,
      format: 'date',
      nullable: true,
      example,
    }),
    Transform(trimOrNull),
    IsOptional(),
    Matches(/^\d{4}-\d{2}-\d{2}$/, {
      message: `Enter the ${label} as YYYY-MM-DD.`,
    }),
    IsISO8601(
      { strict: true },
      { message: `Enter a real ${label} as YYYY-MM-DD.` },
    ),
  );
}
