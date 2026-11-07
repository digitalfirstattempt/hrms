import {
  ConflictException,
  Injectable,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  canSwitchOffStage,
  pipelineRulesProblem,
  STAGES,
  stageName,
  type PipelineStageRule,
  type Stage,
} from '@fa/shared';
import { PrismaService } from '../prisma/prisma.service.js';
import type { UpdatePipelineStageDto } from './dto/pipeline-config.dto.js';
import type {
  PipelineConfigResponse,
  PipelineStageRuleResponse,
} from './dto/pipeline-config.response.js';
import { loadPipelineRules } from './pipeline-rules.js';

export const LABEL_TAKEN = 'Another stage already has this name.';

function toResponse(rule: PipelineStageRule): PipelineStageRuleResponse {
  return { ...rule, canSwitchOff: canSwitchOffStage(rule.stage) };
}

/**
 * The agency's pipeline rules (T-836, F-103, D-600). One agency-wide row per stage, so it is not row-scoped:
 * every role that moves candidates reads it, the Owner changes it (the controller's roles).
 */
@Injectable()
export class PipelineConfigService {
  constructor(private readonly prisma: PrismaService) {}

  async get(): Promise<PipelineConfigResponse> {
    const rules = await loadPipelineRules(this.prisma);
    return { items: rules.map(toResponse) };
  }

  async update(
    stage: Stage,
    dto: UpdatePipelineStageDto,
  ): Promise<PipelineConfigResponse> {
    if (!dto.enabled && !canSwitchOffStage(stage)) {
      throw new UnprocessableEntityException(
        `${stageName(undefined, stage)} cannot be switched off: the system moves candidates into it.`,
      );
    }
    if (dto.allowedFrom.includes(stage)) {
      throw new UnprocessableEntityException(
        'A stage cannot be reached from itself.',
      );
    }
    await this.prisma.$transaction(async (tx) => {
      const current = await loadPipelineRules(tx);
      const next: PipelineStageRule = {
        stage,
        label: dto.label,
        enabled: dto.enabled,
        allowedFrom: STAGES.filter((s) => dto.allowedFrom.includes(s)),
        requiredChecks: dto.requiredChecks,
      };
      const rules = current.map((r) => (r.stage === stage ? next : r));
      if (dto.label) {
        const wanted = dto.label.toLowerCase();
        const clash = rules.some(
          (r) =>
            r.stage !== stage &&
            stageName(rules, r.stage).toLowerCase() === wanted,
        );
        if (clash) throw new ConflictException(LABEL_TAKEN);
      }
      const problem = pipelineRulesProblem(rules);
      if (problem) throw new UnprocessableEntityException(problem);
      const data = {
        label: next.label,
        enabled: next.enabled,
        allowedFrom: next.allowedFrom,
        requiredChecks: next.requiredChecks,
      };
      await tx.pipelineStageRule.upsert({
        where: { stage },
        create: { stage, ...data },
        update: data,
      });
    });
    return this.get();
  }
}
