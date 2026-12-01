import { useCallback, useEffect, useMemo, useState } from 'react';
import { readJsonCookie, writeJsonCookie, type JsonValue } from '../utils/cookies';

export type ChartAxes = { x: string; y: string };

/** Per-slot state: the axis pair plus whether the card is minimised. */
export type ChartSlotState = ChartAxes & { collapsed: boolean };

/**
 * Only the second row (charts 5-8) can be minimised. The first row is the
 * always-on view, so it has no collapse button and is never restored collapsed.
 */
export const isChartCollapsible = (index: number) => index >= 4;

const CHART_AXES_COOKIE_KEY = 'chart_axes_v1';

/**
 * Defaults per chart slot, in display order (4 across × 2 rows on wide
 * screens). The second row starts hidden ('----') and minimised: a hidden
 * chart holds no WebGL context and draws nothing, so users who never touch it
 * pay nothing for it, and minimised it costs no page height either. Once the
 * user opens or closes a card, that choice is stored and restored like the axes.
 */
export const DEFAULT_CHART_AXES: readonly ChartSlotState[] = [
  { x: 'time', y: 'raw_00', collapsed: false },
  { x: 'time', y: 'raw_01', collapsed: false },
  { x: 'time', y: 'raw_02', collapsed: false },
  { x: 'time', y: 'raw_03', collapsed: false },
  { x: 'time', y: '----', collapsed: true },
  { x: 'time', y: '----', collapsed: true },
  { x: 'time', y: '----', collapsed: true },
  { x: 'time', y: '----', collapsed: true },
];

export const CHART_COUNT = DEFAULT_CHART_AXES.length;

/** Storage key for slot i. The stored shape is `{ chart1: {x, y, collapsed}, … }`. */
export const chartStorageKey = (index: number) => `chart${index + 1}`;

/**
 * @param xAxisKeys - Keys valid on X (includes 'time', never '----').
 * @param yAxisKeys - Keys valid on Y (includes '----' = hidden, never 'time').
 *   Separate sets because a stored X of '----' would otherwise be accepted and
 *   rendered as a timestamp axis the picker cannot show.
 */
export function useChartAxes(xAxisKeys: ReadonlySet<string>, yAxisKeys: ReadonlySet<string>) {
  // Read once: the stored value only seeds the state below.
  const [slots, setSlots] = useState<ChartSlotState[]>(() => loadChartSlots(xAxisKeys, yAxisKeys));

  useEffect(() => {
    const stored: Record<string, ChartSlotState> = {};
    slots.forEach((s, i) => { stored[chartStorageKey(i)] = s; });
    writeJsonCookie(CHART_AXES_COOKIE_KEY, stored);
  }, [slots]);

  const update = useCallback((index: number, patch: (prev: ChartSlotState) => ChartSlotState) => {
    setSlots((prev) => {
      const cur = prev[index];
      const nextSlot = patch(cur);
      if (nextSlot === cur) return prev;
      const next = prev.slice();
      next[index] = nextSlot;
      return next;
    });
  }, []);

  // One stable set per slot: ChartPanel is memo'd, and a fresh closure per
  // App render would re-render all eight charts on every readout publish.
  const setters = useMemo(
    () => DEFAULT_CHART_AXES.map((_, i) => ({
      setX: (value: string) => update(i, (s) => (s.x === value ? s : { ...s, x: value })),
      setY: (value: string) => update(i, (s) => (s.y === value ? s : { ...s, y: value })),
      toggleCollapsed: () => update(i, (s) => (isChartCollapsible(i) ? { ...s, collapsed: !s.collapsed } : s)),
    })),
    [update],
  );

  return { slots, setters };
}

function loadChartSlots(xAxisKeys: ReadonlySet<string>, yAxisKeys: ReadonlySet<string>): ChartSlotState[] {
  const raw = readJsonCookie<JsonValue>(CHART_AXES_COOKIE_KEY);
  // Shape-checked per field below; this cast only lets us index.
  const saved = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as
    Record<string, { x?: unknown; y?: unknown; collapsed?: unknown } | undefined>;
  const sanitize = (value: unknown, fallback: string, keys: ReadonlySet<string>) =>
    typeof value === 'string' && keys.has(value) ? value : fallback;
  // Slots missing from storage (e.g. charts 5-8 for anyone upgrading from the
  // 4-chart layout) fall back to their defaults — no migration needed.
  return DEFAULT_CHART_AXES.map((def, i) => {
    const s = saved[chartStorageKey(i)];
    return {
      x: sanitize(s?.x, def.x, xAxisKeys),
      y: sanitize(s?.y, def.y, yAxisKeys),
      collapsed: isChartCollapsible(i) && typeof s?.collapsed === 'boolean' ? s.collapsed : def.collapsed,
    };
  });
}
