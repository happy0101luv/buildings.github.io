const appScope = new URL(self.registration.scope);
const sourcePath = new URL(self.wanwuSourcePath || "./", appScope).pathname;
const indexUrl = new URL("index.html", appScope);
const workspaceUrl = new URL("workspace.html", appScope);
const projectScope = new URL("../", appScope);
const assetsPath = new URL("assets/", projectScope).pathname;
const legacyShellCacheName = "wanwu-mini-shell-v1";
const shellBuildPrefix = "wanwu-mini-shell-v2-";
const shellBuildPattern = /^\d{13}-[a-f\d-]+$/;
const shellRetentionMs = 24 * 60 * 60 * 1000;
const shellPruneIntervalMs = 60 * 60 * 1000;
const shellEntryTimeoutMs = 12000;
const coverCacheName = "wanwu-mini-covers-v1";
const renderedCoverCacheName = "wanwu-mini-rendered-covers-v1";
const shellRevisionParam = "wanwu-shell";
const shellRevisionHeader = "x-wanwu-shell-revision";
const shellIntegrityHeader = "x-wanwu-shell-integrity";
const shellVersionHeader = "x-wanwu-shell-version";
const shellVersionMeta = /<meta name="wanwu-app-version" content="([^"]+)"/i;
const shellIntegrityMeta = /<meta\s+name="wanwu-shell-integrity"\s+content="sha256"\s*\/?>/i;
const coverRetryParam = "wanwu-cover-retry";
const maxCoverEntries = 600;
const maxRenderedCoverEntries = 160;
const maxCoverBytes = 5 * 1024 * 1024;
const pendingCovers = new Map();
const pendingRenderedCovers = new Map();
let refreshingShell;
let lastStagingPrune = 0;

function isLocalAsset(url) {
  return url.origin === appScope.origin && (
    url.pathname.startsWith(appScope.pathname)
    || url.pathname.startsWith(sourcePath)
    || url.pathname.startsWith(assetsPath)
  );
}

function shellRefreshTask(force = false, expectedVersion = "") {
  if (refreshingShell) return refreshingShell;
  const task = { expectedVersion, progress: { stage: "checking", version: "", files: [] }, listeners: new Set() };
  refreshingShell = task;
  const report = updates => {
    Object.assign(task.progress, updates);
    for (const listener of task.listeners) listener(task.progress);
  };
  task.promise = stageShell(force, expectedVersion, report).catch(error => {
    report({ stage: "failed", error: error.message });
    throw error;
  }).finally(() => { refreshingShell = undefined; });
  return task;
}

function refreshShell() {
  return shellRefreshTask().promise;
}

async function stageUpdateForClient({ version, showProgress }, port) {
  const observe = async task => {
    const listener = progress => {
      if (showProgress && (!version || !progress.version || progress.version === version)) {
        try { port.postMessage({ type: "progress", ...progress }); } catch {}
      }
    };
    task.listeners.add(listener);
    listener(task.progress);
    try {
      return await task.promise;
    } finally {
      task.listeners.delete(listener);
    }
  };
  const existing = refreshingShell;
  if (existing) {
    try {
      const ready = await observe(existing);
      if (!version || ready === version) return ready;
    } catch (error) {
      if (version && (existing.expectedVersion === version || existing.progress.version === version)) throw error;
    }
  }
  return observe(shellRefreshTask(true, version));
}

