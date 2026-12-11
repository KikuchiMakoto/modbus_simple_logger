import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  fontCacheVersion,
  injectPrecache,
  pyodideCacheVersion,
  shellCacheVersion,
  splitPrecacheFiles,
} from '../scripts/precacheManifest';

const DIST = [
  'assets/index-AbC123.js',
  'assets/vendor-XyZ789.js',
  'assets/index-AbC123.js.map',
  'assets/iosevka-latin-400-normal-7stTb90X.woff2',
  'assets/iosevka-latin-700-normal-CRYvTbw8.woff2',
  'index.html',
  'manifest.json',
  'icon.svg',
  'icon.png',
  'pyodide/pyodide.mjs',
  'pyodide/pyodide.asm.wasm',
  'pyodide/python_stdlib.zip',
  'sw.js',
];

describe('splitPrecacheFiles', () => {
  test('every precached file lands in exactly one cache; sw.js and maps in none', () => {
    const { shell, pyodide, fonts } = splitPrecacheFiles(DIST);
    const all = [...shell, ...pyodide, ...fonts];
    expect(new Set(all).size).toBe(all.length);
    expect(all).not.toContain('sw.js');
    expect(all.some((f) => f.endsWith('.map'))).toBe(false);
    expect(all.length).toBe(DIST.length - 2);
  });

  test('pyodide/ goes to the pyodide cache, woff2 to fonts, the rest to the shell', () => {
    const { shell, pyodide, fonts } = splitPrecacheFiles(DIST);
    expect(pyodide).toEqual(['pyodide/pyodide.asm.wasm', 'pyodide/pyodide.mjs', 'pyodide/python_stdlib.zip']);
    expect(fonts).toEqual([
      'assets/iosevka-latin-400-normal-7stTb90X.woff2',
      'assets/iosevka-latin-700-normal-CRYvTbw8.woff2',
    ]);
    expect(shell).toContain('index.html');
    expect(shell).toContain('manifest.json');
    expect(shell).toContain('assets/index-AbC123.js');
  });

  test('output does not depend on directory walk order', () => {
    expect(splitPrecacheFiles([...DIST].reverse())).toEqual(splitPrecacheFiles(DIST));
  });
});

describe('cache versions', () => {
  const contents: Record<string, string> = { 'index.html': '<html>', 'manifest.json': '{"name":"a"}' };
  const read = (f: string) => contents[f] ?? '';

  test('shell version changes when only an unhashed file changes', () => {
    const shell = ['index.html', 'manifest.json'];
    const before = shellCacheVersion(shell, read);
    contents['manifest.json'] = '{"name":"b"}';
    expect(shellCacheVersion(shell, read)).not.toBe(before);
  });

  test('shell version is stable for identical input', () => {
    const shell = ['index.html'];
    expect(shellCacheVersion(shell, read)).toBe(shellCacheVersion(shell, read));
  });

  test('moving bytes between file names changes the shell version', () => {
    const a = shellCacheVersion(['x', 'y'], (f) => (f === 'x' ? 'ab' : ''));
    const b = shellCacheVersion(['x', 'y'], (f) => (f === 'x' ? 'a' : 'b'));
    expect(a).not.toBe(b);
  });

  test('font version follows the (content-hashed) names', () => {
    expect(fontCacheVersion(['a-1.woff2'])).not.toBe(fontCacheVersion(['a-2.woff2']));
  });

  test('pyodide version is kept, minus characters unsafe in a cache name literal', () => {
    expect(pyodideCacheVersion('314.0.8')).toBe('314.0.8');
    expect(pyodideCacheVersion("1.0.0-rc'1 x")).toBe('1.0.0-rc_1_x');
  });
});

describe('injectPrecache', () => {
  const swSource = readFileSync(resolve(import.meta.dir, '../public/sw.js'), 'utf-8');
  const groups = splitPrecacheFiles(DIST);
  const values = { groups, shellVersion: 'abcd1234', pyodideVersion: '314.0.8', fontVersion: 'ef567890', appVersion: '7.3.7' };

  test('fills every placeholder of the real public/sw.js', () => {
    const out = injectPrecache(swSource, values);
    expect(out).toContain("const CACHE_VERSION = 'abcd1234';");
    expect(out).toContain("const PYODIDE_CACHE_VERSION = '314.0.8';");
    expect(out).toContain("const FONT_CACHE_VERSION = 'ef567890';");
    expect(out).toContain("const APP_VERSION = '7.3.7';");
    expect(out).toContain(`const PRECACHE_MANIFEST = ${JSON.stringify(groups.shell)};`);
    expect(out).toContain(`const PYODIDE_MANIFEST = ${JSON.stringify(groups.pyodide)};`);
    expect(out).toContain(`const FONT_MANIFEST = ${JSON.stringify(groups.fonts)};`);
    expect(out).not.toContain("= 'dev';");
  });

  test('a placeholder missing from sw.js fails the build instead of shipping an empty precache', () => {
    const broken = swSource.replace('const PYODIDE_MANIFEST = [];', 'const PYODIDE_MANIFEST = [ ];');
    expect(() => injectPrecache(broken, values)).toThrow(/PYODIDE_MANIFEST/);
  });

  test('`$` in a value is inserted literally, not read as a replacement pattern', () => {
    const odd = { ...values, groups: { ...groups, shell: ["assets/a-$&$'.js"] } };
    expect(injectPrecache(swSource, odd)).toContain(`const PRECACHE_MANIFEST = ["assets/a-$&$'.js"];`);
  });
});
