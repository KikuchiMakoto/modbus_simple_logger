import { useEffect, useRef, useState } from 'react';
import { FloatingWindow } from './FloatingWindow';
import { checkForAppUpdate, isUpdateCheckSupported, type UpdateCheckResult } from '../utils/swUpdate';
import { exportFullConfig, importFullConfig, printFullConfigReport } from '../utils/fullConfigExport';
import { Button } from '@/components/ui/button';
import { useRenderBackend } from '../utils/renderBackend';
import { AI_PRECISION_LABEL, type AiPrecision } from '../modbus/aiPrecision';

// Installed version of every dependency, injected at build time from
// node_modules (see vite.config.ts). Keeping the versions out of this file is
// what stops the list below from going stale after a dependency bump.
const DEP_VERSIONS: Record<string, string | undefined> = JSON.parse(
  import.meta.env.VITE_DEP_VERSIONS ?? '{}',
);

// `pkg` is the package.json name to read the version from; only the display
// name and the license are maintained by hand here.
const LIBRARIES = [
  { name: 'React', pkg: 'react', license: 'MIT' },
  { name: 'React DOM', pkg: 'react-dom', license: 'MIT' },
  { name: 'react-rnd', pkg: 'react-rnd', license: 'MIT' },
  { name: 'Tailwind CSS', pkg: 'tailwindcss', license: 'MIT' },
  // shadcn/ui itself is copied-in source (src/components/ui/), not a package;
  // these are the runtime packages its components are built on.
  { name: 'Radix UI Checkbox', pkg: '@radix-ui/react-checkbox', license: 'MIT' },
  { name: 'Radix UI Slot', pkg: '@radix-ui/react-slot', license: 'MIT' },
  { name: 'Radix UI Switch', pkg: '@radix-ui/react-switch', license: 'MIT' },
  { name: 'Radix UI Toggle Group', pkg: '@radix-ui/react-toggle-group', license: 'MIT' },
  { name: 'class-variance-authority', pkg: 'class-variance-authority', license: 'Apache-2.0' },
  { name: 'clsx', pkg: 'clsx', license: 'MIT' },
  { name: 'tailwind-merge', pkg: 'tailwind-merge', license: 'MIT' },
  { name: 'Vite', pkg: 'vite', license: 'MIT' },
  { name: 'TypeScript', pkg: 'typescript', license: 'Apache-2.0' },
  { name: 'Iosevka', pkg: '@fontsource/iosevka', license: 'OFL-1.1' },
  { name: 'Prism', pkg: 'prismjs', license: 'MIT' },
  { name: 'react-simple-code-editor', pkg: 'react-simple-code-editor', license: 'MIT' },
  { name: 'Pyodide', pkg: 'pyodide', license: 'MPL-2.0' },
].map((lib) => ({ ...lib, version: DEP_VERSIONS[lib.pkg] ?? 'unknown' }));

const APP_VERSION = import.meta.env.VITE_APP_VERSION ?? 'unknown';
const APP_NAME = import.meta.env.VITE_APP_NAME ?? 'modbus_simple_logger';

// The update itself is applied only from the header's Update badge (see
// utils/swUpdate.ts); these lines only report what the check found, since a button
// with no visible outcome reads as broken.
const UPDATE_STATUS: Record<UpdateCheckResult, string> = {
  unsupported: 'Updates are not managed in this build.',
  suspended: 'Disconnect the device to check for updates.',
  available: 'A new version is ready — use the Update button in the header.',
  downloading: 'Downloading a new version… an Update button appears in the header when it is ready.',
  'up-to-date': 'You are running the latest version.',
  failed: 'Update check failed. Check your network connection.',
};

