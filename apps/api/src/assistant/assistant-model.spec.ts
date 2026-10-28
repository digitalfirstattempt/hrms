import type { ConfigService } from '@nestjs/config';
import type { FactoryProvider } from '@nestjs/common';
import {
  assistantModelProvider,
  type AssistantModel,
} from './assistant-model.js';

const factory = (assistantModelProvider as FactoryProvider).useFactory as (
  config: ConfigService,
) => AssistantModel;

/** A config that holds `values`, and throws like `ConfigService.getOrThrow` for anything else. */
function config(values: Record<string, string>): ConfigService {
  return {
    getOrThrow: (key: string) => {
      const value = values[key];
      if (value === undefined) {
        throw new Error(`Configuration key "${key}" does not exist`);
      }
      return value;
    },
  } as unknown as ConfigService;
}

describe('assistantModelProvider', () => {
  it('is off, and never calls the provider, when the key is empty', async () => {
    const model = factory(config({ ANTHROPIC_API_KEY: '' }));
    expect(model.enabled).toBe(false);
    await expect(
      model.create({ system: '', messages: [], tools: [] }),
    ).rejects.toThrow('ANTHROPIC_API_KEY is not set.');
  });

  it('treats a key of spaces as empty', () => {
    expect(factory(config({ ANTHROPIC_API_KEY: '   ' })).enabled).toBe(false);
  });

  it('is on when a key is set', () => {
    expect(factory(config({ ANTHROPIC_API_KEY: 'sk-ant-test' })).enabled).toBe(
      true,
    );
  });

  it('refuses to start without the variable at all, like every deployment value', () => {
    expect(() => factory(config({}))).toThrow('ANTHROPIC_API_KEY');
  });
});
