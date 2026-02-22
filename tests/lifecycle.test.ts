import { withSyncRun } from '../src/lifecycle.js';
import type {
  WorkflowStep,
  SyncRunTracker,
  SyncLockStore,
  SyncNotifier,
  SyncRunContext,
} from '../src/types.js';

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

function createMockTracker(): SyncRunTracker & {
  runs: Array<{ runType: string; trigger: string }>;
  finished: string[];
  failed: Array<{ runId: string; error: string }>;
} {
  const runs: Array<{ runType: string; trigger: string }> = [];
  const finished: string[] = [];
  const failed: Array<{ runId: string; error: string }> = [];

  return {
    runs,
    finished,
    failed,
    async createAndStartRun(runType, trigger) {
      runs.push({ runType, trigger });
      return 'run-123';
    },
    async finishRun(runId) {
      finished.push(runId);
    },
    async failRun(runId, error) {
      failed.push({ runId, error });
    },
  };
}

function createMockLockStore(): SyncLockStore & {
  acquired: Array<{ resourceId: string; lockOwner: string }>;
  released: string[];
  shouldFail: boolean;
} {
  const acquired: Array<{ resourceId: string; lockOwner: string }> = [];
  const released: string[] = [];

  return {
    acquired,
    released,
    shouldFail: false,
    async acquireLock(resourceId, lockOwner) {
      acquired.push({ resourceId, lockOwner });
      return !this.shouldFail;
    },
    async releaseLock(resourceId) {
      released.push(resourceId);
    },
  };
}

