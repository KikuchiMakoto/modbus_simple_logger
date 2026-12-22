// Stands in for the self-hosted <base>/pyodide/pyodide.mjs: the real npm
// package, with two differences from the browser evened out.
import { loadPyodide as load } from 'pyodide';
export const loadPyodide = async () => {
  // No indexURL: outside a browser Pyodide wants a file path there rather than
  // a URL, and finds its own files when it is left out.
  const pyodide = await load();
  // Stopping a synchronous loop also raises its KeyboardInterrupt out of the
  // event loop, uncaught. A browser worker reports that and carries on; Bun
  // ends the thread. The script's own task still sees the interrupt either way.
  pyodide.runPython(
    'import asyncio\nasyncio.get_event_loop()._keyboard_interrupt_handler = lambda: None',
  );
  return pyodide;
};
