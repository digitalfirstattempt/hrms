import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, Max, Min, ValidateIf } from 'class-validator';

/** ₹2 crore per pay period, in paise. Fits the `Int` column (max ≈ ₹2.1 crore). */
export const MAX_SALARY_PAISE = 2_000_000_000;

/** `PATCH /employees/:id/salary` (T-406, D-014). `null` clears the salary. */
export class SetSalaryDto {
  /** Gross pay per payment period (`paymentFrequency`), integer paise. */
  @ApiProperty({
    type: 'integer',
    nullable: true,
    minimum: 0,
    maximum: MAX_SALARY_PAISE,
    example: 3_500_000,
  })
  @ValidateIf((dto: SetSalaryDto) => dto.salaryPaise !== null)
  @IsInt({ message: 'Enter the salary as a whole number of paise.' })
  @Min(0, { message: "The salary can't be negative." })
  @Max(MAX_SALARY_PAISE, { message: 'The salary is too large.' })
  salaryPaise: number | null;

  /** Contractual notice period in days (T-1091, D-965). Left out = unchanged, `null` = cleared. */
  @ApiPropertyOptional({
    type: 'integer',
    nullable: true,
    minimum: 0,
    maximum: 365,
    example: 30,
  })
  @ValidateIf(
    (dto: SetSalaryDto) =>
      dto.noticePeriodDays !== undefined && dto.noticePeriodDays !== null,
  )
  @IsInt({ message: 'Enter the notice period as whole days.' })
  @Min(0, { message: "The notice period can't be negative." })
  @Max(365, { message: 'The notice period can be at most 365 days.' })
  noticePeriodDays?: number | null;
}
