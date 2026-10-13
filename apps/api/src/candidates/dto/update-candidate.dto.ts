import { ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { trimOrNull } from '../../common/text.js';
import { CreateCandidateDto } from './create-candidate.dto.js';

/** Longest remark a vendor sees. */
export const MAX_VENDOR_REMARK = 500;

/**
 * Every create field, all optional: a missing field is left unchanged. `null` fails on the
 * required columns (name, phone) and clears the optional ones. A new phone or email must not
 * belong to another candidate (409). The owner does not change here.
 */
export class UpdateCandidateDto extends PartialType(CreateCandidateDto, {
  skipNullProperties: false,
}) {
  /**
   * A short message for the vendor that submitted this candidate; they see it in "My submissions"
   * (T-701). Keep internal notes in `notes`. A candidate no vendor submitted refuses it (400).
   */
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: MAX_VENDOR_REMARK,
  })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(MAX_VENDOR_REMARK)
  vendorRemark?: string | null;
}
