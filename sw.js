// Service Worker for Modbus WebUSB Logger PWA
//
// The precache is split into three caches by how often their contents change,
// so an app release re-downloads only the ~2 MB that actually changed instead
// of all ~19.5 MB:
//
//   shell    app JS/CSS/HTML/icons/manifest — changes every release
//   pyodide  the Python runtime (~13.5 MB)  — changes only with the pyodide pin
//   fonts    Iosevka woff2 (~4 MB)          — changes only with @fontsource
//
// Every *_VERSION / *_MANIFEST constant below is replaced at build time by the
// `precache-manifest` plugin in vite.config.ts (the placeholder strings must
// stay byte-identical, or the replacement silently stops matching). They stay
// 'dev' / [] for unbuilt `vite dev`, where the SW is inactive anyway (different
// base path).
//
// CACHE_VERSION: content hash of the shell files.
const CACHE_VERSION = '6b6500f6';
// PYODIDE_CACHE_VERSION: the installed pyodide package version. Pyodide's file
// names carry no content hash (`pyodide/pyodide.asm.wasm`), so the version in
// the cache name is the only thing that tells two runtimes apart.
const PYODIDE_CACHE_VERSION = '314.0.8';
// FONT_CACHE_VERSION: hash of the (content-hashed) font file names.
const FONT_CACHE_VERSION = '683149a6';
// APP_VERSION: package.json version, so the Update badge can say which version
// it would switch to.
const APP_VERSION = '7.3.10';
// Relative paths (under BASE_PATH) of each cache's files.
const PRECACHE_MANIFEST = ["assets/index-ByivYica.css","assets/index-CEaqhgwe.js","assets/pyodideWorker-Div6QCQt.js","assets/react-vendor-vSjwcCaW.js","assets/rolldown-runtime-Dl_DZoUm.js","assets/timerWorker-BCK5CUw5.js","assets/tsvWriterWorker-q0XTGYle.js","assets/vendor-BYRy6DAm.js","icon.png","icon.svg","index.html","manifest.json"];
const PYODIDE_MANIFEST = ["pyodide/pyodide-lock.json","pyodide/pyodide.asm.mjs","pyodide/pyodide.asm.wasm","pyodide/pyodide.mjs","pyodide/python_stdlib.zip"];
const FONT_MANIFEST = ["assets/iosevka-latin-400-normal-7stTb90X.woff2","assets/iosevka-latin-500-normal-CQO8XnuS.woff2","assets/iosevka-latin-600-normal-D-x8St0T.woff2","assets/iosevka-latin-700-normal-CRYvTbw8.woff2"];

// App-scoped prefix: the CacheStorage is per-origin, so an unscoped name shared
// with modbus_extra_logger would put both apps' shells in one namespace — and
// the activate handler below, which deletes every cache carrying this prefix
// except the current ones, would take the other app's precache with it.
const CACHE_PREFIX = 'modbus-simple-logger-';
const CACHE_NAME = `${CACHE_PREFIX}shell-${CACHE_VERSION}`;
const PYODIDE_CACHE_NAME = `${CACHE_PREFIX}pyodide-${PYODIDE_CACHE_VERSION}`;
const FONT_CACHE_NAME = `${CACHE_PREFIX}fonts-${FONT_CACHE_VERSION}`;
const BASE_PATH = '/modbus_simple_logger/';
const ISOLATION_HEADERS = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
};

const PRECACHE_GROUPS = [
  {
    name: CACHE_NAME,
    urls: [
      // The start_url (`/modbus_simple_logger/`) resolves to index.html but is
      // a distinct cache key, so precache it explicitly for the offline
      // navigation fallback.
      BASE_PATH,
      ...PRECACHE_MANIFEST.map((path) => BASE_PATH + path),
    ],
  },
  { name: PYODIDE_CACHE_NAME, urls: PYODIDE_MANIFEST.map((path) => BASE_PATH + path) },
  { name: FONT_CACHE_NAME, urls: FONT_MANIFEST.map((path) => BASE_PATH + path) },
];
const CURRENT_CACHE_NAMES = PRECACHE_GROUPS.map((group) => group.name);

