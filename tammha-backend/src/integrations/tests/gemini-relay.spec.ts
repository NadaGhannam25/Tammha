import { FetchLike, GeminiAiTextProvider } from '../ai/gemini-ai.provider';
import { readIntegrationsConfig } from '../integrations.config';

/** QA 48: the Gemini calls can go through a relay hosted in a supported region. */
const KEY = 'AIza-unit-test-key-0123456789';
const SECRET = 's'.repeat(32);
const base = {
  enabled: true as const,
  provider: 'gemini' as const,
  apiKey: KEY,
  model: 'gemini-3.5-flash-lite',
  timeoutMs: 500,
};
const okFetch = () =>
  jest.fn(async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      candidates: [{ content: { parts: [{ text: 'hi' }] }, finishReason: 'STOP' }],
    }),
  })) as unknown as jest.Mock & FetchLike;

describe('Gemini relay (QA 48)', () => {
  it('without a relay, calls Google directly with no relay header', async () => {
    const f = okFetch();
    const p = new GeminiAiTextProvider({ ...base, relayUrl: null }, f);
    await p.generateText({ prompt: 'x' });
    const [url, init] = f.mock.calls[0];
    expect(url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent',
    );
    expect(init.headers['x-relay-secret']).toBeUndefined();
  });

  it('with a relay, calls the relay with the secret and the key', async () => {
    const f = okFetch();
    const p = new GeminiAiTextProvider(
      { ...base, relayUrl: 'https://relay.example.com', relaySecret: SECRET },
      f,
    );
    await p.generateText({ prompt: 'x' });
    const [url, init] = f.mock.calls[0];
    expect(url).toBe(
      'https://relay.example.com/v1beta/models/gemini-3.5-flash-lite:generateContent',
    );
    expect(init.headers['x-relay-secret']).toBe(SECRET);
    expect(init.headers['x-goog-api-key']).toBe(KEY);
  });

  it('wake() pings the relay health at most every 5 minutes', () => {
    const f = okFetch();
    const p = new GeminiAiTextProvider(
      { ...base, relayUrl: 'https://relay.example.com', relaySecret: SECRET },
      f,
    );
    p.wake();
    p.wake();
    expect(f).toHaveBeenCalledTimes(1);
    expect(f.mock.calls[0][0]).toBe('https://relay.example.com/health');
  });

  it('wake() does nothing without a relay', () => {
    const f = okFetch();
    new GeminiAiTextProvider({ ...base }, f).wake();
    expect(f).not.toHaveBeenCalled();
  });

  const env = {
    AI_ENABLED: 'true',
    GEMINI_API_KEY: KEY,
    GEMINI_MODEL: 'gemini-3.5-flash-lite',
  };
  it('reads GEMINI_RELAY_URL and GEMINI_RELAY_SECRET', () => {
    const r = readIntegrationsConfig({
      ...env,
      GEMINI_RELAY_URL: 'https://tammha-ai-relay.onrender.com/',
      GEMINI_RELAY_SECRET: SECRET,
    } as never);
    expect(r.errors).toEqual([]);
    const ai = r.config.ai as { relayUrl?: string; relaySecret?: string };
    expect(ai.relayUrl).toBe('https://tammha-ai-relay.onrender.com');
    expect(ai.relaySecret).toBe(SECRET);
  });

  it('refuses a relay without a long secret or without https', () => {
    expect(
      readIntegrationsConfig({
        ...env,
        GEMINI_RELAY_URL: 'https://x.onrender.com',
        GEMINI_RELAY_SECRET: 'short',
      } as never).errors.join(' '),
    ).toContain('GEMINI_RELAY_SECRET');
    expect(
      readIntegrationsConfig({
        ...env,
        GEMINI_RELAY_URL: 'http://x.onrender.com',
        GEMINI_RELAY_SECRET: SECRET,
      } as never).errors.join(' '),
    ).toContain('GEMINI_RELAY_URL');
  });
});
