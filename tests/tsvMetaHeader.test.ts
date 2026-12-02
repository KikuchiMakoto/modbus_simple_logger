import { describe, expect, test } from 'bun:test';
import { AI_CHANNELS, AO_CHANNELS, PARAM_CHANNELS } from '../src/constants';
import { createTsvHeader, createTsvMetaHeader, TSV_META_ROWS, type TsvMetaHeader } from '../src/utils/tsvFormat';

const base = (): TsvMetaHeader => ({
  appVersion: 'v7.3.7',
  info: [
    ['Platform', ['Windows 11', '19.0.0', 'x86_64']],
    ['Browser', ['Google Chrome', '143.0.0.0']],
    ['UserAgent', ['Mozilla/5.0 (Windows NT 10.0; Win64; x64)']],
    ['Transport', ['WebSerial']],
    ['TypeScript', ['7.0.2']],
    ['React', ['19.3.1']],
    ['Vite', ['8.4.0']],
    ['Bun', ['1.4.5']],
    ['Pyodide', ['314.0.8']],
  ],
  aiCalibration: Array.from({ length: AI_CHANNELS }, (_, i) => ({ a: i === 15 ? 7.791e-8 : 0, b: 1, c: 0.1 * i })),
  aiLabels: Array.from({ length: AI_CHANNELS }, (_, i) => (i === 0 ? 'Load\t(N)' : i === 1 ? 'LVDT' : '')),
  aoLabels: Array.from({ length: AO_CHANNELS }, (_, i) => (i === 2 ? 'Motor Speed' : '')),
  paramLabels: Array.from({ length: PARAM_CHANNELS }, (_, i) => (i === 0 ? 'q(kPa)' : '')),
});

const cellsOf = (lines: string[], key: string) => lines.find((l) => l.startsWith(`# ${key}\t`))!.split('\t');

describe('createTsvMetaHeader', () => {
  const lines = createTsvMetaHeader(base()).split('\n').slice(0, -1);

  test('16 lines including the markers, in the agreed order', () => {
    expect(lines.length).toBe(TSV_META_ROWS);
    expect(lines.map((l) => l.split('\t')[0])).toEqual([
      '# START_HEADER', '# ModbusSimpleLogger',
      '# Platform', '# Browser', '# UserAgent', '# Transport',
      '# TypeScript', '# React', '# Vite', '# Bun', '# Pyodide',
      '# AI.Cal.a', '# AI.Cal.b', '# AI.Cal.c', '# label',
      '# END_HEADER',
    ]);
  });

  test('a 17th line is rejected rather than silently growing the block', () => {
    expect(() => createTsvMetaHeader({ ...base(), info: [...base().info, ['Extra', ['x']]] })).toThrow();
  });

  test('lines carry only their own cells (no padding)', () => {
    expect(cellsOf(lines, 'Platform')).toEqual(['# Platform', 'Windows 11', '19.0.0', 'x86_64']);
    expect(cellsOf(lines, 'AI.Cal.b').length).toBe(1 + AI_CHANNELS);
  });

  test('the label line lines up 1:1 with the data columns', () => {
    const columns = createTsvHeader(AI_CHANNELS, AO_CHANNELS, PARAM_CHANNELS).trim().split('\t');
    const label = cellsOf(lines, 'label');
    expect(label.length).toBe(columns.length);
    const at = (column: string) => label[columns.indexOf(column)];
    // raw / phy / vlt of a channel share its one label.
    expect(at('ai_raw_00')).toBe('00:Load (N)');
    expect(at('ai_phy_00')).toBe('00:Load (N)');
    expect(at('ai_vlt_00')).toBe('00:Load (N)');
    expect(at('ai_phy_01')).toBe('01:LVDT');
    expect(at('ai_raw_15')).toBe('15:none');
    expect(at('ao_raw_02')).toBe('02:Motor Speed');
    expect(at('ao_raw_07')).toBe('07:none');
    expect(at('par_00')).toBe('00:q(kPa)');
    expect(at('par_15')).toBe('15:none');
  });

  test('coefficients are written unrounded', () => {
    expect(cellsOf(lines, 'AI.Cal.a')[16]).toBe('7.791e-8');
    expect(Number(cellsOf(lines, 'AI.Cal.c')[4])).toBe(0.1 * 3);
  });
});
