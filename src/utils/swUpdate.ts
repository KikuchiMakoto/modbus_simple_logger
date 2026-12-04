// Service Worker registration and the update flow (PWA only).
//
// A new version never interrupts anything. Whatever finds it — the startup
// check, the silent 60 s periodic check, the App Info button or the browser's
// own update job — installs it and parks it in `waiting` (sw.js does not call
// skipWaiting on install). The waiting worker is then published to a small
// store that the header's Update badge (components/UpdateBadge.tsx) reads; the
// switch happens only when the user presses that badge. No modal dialog: the
// confirm() this replaced froze the main thread — and with it polling — and
// asked at every launch a question whose "no" did not stick anyway (below).
//
// Declining is "not now", not "never": the browser activates a waiting worker
// on its own once every window of the app is closed, so the next launch runs
// the new version. That is ordinary PWA behaviour and deliberately kept — the
// badge only lets a long session switch earlier.
//
// While a device is connected no check runs at all (see
// setUpdateChecksSuspended), and the badge is hidden: the only thing an update
// can offer mid-session is a reload that would drop the serial connection and
// stop the measurement.
import { useSyncExternalStore } from 'react';
import { isLauncherServed } from './appMode';
import { logSystem, SOURCE } from './systemLog';

export type UpdateCheckResult =
  /** No Service Worker in this context (launcher mode, unsupported browser, registration failed). */
  | 'unsupported'
  /** Checks are paused because a device is connected. */
  | 'suspended'
  /** A ready new version is waiting; the header's Update badge offers it. */
  | 'available'
  /** A new version is being downloaded; the badge appears once it is installed. */
  | 'downloading'
  /** Already running the newest version. */
  | 'up-to-date'
  /** The check itself failed (offline, server error). */
  | 'failed';

// Launcher (desktop exe) mode comes from the marker the launcher injects into
// the index.html it serves (see utils/appMode.ts). Regular deployments carry no
// marker, so Pages and PWA behaviour is unchanged — and, unlike the hostname
// test this replaced, it does not depend on which address the page was reached
// through.
const swAvailable = !isLauncherServed && 'serviceWorker' in navigator;

/** Whether an update check can run at all (false in launcher mode / no SW support). */
export const isUpdateCheckSupported = () => swAvailable;

// Set from App while a device is connected. Both the explicit checks and the
// periodic background one stand down: applying an update means reloading, which
// would drop the port mid-measurement, so there is nothing useful to find out.
let checksSuspended = false;

/** Pause every update check (App calls this with the device connection state). */
export function setUpdateChecksSuspended(suspended: boolean) {
  checksSuspended = suspended;
  reloadIfIdle();
}

// A window that is connecting/connected (checksSuspended) or running a script
// must not reload. The badge already hides in that state, but a controller
// change can still reach this window: the first install finishing mid-session,
// or Update pressed in another window of the app (activation is
// registration-wide). The app is run in one window as a rule, so there is no
// cross-window negotiation — only this safety net: a busy window defers the
// reload until it goes idle.
let scriptRunning = false;
let reloadPending = false;
const reloadBlocked = () => checksSuspended || scriptRunning;
const reloadIfIdle = () => {
  if (reloadPending && !reloadBlocked()) window.location.reload();
};

/** App reports whether a script is running (defers an update reload, like a connection). */
export function setUpdateScriptRunning(running: boolean) {
  scriptRunning = running;
  reloadIfIdle();
}

let registrationPromise: Promise<ServiceWorkerRegistration> | null = null;

// --- Available-update store -------------------------------------------------
// Module-level (like utils/renderBackend.ts) so the badge subscribes on its
// own. App must not: every publish would re-render the whole page.

export type AvailableUpdate = {
  /** Version of the waiting build, or null for SWs too old to answer GET_VERSION. */
  version: string | null;
};

let availableWorker: ServiceWorker | null = null;
let available: AvailableUpdate | null = null;
const listeners = new Set<() => void>();

