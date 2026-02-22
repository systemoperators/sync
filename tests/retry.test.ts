import { withRetry, RETRY_PRESETS } from '../src/retry.js';
import { RetryableError, FatalError } from '../src/errors.js';
import type { WorkflowStep } from '../src/types.js';

function createMockStep(): WorkflowStep & { steps: string[] } {
  const steps: string[] = [];
  return {
    steps,
    async do<T>(name: string, fn: () => Promise<T>): Promise<T> {
      steps.push(name);
      return fn();
    },
    async sleep(name: string, _duration: string | number): Promise<void> {
      steps.push(`sleep:${name}`);
    },
  };
}

describe('withRetry', () => {
  it('returns result on first success', async () => {
    const step = createMockStep();
    const result = await withRetry(step, 'test', async () => 42);
    expect(result).toBe(42);
  });

  it('retries on retryable error then succeeds', async () => {
    const step = createMockStep();
    let attempt = 0;
    const result = await withRetry(
      step,
      'test',
      async () => {
        attempt++;
        if (attempt < 3) throw new RetryableError('not yet');
        return 'done';
      },
      { maxAttempts: 5, initialDelayMs: 100, jitter: false },
    );
    expect(result).toBe('done');
    expect(attempt).toBe(3);
    expect(step.steps).toContain('sleep:test-retry-0');
    expect(step.steps).toContain('sleep:test-retry-1');
  });

  it('throws after exhausting all attempts', async () => {
    const step = createMockStep();
    await expect(
      withRetry(
        step,
        'test',
        async () => { throw new RetryableError('always fails'); },
        { maxAttempts: 3, initialDelayMs: 100, jitter: false },
      ),
    ).rejects.toThrow('always fails');
  });

  it('throws immediately on FatalError', async () => {
    const step = createMockStep();
    let attempts = 0;
    await expect(
      withRetry(
        step,
        'test',
        async () => {
          attempts++;
          throw new FatalError('invalid key');
        },
        { maxAttempts: 5 },
      ),
    ).rejects.toThrow('invalid key');
    expect(attempts).toBe(1);
    expect(step.steps.filter((s) => s.startsWith('sleep:'))).toHaveLength(0);
  });

  it('throws immediately on non-retryable error', async () => {
    const step = createMockStep();
    await expect(
      withRetry(
        step,
        'test',
        async () => { throw new Error('404 Not Found'); },
        { maxAttempts: 5 },
      ),
    ).rejects.toThrow('404 Not Found');
  });

  it('uses custom isRetryable function', async () => {
    const step = createMockStep();
    let attempt = 0;
    const result = await withRetry(
      step,
      'test',
      async () => {
        attempt++;
        if (attempt < 2) throw new Error('custom error');
        return 'ok';
      },
      {
        maxAttempts: 3,
        initialDelayMs: 100,
        jitter: false,
        isRetryable: () => true,
      },
    );
    expect(result).toBe('ok');
  });

  it('calls onRetry callback', async () => {
    const step = createMockStep();
    const retries: Array<{ attempt: number; delayMs: number }> = [];
    let attempt = 0;

    await withRetry(
      step,
      'test',
      async () => {
        attempt++;
        if (attempt < 3) throw new RetryableError('retry');
        return 'done';
      },
      {
        maxAttempts: 5,
        initialDelayMs: 1000,
        jitter: false,
        onRetry: (a, d) => { retries.push({ attempt: a, delayMs: d }); },
      },
    );

    expect(retries).toHaveLength(2);
    expect(retries[0].attempt).toBe(1);
    expect(retries[1].attempt).toBe(2);
    expect(retries[1].delayMs).toBeGreaterThan(retries[0].delayMs);
  });

  it('respects maxDelayMs', async () => {
    const step = createMockStep();
    const delays: number[] = [];

    await expect(
      withRetry(
        step,
        'test',
        async () => { throw new RetryableError('fail'); },
        {
          maxAttempts: 5,
          initialDelayMs: 1000,
          maxDelayMs: 2000,
          backoffMultiplier: 10,
          jitter: false,
          onRetry: (_a, d) => { delays.push(d); },
        },
      ),
    ).rejects.toThrow();

    // All delays should be capped at maxDelayMs
    for (const d of delays) {
      expect(d).toBeLessThanOrEqual(2000);
    }
  });

  it('converts non-Error to Error', async () => {
    const step = createMockStep();
    await expect(
      withRetry(
        step,
        'test',
        async () => { throw 'string error'; },
        { maxAttempts: 1 },
      ),
    ).rejects.toThrow('string error');
  });
});

describe('RETRY_PRESETS', () => {
  it('has expected presets', () => {
    expect(RETRY_PRESETS.fast).toBeDefined();
    expect(RETRY_PRESETS.standard).toBeDefined();
    expect(RETRY_PRESETS.rateLimit).toBeDefined();
    expect(RETRY_PRESETS.dns).toBeDefined();
    expect(RETRY_PRESETS.verification).toBeDefined();
  });

  it('fast has fewer attempts', () => {
    expect(RETRY_PRESETS.fast.maxAttempts).toBeLessThan(RETRY_PRESETS.standard.maxAttempts!);
  });

  it('verification has more attempts and longer delays', () => {
    expect(RETRY_PRESETS.verification.maxAttempts).toBeGreaterThan(RETRY_PRESETS.standard.maxAttempts!);
    expect(RETRY_PRESETS.verification.initialDelayMs).toBeGreaterThan(RETRY_PRESETS.standard.initialDelayMs!);
  });
});
