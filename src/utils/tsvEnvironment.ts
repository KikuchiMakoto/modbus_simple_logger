/**
 * The `info` lines of the TSV header: the machine and the build.
 *
 * A native app writes Host / User / C++ / Qt / Compiler; a page can read
 * neither host nor user, so this writes what a browser does expose. Every
 * value is best-effort — an API that is missing or refuses leaves its cell
 * empty, and nothing here may fail Start Save.
 */
import type { MetaInfoLine } from './tsvFormat';
import type { TransportName } from '../modbus/transport';

type UaBrand = { brand: string; version: string };
type UaHigh = {
  fullVersionList?: UaBrand[];
  platformVersion?: string;
  architecture?: string;
  bitness?: string;
};
type UaData = {
  brands?: UaBrand[];
  platform?: string;
  getHighEntropyValues?: (hints: string[]) => Promise<UaHigh>;
};

/** UA-CH values that need a promise; resolved once, at mount. */
export interface ClientHints {
  /** [os, osVersion, arch] */
  platform: readonly [string, string, string];
  /** [brand, version] */
  browser: readonly [string, string];
}

export function emptyClientHints(): ClientHints {
  return { platform: [navigator.platform || '', '', ''], browser: ['', ''] };
}

/** "x86" + "64" → x86_64, "arm" + "64" → arm64, as `uname -m` would say. */
function archName(architecture?: string, bitness?: string): string {
  if (!architecture) return '';
  if (architecture === 'x86') return bitness === '64' ? 'x86_64' : 'x86';
  if (architecture === 'arm') return bitness === '64' ? 'arm64' : 'arm';
  return bitness ? `${architecture}${bitness}` : architecture;
}

/**
 * Windows 11 reports platformVersion 13+ (10 reports 1–10, 0 is 8.1 or
 * older). The UA string cannot tell: it is frozen at "Windows NT 10.0".
 */
function osName(platform: string, platformVersion?: string): string {
  if (platform !== 'Windows' || !platformVersion) return platform;
  const major = Number.parseInt(platformVersion, 10);
  if (!Number.isFinite(major)) return platform;
  return major >= 13 ? 'Windows 11' : major > 0 ? 'Windows 10' : platform;
}

/**
 * Resolve at mount, not at Start Save: awaiting between the click and
 * showSaveFilePicker() could let the user activation lapse.
 */
export async function resolveClientHints(): Promise<ClientHints> {
  const ua = (navigator as Navigator & { userAgentData?: UaData }).userAgentData;
  if (!ua) return emptyClientHints();
  let brands = ua.brands ?? [];
  const platform = ua.platform || navigator.platform || '';
  let high: UaHigh = {};
  try {
    high = (await ua.getHighEntropyValues?.([
      'fullVersionList', 'platformVersion', 'architecture', 'bitness',
    ])) ?? {};
  } catch {
    // Hints refused: the low-entropy values are still correct.
  }
  if (high.fullVersionList?.length) brands = high.fullVersionList;
  // Drop the GREASE entry ("Not_A Brand") and the engine when a product exists.
  const real = brands.filter((b) => !/not.?a.?brand/i.test(b.brand));
  const product = real.find((b) => b.brand !== 'Chromium') ?? real[0];
  return {
    platform: [osName(platform, high.platformVersion), high.platformVersion ?? '', archName(high.architecture, high.bitness)],
    browser: product ? [product.brand, product.version] : ['', ''],
  };
}

/** Versions actually bundled: vite.config.ts injects node_modules' installed versions, not package.json ranges. */
function bundledVersions(): Record<string, string> {
  try {
    return JSON.parse(import.meta.env.VITE_DEP_VERSIONS ?? '{}') as Record<string, string>;
  } catch {
    return {};
  }
}

/**
 * The info lines, in header order: the machine outward-in (OS → browser → its
 * raw UA → the serial transport on top of it), then the build in DigitShow's
 * C++ / Qt / Compiler order (language → framework → bundler → runtime), and
 * Pyodide, the optional script runtime, last.
 * @param transport - 'WebSerial' or 'WebUSB' (the CDC-ACM fallback)
 */
export function collectTsvInfoLines(hints: ClientHints, transport: TransportName): MetaInfoLine[] {
  const deps = bundledVersions();
  return [
    ['Platform', hints.platform],
    ['Browser', hints.browser],
    ['UserAgent', [navigator.userAgent]],
    ['Transport', [transport]],
    ['TypeScript', [deps.typescript ?? '']],
    ['React', [deps.react ?? '']],
    ['Vite', [deps.vite ?? '']],
    ['Bun', [import.meta.env.VITE_BUN_VERSION ?? '']],
    ['Pyodide', [import.meta.env.VITE_PYODIDE_VERSION ?? '']],
  ];
}
