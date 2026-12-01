export const AI_CHANNELS = 16;
export const AO_CHANNELS = 8;
export const PARAM_CHANNELS = 16;

export const AI_START_REGISTER = 0;
// Float32 (f32t) copy of the AI block, ABCD order, 2 registers per channel.
// Only some firmware has it; see PRECISION_PROBE_* below.
export const AI_FLOAT_START_REGISTER = 5000;
export const AO_START_REGISTER = 0;

// Connect-time probe for the f32t map at AI_FLOAT_START_REGISTER. Run once per
// connect, after the AO sync has proved the link works, and never during
// polling (the register map must not change underneath a recording).
//
// Biased towards i16t on purpose: wrongly picking i16t reads the same map this
// app always read; wrongly picking f32t would decode something else as floats.
// So: a Modbus exception reply is a definitive "no map"; a timeout is retried
// PRECISION_PROBE_ATTEMPTS times before being believed; and the values must all
// be finite (an unimplemented block padded with 0xFFFF decodes to NaN).
export const PRECISION_PROBE_TIMEOUT_MS = 100;
export const PRECISION_PROBE_ATTEMPTS = 3;
export const PRECISION_PROBE_CHANNELS = 2;

// Target points for Chart M4 (modbus_simple_plotter/decimation.ts). Output — time series and
// XY alike, gap markers included — is capped at 1.5x this. Fewer points come
// out when extrema coincide.
//
// With WebGL2 instanced rendering, up to 8,192 points per chart (4x = 32k total)
// stays well below 1 ms on integrated GPUs (e.g. N100/N95), so inputs <= 8,192
// pass straight through without decimation. Canvas2D software fallback uses
// a tighter 1,024-point budget to keep CPU usage minimal.
export const CHART_RENDER_TARGET_POINTS_GPU = 8192;
export const CHART_RENDER_TARGET_POINTS_CPU = 1024;
// Maximum capacity of the in-memory capture buffer during data saving.
// Once reached, Origami folding retains [0, 2, 4, ...] (so the buffer drops to
// half) and the intake stride doubles. The full-rate data continues to go to TSV.
export const SAVE_BUFFER_MAX_POINTS = 65536;
// How often a polled sample is fed to the chart buffer. Applied as a poll-count stride, so
// it is exact on the poll grid: every poll at 100 ms polling, every 2nd at
// 50 ms, every 5th at 20 ms.
//
// 10 Hz is already twice the chart's own redraw rate, so the points past it
// were never separately visible — they only ever added buffer churn and, at the
// fast poll rates, decimation work between two Modbus transfers. Keeping the
// chart's input rate fixed also means the poll rate can be raised for a control
// loop without the display cost following it up.
//
// The TSV is NOT on this budget: what the file records is the "Save every"
// setting, which can be faster than this.
export const CHART_INPUT_INTERVAL_MS = 100;
// Preview length while NOT saving, as a point count rather than a duration.
// Chart input is a fixed CHART_INPUT_INTERVAL_MS, so the two are the same thing
// — 600 x 100 ms is a 60 s window — and counting points means the trim is a
// single splice with no clock read and no scan for the cutoff.
//
// It also behaves better when the feed stalls: a time window empties itself
// while the device is silent, leaving a blank chart with no clue what the last
// reading was, where a point budget holds the last 60 s of real data until new
// data pushes it out.
export const NON_SAVING_CHART_PREVIEW_POINTS = 600;
// Minimum interval between chart redraws (setDisplayRevision bumps), saving or
// not. Chart data flushes up to 10x/s and redrawing four charts every
// flush is wasteful, so this keeps the steady GPU/React cost off the acquisition
// loop — the competition that matters. Recording is unaffected either way.
//
// One constant, not one per mode: the saving case used to be slower (500 vs
// 200 ms) on the argument that a whole-capture view moves less per sample, but
// the same is true of a 600-point preview, and two numbers only ever meant two
// things to reason about. Unified at 500 at the time — the slower of the two —
// and now back at 200: 2 fps made a live trace visibly step rather than move,
// which is the one thing a preview is for, and 5 fps is still half the 10 Hz
// chart input rate so no flush goes unseen.
//
// The cost is real and unmeasured on-device: 2.5x the redraws, each over up to
// the current M4 target x 4 charts. Which is why this is now the
// CAPABLE-device figure only — see CHART_REDRAW_INTERVAL_CONSTRAINED_MS.
//
// This is a FLOOR, not a period. A redraw is only armed by a flush that
// actually added a point to the chart buffer (see flushPendingDataPoints), so
// late in a save — where the decimation stride means a new point every few
// seconds — the redraw rate follows the points rather than this constant.
export const CHART_REDRAW_INTERVAL_MS = 200;
// Redraw floor on a device that cannot afford the fast one. 5 fps of four
// charts is cheap on a GPU and expensive without one, and this app's
// standing rule is that display cost must never be paid out of the acquisition
// loop's budget — so the display is what gives way, back to the 2 fps that was
// the flat rate before.
export const CHART_REDRAW_INTERVAL_CONSTRAINED_MS = 500;
// What counts as "cannot afford it", checked at runtime (see App.tsx):
//
//   - ModbusSimplePlotter falling back to CPU/Canvas2D (utils/renderBackend). The decisive
//     signal: every redraw is then main-thread pixel work, competing directly
//     with the serial I/O continuations rather than running on the GPU.
//   - this many logical cores or fewer. Cores are what the WORKERS need — the
//     TSV writer and whichever script runtime is live are on their own threads,
//     so they are not fighting the main thread for time, they are fighting the
//     renderer for cores.
export const CHART_REDRAW_CONSTRAINED_MAX_CORES = 4;
// A redraw that comes due mid-transfer waits for the gap between polls instead
// of landing on top of it, re-checking this often. Short relative to a poll
// period so the wait costs a fraction of the interval, not a whole one.
export const CHART_REDRAW_DEFER_RETRY_MS = 20;
// Ceiling on that waiting. Without it, a fast poll rate over a slow link — where
// a transfer is in flight most of the time — would defer the chart indefinitely,
// and a frozen chart is a worse failure than a jittery one. At the ceiling the
// redraw goes through regardless.
export const CHART_REDRAW_DEFER_MAX_MS = 1_000;
// How often per-sample readouts (measured rate, saved-point count) are pushed
// into React state. They are numbers a human reads, so 4/s is already more than
// anyone can follow — while a state update per sample put a full re-render of
// the channel cards between two Modbus transfers, turning display cost into
// polling jitter. The underlying values are exact and kept in refs; only the
// publishing is on a budget.
export const READOUT_PUBLISH_INTERVAL_MS = 250;
// (CHANNEL_CARD_MIN_INTERVAL_MS was removed: with polling fixed at 100 ms it
// never throttled anything. Card renders are instead bounded by memo'd cards and
// by skipping the state update when no channel changed — see pollOnce.)
// NOTE: CHART_PURGE_INTERVAL_MS (periodic 15-minute purge + remount) was removed
// in v3.1. It was counterproductive: `Plotly.purge()` does not destroy the
// scattergl WebGL context (plotly.js issues #2852 / #6365, the latter still open),
// so every timed remount allocated a fresh context while leaking the old one —
// 4 charts x 4/hour walks straight into the browser's ~8-16 context limit, at
// which point the oldest charts silently stop rendering. Contexts are now
// released explicitly via WEBGL_lose_context when a chart is replaced or
// unmounted (see releaseWebglContext in ChartPanel.tsx), which fixes the
// accumulation the periodic purge was trying to bound. The save-path
// re-decimation still forces one remount, which is a genuine visual
// discontinuity rather than a timer.

