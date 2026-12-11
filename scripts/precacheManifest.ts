// Build-time logic of the Service Worker precache (the `precache-manifest`
// plugin in vite.config.ts). Pure functions, so tests/precacheManifest.test.ts
// can pin the rules offline operation depends on — the plugin only walks dist/
// and does the I/O.
//
// The SW keeps three caches split by lifetime (see the header of public/sw.js):
// an app release then re-downloads only the shell, not Pyodide and the fonts.
import { createHash } from 'node:crypto';

export type PrecacheGroups = {
  /** App JS/CSS/HTML/icons/manifest — changes every release. */
  shell: string[];
  /** The self-hosted Pyodide runtime (`pyodide/…`) — changes with the pyodide pin. */
  pyodide: string[];
  /** Iosevka woff2 — changes with @fontsource. */
  fonts: string[];
};

/**
 * Split dist-relative paths (forward slashes) into the three caches. The SW
 * itself and source maps are never precached. Each list is sorted, so the
 * output — and every hash derived from it — does not depend on directory
 * walk order.
 */
export function splitPrecacheFiles(files: readonly string[]): PrecacheGroups {
  const all = files.filter((f) => f !== 'sw.js' && !f.endsWith('.map')).sort();
  const pyodide = all.filter((f) => f.startsWith('pyodide/'));
  const fonts = all.filter((f) => !f.startsWith('pyodide/') && f.endsWith('.woff2'));
  const shell = all.filter((f) => !f.startsWith('pyodide/') && !f.endsWith('.woff2'));
  return { shell, pyodide, fonts };
}

const shortHash = (update: (h: ReturnType<typeof createHash>) => void): string => {
  const hash = createHash('sha256');
  update(hash);
  return hash.digest('hex').slice(0, 8);
};

/**
 * Shell cache version: names AND contents. Names alone miss a release that only
 * touches an unhashed file (manifest.json, icons, index.html wording) — sw.js
 * would come out byte-identical and the browser would never see an update.
 */
export function shellCacheVersion(
  shell: readonly string[],
  read: (file: string) => string | Uint8Array,
): string {
  return shortHash((h) => {
    for (const f of shell) h.update(f).update('\0').update(read(f));
  });
}

/** Font cache version: Vite already content-hashes the woff2 names. */
export function fontCacheVersion(fonts: readonly string[]): string {
  return shortHash((h) => h.update(fonts.join('\n')));
}

/**
 * Pyodide cache version: its file names carry no content hash
 * (`pyodide/pyodide.asm.wasm`), so the package version is the only thing that
 * tells two runtimes apart. Sanitised because it becomes part of a cache name
 * inside a JS string literal.
 */
export function pyodideCacheVersion(pyodideVersion: string): string {
  return String(pyodideVersion).replace(/[^\w.-]/g, '_');
}

export type PrecacheInjection = {
  groups: PrecacheGroups;
  shellVersion: string;
  pyodideVersion: string;
  fontVersion: string;
  appVersion: string;
};

/**
 * Replace the placeholders in public/sw.js. Throws when one is missing: a
 * placeholder that no longer matches would ship an SW with an empty precache
 * (no offline operation at all) and nothing would notice until a user went
 * offline. The replacement is passed as a function so `$` sequences in the
 * values are never read as replacement patterns.
 */
export function injectPrecache(swSource: string, v: PrecacheInjection): string {
  const placeholders: [string, string][] = [
    ["const CACHE_VERSION = 'dev';", `const CACHE_VERSION = '${v.shellVersion}';`],
    ["const PYODIDE_CACHE_VERSION = 'dev';", `const PYODIDE_CACHE_VERSION = '${v.pyodideVersion}';`],
    ["const FONT_CACHE_VERSION = 'dev';", `const FONT_CACHE_VERSION = '${v.fontVersion}';`],
    ["const APP_VERSION = '';", `const APP_VERSION = '${v.appVersion}';`],
    ['const PRECACHE_MANIFEST = [];', `const PRECACHE_MANIFEST = ${JSON.stringify(v.groups.shell)};`],
    ['const PYODIDE_MANIFEST = [];', `const PYODIDE_MANIFEST = ${JSON.stringify(v.groups.pyodide)};`],
    ['const FONT_MANIFEST = [];', `const FONT_MANIFEST = ${JSON.stringify(v.groups.fonts)};`],
  ];
  let sw = swSource;
  for (const [from, to] of placeholders) {
    if (!sw.includes(from)) throw new Error(`precache-manifest: placeholder not found in sw.js: ${from}`);
    sw = sw.replace(from, () => to);
  }
  return sw;
}
