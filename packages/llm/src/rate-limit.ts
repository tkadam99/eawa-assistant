import { LlmError } from "./errors.js";
import type {
  CompleteRequest,
  LlmProvider,
  ProviderAttemptTiming,
} from "./types.js";

const minuteMs = 60_000;
const dayMs = 86_400_000;
const maxAttempts = 3;
const initialBackoffMs = 5_000;
const maxTimerMs = 2_147_483_647;

function readLimit(
  env: NodeJS.ProcessEnv,
  key: string,
  maximum: number,
): number {
  const value = env[key];
  if (value == null || value.trim() === "") return maximum;
  const limit = Number(value);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > maximum) {
    throw new LlmError(`${key} must be an integer from 1 to ${maximum}.`, {
      retryable: false,
    });
  }
  return limit;
}

class TokenBucket {
  private tokens: number;
  private updatedAt = performance.now();
  private readonly tokensPerMs: number;

  constructor(
    private readonly capacity: number,
    refill: number,
    periodMs: number,
  ) {
    this.tokens = capacity;
    this.tokensPerMs = refill / periodMs;
  }

  waitMs(now: number): number {
    this.tokens = Math.min(
      this.capacity,
      this.tokens + (now - this.updatedAt) * this.tokensPerMs,
    );
    this.updatedAt = now;
    return this.tokens < 1
      ? Math.ceil((1 - this.tokens) / this.tokensPerMs)
      : 0;
  }

  take() {
    this.tokens -= 1;
  }
}

async function wait(ms: number) {
  // Node clamps delays larger than the maximum timer interval to 1 ms.
  const deadline = performance.now() + ms;
  let remaining = ms;
  while (remaining > 0) {
    await new Promise<void>((resolve) => {
      setTimeout(resolve, Math.min(Math.ceil(remaining), maxTimerMs));
    });
    remaining = deadline - performance.now();
  }
}

export function rateLimitProvider(
  provider: LlmProvider,
  env: NodeJS.ProcessEnv,
) {
  // Pace minute traffic and count the daily bucket's initial burst toward its cap.
  const minute = new TokenBucket(
    1,
    readLimit(env, "LLM_REQUESTS_PER_MINUTE", 12),
    minuteMs,
  );
  const dailyLimit = readLimit(env, "LLM_REQUESTS_PER_DAY", 400);
  const dailyCapacity = Math.max(1, Math.floor(dailyLimit / 2));
  const day = new TokenBucket(
    dailyCapacity,
    Math.max(1, dailyLimit - dailyCapacity),
    dayMs,
  );
  let queue = Promise.resolve();

  function acquire() {
    queue = queue.then(async () => {
      while (true) {
        const now = performance.now();
        const waitMs = Math.max(minute.waitMs(now), day.waitMs(now));
        if (waitMs === 0) break;
        await wait(waitMs);
      }
      minute.take();
      day.take();
    });
    return queue;
  }

  async function completeAttempt(
    request: CompleteRequest,
    timings: ProviderAttemptTiming[],
  ) {
    const queuedAt = performance.now();
    await acquire();
    const startedAt = performance.now();
    try {
      return await provider.complete(request);
    } finally {
      timings.push({
        providerLatencyMs: performance.now() - startedAt,
        rateLimiterWaitMs: startedAt - queuedAt,
      });
    }
  }

  return {
    async complete(req: CompleteRequest) {
      const providerAttempts: ProviderAttemptTiming[] = [];
      for (let attempt = 1; ; attempt++) {
        try {
          const response = await completeAttempt(req, providerAttempts);
          return { ...response, providerRetries: attempt - 1, providerAttempts };
        } catch (error) {
          if (!(error instanceof LlmError)) throw error;
          const { status } = error;
          const retryableStatus =
            status === 429 || (status !== undefined && status >= 500 && status < 600);
          if (!retryableStatus || attempt >= maxAttempts) {
            error.providerRetries = attempt - 1;
            error.providerAttempts = providerAttempts;
            throw error;
          }
          const backoffMs = initialBackoffMs * 2 ** (attempt - 1);
          await wait(Math.max(backoffMs, error.retryAfterMs ?? 0));
        }
      }
    },
  };
}
