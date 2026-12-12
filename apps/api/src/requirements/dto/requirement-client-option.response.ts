import type { Page } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

/** One client of `GET /requirements/client-options` (T-2459, D-22459): only its id and name. */
export class RequirementClientOption {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;
}

export class RequirementClientOptionPage implements Page<RequirementClientOption> {
  @ApiProperty({ type: [RequirementClientOption] })
  items: RequirementClientOption[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
