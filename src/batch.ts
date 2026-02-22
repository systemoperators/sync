/**
 * Batch processing with timeout awareness.
 * Each batch is a step.do(). Stops gracefully on timeout.
 */

import type { WorkflowStep, ProcessBatchConfig } from './types.js';

/**
 * Process items in batches with timeout checking.
 * Each batch is wrapped in a step.do() for durability.
 * Returns true if all items were processed, false if timed out.
 */
export async function processBatchWithTimeout<T>(
  step: WorkflowStep,
  items: T[],
  config: ProcessBatchConfig<T>,
): Promise<boolean> {
  const {
    batchSize,
    checkTimeout,
    processItem,
    counts,
    stepPrefix = 'process-batch',
    onBatchComplete,
  } = config;

  let totalProcessed = 0;

  for (let i = 0; i < items.length; i += batchSize) {
    if (checkTimeout()) return false;

    const batch = items.slice(i, i + batchSize);
    const batchNum = Math.floor(i / batchSize) + 1;

    await step.do(`${stepPrefix}-${batchNum}`, async () => {
      for (const item of batch) {
        try {
          const result = await processItem(item);

          if (result === 'created') counts.created++;
          else if (result === 'updated') counts.updated++;
          else if (result === 'unchanged') counts.unchanged++;
          else if (result === 'failed') counts.failed++;
          // 'skipped' doesn't increment any count
        } catch {
          counts.failed++;
        }
      }
    });

    totalProcessed += batch.length;

    if (onBatchComplete) {
      onBatchComplete(batchNum, totalProcessed, items.length);
    }
  }

  return true;
}