export function AppInfoPanel({
  open,
  onClose,
  connected = false,
  aiPrecision = null,
  isSaving = false,
  scriptRunning = false,
}: {
  open: boolean;
  onClose: () => void;
  // Applying an update reloads the page, which would drop the port and stop the
  // measurement — so while a device is connected there is nothing to check for.
  connected?: boolean;
  /** AI register map of the current connection; null while disconnected. */
  aiPrecision?: AiPrecision | null;
  isSaving?: boolean;
  scriptRunning?: boolean;
}) {
  const renderBackend = useRenderBackend();
  const [checking, setChecking] = useState(false);
  const [updateStatus, setUpdateStatus] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const blockPrintAndImport = isSaving || scriptRunning;
  // Import ends by reloading the page, which drops a live link without a
  // disconnect (and leaves the AO outputs wherever they were) — the same reason
  // update checks are suspended while connected. Printing does not reload.
  const blockImport = blockPrintAndImport || connected;

  // Same code path as the startup check (utils/swUpdate.ts): a ready new
  // version lights the header's Update badge; nothing is applied from here.
  const handleCheckForUpdates = async () => {
    setChecking(true);
    setUpdateStatus(null);
    try {
      setUpdateStatus(UPDATE_STATUS[await checkForAppUpdate()]);
    } finally {
      setChecking(false);
    }
  };

  // Drop the last check's result on connect: it would otherwise reappear as
  // stale text once the device is disconnected again.
  useEffect(() => {
    if (connected) setUpdateStatus(null);
  }, [connected]);

  return (
    <FloatingWindow open={open} onClose={onClose} title="Application Info" defaultWidth={384} defaultHeight={560}>
      <div className="flex flex-col gap-4 p-2 text-sm text-slate-700 dark:text-slate-200">
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-700 dark:bg-slate-800">
          <div className="mb-2 flex items-center gap-3">
            <img
              src={`${import.meta.env.BASE_URL}icon.svg`}
              alt="Logo"
              className="h-10 w-10 shrink-0 rounded-lg shadow-xs"
            />
            <div>
              <h3 className="text-base font-bold text-emerald-600 dark:text-emerald-400">
                {APP_NAME}
              </h3>
            </div>
          </div>
          <dl className="space-y-1">
            <div className="flex justify-between">
              <dt className="text-slate-500 dark:text-slate-400">Version</dt>
              <dd translate="no" className="font-mono font-semibold">v{APP_VERSION}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-500 dark:text-slate-400">Author</dt>
              <dd>
                <a
                  href="https://github.com/KikuchiMakoto"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-emerald-600 hover:underline dark:text-emerald-400"
                >
                  Makoto KUNO
                </a>
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-500 dark:text-slate-400">License</dt>
              <dd>MIT</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-500 dark:text-slate-400">Repository</dt>
              <dd>
                <a
                  href="https://github.com/KikuchiMakoto/modbus_simple_logger"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-emerald-600 hover:underline dark:text-emerald-400"
                >
                  GitHub
                </a>
              </dd>
            </div>
            {/* Decided by the connect-time probe, so there is nothing to show
                until a device is connected. */}
            <div className="flex justify-between gap-2">
              <dt className="shrink-0 text-slate-500 dark:text-slate-400">AI Precision</dt>
              <dd translate="no" className="truncate font-mono">
                {aiPrecision ? AI_PRECISION_LABEL[aiPrecision] : '-'}
              </dd>
            </div>
            {/* The only place the chart backend is shown (the per-chart badge was
                removed). '-' until a chart has drawn once and reported it. */}
            <div className="flex justify-between gap-2">
              <dt className="shrink-0 text-slate-500 dark:text-slate-400">Chart Renderer</dt>
              <dd
                translate="no"
                title={renderBackend?.detail}
                className={`truncate font-mono ${renderBackend?.accel === 'CPU' ? 'text-amber-600 dark:text-amber-400' : ''}`}
              >
                {renderBackend
                  ? `${renderBackend.api}${renderBackend.accel ? ` (${renderBackend.accel})` : ''}`
                  : '-'}
              </dd>
            </div>
          </dl>

          {isUpdateCheckSupported() && (
            <div className="mt-3 border-t border-slate-200 pt-3 dark:border-slate-700">
              <Button
                onClick={() => void handleCheckForUpdates()}
                disabled={checking || connected}
                title={connected ? 'Disconnect the device first — applying an update reloads the app' : undefined}
                className="w-full px-3"
              >
                {checking ? 'Checking…' : 'Check for Updates'}
              </Button>
              {(connected || updateStatus) && (
                <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                  {connected ? UPDATE_STATUS.suspended : updateStatus}
                </p>
              )}
            </div>
          )}
        </div>

        {/* Interface scale used to be here. It moved to the Menu panel's header
            (components/UiScaleControl.tsx): it is a display setting you adjust
            while looking at the page, and this panel is the wrong place to have
            to open to do that. */}

        <div>
          <h4 className="mb-2 font-semibold text-slate-800 dark:text-slate-100">Full Configuration</h4>
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-700 dark:bg-slate-800">
            <p className="mb-3 text-xs text-slate-500 dark:text-slate-400">
              Export, import, or print all application settings (calibrations, channel labels, ranges, chart axes, UI preferences, scripts, and device memo).
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                onClick={() => exportFullConfig(APP_VERSION)}
                size="sm" className="py-1.5"
              >
                Export JSON
              </Button>

              <Button
                onClick={() => fileInputRef.current?.click()}
                disabled={blockImport}
                title={
                  blockPrintAndImport
                    ? 'Import is disabled while saving or script is running'
                    : connected
                      ? 'Disconnect the device first — importing reloads the app'
                      : 'Import configuration JSON file'
                }
                variant="outline"
                size="sm"
                className="py-1.5 text-foreground dark:border-slate-600"
              >
                Import JSON
              </Button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".json"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) {
                    importFullConfig(file, APP_VERSION);
                  }
                  e.target.value = '';
                }}
              />

              <Button
                onClick={() => printFullConfigReport(APP_VERSION)}
                disabled={blockPrintAndImport}
                title={
                  blockPrintAndImport
                    ? 'Print/PDF is disabled while saving or script is running to prevent blocking control loops'
                    : 'Print or export configuration to PDF'
                }
                variant="outline"
                size="sm"
                className="py-1.5 text-foreground dark:border-slate-600"
              >
                Print / PDF
              </Button>
            </div>
            {blockPrintAndImport ? (
              <p className="mt-2 text-xs text-amber-600 dark:text-amber-400">
                Print/PDF and Import are disabled while saving or script is running.
              </p>
            ) : (
              connected && (
                <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                  Import is disabled while a device is connected: it reloads the app.
                </p>
              )
            )}
          </div>
        </div>

        <div>
          <h4 className="mb-2 font-semibold text-slate-800 dark:text-slate-100">Special Thanks</h4>
          <ul className="space-y-1 rounded-lg border border-slate-200 bg-slate-50 p-2 dark:border-slate-700 dark:bg-slate-800">
            <li className="flex items-center justify-between rounded px-2 py-1">
              <span className="font-medium">Ryota MANO</span>
              <span className="text-xs text-slate-500 dark:text-slate-400">QA &amp; Design Contributor</span>
            </li>
            <li className="flex items-center justify-between rounded px-2 py-1">
              <span className="font-medium">Itsuki SATO</span>
              <span className="text-xs text-slate-500 dark:text-slate-400">Feature Proposal</span>
            </li>
            <li className="flex items-center justify-between rounded px-2 py-1">
              <span className="font-medium">Ying CUI</span>
              <span className="text-xs text-slate-500 dark:text-slate-400">Feature Proposal</span>
            </li>
            <li className="flex items-center justify-between rounded px-2 py-1">
              <span className="font-medium">Masataka SHIGA</span>
              <span className="text-xs text-slate-500 dark:text-slate-400">Resource Sponsor</span>
            </li>
          </ul>
        </div>

        <div>
          <h4 className="mb-2 font-semibold text-slate-800 dark:text-slate-100">Libraries</h4>
          <ul className="space-y-1 rounded-lg border border-slate-200 bg-slate-50 p-2 dark:border-slate-700 dark:bg-slate-800">
            {LIBRARIES.map((lib) => (
              <li
                key={lib.name}
                // Package names, versions and SPDX licence ids — identifiers,
                // every one of them.
                translate="no"
                className="flex items-center justify-between rounded px-2 py-1 hover:bg-slate-100 dark:hover:bg-slate-700/50"
              >
                <span className="font-medium">{lib.name}</span>
                <span className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <span className="rounded bg-slate-200 px-1.5 py-0.5 font-mono dark:bg-slate-700">
                    v{lib.version}
                  </span>
                  <span className="rounded border border-slate-300 px-1.5 py-0.5 dark:border-slate-600">
                    {lib.license}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </FloatingWindow>
  );
}
