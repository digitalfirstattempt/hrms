import {
  PIPELINE_CHECKS,
  STAGES,
  type PipelineCheck,
  type Stage,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

/** One stage's rule (T-836, F-103, D-600). */
export class PipelineStageRuleResponse {
  @ApiProperty({ enum: STAGES })
  stage: Stage;

  /** The agency's name for the stage; null = the default name. */
  @ApiProperty({ type: String, nullable: true })
  label: string | null;

  @ApiProperty()
  enabled: boolean;

  /** False for a stage that cannot be switched off. */
  @ApiProperty()
  canSwitchOff: boolean;

  @ApiProperty({ enum: STAGES, isArray: true })
  allowedFrom: Stage[];

  @ApiProperty({ enum: PIPELINE_CHECKS, isArray: true })
  requiredChecks: PipelineCheck[];
}

/** Every stage, in pipeline order. Fixed size (one per `STAGES`), so not paged. */
export class PipelineConfigResponse {
  @ApiProperty({ type: [PipelineStageRuleResponse] })
  items: PipelineStageRuleResponse[];
}
