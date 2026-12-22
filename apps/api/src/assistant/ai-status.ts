import { AI_NOT_SET_UP_REASON, AI_OFF_REASON } from '@fa/shared';
import type { AppSettingsService } from '../app-settings/app-settings.service.js';
import type { AssistantModel } from './assistant-model.js';

const sentence = (reason: { title: string; hint: string }) =>
  `${reason.title}. ${reason.hint}`;

export const NOT_SET_UP = sentence(AI_NOT_SET_UP_REASON);
/** What the assistant answers when the agency has AI switched off (T-1922, D-2030). */
export const AI_OFF = sentence(AI_OFF_REASON);

/**
 * Whether AI runs for an agency: the Owner turned `assistant.aiEnabled` on AND the server has a key. `aiOff` is the
 * switch alone, read first, so every screen gives the same reason whatever the key (T-2508, D-22508f).
 */
export async function aiStatus(
  model: Pick<AssistantModel, 'enabled'>,
  settings: Pick<AppSettingsService, 'get'>,
  agencyId: string,
): Promise<{ enabled: boolean; aiOff: boolean }> {
  const on = await settings.get('assistant.aiEnabled', agencyId);
  return { enabled: on && model.enabled, aiOff: !on };
}