async function readShellEntry(force) {
  const sourceUrl = new URL(indexUrl);
  if (force) sourceUrl.searchParams.set("wanwu-version-check", Date.now());
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), shellEntryTimeoutMs);
  try {
    const response = await fetch(sourceUrl, { cache: force ? "no-store" : "no-cache", signal: controller.signal })
      .catch(() => { throw new Error("无法连接更新服务器"); });
    if (!response.ok || !response.headers.get("content-type")?.includes("text/html")) {
      throw new Error(`新版入口获取失败（HTTP ${response.status}）`);
    }
    const html = await response.text().catch(() => { throw new Error("新版入口读取失败"); });
    return { response, html };
  } catch (error) {
    if (controller.signal.aborted) throw new Error("检查新版入口超时，请重试");
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

function rewriteShellAssets(html, visit) {
  return html.replace(/<(script|link)\b[^>]*>/gi, (tag, type) => {
    const script = type.toLowerCase() === "script";
    if (!script && !/\srel="(?:stylesheet|workspace-deferred)"/i.test(tag)) return tag;
    const hash = /\sdata-shell-sha256="([a-f\d]{64})"/i.exec(tag)?.[1];
    return tag.replace(script ? /(\ssrc=")([^"]+)"/i : /(\shref=")([^"]+)"/i, (attribute, prefix, source) => {
      const url = new URL(source.replaceAll("&amp;", "&"), indexUrl);
      if (!isLocalAsset(url)) return attribute;
      const rewritten = visit(url, hash);
      return rewritten ? prefix + rewritten.href.replaceAll("&", "&amp;") + '"' : attribute;
    });
  });
}

async function shellHash(text) {
  // Git checkouts may use CRLF. Releases hash the same UTF-8 text with LF line endings.
  const bytes = new TextEncoder().encode(text.replace(/\r\n/g, "\n"));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

async function completeShell(cache, entry) {
  if (!entry?.headers.get(shellRevisionHeader)) return false;
  const html = await entry.clone().text();
  if (shellIntegrityMeta.test(html) && entry.headers.get(shellIntegrityHeader) !== "sha256") return false;
  const assets = new Set();
  rewriteShellAssets(html, url => { assets.add(url.href); });
  if (!assets.size) return false;
  const stored = await Promise.all([...assets].map(url => cache.match(url)));
  return stored.every(response => response?.ok);
}

async function shellBuildNames() {
  return (await caches.keys())
    .filter(name => name.startsWith(shellBuildPrefix) && shellBuildPattern.test(name.slice(shellBuildPrefix.length)))
    .sort().reverse();
}

async function* publishedShells() {
  const builds = await shellBuildNames();
  for (const name of [...builds, legacyShellCacheName]) {
    try {
      const entry = await caches.match(indexUrl, { cacheName: name });
      if (entry) yield { name, entry, cache: await caches.open(name) };
    } catch {}
  }
}

function shellBuildTimestamp(name) {
  return Number(name.slice(shellBuildPrefix.length, shellBuildPrefix.length + 13));
}

async function pruneAbandonedShellBuilds() {
  const now = Date.now();
  if (now - lastStagingPrune < shellPruneIntervalMs && now >= lastStagingPrune) return;
  const cutoff = now - shellRetentionMs;
  for (const name of await shellBuildNames()) {
    if (shellBuildTimestamp(name) >= cutoff) continue;
    if (!await caches.match(indexUrl, { cacheName: name })) await caches.delete(name);
  }
  lastStagingPrune = now;
}

async function currentShell() {
  for await (const shell of publishedShells()) {
    if (await completeShell(shell.cache, shell.entry).catch(() => false)) return shell;
  }
}

async function pruneShellBuilds() {
  const retained = new Set();
  for await (const { name, entry, cache } of publishedShells()) {
    if (name === legacyShellCacheName) return;
    if (retained.size < 2) {
      if (await completeShell(cache, entry).catch(() => false)) retained.add(entry.headers.get(shellRevisionHeader));
      continue;
    }
    // Keep recent builds available to pages that started loading before a newer release.
    if (shellBuildTimestamp(name) < Date.now() - shellRetentionMs) await caches.delete(name).catch(() => false);
  }
}

class ShellAssetMismatch extends Error {}

async function stageShell(force, expectedVersion, report) {
  await pruneAbandonedShellBuilds().catch(() => {});
  const build = Date.now() + "-" + crypto.randomUUID();
  const { response, html } = await readShellEntry(force);
  const version = shellVersionMeta.exec(html)?.[1] || "";
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error("新版入口缺少有效版本号");
  if (expectedVersion && version !== expectedVersion) throw new Error("新版资源尚在发布，请稍后重试");
  report({ version });
  const revision = (await shellHash(html)).slice(0, 24);
  const integrityRequired = shellIntegrityMeta.test(html);
  const current = await currentShell();
  const currentVersion = current && (current.entry.headers.get(shellVersionHeader) || shellVersionMeta.exec(await current.entry.clone().text())?.[1]);
  if (currentVersion) {
    const parts = version.split(".").map(Number);
    const comparison = currentVersion.split(".").map(Number).reduce((result, part, index) => result || parts[index] - part, 0);
    if (comparison < 0) {
      if (expectedVersion) throw new Error(`当前离线版本 v${currentVersion} 更新，已保留本机资源`);
      return currentVersion;
    }
  }
  const assets = new Map();
  // The app declares its scripts and styles directly in its HTML.
  const page = rewriteShellAssets(html, (url, hash) => {
    const versioned = new URL(url);
    versioned.searchParams.set(shellRevisionParam, build);
    assets.set(versioned.href, { url, hash });
    return versioned;
  });
  if (!assets.size) throw new Error("新版入口缺少依赖清单");
  const entries = [...assets].map(([key, { url, hash }]) => ({
    key, url, hash, file: { name: decodeURIComponent(url.pathname.split("/").pop()), state: "waiting" },
  }));
  if (integrityRequired && entries.some(entry => !entry.hash)) throw new Error("新版入口缺少文件校验值");
  const entryPage = { name: "index.html", state: "waiting" };
  const files = [...entries.map(entry => entry.file), entryPage];
  if (current?.name.startsWith(shellBuildPrefix) && current.entry.headers.get(shellRevisionHeader) === revision) {
    const at = Date.now();
    for (const file of files) Object.assign(file, { state: "ready", at });
    report({ stage: "ready", files, reused: true });
    return version;
  }
  const cacheName = shellBuildPrefix + build;
  const cache = await caches.open(cacheName);
  report({ stage: "downloading", files });
  const setFile = (file, state, reason = "") => {
    Object.assign(file, { state, reason, at: Date.now() });
    report({ files });
  };

  // Publish the entry page only once all of its versioned dependencies are stored.
  try {
    for (let start = 0; start < entries.length; start += 3) {
      const batch = await Promise.allSettled(entries.slice(start, start + 3).map(async ({ key, url, hash, file }) => {
        setFile(file, "downloading");
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 45000);
        try {
          const asset = await fetch(url, { cache: "no-cache", signal: controller.signal })
            .catch(() => { throw new Error("网络请求失败"); });
          if (!asset.ok) throw new ShellAssetMismatch(`下载失败（HTTP ${asset.status}）`);
          if (asset.headers.get("content-type")?.includes("text/html")) throw new ShellAssetMismatch("服务器返回的文件类型有误");
          if (hash && await shellHash(await asset.clone().text()) !== hash) throw new ShellAssetMismatch("文件校验失败，请稍后重试");
          await cache.put(key, asset).catch(() => { throw new Error("写入手机缓存失败"); });
          setFile(file, "ready");
        } catch (error) {
          const reason = controller.signal.aborted ? "下载超时" : error.message;
          setFile(file, "failed", reason);
          if (error instanceof ShellAssetMismatch) throw error;
          throw new Error(reason);
        } finally {
          clearTimeout(timeout);
        }
      }));
      const failed = batch.find(result => result.status === "rejected");
      if (failed) throw failed.reason;
    }
    const headers = new Headers(response.headers);
    for (const header of ["content-encoding", "content-length", "etag"]) headers.delete(header);
    headers.set("content-type", "text/html; charset=utf-8");
    headers.set(shellRevisionHeader, revision);
    headers.set(shellVersionHeader, version);
    headers.delete(shellIntegrityHeader);
    if (integrityRequired) headers.set(shellIntegrityHeader, "sha256");
    report({ stage: "activating" });
    setFile(entryPage, "downloading");
    try {
      const entry = new Response(page, { headers });
      if (!await completeShell(cache, entry)) throw new Error("新版依赖未完整保存");
      await cache.put(indexUrl, entry);
      if (!(await caches.keys()).includes(cacheName)) throw new Error("更新缓存已过期，请重试");
      entryPage.state = "ready";
      entryPage.at = Date.now();
      report({ stage: "ready", files, reused: false });
    } catch (error) {
      const reason = error.message || "写入新版入口失败";
      setFile(entryPage, "failed", reason);
      throw new Error(reason);
    }
  } catch (error) {
    const discarded = await caches.delete(cacheName).catch(() => false);
    const preparedBeforeFailure = files.filter(file => file.state === "ready").length;
    for (const file of files) {
      if (file.state === "ready") Object.assign(file, { state: discarded ? "discarded" : "unpublished", at: Date.now() });
    }
    report({ files, preparedBeforeFailure });
    throw error;
  }

  await pruneShellBuilds().catch(() => {});
  return version;
}

async function installShell() {
  try {
    await refreshShell();
  } catch (error) {
    // A deployment can change the assets between reading the entry and fetching
    // its scripts. Start once more with a fresh entry, never reuse a partial build.
    if (!(error instanceof ShellAssetMismatch)) throw error;
    await shellRefreshTask(true).promise;
  }
  await self.skipWaiting();
}

self.addEventListener("install", event => event.waitUntil(installShell()));

self.addEventListener("activate", event => {
  event.waitUntil(self.clients.claim());
});

function isCoverRetryParameter(field) {
  return /^wanwu-cover-retry=\d+$/.test(field);
}

function asCoverUrl(value) {
  let url;
  try { url = new URL(value); } catch { return null; }
  if (url.username || url.password) return null;
  const allowedProtocol = url.protocol === "https:" || (appScope.protocol === "http:" && url.protocol === "http:");
  if (url.origin === appScope.origin ? !isLocalAsset(url) : !allowedProtocol) return null;
  if (assetsPath.startsWith("/workspace/releases/") && url.origin === appScope.origin && url.pathname.startsWith(assetsPath)
    && !url.pathname.startsWith(`${assetsPath}brand/`)) {
    url.pathname = "/assets/" + url.pathname.slice(assetsPath.length);
  }
  url.hash = "";
  const fields = url.search.slice(1).split("&");
  if (fields.some(isCoverRetryParameter)) url.search = fields.filter(field => !isCoverRetryParameter(field)).join("&");
  return url;
}

function coverCache() {
  return caches.open(coverCacheName).catch(() => null);
}

function renderedCoverKey(clientId, requestUrl) {
  const url = new URL(requestUrl);
  url.hash = "";
  return clientId + "\n" + url.href;
}

async function trimCoverCache(cache, limit) {
  const stored = await cache.keys();
  const surplus = stored.slice(0, Math.max(0, stored.length - limit));
  await Promise.allSettled(surplus.map(entry => cache.delete(entry)));
}

function cacheAfterCoverRenders(event, url, response) {
  const key = renderedCoverKey(event.clientId, event.request.url);
  // The worker cannot read an opaque response's status. Keep it only if the page decoded the image.
  const copy = response.clone();
  let confirm;
  const rendered = new Promise(resolve => { confirm = resolve; });
  pendingRenderedCovers.get(key)?.(false);
  pendingRenderedCovers.set(key, confirm);
  const timer = setTimeout(() => confirm(false), 30000);
  event.waitUntil(rendered.then(async loaded => {
    if (!loaded) return;
    const cache = await caches.open(renderedCoverCacheName);
    await cache.put(url.href, copy);
    await trimCoverCache(cache, maxRenderedCoverEntries);
  }).catch(() => {}).finally(() => {
    clearTimeout(timer);
    if (pendingRenderedCovers.get(key) === confirm) pendingRenderedCovers.delete(key);
  }));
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

async function serveCover(event, url, reload) {
  const { request } = event;
  if (url.origin === appScope.origin) {
    try { return await fetchCover(url, reload); } catch { return fetch(request); }
  }

  if (!reload) {
    const cached = await caches.match(url.href, { cacheName: coverCacheName }).catch(() => undefined);
    if (cached) return cached;
    if (request.mode === "no-cors") {
      const rendered = await caches.match(url.href, { cacheName: renderedCoverCacheName }).catch(() => undefined);
      if (rendered) return rendered;
    }
  }
  const response = reload
    ? await fetch(url, { mode: request.mode, credentials: request.credentials, referrer: request.referrer, cache: "reload" })
    : await fetch(request);
  if (response.type === "opaque" && event.clientId) cacheAfterCoverRenders(event, url, response);
  return response;
}

async function warmCollectionCovers(values) {
  const urls = [...new Set(values.filter(value => typeof value === "string"))]
    .slice(0, maxCoverEntries).map(asCoverUrl).filter(url => url?.origin === appScope.origin);
  let next = 0;
  const warm = async () => {
    while (next < urls.length) {
      try { await fetchCover(urls[next++]); } catch {}
    }
  };
  await Promise.all(Array.from({ length: Math.min(3, urls.length) }, warm));
  const cache = await coverCache();
  if (cache) await trimCoverCache(cache, maxCoverEntries);
}

self.addEventListener("message", event => {
  if (event.data?.type === "prepare-app-update" && event.ports[0]) {
    const port = event.ports[0];
    event.waitUntil(stageUpdateForClient(event.data, port).then(
      version => port.postMessage({ version }),
      () => port.postMessage({ version: "" }),
    ));
    return;
  }
  if (event.data?.type === "warm-collection-covers" && Array.isArray(event.data.urls)) {
    event.waitUntil(warmCollectionCovers(event.data.urls).catch(() => {}));
    return;
  }
  const { type, url } = event.data || {};
  if ((type === "collection-cover-rendered" || type === "collection-cover-failed")
      && event.source?.id && typeof url === "string" && asCoverUrl(url)) {
    const confirm = pendingRenderedCovers.get(renderedCoverKey(event.source.id, url));
    confirm?.(type === "collection-cover-rendered");
  }
});

self.addEventListener("fetch", event => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);

  if (request.mode === "navigate" && url.origin === appScope.origin
      && [appScope.pathname, indexUrl.pathname, workspaceUrl.pathname].includes(url.pathname)) {
    const page = currentShell().catch(() => undefined);
    const expected = url.searchParams.get("workspace-version");
    event.respondWith(page.then(async cached => {
      if (cached && (!expected || cached.entry.headers.get(shellVersionHeader) === expected)) return cached.entry;
      if (self.wanwuSourcePath && /^\d+\.\d+\.\d+$/.test(expected || "")) {
        const official = await caches.match(indexUrl.href, { cacheName: workspaceCacheName(expected) });
        if (official) return official;
      }
      return fetch(request);
    }));
    if (!expected) event.waitUntil(page.then(() => refreshShell()).catch(() => {}));
    return;
  }

  if (["script", "style"].includes(request.destination) && url.searchParams.has(shellRevisionParam) && isLocalAsset(url)) {
    event.respondWith((async () => {
      const build = url.searchParams.get(shellRevisionParam);
      const cacheName = shellBuildPattern.test(build) ? shellBuildPrefix + build : legacyShellCacheName;
      const cached = await caches.match(request, { cacheName }).catch(() => undefined);
      if (cached) return cached;
      url.searchParams.delete(shellRevisionParam);
      const workspaceAsset = self.wanwuSourcePath && await cachedWorkspaceAsset(event, url);
      if (workspaceAsset) return workspaceAsset;
      return fetch(url);
    })());
    return;
  }

  if (self.wanwuSourcePath && ["script", "style"].includes(request.destination) && isLocalAsset(url)) {
    event.respondWith(cachedWorkspaceAsset(event, url).then(cached => cached || fetch(request)));
    return;
  }

  if (request.destination === "image") {
    const source = asCoverUrl(url.href);
    if (source) event.respondWith(serveCover(event, source, url.search.slice(1).split("&").some(isCoverRetryParameter)));
  }
});

function workspaceCacheName(version) {
  const release = /^\/workspace\/releases\/\d+\.\d+\.\d+\//.test(projectScope.pathname);
  const scope = release ? "/workspace/" : projectScope.pathname;
  return `shoufang-workspace:${scope}:${version}:${projectScope.pathname}`;
}

async function cachedWorkspaceAsset(event, url) {
  const client = event.clientId && await self.clients.get(event.clientId);
  const version = client && new URL(client.url).searchParams.get("workspace-version");
  if (/^\d+\.\d+\.\d+$/.test(version || "")) return caches.match(url.href, { cacheName: workspaceCacheName(version) });
}
