import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

const trimOrNull = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
};

/** `POST /expenses/:id/approve`. The note is optional. */
export class ApproveExpenseDto {
  @ApiPropertyOptional({ type: String, nullable: true })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string | null;
}

/** `POST /expenses/:id/reject`. The submitter needs to know why, so the reason is required. */
export class RejectExpenseDto {
  @ApiProperty({ example: 'No receipt attached.' })
  @Transform(trimOrNull)
  @IsString({ message: 'Give a reason for rejecting.' })
  @IsNotEmpty({ message: 'Give a reason for rejecting.' })
  @MaxLength(500)
  note: string;
}
