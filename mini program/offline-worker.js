const appScope = new URL(self.registration.scope);
const indexUrl = new URL("index.html", appScope);
const projectScope = new URL("../", appScope);
const assetsPath = new URL("assets/", projectScope).pathname;
const shellCacheName = "wanwu-mini-shell-v1";
const coverCacheName = "wanwu-mini-covers-v1";
const shellRevisionParam = "wanwu-shell";
const shellRevisionHeader = "x-wanwu-shell-revision";
const coverRetryParam = "wanwu-cover-retry";
const maxCoverEntries = 600;
const maxCoverBytes = 5 * 1024 * 1024;
const pendingCovers = new Map();
let refreshingShell;

function isLocalAsset(url) {
  return url.origin === appScope.origin && (
    url.pathname.startsWith(appScope.pathname)
    || url.pathname.startsWith(assetsPath)
  );
}

function refreshShell(force = false) {
  if (force && refreshingShell) return refreshingShell.catch(() => {}).then(() => refreshShell(true));
  refreshingShell ??= stageShell(force).finally(() => { refreshingShell = undefined; });
  return refreshingShell;
}

async function stageShell(force) {
  const sourceUrl = new URL(indexUrl);
  if (force) sourceUrl.searchParams.set("wanwu-version-check", Date.now());
  const response = await fetch(sourceUrl, { cache: force ? "no-store" : "no-cache" });
  if (!response.ok || !response.headers.get("content-type")?.includes("text/html")) {
    throw new Error("Unable to load the app page");
  }
  const html = await response.text();
  const version = /<meta name="wanwu-app-version" content="([^"]+)"/i.exec(html)?.[1] || "";
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(html));
  const revision = Array.from(new Uint8Array(digest).slice(0, 12), byte => byte.toString(16).padStart(2, "0")).join("");
  const cache = await caches.open(shellCacheName);
  const previous = (await cache.match(indexUrl))?.headers.get(shellRevisionHeader);
  if (previous === revision) return version;

  const assets = new Map();
  // The app declares its scripts and styles directly in its HTML.
  const page = html.replace(/(<script\b[^>]*?\bsrc="|<link\b[^>]*?\brel="stylesheet"[^>]*?\bhref=")([^"]+)"/gi,
    (tag, prefix, source) => {
      const url = new URL(source.replaceAll("&amp;", "&"), indexUrl);
      if (!isLocalAsset(url)) return tag;
      const versioned = new URL(url);
      versioned.searchParams.set(shellRevisionParam, revision);
      assets.set(versioned.href, url);
      return prefix + versioned.href.replaceAll("&", "&amp;") + '"';
    });
  if (!assets.size) throw new Error("The app page has no local assets");

  // Publish the entry page only once all of its versioned dependencies are stored.
  try {
    const entries = [...assets];
    for (let start = 0; start < entries.length; start += 3) {
      const batch = await Promise.allSettled(entries.slice(start, start + 3).map(async ([key, url]) => {
        const asset = await fetch(url, { cache: "no-cache" });
        if (!asset.ok || asset.headers.get("content-type")?.includes("text/html")) {
          throw new Error("Unable to load app dependency " + url.pathname);
        }
        await cache.put(key, asset);
      }));
      const failed = batch.find(result => result.status === "rejected");
      if (failed) throw failed.reason;
    }
    const headers = new Headers(response.headers);
    for (const header of ["content-encoding", "content-length", "etag"]) headers.delete(header);
    headers.set("content-type", "text/html; charset=utf-8");
    headers.set(shellRevisionHeader, revision);
    await cache.put(indexUrl, new Response(page, { headers }));
  } catch (error) {
    await Promise.allSettled([...assets.keys()].map(key => cache.delete(key)));
    throw error;
  }

  try {
    const oldAssets = (await cache.keys()).filter(request => {
      const id = new URL(request.url).searchParams.get(shellRevisionParam);
      return id && id !== revision && id !== previous;
    });
    await Promise.allSettled(oldAssets.map(request => cache.delete(request)));
  } catch {}
  return version;
}

self.addEventListener("install", event => {
  event.waitUntil(refreshShell().then(() => self.skipWaiting()));
});

self.addEventListener("activate", event => {
  event.waitUntil(self.clients.claim());
});

function asCoverUrl(value) {
  let url;
  try { url = new URL(value); } catch { return null; }
  if (url.username || url.password) return null;
  if (url.origin === appScope.origin ? !isLocalAsset(url) : url.protocol !== "https:") return null;
  url.hash = "";
  url.searchParams.delete(coverRetryParam);
  return url;
}

function coverCache() {
  return caches.open(coverCacheName).catch(() => null);
}

async function storeCover(cache, url, response) {
  if (!cache || !response.ok || !response.headers.get("content-type")?.startsWith("image/")) return;
  if (Number(response.headers.get("content-length")) > maxCoverBytes) return;
  try { await cache.put(url.href, response.clone()); } catch {}
}

function fetchCover(url, reload = false) {
  const key = reload ? url.href + "#" + coverRetryParam : url.href;
  if (!pendingCovers.has(key)) {
    const pending = (async () => {
      const cache = await coverCache();
      const cached = !reload && await cache?.match(url.href);
      if (cached) return cached;

      const local = url.origin === appScope.origin;
      const response = await fetch(url, {
        mode: local ? "same-origin" : "cors",
        credentials: local ? "same-origin" : "omit",
        cache: reload ? "reload" : "default",
      });
      await storeCover(cache, url, response);
      return response;
    })().finally(() => pendingCovers.delete(key));
    pendingCovers.set(key, pending);
  }
  return pendingCovers.get(key).then(response => response.clone());
}

async function serveCover(request, url, reload) {
  if (url.origin === appScope.origin) {
    try { return await fetchCover(url, reload); } catch { return fetch(request); }
  }

  const cache = await coverCache();
  if (!reload) {
    const cached = await cache?.match(url.href);
    if (cached) return cached;
    // A regular image request can still display providers that do not allow CORS.
    return fetch(request);
  }
  const refreshed = await fetchCover(url, true).catch(() => null);
  if (refreshed?.ok && refreshed.headers.get("content-type")?.startsWith("image/")) return refreshed;
  // Keep the provider's original query string, including any access signature.
  return fetch(url, { mode: request.mode, credentials: request.credentials, cache: "reload" });
}

async function warmCollectionCovers(values) {
  const urls = [...new Set(values.filter(value => typeof value === "string"))]
    .slice(0, maxCoverEntries).map(asCoverUrl).filter(Boolean);
  let next = 0;
  const warm = async () => {
    while (next < urls.length) {
      try { await fetchCover(urls[next++]); } catch {}
    }
  };
  await Promise.all(Array.from({ length: Math.min(3, urls.length) }, warm));
  const cache = await coverCache();
  if (cache) {
    const stored = await cache.keys();
    const surplus = stored.slice(0, Math.max(0, stored.length - maxCoverEntries));
    await Promise.allSettled(surplus.map(entry => cache.delete(entry)));
  }
}

self.addEventListener("message", event => {
  if (event.data?.type === "prepare-app-update" && event.ports[0]) {
    const port = event.ports[0];
    event.waitUntil(refreshShell(true).then(
      version => port.postMessage({ version }),
      () => port.postMessage({ version: "" }),
    ));
    return;
  }
  if (event.data?.type === "warm-collection-covers" && Array.isArray(event.data.urls)) {
    event.waitUntil(warmCollectionCovers(event.data.urls).catch(() => {}));
  }
});

self.addEventListener("fetch", event => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);

  if (request.mode === "navigate" && url.origin === appScope.origin
      && [appScope.pathname, indexUrl.pathname].includes(url.pathname)) {
    const page = caches.match(indexUrl, { cacheName: shellCacheName }).catch(() => undefined);
    event.respondWith(page.then(cached => cached || fetch(request)));
    event.waitUntil(page.then(() => refreshShell()).catch(() => {}));
    return;
  }

  if (["script", "style"].includes(request.destination) && url.searchParams.has(shellRevisionParam) && isLocalAsset(url)) {
    event.respondWith((async () => {
      const cached = await caches.match(request, { cacheName: shellCacheName }).catch(() => undefined);
      if (cached) return cached;
      url.searchParams.delete(shellRevisionParam);
      return fetch(url);
    })());
    return;
  }

  if (request.destination === "image") {
    const source = asCoverUrl(url.href);
    if (source) event.respondWith(serveCover(request, source, url.searchParams.has(coverRetryParam)));
  }
});
