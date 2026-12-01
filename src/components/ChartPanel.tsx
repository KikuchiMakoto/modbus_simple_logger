import { memo, useEffect, useMemo, useRef } from 'react';
import { Card } from '@/components/ui/card';
import { CollapseButton } from './CollapseButton';
import { NativeSelect } from '@/components/ui/native-select';
import {
  type AxisDescriptor,
  ModbusSimplePlotter,
  type PlotRenderInput,
} from '../modbus_simple_plotter';
import type { DataPoint } from '../types';
import { useUiScalePercent } from '../utils/uiScale';

interface AxisOption {
  key: string;
  label: string;
}

interface ChartPanelProps {
  /** 0-based slot number; only used for the collapse button's label. */
  index: number;
  color: string;
  /** Whether this slot shows a collapse button at all (second row only). */
  collapsible: boolean;
  /** Minimised to the header row (axis pickers stay usable). */
  collapsed: boolean;
  onToggleCollapsed: () => void;
  dataPoints: DataPoint[];
  displayRevision: number;
  /** Used as the PlotCanvas React key: bumping it unmounts the old canvas
   * (disposing its WebGL2 context and vertex buffers) and mounts a fresh
   * one for each session. */
  purgeEpoch: number;
  axisOptions: AxisOption[];
  yAxisOptions: AxisOption[];
  /** The user's free-text label for the X / Y channel ('' = none). Resolved
   * strings rather than the whole label map, so typing a label on one channel
   * re-renders only the charts that plot it. Ignored for 'time'. */
  xLabel: string;
  yLabel: string;
  xAxis: string;
  yAxis: string;
  isDarkMode: boolean;
  onXAxisChange: (value: string) => void;
  onYAxisChange: (value: string) => void;
}

// Plot area height. The empty state matches it exactly, so the card does not
// change size the moment the first sample arrives.
//
// Exported because the launcher puts the System Log in one of the four grid
// slots: that card is not a plot, but it sits in the same row and has to be
// exactly as tall, or the grid steps.
export const PLOT_HEIGHT = '240px';

const AXIS_DESC_CACHE = new Map<string, AxisDescriptor>();

function parseAxisKey(key: string): AxisDescriptor {
  const cached = AXIS_DESC_CACHE.get(key);
  if (cached) return cached;
  let desc: AxisDescriptor;
  if (key === 'time') {
    desc = Object.freeze({ kind: 'time', index: 0 });
  } else if (key.startsWith('raw_')) {
    desc = Object.freeze({ kind: 'raw', index: Number(key.slice(4)) });
  } else if (key.startsWith('phy_')) {
    desc = Object.freeze({ kind: 'physical', index: Number(key.slice(4)) });
  } else if (key.startsWith('par_')) {
    desc = Object.freeze({ kind: 'param', index: Number(key.slice(4)) });
  } else {
    desc = Object.freeze({ kind: 'time', index: 0 });
  }
  AXIS_DESC_CACHE.set(key, desc);
  return desc;
}

interface PlotCanvasProps {
  renderInput: PlotRenderInput;
}

function PlotCanvas({ renderInput }: PlotCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const plotterRef = useRef<ModbusSimplePlotter | null>(null);
  const latestInputRef = useRef<PlotRenderInput>(renderInput);
  latestInputRef.current = renderInput;

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const plotter = new ModbusSimplePlotter(el);
    plotterRef.current = plotter;

    const observer = new ResizeObserver(() => {
      plotter.render(latestInputRef.current);
    });
    observer.observe(el);

    return () => {
      observer.disconnect();
      plotter.dispose();
      if (plotterRef.current === plotter) plotterRef.current = null;
    };
  }, []);

  useEffect(() => {
    plotterRef.current?.render(renderInput);
  }, [renderInput]);

  return (
    <div
      ref={containerRef}
      translate="no"
      className="relative w-full overflow-hidden"
      style={{ height: PLOT_HEIGHT }}
    />
  );
}

function ChartPanelComponent({
  index,
  color,
  collapsible,
  collapsed,
  onToggleCollapsed,
  dataPoints,
  displayRevision,
  purgeEpoch,
  axisOptions,
  yAxisOptions,
  xLabel,
  yLabel,
  xAxis,
  yAxis,
  isDarkMode,
  onXAxisChange,
  onYAxisChange,
}: ChartPanelProps) {
  const xDesc = useMemo(() => parseAxisKey(xAxis), [xAxis]);
  const yDesc = useMemo(() => parseAxisKey(yAxis), [yAxis]);
  const isPlotDisabled = yAxis === '----';

  const uiScalePercent = useUiScalePercent();

  const isEmpty = dataPoints.length === 0;
  const xTitle = xAxis === 'time' ? 'Timestamp' : xLabel;
  const yTitle = yLabel;

  const renderInput = useMemo<PlotRenderInput>(
    () => ({
      dataPoints,
      displayRevision,
      xDesc,
      yDesc,
      xTitle,
      yTitle,
      color,
      isDarkMode,
      uiScale: uiScalePercent / 100,
    }),
    [dataPoints, displayRevision, xDesc, yDesc, xTitle, yTitle, color, isDarkMode, uiScalePercent],
  );

  return (
    <Card className="space-y-0.5 p-1">
      <div className="flex items-center gap-1.5">
        <label className="text-[0.7rem] leading-none text-slate-400">X:</label>
        <NativeSelect
          value={xAxis}
          onChange={(e) => onXAxisChange(e.target.value)}
          className="px-1.5 py-0 leading-tight"
          aria-label="X axis"
        >
          {axisOptions.map((opt) => (
            <option key={opt.key} value={opt.key}>
              {opt.label}
            </option>
          ))}
        </NativeSelect>
        <label className="text-[0.7rem] leading-none text-slate-400">Y:</label>
        <NativeSelect
          value={yAxis}
          onChange={(e) => onYAxisChange(e.target.value)}
          className="px-1.5 py-0 leading-tight"
          aria-label="Y axis"
        >
          {yAxisOptions.map((opt) => (
            <option key={opt.key} value={opt.key}>
              {opt.label}
            </option>
          ))}
        </NativeSelect>
        {/* The render backend (GPU/CPU) used to be a badge here; it tells the
            user nothing they can act on, and Application Info still shows it. */}
        {collapsible && (
          <div className="ml-auto shrink-0">
            <CollapseButton collapsed={collapsed} onToggle={onToggleCollapsed} label={`Chart ${index + 1}`} />
          </div>
        )}
      </div>
      {/* Collapsed unmounts PlotCanvas, which disposes its WebGL context. The
          buffer keeps filling, so expanding shows current data at once. */}
      {collapsed ? null : isPlotDisabled ? (
        <div aria-hidden="true" style={{ height: PLOT_HEIGHT }} />
      ) : isEmpty ? (
        <div className="flex items-center justify-center text-sm text-slate-400" style={{ height: PLOT_HEIGHT }}>
          No data — connect device and start polling
        </div>
      ) : (
        <PlotCanvas key={purgeEpoch} renderInput={renderInput} />
      )}
    </Card>
  );
}

export const ChartPanel = memo(ChartPanelComponent);
