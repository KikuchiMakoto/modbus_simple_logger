import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import {
  ACTIVE_RUN_NONE,
  INTERRUPT_NONE,
  INTERRUPT_PENDING,
  acceptsSideEffect,
  sideEffectOrigin,
  type ScriptWorkerResponse,
} from '../src/utils/scriptWorkerProtocol';

describe('sideEffectOrigin (worker side)', () => {
  test('a wanted run is live', () => {
    expect(sideEffectOrigin(3, 3, false)).toEqual({ runId: 3, cleanup: false });
  });
  test('between the Stop press and it reaching the script, calls are dropped', () => {
    expect(sideEffectOrigin(3, ACTIVE_RUN_NONE, false)).toBeNull();
  });
  test('once Stop has landed, calls are cleanup', () => {
    expect(sideEffectOrigin(3, ACTIVE_RUN_NONE, true)).toEqual({ runId: 3, cleanup: true });
  });
  test('nothing executing: dropped', () => {
    expect(sideEffectOrigin(ACTIVE_RUN_NONE, ACTIVE_RUN_NONE, true)).toBeNull();
  });
});

describe('acceptsSideEffect (main side)', () => {
  const live = { runId: 3, cleanup: false };
  const cleanup = { runId: 3, cleanup: true };
  test('running: applied', () => {
    expect(acceptsSideEffect(live, { runId: 3, outcome: 'running' })).toBe(true);
  });
  test('stopped: queued commands dropped, cleanup applied', () => {
    expect(acceptsSideEffect(live, { runId: 3, outcome: 'stopped' })).toBe(false);
    expect(acceptsSideEffect(cleanup, { runId: 3, outcome: 'stopped' })).toBe(true);
  });
  test('a later run accepts nothing from an earlier one', () => {
    expect(acceptsSideEffect(live, { runId: 4, outcome: 'running' })).toBe(false);
    expect(acceptsSideEffect(cleanup, { runId: 4, outcome: 'running' })).toBe(false);
  });
  test('completed / error: dropped', () => {
    expect(acceptsSideEffect(live, { runId: 3, outcome: 'completed' })).toBe(false);
    expect(acceptsSideEffect(cleanup, { runId: 3, outcome: 'error' })).toBe(false);
  });
});

// The real worker and the real Pyodide. This side plays useScriptRunner: same
// shared cells, same order of writes, same acceptance rule.
describe('Stop with the real Pyodide worker', () => {
  const sab = (bytes: number) => new SharedArrayBuffer(bytes);
  const intSab = sab(1);
  const runSab = sab(4);
  const interrupt = new Uint8Array(intSab);
  const active = new Int32Array(runSab);
  const current = { runId: 0, outcome: 'idle' };
  const ao = new Array<number>(8).fill(0);
  let received = 0;
  let dropped = 0;
  let worker: Worker;
  const waiters: { match: (m: { type: string; runId?: number }) => boolean; resolve: () => void }[] = [];

  const waitFor = (match: (m: { type: string; runId?: number }) => boolean) =>
    new Promise<void>((resolve) => waiters.push({ match, resolve }));
  const ended = (runId: number) =>
    waitFor((m) => ['done', 'interrupted', 'error'].includes(m.type) && m.runId === runId);
  const running = () => waitFor((m) => m.type === 'set_ao' && m.runId === current.runId);

  const run = (code: string) => {
    current.runId += 1;
    current.outcome = 'running';
    interrupt[0] = INTERRUPT_NONE;
    Atomics.store(active, 0, current.runId);
    worker.postMessage({ type: 'run', code, runId: current.runId });
    return current.runId;
  };
  const stop = () => {
    Atomics.store(active, 0, ACTIVE_RUN_NONE);
    interrupt[0] = INTERRUPT_PENDING;
    worker.postMessage({ type: 'interrupt' });
    current.outcome = 'stopped';
  };
  /** Hold this thread so the worker's messages pile up, as a busy page would. */
  const block = (ms: number) => {
    const until = performance.now() + ms;
    while (performance.now() < until);
  };

  beforeAll(async () => {
    worker = new Worker(new URL('./fixtures/pyodideWorkerHost.ts', import.meta.url).href);
    worker.onmessage = (event: MessageEvent<ScriptWorkerResponse>) => {
      const message = event.data;
      if (message.type === 'set_ao') {
        received += 1;
        if (acceptsSideEffect(message, current)) ao[message.ch] = message.data;
        else dropped += 1;
      }
      for (const waiter of [...waiters]) {
        if (!waiter.match(message)) continue;
        waiters.splice(waiters.indexOf(waiter), 1);
        waiter.resolve();
      }
    };
    await waitFor((m) => m.type === 'host_ready');
    const ready = waitFor((m) => m.type === 'status' && (m as { message?: string }).message === 'Ready');
    worker.postMessage({
      type: 'init',
      rawSab: sab(64),
      phySab: sab(64),
      aoSab: sab(32),
      paramSab: sab(64),
      intSab,
      runSab,
    });
    await ready;
  }, 20_000);
  afterAll(() => worker?.terminate());

  const BURST = 'n = 0\nwhile True:\n    n += 1\n    SetAo(0, n)';

  test('a no-wait SetAo loop changes nothing after Stop', async () => {
    dropped = 0;
    const started = running();
    const id = run(BURST);
    await started;
    block(100);
    const end = ended(id);
    stop();
    const atStop = ao[0];
    await end;
    expect(dropped).toBeGreaterThan(0); // the queue really was there
    expect(ao[0]).toBe(atStop);
  }, 10_000);

  test('Stop then Run at once: the old commands do not reach the new run', async () => {
    const started = running();
    const first = run(BURST);
    await started;
    block(100);
    const firstEnd = ended(first);
    stop();
    // Long enough for the worker to be free again, with run 1's queue unread.
    block(200);
    ao[0] = 0;
    dropped = 0;
    const second = run('import asyncio\nSetAo(1, 7)\nawait asyncio.sleep(0.2)');
    const secondEnd = ended(second);
    await firstEnd;
    await secondEnd;
    expect(dropped).toBeGreaterThan(0);
    expect(ao[0]).toBe(0);
    expect(ao[1]).toBe(7);
  }, 10_000);

  test.each([
    ['synchronous loop', 'try:\n    while True:\n        SetAo(2, 5)\nfinally:\n    SetAo(2, 1)'],
    [
      'loop parked in asyncio.sleep',
      'import asyncio\ntry:\n    while True:\n        SetAo(2, 5)\n        await asyncio.sleep(30)\nfinally:\n    SetAo(2, 1)',
    ],
  ])('cleanup in finally still reaches the output: %s', async (_name, code) => {
    ao[2] = 0;
    const started = running();
    const id = run(code);
    await started;
    block(50);
    const end = ended(id);
    stop();
    await end;
    expect(ao[2]).toBe(1);
  }, 10_000);

  test('a script that ends by itself keeps its last command', async () => {
    received = 0;
    const id = run('for i in range(500):\n    SetAo(3, i)');
    await ended(id);
    expect(received).toBe(500);
    expect(ao[3]).toBe(499);
  }, 10_000);
});
