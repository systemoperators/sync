/**
 * Sync run lifecycle orchestration.
 * Wraps: create run -> lock -> execute -> complete/fail -> release lock -> notify.
 */

import type {
  WithSyncRunOptions,
  SyncRunContext,
  SyncResult,
  SyncCounts,
} from './types.js';
import { createSyncCounts } from './types.js';
import { checkWorkflowTimeout } from './timeout.js';

const DEFAULT_LOCK_TIMEOUT_MS = 30 * 60 * 1000; // 30 minutes

function countsToOutput(counts: SyncCounts): Record<string, unknown> {
  return {
    fetched: counts.fetched,
    created: counts.created,
    updated: counts.updated,
    unchanged: counts.unchanged,
    failed: counts.failed,
  };
}

/**
 * Wrap a full sync workflow lifecycle.
 *
 * Flow:
 * 1. Create run record via tracker
 * 2. Notify run started
 * 3. Acquire lock (if lockStore provided and useLock !== false)
 * 4. Execute user's sync function
 * 5. Complete run / fail run
 * 6. Release lock
 * 7. Notify run completed/failed
 */
export async function withSyncRun(
  options: WithSyncRunOptions,
  syncFn: (ctx: SyncRunContext) => Promise<void>,
): Promise<SyncResult> {
  const { step, tracker, config, payload, lockStore, notifier } = options;
  const shouldLock = lockStore != null && config.useLock !== false;
  const startTime = Date.now();
  const counts = createSyncCounts();
  let timedOut = false;

  // 1. Create run
  const runId = await step.do('create-run', async () => {
    return tracker.createAndStartRun(
      config.runType,
      payload.trigger || 'system',
      { connectionId: payload.connectionId, ...payload },
    );
  });

  // 2. Notify started
  notifier?.onRunStarted?.(runId, config.runType);

  // 3. Acquire lock
  if (shouldLock) {
    const acquired = await step.do('acquire-lock', async () => {
      return lockStore!.acquireLock(
        payload.connectionId!,
        runId,
        DEFAULT_LOCK_TIMEOUT_MS,
      );
    });

    if (!acquired) {
      const error = 'Failed to acquire sync lock: another sync is in progress';
      await step.do('fail-run-lock', async () => {
        await tracker.failRun(runId, error);
      });
      notifier?.onRunFailed?.(runId, config.runType, error);
      return { success: false, error, counts, timedOut: false };
    }
  }

  // Build context
  const ctx: SyncRunContext = {
    runId,
    startTime,
    config,
    payload,
    counts,
    checkTimeout: () => {
      const result = checkWorkflowTimeout(startTime, config.maxDurationMs);
      if (result) timedOut = true;
      return result;
    },
  };

  try {
    // 4. Execute sync
    await syncFn(ctx);

    // 5. Complete run
    await step.do('complete-run', async () => {
      await tracker.finishRun(runId, countsToOutput(counts));
    });

    // 6. Release lock
    if (shouldLock) {
      await step.do('release-lock', async () => {
        await lockStore!.releaseLock(payload.connectionId!);
      });
    }

    // 7. Notify completed
    notifier?.onRunCompleted?.(runId, config.runType, counts);

    return { success: true, counts, timedOut };
  } catch (err: unknown) {
    const errorMessage = err instanceof Error ? err.message : String(err);

    // Release lock on error
    if (shouldLock) {
      await step.do('release-lock-on-error', async () => {
        await lockStore!.releaseLock(payload.connectionId!);
      });
    }

    // Fail run
    await step.do('fail-run', async () => {
      await tracker.failRun(runId, errorMessage, countsToOutput(counts));
    });

    // Notify failed
    notifier?.onRunFailed?.(runId, config.runType, errorMessage);

    return { success: false, error: errorMessage, counts, timedOut };
  }
}
