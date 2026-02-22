import { paginateCursor, paginateOffset } from '../src/pagination.js';
import type { WorkflowStep, SyncRunContext, PageCounts } from '../src/types.js';
import { createSyncCounts } from '../src/types.js';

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

function createMockContext(overrides?: Partial<SyncRunContext>): SyncRunContext {
  return {
    runId: 'run-1',
    startTime: Date.now(),
    config: { runType: 'test-sync', caller: 'test' },
    payload: {},
    counts: createSyncCounts(),
    checkTimeout: () => false,
    ...overrides,
  };
}

describe('paginateCursor', () => {
  it('fetches all pages until hasMore is false', async () => {
    const step = createMockStep();
    const ctx = createMockContext();

    const pages = [
      { data: [{ id: '1' }, { id: '2' }], hasMore: true },
      { data: [{ id: '3' }], hasMore: false },
    ];
    let pageIdx = 0;

    await paginateCursor(step, ctx, {
      stepPrefix: 'items',
      fetchPage: async () => pages[pageIdx++],
      processPage: async (items) => ({
        created: items.length,
        updated: 0,
        unchanged: 0,
        failed: 0,
      }),
      getCursor: (items) => items[items.length - 1].id,
    });

    expect(ctx.counts.fetched).toBe(3);
    expect(ctx.counts.created).toBe(3);
    expect(step.steps).toContain('items-fetch-0');
    expect(step.steps).toContain('items-process-0');
    expect(step.steps).toContain('items-fetch-1');
    expect(step.steps).toContain('items-process-1');
  });

  it('passes cursor to fetchPage', async () => {
    const step = createMockStep();
    const ctx = createMockContext();
    const receivedCursors: Array<string | undefined> = [];

    await paginateCursor(step, ctx, {
      stepPrefix: 'items',
      fetchPage: async (cursor) => {
        receivedCursors.push(cursor);
        if (!cursor) return { data: [{ id: 'a' }], hasMore: true };
        return { data: [{ id: 'b' }], hasMore: false };
      },
      processPage: async () => ({ created: 0, updated: 0, unchanged: 0, failed: 0 }),
      getCursor: (items) => items[items.length - 1].id,
    });

    expect(receivedCursors).toEqual([undefined, 'a']);
  });

  it('accumulates counts across pages', async () => {
    const step = createMockStep();
    const ctx = createMockContext();

    await paginateCursor(step, ctx, {
      stepPrefix: 'items',
      fetchPage: async (cursor) => {
        if (!cursor) return { data: [{ id: '1' }], hasMore: true };
        return { data: [{ id: '2' }], hasMore: false };
      },
      processPage: async () => ({ created: 1, updated: 1, unchanged: 0, failed: 0 }),
      getCursor: (items) => items[items.length - 1].id,
    });

    expect(ctx.counts.created).toBe(2);
    expect(ctx.counts.updated).toBe(2);
  });

  it('stops on timeout', async () => {
    const step = createMockStep();
    let timeoutAfter = 1;
    let checkCount = 0;
    const ctx = createMockContext({
      checkTimeout: () => {
        checkCount++;
        return checkCount > timeoutAfter;
      },
    });

    let pagesFetched = 0;

    await paginateCursor(step, ctx, {
      stepPrefix: 'items',
      fetchPage: async () => {
        pagesFetched++;
        return { data: [{ id: String(pagesFetched) }], hasMore: true };
      },
      processPage: async () => ({ created: 1, updated: 0, unchanged: 0, failed: 0 }),
      getCursor: (items) => items[items.length - 1].id,
    });

    expect(pagesFetched).toBe(1);
  });

  it('handles empty first page', async () => {
    const step = createMockStep();
    const ctx = createMockContext();

    await paginateCursor(step, ctx, {
      stepPrefix: 'items',
      fetchPage: async () => ({ data: [], hasMore: false }),
      processPage: async () => ({ created: 0, updated: 0, unchanged: 0, failed: 0 }),
      getCursor: () => '',
    });

    expect(ctx.counts.fetched).toBe(0);
    expect(step.steps).not.toContain('items-process-0');
  });
});

describe('paginateOffset', () => {
  it('fetches pages until fewer than limit returned', async () => {
    const step = createMockStep();
    const ctx = createMockContext();

    await paginateOffset(step, ctx, {
      stepPrefix: 'txns',
      limit: 2,
      fetchPage: async (offset) => {
        if (offset === 0) return [{ id: '1' }, { id: '2' }];
        if (offset === 2) return [{ id: '3' }];
        return [];
      },
      processPage: async (items) => ({
        created: items.length,
        updated: 0,
        unchanged: 0,
        failed: 0,
      }),
    });

    expect(ctx.counts.fetched).toBe(3);
    expect(ctx.counts.created).toBe(3);
  });

  it('uses default limit of 100', async () => {
    const step = createMockStep();
    const ctx = createMockContext();
    let receivedLimit = 0;

    await paginateOffset(step, ctx, {
      stepPrefix: 'items',
      fetchPage: async (_offset, limit) => {
        receivedLimit = limit;
        return [];
      },
      processPage: async () => ({ created: 0, updated: 0, unchanged: 0, failed: 0 }),
    });

    expect(receivedLimit).toBe(100);
  });

  it('stops on timeout', async () => {
    const step = createMockStep();
    let checkCount = 0;
    const ctx = createMockContext({
      checkTimeout: () => {
        checkCount++;
        return checkCount > 1;
      },
    });

    let pagesFetched = 0;

    await paginateOffset(step, ctx, {
      stepPrefix: 'items',
      limit: 2,
      fetchPage: async () => {
        pagesFetched++;
        return [{ id: '1' }, { id: '2' }]; // always full page
      },
      processPage: async () => ({ created: 2, updated: 0, unchanged: 0, failed: 0 }),
    });

    expect(pagesFetched).toBe(1);
  });

  it('does not process empty pages', async () => {
    const step = createMockStep();
    const ctx = createMockContext();
    let processedCalled = false;

    await paginateOffset(step, ctx, {
      stepPrefix: 'items',
      limit: 10,
      fetchPage: async () => [],
      processPage: async () => {
        processedCalled = true;
        return { created: 0, updated: 0, unchanged: 0, failed: 0 };
      },
    });

    expect(processedCalled).toBe(false);
  });
});
