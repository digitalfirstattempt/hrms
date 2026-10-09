import { EXPENSE_CATEGORIES, type ExpenseCategory } from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsIn,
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

/** Largest single expense: ₹1 crore, in paise. Well inside a Postgres `integer`. */
export const MAX_EXPENSE_PAISE = 1_000_000_000;

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/** Empty text means "not set". */
const trimOrNull = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
};

/** Logs an expense. It starts `PENDING`; the submitter is the session user, never the body. */
export class CreateExpenseDto {
  @ApiProperty({ example: 'Cab to client office' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Say what the expense was for.' })
  @MaxLength(200)
  title: string;

  @ApiProperty({ enum: EXPENSE_CATEGORIES })
  @IsIn(EXPENSE_CATEGORIES, { message: 'Choose a category.' })
  category: ExpenseCategory;

  /** Integer paise: ₹450.50 is 45050. */
  @ApiProperty({ minimum: 1, maximum: MAX_EXPENSE_PAISE, example: 45050 })
  @IsInt({ message: 'Enter the amount in whole paise.' })
  @Min(1, { message: 'The amount must be more than zero.' })
  @Max(MAX_EXPENSE_PAISE, { message: 'The amount can be at most ₹1 crore.' })
  amountPaise: number;

  /** Business date the money was spent, `YYYY-MM-DD`. */
  @ApiProperty({ type: String, format: 'date', example: '2026-10-09' })
  @Transform(trim)
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'Enter the date spent as YYYY-MM-DD.',
  })
  @IsISO8601(
    { strict: true },
    { message: 'Enter a real date spent as YYYY-MM-DD.' },
  )
  spentOn: string;

  @ApiPropertyOptional({ type: String, nullable: true })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string | null;
}
