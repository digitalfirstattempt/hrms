import { STAGES, type Stage } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

/** One of the agency's own board columns inside a fixed stage (T-2456, D-22456). */
export class CustomStageResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: STAGES, enumName: 'Stage' })
  kind: Stage;

  @ApiProperty()
  label: string;

  /** Order within its kind, 0 first. */
  @ApiProperty()
  position: number;
}

/**
 * The agency's live custom stages, by kind (`STAGES` order) then position. Bounded by `CUSTOM_STAGES_MAX`, so not
 * paged.
 */
export class CustomStageListResponse {
  @ApiProperty({ type: [CustomStageResponse] })
  items: CustomStageResponse[];
}

/** The custom stage a submission or a stage-log row names: its id and name. */
export class CustomStageRef {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  label: string;
}