// Vite's content-hashed build output (`assets/name-<hash>.ext`): the bytes
// behind such a URL never change, so a copy held by an older shell cache can be
// reused instead of downloaded again.
const IMMUTABLE_PATH = new RegExp(`^${BASE_PATH}assets/`);

// Precache entries are keyed by URL alone. A server that sends `Vary: Origin`
// (vite preview does; GitHub Pages sends only Accept-Encoding) would otherwise
// make every module-script request — which carries an Origin header — miss the
// entry install stored without one: a cache miss online, a 503 offline.
const MATCH_OPTIONS = { ignoreVary: true };

const withIsolationHeaders = (response) => {
  // Opaque / opaque-redirect responses cannot be rebuilt (body is not
  // readable); pass them through untouched like coi-serviceworker does.
  if (response.status === 0 || response.type === 'opaque' || response.type === 'opaqueredirect') {
    return response;
  }
  const headers = new Headers(response.headers);
  Object.entries(ISOLATION_HEADERS).forEach(([key, value]) => {
    headers.set(key, value);
  });
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
};

// Look `url` up in our other caches. Order does not matter: every copy of an
// immutable URL holds the same bytes.
const findInOtherCaches = async (url, exclude) => {
  const names = await caches.keys();
  for (const name of names) {
    if (name === exclude || !name.startsWith(CACHE_PREFIX)) continue;
    const hit = await (await caches.open(name)).match(url, MATCH_OPTIONS);
    if (hit) return hit;
  }
  return undefined;
};

// Fill one cache with its URLs, fetching only what it does not hold yet.
//
// The pyodide and fonts cache names are shared between releases that pin the
// same versions, so after the first install those calls find every entry
// present and download nothing. Checking each entry (rather than trusting that
// the cache exists) also completes a cache left half-filled by an install that
// was killed mid-way.
const fillCache = async ({ name, urls }) => {
  const cache = await caches.open(name);
  await Promise.all(
    urls.map(async (url) => {
      if (await cache.match(url, MATCH_OPTIONS)) return;
      if (IMMUTABLE_PATH.test(url)) {
        const reused = await findInOtherCaches(url, name);
        if (reused) {
          await cache.put(url, reused);
          return;
        }
      }
      const response = await fetch(url, { cache: 'no-store' });
      if (!response.ok) {
        throw new Error(`[SW] Pre-cache failed: ${url} (${response.status})`);
      }
      await cache.put(url, withIsolationHeaders(response));
    })
  );
};

// Re-open each cache BY NAME and confirm every entry is reachable. fillCache
// writes through a Cache object opened once; if another worker's activate
// deletes that name meanwhile (an older waiting version applied while this one
// is still downloading — its activate removes every cache it does not know),
// the puts keep "succeeding" into a detached cache and install would resolve
// with nothing findable. Failing here instead makes the browser retry the
// install on the next update check (60 s), so a worker with empty caches can
// never reach `waiting` and serve 503s offline after it activates.
const verifyCache = async ({ name, urls }) => {
  const cache = await caches.open(name);
  for (const url of urls) {
    if (!(await cache.match(url, MATCH_OPTIONS))) {
      throw new Error(`[SW] Pre-cache lost before install finished: ${url} (${name})`);
    }
  }
};

// Install: pre-cache the complete app, all-or-nothing. A partial cache must
// never activate — a missing JS chunk turns into a blank page on the next
// offline launch. If any fetch fails, install fails, the previous version keeps
// serving, and the browser retries on the next update check. (Entries already
// added to a shared pyodide/fonts cache stay; the retry tops them up.)
//
// Deliberately NO skipWaiting() here: after install the new SW parks in
// `waiting` and the previous version keeps serving with its caches intact.
// Activation (which deletes the old shell and claims clients) only happens when
// the page posts SKIP_WAITING from the header's Update badge, or on its own
// once every window of the app is closed (see src/utils/swUpdate.ts). This
// keeps an update from breaking a live session.
self.addEventListener('install', (event) => {
  console.log('[SW] Install event');
  event.waitUntil(
    Promise.all(PRECACHE_GROUPS.map(fillCache)).then(() => Promise.all(PRECACHE_GROUPS.map(verifyCache)))
  );
});

