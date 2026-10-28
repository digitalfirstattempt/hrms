import type { FactoryProvider } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { AssistantModel } from './assistant-model.js';
import { assistantModelProvider } from './assistant-model.js';

// The provider is never reached: the SDK client is replaced by a recorder.
const sdk = vi.hoisted(() => ({
  options: [] as Record<string, unknown>[],
  create: vi.fn(),
}));
vi.mock('@anthropic-ai/sdk', () => ({
  default: class {
    messages = { create: sdk.create };
    constructor(options: Record<string, unknown>) {
      sdk.options.push(options);
    }
  },
}));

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

beforeEach(() => {
  sdk.options.length = 0;
  sdk.create.mockReset();
});

describe('assistantModelProvider', () => {
  it('is injected as ASSISTANT_MODEL and reads the config', () => {
    expect(assistantModelProvider).toMatchObject({
      provide: 'ASSISTANT_MODEL',
    });
  });

  it('is off, builds no client and never calls the provider, when the key is empty', async () => {
    const model = factory(config({ ANTHROPIC_API_KEY: '' }));
    expect(model.enabled).toBe(false);
    await expect(
      model.create({ system: '', messages: [], tools: [] }),
    ).rejects.toThrow('ANTHROPIC_API_KEY is not set.');
    expect(sdk.options).toEqual([]);
    expect(sdk.create).not.toHaveBeenCalled();
  });

  it('treats a key of spaces as empty', () => {
    expect(factory(config({ ANTHROPIC_API_KEY: '   ' })).enabled).toBe(false);
    expect(sdk.options).toEqual([]);
  });

  it('refuses to start without the variable at all, like every deployment value', () => {
    expect(() => factory(config({}))).toThrow('ANTHROPIC_API_KEY');
  });

  it('is on with a key, which it trims, times a request out after a minute and retries a failed one once', () => {
    const model = factory(config({ ANTHROPIC_API_KEY: ' sk-ant-test \n' }));
    expect(model.enabled).toBe(true);
    expect(sdk.options).toEqual([
      { apiKey: 'sk-ant-test', timeout: 60_000, maxRetries: 1 },
    ]);
  });

  it('sends the fixed model, effort and a small output cap with the request it is given', async () => {
    const reply = { content: [], stop_reason: 'end_turn' };
    sdk.create.mockResolvedValue(reply);
    const model = factory(config({ ANTHROPIC_API_KEY: 'sk-ant-test' }));
    const request = {
      system: 'Be brief.',
      messages: [{ role: 'user' as const, content: 'hi' }],
      tools: [],
    };
    await expect(model.create(request)).resolves.toBe(reply);
    expect(sdk.create).toHaveBeenCalledWith(
      {
        model: 'claude-opus-5-5',
        max_tokens: 4_000,
        output_config: { effort: 'low' },
        ...request,
      },
      { signal: undefined },
    );
  });

  it("passes the question's signal to the SDK as a request option, not in the body", async () => {
    sdk.create.mockResolvedValue({});
    const model = factory(config({ ANTHROPIC_API_KEY: 'sk-ant-test' }));
    const signal = new AbortController().signal;
    await model.create({ system: '', messages: [], tools: [], signal });
    const [body, options] = sdk.create.mock.calls[0] as [
      Record<string, unknown>,
      { signal: AbortSignal },
    ];
    expect(options.signal).toBe(signal);
    expect(body).not.toHaveProperty('signal');
  });

  it('forbids another tool call on the last round with tool_choice none, keeping the tools named', async () => {
    sdk.create.mockResolvedValue({});
    const model = factory(config({ ANTHROPIC_API_KEY: 'sk-ant-test' }));
    const tools = [{ name: 'a', input_schema: { type: 'object' as const } }];
    await model.create({ system: '', messages: [], tools, toolChoice: 'none' });
    const [body] = sdk.create.mock.calls[0] as [Record<string, unknown>];
    expect(body.tool_choice).toEqual({ type: 'none' });
    expect(body.tools).toBe(tools);
    expect(body).not.toHaveProperty('toolChoice');
  });

  it('sets no tool_choice on the other rounds', async () => {
    sdk.create.mockResolvedValue({});
    const model = factory(config({ ANTHROPIC_API_KEY: 'sk-ant-test' }));
    await model.create({ system: '', messages: [], tools: [] });
    expect(sdk.create.mock.calls[0]?.[0]).not.toHaveProperty('tool_choice');
  });

  it('cannot be told another model or a bigger output by the request', async () => {
    sdk.create.mockResolvedValue({});
    const model = factory(config({ ANTHROPIC_API_KEY: 'sk-ant-test' }));
    await model.create({ system: '', messages: [], tools: [] });
    const sent = sdk.create.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(Object.keys(sent).sort()).toEqual([
      'max_tokens',
      'messages',
      'model',
      'output_config',
      'system',
      'tools',
    ]);
  });

  it('lets the provider error through for the service to turn into a sentence', async () => {
    sdk.create.mockRejectedValue(new Error('429'));
    const model = factory(config({ ANTHROPIC_API_KEY: 'sk-ant-test' }));
    await expect(
      model.create({ system: '', messages: [], tools: [] }),
    ).rejects.toThrow('429');
  });
});
