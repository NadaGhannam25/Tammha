import { ConfigService } from '@nestjs/config';
import { IntegrationsConfigService } from '../integrations-config.service';

/** QA 49: every variable the AI config reads must reach it (the relay was ignored before). */
describe('IntegrationsConfigService', () => {
  const env: Record<string, string> = {
    AI_ENABLED: 'true',
    AI_PROVIDER: 'gemini',
    GEMINI_API_KEY: 'test-key-123456',
    GEMINI_MODEL: 'gemini-test',
    GEMINI_FALLBACK_MODEL: 'gemini-test-lite',
    GEMINI_RELAY_URL: 'https://relay.example.com/',
    GEMINI_RELAY_SECRET: 'x'.repeat(32),
  };
  const make = (vars: Record<string, string>) =>
    new IntegrationsConfigService({ get: (k: string) => vars[k] } as unknown as ConfigService);

  it('passes the relay and fallback settings to the AI config', () => {
    const ai = make(env).ai as unknown as Record<string, unknown>;
    expect(ai.enabled).toBe(true);
    expect(ai.relayUrl).toBe('https://relay.example.com');
    expect(ai.relaySecret).toBe('x'.repeat(32));
    expect(ai.fallbackModel).toBe('gemini-test-lite');
  });

  it('has no relay when GEMINI_RELAY_URL is not set', () => {
    const { GEMINI_RELAY_URL, GEMINI_RELAY_SECRET, ...rest } = env;
    void GEMINI_RELAY_URL; void GEMINI_RELAY_SECRET;
    const ai = make(rest).ai as unknown as Record<string, unknown>;
    expect(ai.relayUrl).toBeNull();
  });
});