// Activate: clean up old caches and claim clients
self.addEventListener('activate', (event) => {
  console.log('[SW] Activate event');
  event.waitUntil(
    caches
      .keys()
      .then((cacheNames) =>
        Promise.all(
          cacheNames.map((name) => {
            // Only our own caches that this version does not use — see
            // CACHE_PREFIX above.
            if (name.startsWith(CACHE_PREFIX) && !CURRENT_CACHE_NAMES.includes(name)) {
              console.log('[SW] Deleting old cache:', name);
              return caches.delete(name);
            }
          })
        )
      )
      .then(() => self.clients.claim())
  );
});

// Fetch: cache-first for everything under BASE_PATH.
//
// The precache is complete and internally consistent for this version
// (index.html always references exactly the hashed bundles cached alongside
// it), so serving from cache is always correct. Freshness comes solely from
// the sw.js update cycle: a deploy changes CACHE_VERSION, the new SW
// precaches the new shell atomically, and the client reloads on
// controllerchange.
//
// Navigations deliberately do NOT go network-first: right after an OS reboot
// the network can sit in a half-up state where fetch() neither succeeds nor
// fails for minutes, which left the PWA window blank until the request timed
// out. Cache-first paints instantly regardless of network state.
self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  // Chromium quirk (see gzuidhof/coi-serviceworker): passing such a request
  // to fetch() throws, so let the browser handle it.
  if (request.cache === 'only-if-cached' && request.mode !== 'same-origin') return;
  const url = new URL(request.url);

  // Only handle same-origin requests under BASE_PATH
  if (url.origin !== location.origin) return;
  if (!url.pathname.startsWith(BASE_PATH)) return;

  event.respondWith(respond(request, request.mode === 'navigate'));
});

async function matchCurrent(request) {
  for (const name of CURRENT_CACHE_NAMES) {
    const hit = await (await caches.open(name)).match(request, MATCH_OPTIONS);
    if (hit) return hit;
  }
  return undefined;
}

async function respond(request, isNavigation) {
  const cache = await caches.open(CACHE_NAME);

  let cached = await matchCurrent(request);
  if (!cached && isNavigation) {
    // Any in-scope navigation (start_url with or without query, deep link)
    // falls back to the precached shell.
    cached = (await cache.match(BASE_PATH, MATCH_OPTIONS)) || (await cache.match(BASE_PATH + 'index.html', MATCH_OPTIONS));
  }
  if (cached) return withIsolationHeaders(cached);

  try {
    const response = await fetch(request, isNavigation ? { cache: 'no-store' } : undefined);
    // Opportunistically cache misses (e.g. assets requested before this SW's
    // install finished). Never store navigations at runtime: index.html must
    // only enter the cache atomically with its hashed bundles during install,
    // otherwise a newer index.html paired with older cached bundles produces
    // a blank page offline.
    if (response.ok && !isNavigation) {
      await cache.put(request, withIsolationHeaders(response.clone()));
    }
    return withIsolationHeaders(response);
  } catch (err) {
    console.warn('[SW] Fetch failed with no cache fallback:', request.url, err);
    if (isNavigation) {
      return withIsolationHeaders(
        new Response(
          '<!DOCTYPE html><html><body><h1>Offline</h1><p>No cached content available. Please connect to the internet and reload.</p></body></html>',
          {
            status: 503,
            statusText: 'Service Unavailable',
            headers: { 'Content-Type': 'text/html; charset=utf-8' },
          }
        )
      );
    }
    return withIsolationHeaders(
      new Response('Offline - Resource not available', {
        status: 503,
        statusText: 'Service Unavailable',
        headers: { 'Content-Type': 'text/plain' },
      })
    );
  }
}

// Message handler
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
  // Version query from the Update badge (src/utils/swUpdate.ts). Replies on the
  // transferred MessageChannel port so the page can match the response to its
  // request.
  if (event.data && event.data.type === 'GET_VERSION' && event.ports.length > 0) {
    event.ports[0].postMessage({ appVersion: APP_VERSION, cacheVersion: CACHE_VERSION });
  }
});