const publish = (worker: ServiceWorker | null, next: AvailableUpdate | null) => {
  availableWorker = worker;
  available = next;
  for (const listener of listeners) listener();
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** The new version waiting to be applied, or null. */
export function useAvailableUpdate(): AvailableUpdate | null {
  return useSyncExternalStore(subscribe, () => available, () => null);
}

/**
 * Switch to the waiting version (the Update badge). sw.js activates on
 * SKIP_WAITING, and the controllerchange listener below reloads the page.
 */
export function applyUpdate() {
  if (checksSuspended) return;
  availableWorker?.postMessage({ type: 'SKIP_WAITING' });
}

// Ask a (waiting) Service Worker which app version it was built from.
// sw.js answers GET_VERSION on the transferred MessageChannel port; SWs
// built before that handler existed never reply, so time out and fall
// back to a version-less badge rather than hanging.
const queryWorkerVersion = (worker: ServiceWorker): Promise<string | null> =>
  new Promise((resolve) => {
    const timer = window.setTimeout(() => resolve(null), 500);
    const channel = new MessageChannel();
    channel.port1.onmessage = (event) => {
      window.clearTimeout(timer);
      resolve(typeof event.data?.appVersion === 'string' ? event.data.appVersion : null);
    };
    worker.postMessage({ type: 'GET_VERSION' }, [channel.port2]);
  });

// Workers already handed to offerWaiting, so the startup path, the periodic
// check and updatefound do not each attach listeners to the same one.
const offered = new WeakSet<ServiceWorker>();

// Publish a worker that has finished installing. Only meaningful when this page
// is SW-controlled — with no controller the worker activates on its own
// (first-install path) and there is nothing to apply.
const offerWaiting = (worker: ServiceWorker) => {
  if (!navigator.serviceWorker.controller) return;
  if (offered.has(worker)) return;
  offered.add(worker);
  // A newer build superseding this one makes it redundant; drop the badge
  // rather than offer a worker that can no longer activate.
  worker.addEventListener('statechange', () => {
    if (worker.state === 'redundant' && worker === availableWorker) publish(null, null);
  });
  void queryWorkerVersion(worker).then((version) => {
    if (worker.state !== 'installed') return;
    publish(worker, { version });
  });
};

// Offer `worker` as soon as it is installed (i.e. fully precached and safe to
// activate).
const offerWhenInstalled = (worker: ServiceWorker) => {
  if (worker.state === 'installed') {
    offerWaiting(worker);
    return;
  }
  worker.addEventListener('statechange', () => {
    if (worker.state === 'installed') offerWaiting(worker);
  });
};

const attachUpdateFound = (registration: ServiceWorkerRegistration) => {
  registration.addEventListener('updatefound', () => {
    const newWorker = registration.installing;
    if (newWorker) offerWhenInstalled(newWorker);
  });
};

const runUpdateCheck = async (): Promise<UpdateCheckResult> => {
  if (!registrationPromise) return 'unsupported';

  let registration: ServiceWorkerRegistration;
  try {
    registration = await registrationPromise;
  } catch {
    return 'unsupported';
  }

  // Already downloaded by an earlier (e.g. periodic) check: no round trip.
  if (registration.waiting && navigator.serviceWorker.controller) {
    offerWaiting(registration.waiting);
    return 'available';
  }
  if (registration.installing) {
    offerWhenInstalled(registration.installing);
    return 'downloading';
  }

  try {
    await registration.update();
  } catch (error) {
    console.warn('SW update check failed:', error);
    return 'failed';
  }

  // `updatefound` normally fires (and is handled) inside update() above; these
  // also cover a worker found by the browser's own concurrent update job.
  if (registration.installing) {
    offerWhenInstalled(registration.installing);
    return 'downloading';
  }
  if (registration.waiting && navigator.serviceWorker.controller) {
    offerWaiting(registration.waiting);
    return 'available';
  }
  return 'up-to-date';
};

let checkInFlight: Promise<UpdateCheckResult> | null = null;

/**
 * Run an update check on demand (startup, App Info "Check for Updates").
 * Concurrent calls share one check.
 */
export function checkForAppUpdate(): Promise<UpdateCheckResult> {
  if (!swAvailable) return Promise.resolve('unsupported');
  if (checksSuspended) return Promise.resolve('suspended');
  if (!checkInFlight) {
    const check = runUpdateCheck();
    checkInFlight = check;
    void check.finally(() => {
      if (checkInFlight === check) checkInFlight = null;
    });
  }
  return checkInFlight;
}

/**
 * Register the Service Worker and run the startup update check.
 *
 * In launcher mode the server itself sends COOP/COEP on every response and
 * disables caching (Cache-Control: no-store), so the Service Worker is neither
 * needed nor wanted: registering it would reintroduce an HTTP-cache-independent
 * cache layer that could serve stale assets after an exe update. We also
 * proactively unregister any SW left behind by a previous PWA visit to the same
 * origin (e.g. a developer who ran `vite preview` on 127.0.0.1 earlier), so no
 * residual precache survives into launcher mode.
 */
export function setupServiceWorker() {
  if (isLauncherServed) {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker
        .getRegistrations()
        .then((registrations) => {
          for (const registration of registrations) {
            registration.unregister();
          }
        })
        .catch((error) => {
          console.warn('SW unregister failed:', error);
        });
    }
    return;
  }

  if (!swAvailable) return;

  // Resolved by the `load` handler below; the App Info button awaits it, so a
  // press before registration finishes simply waits instead of failing.
  let settleRegistration!: (registration: ServiceWorkerRegistration) => void;
  let failRegistration!: (error: unknown) => void;
  registrationPromise = new Promise<ServiceWorkerRegistration>((resolve, reject) => {
    settleRegistration = resolve;
    failRegistration = reject;
  });
  // Nothing may be awaiting it at rejection time.
  registrationPromise.catch(() => {});

  window.addEventListener('load', () => {
    const swUrl = `${import.meta.env.BASE_URL}sw.js`;
    navigator.serviceWorker
      .register(swUrl)
      .then((registration) => {
        console.log('SW registered:', registration);
        attachUpdateFound(registration);
        settleRegistration(registration);

        // A version left waiting by an earlier session is offered right away,
        // then the startup check looks for anything newer.
        if (registration.waiting) offerWaiting(registration.waiting);
        void checkForAppUpdate();

        // Periodically check for SW updates (every 60 seconds). Anything found
        // installs, parks in `waiting` and lights the Update badge — which
        // interrupts nothing. Skipped entirely while a device is connected: no
        // downloads competing with a running measurement.
        const updateInterval = window.setInterval(() => {
          if (checksSuspended) return;
          registration.update().catch((err) => {
            console.warn('SW update check failed:', err);
          });
        }, 60_000);

        // Cleanup interval on pagehide
        window.addEventListener('pagehide', () => {
          window.clearInterval(updateInterval);
        }, { once: true });
      })
      .catch((error) => {
        console.log('SW registration failed:', error);
        failRegistration(error);
      });
  });

  // Reload the page when a new SW takes over — but never under a live session.
  //
  // - Update: activation follows the Update badge, so the reload was asked for.
  //   Never prompt here: the old shell cache is gone at this point, and
  //   declining would leave the page running a half-broken version. If this
  //   window is busy anyway (the badge was pressed in another window), defer.
  // - First install: the page was loaded from the network without the SW's
  //   COOP/COEP headers, so the reload is what turns on Script Runner
  //   (crossOriginIsolated). Nothing was deleted, so it can wait: the precache
  //   finishes tens of seconds to minutes after the first paint on a mobile
  //   link, and a user who pressed Connect meanwhile must not be cut off.
  // Tracked per event, not captured once: after a first install that skipped
  // its reload (page already isolated, e.g. served with COOP/COEP by vite
  // preview), the page IS controlled, and a later controllerchange is an update.
  let controlled = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    const hadController = controlled;
    controlled = true;
    if (reloadPending) return;
    if (!hadController && window.crossOriginIsolated) return;
    reloadPending = true;
    if (reloadBlocked()) {
      logSystem(
        'INFO',
        SOURCE.app,
        hadController
          ? 'A new version was activated in another window — this window reloads after Disconnect / script stop.'
          : 'Offline install finished — the app reloads after Disconnect / script stop to enable Script Runner.',
      );
      return;
    }
    window.location.reload();
  });
}
