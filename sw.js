/* Sakina (سكينة) — Service Worker
   Cache-first app shell + data (full offline after first visit).
   version.json is checked network-first on every launch by the app;
   when the version changes, the app asks this worker to update.
   IMPORTANT: bump CACHE_NAME on EVERY release. The byte change in this
   file is what makes the browser install the new worker; without it the
   old worker keeps serving the old cached shell forever. */
const CACHE_NAME = "sakina-v1.5.1";
const APP_SHELL = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  /* v1.3.1: the shell CSS/JS are loaded with a version query (see
     index.html) so a fresh HTML can never run with a stale cached
     script — that mixed shell was the real next-prayer bug on the
     phone. The precache keys must match the page's URLs exactly.
     v1.5.0: bumped to ?v=1.5.1. */
  "./css/style.css?v=1.5.1",
  "./js/app.js?v=1.5.1",
  "./js/data/azkar.json",
  "./js/data/quran.json",
  "./js/data/mushaf-index.json",
  "./js/data/kunuz.json",
  "./fonts/Amiri-400.woff2",
  "./fonts/Amiri-700.woff2",
  "./fonts/Cairo-400.woff2",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable-512.png",
  "./js/adhan/Adhan.js",
  "./js/adhan/Astronomical.js",
  "./js/adhan/CalculationMethod.js",
  "./js/adhan/CalculationParameters.js",
  "./js/adhan/Coordinates.js",
  "./js/adhan/DateUtils.js",
  "./js/adhan/HighLatitudeRule.js",
  "./js/adhan/Madhab.js",
  "./js/adhan/MathUtils.js",
  "./js/adhan/PolarCircleResolution.js",
  "./js/adhan/Prayer.js",
  "./js/adhan/PrayerTimes.js",
  "./js/adhan/Qibla.js",
  "./js/adhan/Rounding.js",
  "./js/adhan/Shafaq.js",
  "./js/adhan/SolarCoordinates.js",
  "./js/adhan/SolarTime.js",
  "./js/adhan/SunnahTimes.js",
  "./js/adhan/TimeComponents.js",
  "./js/adhan/TypeUtils.js"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  // version.json: always try the network first (it drives auto-updates)
  if (url.pathname.endsWith("version.json")) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, copy));
          return res;
        })
        .catch(() => caches.match(req))
    );
    return;
  }
  // Same-origin: cache-first, then network (and cache the fresh copy)
  if (url.origin === self.location.origin) {
    event.respondWith(
      caches.match(req).then((cached) => {
        if (cached) return cached;
        return fetch(req).then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, copy));
          }
          return res;
        });
      })
    );
    return;
  }
  // Mushaf assets (cross-origin, CORS *): cache-first so visited pages
  // work offline — QCF fonts + page-layout JSONs, only these paths.
  const isMushafAsset =
    (url.hostname === "verses.quran.foundation" && url.pathname.startsWith("/fonts/quran/")) ||
    (url.hostname === "raw.githubusercontent.com" && url.pathname.startsWith("/zonetecde/mushaf-layout/")) ||
    (url.hostname === "cdn.jsdelivr.net" && url.pathname.startsWith("/gh/zonetecde/mushaf-layout/"));
  if (isMushafAsset) {
    event.respondWith(
      caches.match(req).then((cached) => {
        if (cached) return cached;
        return fetch(req).then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, copy));
          }
          return res;
        });
      })
    );
  }
  // v1.5.0: recitation audio (cross-origin) — cache-first so ayahs the
  // user already played work offline. Cache ONLY played ayahs: the
  // full Quran at 128kbps is 700+ MB, so audio is never precached.
  // Range requests pass through to the network (a cached full file
  // must never answer a 206 request). Opaque responses are cached too:
  // <audio> fetches no-cors, so res.ok is false even on success.
  const isRecitAudio =
    (url.hostname === "cdn.islamic.network" && url.pathname.startsWith("/quran/audio/")) ||
    (url.hostname === "everyayah.com" && url.pathname.startsWith("/data/Alafasy_128kbps/"));
  if (isRecitAudio && !req.headers.get("range")) {
    event.respondWith(
      caches.match(req).then((cached) => {
        if (cached) return cached;
        return fetch(req).then((res) => {
          if (res && (res.ok || res.type === "opaque")) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, copy));
          }
          return res;
        });
      })
    );
  }
});
