// "What changed since last time": updates apply without a dialog (the header's
// Update badge, or simply the next launch — see utils/swUpdate.ts), so the
// first run of a different version says so once in the System Log. Covers exe
// swaps too, which is also why it must tell an update from a downgrade:
// alternating between an old and a new exe used to log "Updated" both ways.
import { readJsonStorage, writeJsonStorage } from './cookies';
import { logSystem, SOURCE, type SystemLogLevel } from './systemLog';

const LAST_RUN_VERSION_KEY = 'last_run_version_v1';

/**
 * Compare dotted numeric versions (`7.3`, `7.3.7` — two and three parts mix,
 * see AGENTS.md on Linux-style numbering; a missing part counts as 0).
 * Returns null when either is not purely numeric.
 */
export function compareVersions(a: string, b: string): number | null {
  const parse = (v: string) => (/^\d+(\.\d+)*$/.test(v) ? v.split('.').map(Number) : null);
  const pa = parse(a);
  const pb = parse(b);
  if (!pa || !pb) return null;
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return Math.sign(d);
  }
  return 0;
}

export type VersionNotice = { level: SystemLogLevel; text: string };

/**
 * The log line for a launch of `current` after `previous` last ran, or null
 * when there is nothing to say (first run ever, or the same version).
 */
export function describeVersionChange(previous: string | null, current: string): VersionNotice | null {
  if (previous === null || previous === current) return null;
  const order = compareVersions(previous, current);
  if (order === null) return { level: 'INFO', text: `Version changed v${previous} → v${current}` };
  if (order < 0) return { level: 'INFO', text: `Updated v${previous} → v${current}` };
  if (order > 0) {
    return { level: 'WARN', text: `Downgraded v${previous} → v${current} — an older build than the last run is running` };
  }
  // Numerically equal but spelled differently (7.3 vs 7.3.0): not a change.
  return null;
}

/** Log the version change (if any) once, and remember this version. Call before the first render. */
export function noteVersionChange(current: string | undefined): void {
  if (!current) return;
  const stored = readJsonStorage<string>(LAST_RUN_VERSION_KEY);
  const previous = typeof stored === 'string' ? stored : null;
  if (previous === current) return;
  const notice = describeVersionChange(previous, current);
  if (notice) logSystem(notice.level, SOURCE.app, notice.text);
  writeJsonStorage(LAST_RUN_VERSION_KEY, current);
}