describe('withSyncRun', () => {
  it('runs full lifecycle on success', async () => {
    const step = createMockStep();
    const tracker = createMockTracker();

    const result = await withSyncRun(
      {
        step,
        tracker,
        config: { runType: 'sync_stripe', caller: 'test' },
        payload: { trigger: 'cron' },
      },
      async (ctx) => {
        ctx.counts.created = 5;
        ctx.counts.updated = 2;
      },
    );

    expect(result.success).toBe(true);
    expect(result.counts.created).toBe(5);
    expect(result.counts.updated).toBe(2);
    expect(tracker.runs).toHaveLength(1);
    expect(tracker.runs[0]).toEqual({ runType: 'sync_stripe', trigger: 'cron' });
    expect(tracker.finished).toEqual(['run-123']);
    expect(tracker.failed).toHaveLength(0);
    expect(step.steps).toContain('create-run');
    expect(step.steps).toContain('complete-run');
  });

  it('handles sync function errors', async () => {
    const step = createMockStep();
    const tracker = createMockTracker();

    const result = await withSyncRun(
      {
        step,
        tracker,
        config: { runType: 'sync_stripe', caller: 'test' },
        payload: {},
      },
      async () => {
        throw new Error('API connection failed');
      },
    );

    expect(result.success).toBe(false);
    expect(result.error).toBe('API connection failed');
    expect(tracker.failed).toEqual([{ runId: 'run-123', error: 'API connection failed' }]);
    expect(tracker.finished).toHaveLength(0);
    expect(step.steps).toContain('fail-run');
  });

  it('acquires and releases lock on success', async () => {
    const step = createMockStep();
    const tracker = createMockTracker();
    const lockStore = createMockLockStore();

    const result = await withSyncRun(
      {
        step,
        tracker,
        config: { runType: 'sync_stripe', caller: 'test' },
        payload: { connectionId: 'conn-1' },
        lockStore,
      },
      async () => {},
    );

    expect(result.success).toBe(true);
    expect(lockStore.acquired).toEqual([{ resourceId: 'conn-1', lockOwner: 'run-123' }]);
    expect(lockStore.released).toEqual(['conn-1']);
    expect(step.steps).toContain('acquire-lock');
    expect(step.steps).toContain('release-lock');
  });

  it('releases lock on error', async () => {
    const step = createMockStep();
    const tracker = createMockTracker();
    const lockStore = createMockLockStore();

    const result = await withSyncRun(
      {
        step,
        tracker,
        config: { runType: 'sync_stripe', caller: 'test' },
        payload: { connectionId: 'conn-1' },
        lockStore,
      },
      async () => {
        throw new Error('boom');
      },
    );

    expect(result.success).toBe(false);
    expect(lockStore.released).toEqual(['conn-1']);
    expect(step.steps).toContain('release-lock-on-error');
  });

  it('fails gracefully when lock not acquired', async () => {
    const step = createMockStep();
    const tracker = createMockTracker();
    const lockStore = createMockLockStore();
    lockStore.shouldFail = true;

    const result = await withSyncRun(
      {
        step,
        tracker,
        config: { runType: 'sync_stripe', caller: 'test' },
        payload: { connectionId: 'conn-1' },
        lockStore,
      },
      async () => {
        throw new Error('should not reach here');
      },
    );

    expect(result.success).toBe(false);
    expect(result.error).toContain('lock');
    expect(tracker.failed).toHaveLength(1);
  });

  it('skips lock when useLock is false', async () => {
    const step = createMockStep();
    const tracker = createMockTracker();
    const lockStore = createMockLockStore();

    await withSyncRun(
      {
        step,
        tracker,
        config: { runType: 'sync_stripe', caller: 'test', useLock: false },
        payload: { connectionId: 'conn-1' },
        lockStore,
      },
      async () => {},
    );

    expect(lockStore.acquired).toHaveLength(0);
    expect(step.steps).not.toContain('acquire-lock');
  });

  it('skips lock when no lockStore provided', async () => {
    const step = createMockStep();
    const tracker = createMockTracker();

    await withSyncRun(
      {
        step,
        tracker,
        config: { runType: 'sync_stripe', caller: 'test' },
        payload: { connectionId: 'conn-1' },
      },
      async () => {},
    );

    expect(step.steps).not.toContain('acquire-lock');
  });

  it('calls notifier on success', async () => {
    const step = createMockStep();
    const tracker = createMockTracker();
    const events: string[] = [];
    const notifier: SyncNotifier = {
      onRunStarted: (runId) => events.push(`started:${runId}`),
      onRunCompleted: (runId) => events.push(`completed:${runId}`),
      onRunFailed: (runId) => events.push(`failed:${runId}`),
    };

    await withSyncRun(
      {
        step,
        tracker,
        config: { runType: 'sync_stripe', caller: 'test' },
        payload: {},
        notifier,
      },
      async () => {},
    );

    expect(events).toEqual(['started:run-123', 'completed:run-123']);
  });

  it('calls notifier on failure', async () => {
    const step = createMockStep();
    const tracker = createMockTracker();
    const events: string[] = [];
    const notifier: SyncNotifier = {
      onRunStarted: (runId) => events.push(`started:${runId}`),
      onRunFailed: (runId) => events.push(`failed:${runId}`),
    };

    await withSyncRun(
      {
        step,
        tracker,
        config: { runType: 'sync_stripe', caller: 'test' },
        payload: {},
        notifier,
      },
      async () => { throw new Error('fail'); },
    );

    expect(events).toEqual(['started:run-123', 'failed:run-123']);
  });

  it('uses default trigger when not provided', async () => {
    const step = createMockStep();
    const tracker = createMockTracker();

    await withSyncRun(
      {
        step,
        tracker,
        config: { runType: 'sync_stripe', caller: 'test' },
        payload: {},
      },
      async () => {},
    );

    expect(tracker.runs[0].trigger).toBe('system');
  });

  it('provides checkTimeout in context', async () => {
    const step = createMockStep();
    const tracker = createMockTracker();
    let contextReceived: SyncRunContext | null = null;

    await withSyncRun(
      {
        step,
        tracker,
        config: { runType: 'sync_stripe', caller: 'test', maxDurationMs: 60000 },
        payload: { connectionId: 'conn-1', trigger: 'user' },
      },
      async (ctx) => {
        contextReceived = ctx;
      },
    );

    expect(contextReceived).not.toBeNull();
    expect(contextReceived!.runId).toBe('run-123');
    expect(contextReceived!.checkTimeout()).toBe(false);
    expect(contextReceived!.config.runType).toBe('sync_stripe');
    expect(contextReceived!.payload.connectionId).toBe('conn-1');
  });

  it('tracks timedOut state', async () => {
    const step = createMockStep();
    const tracker = createMockTracker();

    const result = await withSyncRun(
      {
        step,
        tracker,
        config: { runType: 'sync_stripe', caller: 'test', maxDurationMs: 0 },
        payload: {},
      },
      async (ctx) => {
        ctx.checkTimeout(); // this should set timedOut = true since maxDurationMs is 0
      },
    );

    expect(result.success).toBe(true);
    expect(result.timedOut).toBe(true);
  });

  it('preserves partial counts on error', async () => {
    const step = createMockStep();
    const tracker = createMockTracker();

    const result = await withSyncRun(
      {
        step,
        tracker,
        config: { runType: 'sync_stripe', caller: 'test' },
        payload: {},
      },
      async (ctx) => {
        ctx.counts.created = 10;
        ctx.counts.fetched = 20;
        throw new Error('partial failure');
      },
    );

    expect(result.success).toBe(false);
    expect(result.counts.created).toBe(10);
    expect(result.counts.fetched).toBe(20);
  });
});
