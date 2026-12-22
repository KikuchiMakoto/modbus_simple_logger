// Runs the real src/pyodideWorker.ts in a Bun worker thread: gives it a location
// that resolves `<base>pyodide/` to ./pyodide/ next to this file, then loads it.
// Messages posted before the import finishes would be lost, so the test waits
// for `host_ready`.
export {};
process.env.BASE_URL = './';
Object.defineProperty(globalThis, 'location', { value: new URL(import.meta.url), configurable: true });
await import('../../src/pyodideWorker');
postMessage({ type: 'host_ready' });
