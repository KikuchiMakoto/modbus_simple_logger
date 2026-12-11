import { describe, expect, test } from 'bun:test';
import { compareVersions, describeVersionChange } from '../src/utils/versionNotice';

describe('compareVersions', () => {
  test('numeric, not lexicographic', () => {
    expect(compareVersions('7.10.0', '7.9.0')).toBe(1);
    expect(compareVersions('7.3.7', '7.3.10')).toBe(-1);
  });

  test('two- and three-part versions mix (7.0 → 7.1.0 numbering)', () => {
    expect(compareVersions('7.0', '7.1.0')).toBe(-1);
    expect(compareVersions('7.3', '7.3.0')).toBe(0);
    expect(compareVersions('8.0.0', '7.19')).toBe(1);
  });

  test('non-numeric versions are not ordered', () => {
    expect(compareVersions('7.3.7-dev', '7.3.7')).toBeNull();
    expect(compareVersions('', '7.3.7')).toBeNull();
  });
});

describe('describeVersionChange', () => {
  test('first run ever and same version say nothing', () => {
    expect(describeVersionChange(null, '7.3.7')).toBeNull();
    expect(describeVersionChange('7.3.7', '7.3.7')).toBeNull();
    expect(describeVersionChange('7.3', '7.3.0')).toBeNull();
  });

  test('newer version: INFO "Updated"', () => {
    expect(describeVersionChange('7.3.7', '7.4.0')).toEqual({ level: 'INFO', text: 'Updated v7.3.7 → v7.4.0' });
  });

  test('older version (e.g. an old exe started again): WARN "Downgraded", never "Updated"', () => {
    const notice = describeVersionChange('7.4.0', '7.3.7');
    expect(notice?.level).toBe('WARN');
    expect(notice?.text.startsWith('Downgraded v7.4.0 → v7.3.7')).toBe(true);
  });

  test('alternating two builds labels each switch correctly', () => {
    expect(describeVersionChange('7.3.7', '7.4.0')?.text).toMatch(/^Updated/);
    expect(describeVersionChange('7.4.0', '7.3.7')?.text).toMatch(/^Downgraded/);
  });

  test('unorderable versions still report the change neutrally', () => {
    expect(describeVersionChange('dev', '7.3.7')).toEqual({ level: 'INFO', text: 'Version changed vdev → v7.3.7' });
  });
});
