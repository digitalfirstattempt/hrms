import { OmitType, PartialType } from '@nestjs/swagger';
import { CreateVendorDto } from './create-vendor.dto.js';

/**
 * Every create field, all optional: a missing field is left unchanged. `null` fails on the
 * required columns and clears the optional ones. Only the Owner may change `ownerId`.
 */
export class UpdateVendorDto extends PartialType(
  OmitType(CreateVendorDto, ['vendorType'] as const),
  {
    skipNullProperties: false,
  },
) {}
