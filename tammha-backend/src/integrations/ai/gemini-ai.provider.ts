import { Logger } from '@nestjs/common';
import { AiConfig } from '../integrations.config';
import {
  AiProviderError,
  AiTextProvider,
  AiTextRequest,
  AiTextResult,
} from './ai.provider';

type EnabledAiConfig = Extract<AiConfig, { enabled: true }>;
export type FetchLike = (
  url: string,
  init: {
    method: string;
    headers: Record<string, string>;
    body: string;
    signal: AbortSignal;
  },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export const GEMINI_API_BASE =
  'https://generativelanguage.googleapis.com/v1beta';

/** Finish reasons that mean the answer was withheld by the provider's safety systems. */
const BLOCKED_FINISH = new Set([
  'SAFETY',
  'RECITATION',
  'BLOCKLIST',
  'PROHIBITED_CONTENT',
  'SPII',
  'IMAGE_SAFETY',
]);

interface GeminiResponse {
  candidates?: {
    content?: { parts?: { text?: string }[] };
    finishReason?: string;
  }[];
  promptFeedback?: { blockReason?: string };
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
}

/**
 * Gemini adapter (P13) for models.generateContent (REST, v1beta).
 * - The API key travels in the `x-goog-api-key` header (never in the URL, never logged).
 * - Hard timeout with AbortController (AI_REQUEST_TIMEOUT_MS).
 * - JSON mode: generationConfig.responseMimeType + responseSchema.
 * - Sampling parameters (temperature, top_p, top_k) are not sent: deprecated for current models.
 * - Errors become AiProviderError codes; provider messages are not propagated.
 */
/** Pauses before the 2nd and 3rd attempt of a busy/unavailable answer. */
const RETRY_DELAYS_MS = [800, 2000];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Time limit for the fallback model when the main model did not answer in time. */
const FALLBACK_AFTER_TIMEOUT_MS = 60_000;

export class GeminiAiTextProvider implements AiTextProvider {
  readonly name = 'gemini' as const;
  readonly model: string;
  private readonly logger = new Logger('Gemini');

  constructor(
    private readonly config: EnabledAiConfig,
    private readonly fetchFn: FetchLike = (url, init) =>
      fetch(url, init) as unknown as ReturnType<FetchLike>,
  ) {
    this.model = config.model.replace(/^models\//, '');
    // QA 48: through the relay when one is set (it forwards to Google from a supported region)
    this.base = config.relayUrl ? `${config.relayUrl}/v1beta` : GEMINI_API_BASE;
  }

  private readonly base: string;
  private lastWake = 0;

  /**
   * QA 48: a free relay sleeps when unused; a cheap request wakes it before the real one
   * (at most every 5 minutes, never waits, never fails).
   */
  wake(): void {
    const relay = this.config.relayUrl;
    if (!relay || Date.now() - this.lastWake < 5 * 60_000) return;
    this.lastWake = Date.now();
    const controller = new AbortController();
    const t = setTimeout(() => controller.abort(), 60_000);
    void this.fetchFn(`${relay}/health`, {
      method: 'GET',
      headers: {},
      body: undefined as unknown as string,
      signal: controller.signal,
    })
      .catch(() => undefined)
      .finally(() => clearTimeout(t));
  }

  isEnabled() {
    return true;
  }

  /** Set when the model rejected the thinking level once (it is not sent again). */
  private thinkingRejected = false;

  async generateText(request: AiTextRequest): Promise<AiTextResult> {
    try {
      return await this.generateWith(this.model, request);
    } catch (error) {
      // the main model stayed busy or over its quota, did not answer in time, or Google does
      // not know it (404: a retired or mistyped model name): ask the fallback model once
      const fallback = this.config.fallbackModel;
      if (
        fallback &&
        fallback !== this.model &&
        error instanceof AiProviderError &&
        (error.code === 'AI_PROVIDER_UNAVAILABLE' ||
          error.code === 'AI_PROVIDER_RATE_LIMITED' ||
          error.code === 'AI_PROVIDER_TIMEOUT' ||
          (error.code === 'AI_PROVIDER_REJECTED' && error.providerStatus === 404))
      ) {
        this.logger.warn(`${error.code} from the main model; asking ${fallback}`);
        // after a timeout the time is mostly used up: the (lighter) fallback model gets a
        // shorter limit, so the whole answer still arrives before the page stops waiting
        const next =
          error.code === 'AI_PROVIDER_TIMEOUT'
            ? {
                ...request,
                timeoutMs: Math.min(
                  request.timeoutMs ?? this.config.timeoutMs,
                  FALLBACK_AFTER_TIMEOUT_MS,
                ),
              }
            : request;
        return this.generateWith(fallback, next);
      }
      throw error;
    }
  }

  private async generateWith(
    model: string,
    request: AiTextRequest,
  ): Promise<AiTextResult> {
    const light =
      !!request.lightThinking &&
      !this.thinkingRejected &&
      /^gemini-[3-9]/.test(model);
    const body = {
      ...(request.system && {
        systemInstruction: { parts: [{ text: request.system }] },
      }),
      contents: [{ role: 'user', parts: [{ text: request.prompt }] }],
      generationConfig: {
        ...(request.maxOutputTokens && {
          maxOutputTokens: request.maxOutputTokens,
        }),
        ...(request.responseSchema && {
          responseMimeType: 'application/json',
          responseSchema: request.responseSchema,
        }),
        ...(light && { thinkingConfig: { thinkingLevel: 'low' } }),
      },
    };

    // Busy/overloaded answers (500/502/503/504) and network errors are retried twice
    // with a short pause: Gemini often answers 503 UNAVAILABLE for a few seconds.
    let payload: GeminiResponse | undefined;
    for (let attempt = 1; ; attempt++) {
      try {
        payload = await this.callOnce(body, request.timeoutMs, model);
        break;
      } catch (error) {
        // a model that does not accept the thinking level: ask again without it (once)
        if (
          light &&
          !this.thinkingRejected &&
          error instanceof AiProviderError &&
          error.code === 'AI_PROVIDER_REJECTED' &&
          error.providerStatus === 400
        ) {
          this.thinkingRejected = true;
          delete (body.generationConfig as Record<string, unknown>)
            .thinkingConfig;
          this.logger.warn('thinking level not accepted; asking without it');
          continue;
        }
        const retryable =
          error instanceof AiProviderError &&
          error.code === 'AI_PROVIDER_UNAVAILABLE' &&
          attempt < RETRY_DELAYS_MS.length + 1;
        if (!retryable) throw error;
        this.logger.warn(`retrying (attempt ${attempt + 1})`);
        await sleep(RETRY_DELAYS_MS[attempt - 1]);
      }
    }

    if (!payload) throw new AiProviderError('AI_EMPTY_RESPONSE');
    if (payload.promptFeedback?.blockReason) {
      throw new AiProviderError('AI_RESPONSE_BLOCKED');
    }
    const candidate = payload.candidates?.[0];
    const finishReason = candidate?.finishReason;
    if (finishReason && BLOCKED_FINISH.has(finishReason)) {
      throw new AiProviderError('AI_RESPONSE_BLOCKED');
    }
    if (finishReason === 'MAX_TOKENS') {
      throw new AiProviderError('AI_RESPONSE_TRUNCATED');
    }
    const text = (candidate?.content?.parts ?? [])
      .map((p) => p.text ?? '')
      .join('')
      .trim();
    if (!text) throw new AiProviderError('AI_EMPTY_RESPONSE');

    return {
      text,
      provider: 'gemini',
      model,
      finishReason,
      usage: {
        inputTokens: payload.usageMetadata?.promptTokenCount,
        outputTokens: payload.usageMetadata?.candidatesTokenCount,
      },
    };
  }

  /** One request to generateContent (own timeout). */
  private async callOnce(
    body: unknown,
    timeoutMs: number | undefined,
    model: string = this.model,
  ): Promise<GeminiResponse> {
    const controller = new AbortController();
    const timeout = setTimeout(
      () => controller.abort(),
      timeoutMs ?? this.config.timeoutMs,
    );
    let status = 0;
    try {
      const res = await this.fetchFn(
        `${this.base}/models/${encodeURIComponent(model)}:generateContent`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-goog-api-key': this.config.apiKey,
            ...(this.config.relayUrl && this.config.relaySecret
              ? { 'x-relay-secret': this.config.relaySecret }
              : {}),
          },
          body: JSON.stringify(body),
          signal: controller.signal,
        },
      );
      status = res.status;
      if (!res.ok) {
        // Google's short status word (e.g. UNAVAILABLE, NOT_FOUND) helps the diagnosis;
        // the message is not logged (it may echo the request)
        let reason = '';
        try {
          const err = (await res.json()) as { error?: { status?: string } };
          reason = /^[A-Z_]{3,40}$/.test(err?.error?.status ?? '')
            ? ` ${err.error!.status}`
            : '';
        } catch {
          // no JSON body
        }
        throw this.httpError(res.status, reason);
      }
      return (await res.json()) as GeminiResponse;
    } catch (error) {
      if (error instanceof AiProviderError) throw error;
      if ((error as Error)?.name === 'AbortError') {
        this.logger.warn('request timed out');
        throw new AiProviderError('AI_PROVIDER_TIMEOUT');
      }
      this.logger.warn(`network error: ${(error as Error)?.name ?? 'Error'}`);
      throw new AiProviderError('AI_PROVIDER_UNAVAILABLE', status || undefined);
    } finally {
      clearTimeout(timeout);
    }
  }

  private httpError(status: number, reason = ''): AiProviderError {
    // status code only: the response body may echo the request
    this.logger.warn(`provider answered HTTP ${status}${reason}`);
    if (status === 429)
      return new AiProviderError('AI_PROVIDER_RATE_LIMITED', status);
    if (status === 408 || status >= 500) {
      return new AiProviderError('AI_PROVIDER_UNAVAILABLE', status);
    }
    // 400/401/403/404: bad key, unknown model or rejected request (configuration problem)
    return new AiProviderError('AI_PROVIDER_REJECTED', status);
  }
}
