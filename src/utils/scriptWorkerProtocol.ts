// Messages between the main thread and a script worker.
//
// Extracted from pyodideWorker/useScriptRunner when BASIC and Lua joined
// Python: the runtimes have nothing in common, but the *contract* is identical
// — receive shared buffers, run a string, report what happened, and ask the main
// thread to perform the side effects a worker cannot (AO writes, tare).
//
// Only Pyodide is left, so there is currently one worker on each end of this
// contract. It stays a shared module rather than being folded back into either
// side because both ends have to agree on it, and for a while they did not:
// each had its own hand-written copy of these unions and its own bare `2` for
// the interrupt byte, which is exactly the drift this file exists to prevent.
//
// The instrument API is deliberately split the same way in every language:
//   - reads are synchronous, straight out of the SharedArrayBuffers the polling
//     loop publishes into;
//   - writes are messages, because the Modbus transfer mutex and the minimum
//     inter-frame interval live on the main thread and must not be bypassed.

export type ScriptWorkerRequest =
  /** Hand over the shared buffers. Sent once, when the worker is created. */
  | {
      type: 'init';
      rawSab: SharedArrayBuffer;
      phySab: SharedArrayBuffer;
      aoSab: SharedArrayBuffer;
      paramSab: SharedArrayBuffer;
      intSab: SharedArrayBuffer;
      /** Int32Array(1): the run the main thread currently wants executing (0 = none). See ACTIVE_RUN_NONE. */
      runSab: SharedArrayBuffer;
    }
  /** `runId` is echoed on this run's done / interrupted / error. */
  | { type: 'run'; code: string; runId: number }
  /**
   * Stop request. The main thread also writes 2 into the interrupt buffer
   * before sending this: a runtime busy in a tight loop never reaches its
   * message queue, so the shared byte is the only thing that can reach it.
   */
  | { type: 'interrupt' };

export type ScriptWorkerResponse =
  /** One-line runtime state for the status bar ("Initializing...", "Ready"). */
  | { type: 'status'; message: string }
  | { type: 'output'; stream: 'stdout' | 'stderr'; text: string }
  // Terminal replies name the run they end. The main thread ignores one whose
  // run is no longer the current one: after Run -> Stop -> Run, the first run's
  // late 'interrupted' must not be taken as the end of the second.
  | { type: 'done'; runId: number; message?: string }
  | { type: 'interrupted'; runId: number; message?: string }
  /**
   * `message` is the one-line summary; `traceback` the full detail, if any.
   * `runId` is absent only for a failure outside any run (worker init).
   */
  | { type: 'error'; runId?: number; message: string; traceback?: string }
  // Side effects name their run too, and pass through acceptsSideEffect().
  /** Volts. Routed through the main thread's AO write path, never direct. */
  | ({ type: 'set_ao'; ch: number; data: number } & SideEffectOrigin)
  | ({ type: 'set_ai_tare'; ch: number } & SideEffectOrigin)
  /** Free-text label for a Param channel, persisted like a UI edit. Empty text clears it. */
  | ({ type: 'set_param_label'; ch: number; text: string } & SideEffectOrigin);

/** Where a side effect came from. Stamped by the worker at the moment of the call. */
export type SideEffectOrigin = {
  runId: number;
  /**
   * The script made this call AFTER Stop had reached it, i.e. from a `finally`
   * or an `except` on its way out: `finally: SetAo(0, 0)` is how a script
   * leaves the rig safe, so it has to survive the Stop that caused it.
   */
  cleanup: boolean;
};

/**
 * Interrupt buffer states. One byte, shared, polled by the runtime.
 *
 * `PENDING` exists for the window before a run starts: a Stop pressed while a
 * runtime is still booting has nothing to interrupt yet, so it is left armed
 * for the run branch to honour instead of being dropped.
 */
export const INTERRUPT_NONE = 0;
export const INTERRUPT_PENDING = 2;

/**
 * Value of the shared active-run cell (init's `runSab`) when no run is wanted.
 *
 * The main thread writes the new run's id on Run and this on Stop, with
 * Atomics, before posting the message. A run queued behind Pyodide's boot
 * claims the runner only if the cell still holds its own id when boot ends —
 * shared memory, so the answer does not depend on whether the 'interrupt'
 * message has been dispatched yet (it can still be queued behind the boot).
 */
export const ACTIVE_RUN_NONE = 0;

/**
 * Worker side: how to stamp a side effect `runId` is making right now, or null
 * to drop it here.
 *
 * Between the Stop press and the exception reaching the script, whatever the
 * script does is still the loop it was asked to leave, not cleanup.
 * `stopLanded` is set by the runtime at the moment the exception is raised.
 * The interrupt byte cannot stand in for it: Pyodide clears the byte first and
 * raises a few bytecodes later, which is room for one more SetAo().
 */
export const sideEffectOrigin = (
  runId: number,
  activeRunId: number,
  stopLanded: boolean,
): SideEffectOrigin | null => {
  if (runId === ACTIVE_RUN_NONE) return null;
  if (activeRunId === runId) return { runId, cleanup: false };
  return stopLanded ? { runId, cleanup: true } : null;
};

/**
 * Main side: whether a side effect arriving now may still be applied.
 *
 * The worker's own check cannot be enough: a script that calls SetAo() in a
 * burst leaves a queue of messages that were legitimate when posted, and Stop
 * is handled ahead of them. Applied afterwards they would overwrite the output
 * at (or set by hand since) the Stop, or leak into the next run.
 */
export const acceptsSideEffect = (
  origin: SideEffectOrigin,
  current: { runId: number; outcome: string },
): boolean => {
  if (origin.runId !== current.runId) return false;
  return current.outcome === 'running' || (current.outcome === 'stopped' && origin.cleanup);
};