export const RETRY_DELAY_MS = 10;
export const INPUT_READ_RETRY_WINDOW_MS = 60_000;
// Floor on the AI-read failure budget, and the share of the polls in one window
// that may fail before reads are suspended. Whichever is larger wins.
//
// A flat count stopped working once the poll rate was decoupled from the save
// rate. It was written when a slow setting meant a slow loop, so ten failures
// took minutes to accumulate; at a fixed 10-40 Hz it is one second of a dead
// device, after which every read is skipped until the failures age out of the
// window — up to a minute of blackout, and at a 200 ms save rate that is 300
// missing rows. The point of the limiter is to stop hammering a device that is
// not answering, and "not answering" is a proportion of attempts, not a count.
//
// At 10% and a 100 ms poll rate this is 60 failures — six seconds of a fully
// dead link before it backs off, while a link dropping a few percent of frames
// never trips at all. That is the intended split.
export const INPUT_READ_MAX_FAILURES_PER_WINDOW = 10;
export const INPUT_READ_MAX_FAILURE_RATIO = 0.1;
export const OUTPUT_HOLDING_RETRY_WINDOW_MS = 60_000;
export const OUTPUT_HOLDING_MAX_FAILURES_PER_WINDOW = 10;

export const BATCH_FLUSH_THRESHOLD = 5;
export const BATCH_FLUSH_INTERVAL_MS = 100;
export const PROMISE_CHAIN_RESET_INTERVAL = 100;
export const TSV_FLUSH_INTERVAL_MS = 60_000;
// Row-count flush cap for TSV saving. The writer flushes on whichever comes
// first: this many buffered rows, or TSV_FLUSH_INTERVAL_MS. This bounds the
// per-flush join()+write() cost so a single large periodic flush (which grows
// with the sampling rate) becomes many small sub-frame flushes, avoiding the
// periodic main-thread hitch at high sampling rates (e.g. 50/100 Hz). The
// interval remains the low-sampling-rate durability fallback.
export const TSV_FLUSH_MAX_ROWS = 500;
// Hard ceiling on rows held in the writer's buffer. Rows are only dropped from
// the buffer once their write has actually resolved, so a stream that keeps
// rejecting would otherwise grow it without limit until the worker died — taking
// the whole run's unwritten tail with it. At the cap the oldest rows are dropped
// and reported as data loss, which is the honest outcome: something is gone, and
// the user is told which end of the file it was.
export const TSV_MAX_BUFFERED_ROWS = 20_000;
// Cadence of the OPFS crash-recovery mirror, which the writer worker drives on
// its own timer rather than piggy-backing on the picked file's flush.
//
// Sharing that flush was the original design and it made the mirror useless for
// the case it exists for: nothing reached OPFS until the first stream flush, so
// a crash inside the first TSV_FLUSH_INTERVAL_MS left a 0-byte mirror and
// startup had nothing to offer back. The mirror's whole justification is that
// it can be written durably and cheaply as data arrives (a synchronous OPFS
// append with no swap file), so it runs at the rate the user would actually
// accept losing, while the stream keeps its performance-tuned interval.
export const TSV_MIRROR_FLUSH_INTERVAL_MS = 1_000;
// Row-count cap for the same, so a high sampling rate does not leave a second's
// worth of rows sitting in memory between ticks.
export const TSV_MIRROR_FLUSH_MAX_ROWS = 100;
