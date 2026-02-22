import { processBatchWithTimeout } from '../src/batch.js';
import type { WorkflowStep, SyncCounts } from '../src/types.js';
import { createSyncCounts } from '../src/types.js';
import { checkWorkflowTimeout, createTimeoutChecker } from '../src/timeout.js';

function createMockStep(): WorkflowStep & { steps: string[] } {
  const steps: string[] = [];
  return {
    steps,
    async do<T>(name: string, fn: () => Promise<T>): Promise<T> {
      steps.push(name);
      return fn();
    },
    async sleep(name: string): Promise<void> {
      steps.push(`sleep:${name}`);
    },
  };
}

describe('processBatchWithTimeout', () => {
  it('processes all items and returns true', async () => {
    const step = createMockStep();
    const counts = createSyncCounts();

    const result = await processBatchWithTimeout(step, ['a', 'b', 'c'], {
      batchSize: 2,
      checkTimeout: () => false,
      processItem: async () => 'created',
      counts,
    });

    expect(result).toBe(true);
    expect(counts.created).toBe(3);
  });

  it('splits items into batches', async () => {
    const step = createMockStep();
    const counts = createSyncCounts();

    await processBatchWithTimeout(step, [1, 2, 3, 4, 5], {
      batchSize: 2,
      checkTimeout: () => false,
      processItem: async () => 'created',
      counts,
    });

    expect(step.steps).toEqual([
      'process-batch-1',
      'process-batch-2',
      'process-batch-3',
    ]);
  });

  it('uses custom stepPrefix', async () => {
    const step = createMockStep();
    const counts = createSyncCounts();

    await processBatchWithTimeout(step, [1], {
      batchSize: 10,
      checkTimeout: () => false,
      processItem: async () => 'created',
      counts,
      stepPrefix: 'sync-items',
    });

    expect(step.steps).toEqual(['sync-items-1']);
  });

  it('tracks different result types', async () => {
    const step = createMockStep();
    const counts = createSyncCounts();
    const results: Array<'created' | 'updated' | 'unchanged' | 'skipped' | 'failed'> = [
      'created', 'updated', 'unchanged', 'skipped', 'failed',
    ];

    await processBatchWithTimeout(step, results, {
      batchSize: 10,
      checkTimeout: () => false,
      processItem: async (r) => r,
      counts,
    });

    expect(counts.created).toBe(1);
    expect(counts.updated).toBe(1);
    expect(counts.unchanged).toBe(1);
    expect(counts.failed).toBe(1);
    // 'skipped' doesn't increment any count
  });

  it('catches processItem errors and increments failed', async () => {
    const step = createMockStep();
    const counts = createSyncCounts();

    await processBatchWithTimeout(step, ['ok', 'error', 'ok'], {
      batchSize: 10,
      checkTimeout: () => false,
      processItem: async (item) => {
        if (item === 'error') throw new Error('boom');
        return 'created';
      },
      counts,
    });

    expect(counts.created).toBe(2);
    expect(counts.failed).toBe(1);
  });

  it('stops on timeout and returns false', async () => {
    const step = createMockStep();
    const counts = createSyncCounts();
    let batchesProcessed = 0;

    const result = await processBatchWithTimeout(step, [1, 2, 3, 4, 5, 6], {
      batchSize: 2,
      checkTimeout: () => {
        batchesProcessed++;
        return batchesProcessed > 1; // timeout after first batch
      },
      processItem: async () => 'created',
      counts,
    });

    expect(result).toBe(false);
    expect(counts.created).toBe(2); // only first batch processed
  });

  it('calls onBatchComplete after each batch', async () => {
    const step = createMockStep();
    const counts = createSyncCounts();
    const completions: Array<{ batchNum: number; processed: number; total: number }> = [];

    await processBatchWithTimeout(step, [1, 2, 3, 4, 5], {
      batchSize: 2,
      checkTimeout: () => false,
      processItem: async () => 'created',
      counts,
      onBatchComplete: (batchNum, processed, total) => {
        completions.push({ batchNum, processed, total });
      },
    });

    expect(completions).toEqual([
      { batchNum: 1, processed: 2, total: 5 },
      { batchNum: 2, processed: 4, total: 5 },
      { batchNum: 3, processed: 5, total: 5 },
    ]);
  });

  it('handles empty items array', async () => {
    const step = createMockStep();
    const counts = createSyncCounts();

    const result = await processBatchWithTimeout(step, [], {
      batchSize: 10,
      checkTimeout: () => false,
      processItem: async () => 'created',
      counts,
    });

    expect(result).toBe(true);
    expect(step.steps).toHaveLength(0);
  });
});

describe('checkWorkflowTimeout', () => {
  it('returns false when within time limit', () => {
    expect(checkWorkflowTimeout(Date.now(), 10000)).toBe(false);
  });

  it('returns true when exceeded', () => {
    const pastStart = Date.now() - 5000;
    expect(checkWorkflowTimeout(pastStart, 1000)).toBe(true);
  });

  it('uses default 2 hour limit', () => {
    expect(checkWorkflowTimeout(Date.now())).toBe(false);
    const twoHoursAgo = Date.now() - 2 * 60 * 60 * 1000 - 1;
    expect(checkWorkflowTimeout(twoHoursAgo)).toBe(true);
  });
});

describe('createTimeoutChecker', () => {
  it('returns a function that checks timeout', () => {
    const checker = createTimeoutChecker(100);
    expect(checker()).toBe(false);
  });

  it('returns true after timeout', async () => {
    const checker = createTimeoutChecker(50);
    await new Promise((r) => setTimeout(r, 60));
    expect(checker()).toBe(true);
  });
});
