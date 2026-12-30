import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import vm from "node:vm";

const worker = await readFile(new URL("../mini%20program/offline-worker.js", import.meta.url), "utf8");
const scope = "https://example.com/mini%20program/";
const buildPrefix = "wanwu-mini-shell-v2-";
const html = '<meta name="wanwu-app-version" content="1.0.5"><link rel="stylesheet" href="styles.css"><script src="app.js"></script>';
const page = () => new Response(html, { headers: { "content-type": "text/html" } });
const asset = () => new Response("asset", { headers: { "content-type": "text/javascript" } });

function sharedCaches() {
  const store = new Map();
  const key = request => request instanceof Request ? request.url : String(request);
  return {
    async keys() { return [...store.keys()]; },
    async delete(name) { return store.delete(name); },
    async match(request, { cacheName }) { return store.get(cacheName)?.get(key(request))?.clone(); },
    async open(name) {
      if (!store.has(name)) store.set(name, new Map());
      const records = store.get(name);
      return {
        async match(request) { return records.get(key(request))?.clone(); },
        async put(request, response) { records.set(key(request), response.clone()); },
        async keys() { return [...records.keys()].map(url => new Request(url)); },
        async delete(request) { return records.delete(key(request)); },
      };
    },
  };
}

function openWorker(caches, fetch, timer = setTimeout) {
  const handlers = new Map();
  vm.runInNewContext(worker, {
    self: { registration: { scope }, skipWaiting: async () => {}, addEventListener: (name, handler) => handlers.set(name, handler) },
    URL, fetch, caches, crypto, TextEncoder, Headers, Response, AbortController, setTimeout: timer, clearTimeout,
  });
  const prepare = () => {
    const updates = [];
    return new Promise((resolve, reject) => {
      handlers.get("message")({
        data: { type: "prepare-app-update", version: "1.0.5", showProgress: true },
        ports: [{ postMessage(message) {
          if (message.type === "progress") updates.push(structuredClone(message));
          else resolve({ version: message.version, updates });
        } }],
        waitUntil(promise) { promise.catch(reject); },
      });
    });
  };
  prepare.install = () => new Promise((resolve, reject) => {
    handlers.get("install")({ waitUntil: task => task.then(resolve, reject) });
  });
  return prepare;
}

test("installation reloads the entry once if a deployment replaces an asset", async () => {
  const caches = sharedCaches();
  const entries = [];
  const prepare = openWorker(caches, async url => {
    if (url.pathname.endsWith("index.html")) {
      entries.push(url.searchParams.has("wanwu-version-check"));
      return entries.length === 1 ? new Response(html.replace("app.js", "old.js").replace("1.0.5", "1.0.4"),
        { headers: { "content-type":"text/html" } }) : page();
    }
    return url.pathname.endsWith("old.js") ? new Response("", { status:404 }) : asset();
  });
  await prepare.install();
  assert.deepEqual(entries, [false, true]);
  const keys = await caches.keys();
  assert.equal(keys.length, 1);
  const current = await caches.open(keys[0]);
  assert.equal((await current.match(scope + "index.html")).headers.get("x-wanwu-shell-version"), "1.0.5");
  assert.equal((await current.keys()).some(request => request.url.includes("old.js")), false);
});

test("persistent bad assets fail after one retry and leave the last verified shell alone", async () => {
  const caches = sharedCaches();
  await openWorker(caches, async url => url.pathname.endsWith("index.html") ? page() : asset()).install();
  const previous = await caches.keys();
  let entries = 0;
  const broken = openWorker(caches, async url => {
    if (!url.pathname.endsWith("index.html")) return page();
    entries++;
    return new Response(html.replace("1.0.5", "1.0.6"), { headers: { "content-type":"text/html" } });
  });
  await assert.rejects(broken.install(), /文件类型/);
  assert.equal(entries, 2);
  assert.deepEqual(await caches.keys(), previous);
  const entry = await caches.match(scope + "index.html", { cacheName: previous[0] });
  assert.equal(entry.headers.get("x-wanwu-shell-version"), "1.0.5");
});

test("one Worker cannot delete another Worker's completed copy of the same release", async () => {
  const caches = sharedCaches();
  let started;
  const firstDownload = new Promise(resolve => { started = resolve; });
  let fail;
  const failedDownload = new Promise(resolve => { fail = resolve; });
  const first = openWorker(caches, async url => {
    if (url.pathname.endsWith("index.html")) return page();
    if (url.pathname.endsWith("app.js")) {
      started();
      return failedDownload;
    }
    return asset();
  });
  const second = openWorker(caches, async url => url.pathname.endsWith("index.html") ? page() : asset());
  const firstUpdate = first();
  await firstDownload;
  assert.equal((await second()).version, "1.0.5");
  fail(new Response(null, { status: 503 }));
  const failure = await firstUpdate;
  assert.equal(failure.version, "");
  assert.equal(failure.updates.at(-1).files.find(file => file.name === "styles.css").state, "discarded");
  const builds = (await caches.keys()).filter(name => name.startsWith(buildPrefix));
  assert.equal(builds.length, 1);
  const published = await caches.open(builds[0]);
  assert.equal((await published.keys()).length, 3);
  assert.ok(await published.match(scope + "index.html"));
  assert.equal((await second()).updates.at(-1).files.filter(file => file.state === "ready").length, 3);
});

for (const hang of ["headers", "body"]) {
  test("entry " + hang + " timeout aborts the request and lets the next update start fresh", async () => {
    let entryRequests = 0;
    let aborted = false;
    const prepare = openWorker(sharedCaches(), async (url, { signal }) => {
      if (!url.pathname.endsWith("index.html")) return asset();
      if (++entryRequests > 1) return page();
      const stall = new Promise((resolve, reject) => {
        signal.addEventListener("abort", () => {
          aborted = true;
          reject(signal.reason);
        }, { once: true });
      });
      return hang === "headers" ? stall : { ok: true, headers: page().headers, text: () => stall };
    }, (handler, delay) => setTimeout(handler, delay === 12000 ? 20 : delay));

    const failure = await prepare();
    assert.equal(failure.version, "");
    assert.match(failure.updates.at(-1).error, /检查新版入口超时/);
    assert.ok(aborted);
    assert.equal((await prepare()).version, "1.0.5");
    assert.equal(entryRequests, 2);
  });
}

test("a cleanup pass deletes only abandoned staging caches older than one day", async () => {
  const caches = sharedCaches();
  const now = Date.now();
  const oldName = buildPrefix + (now - 25 * 60 * 60 * 1000) + "-a";
  const recentName = buildPrefix + (now - 23 * 60 * 60 * 1000) + "-b";
  const olderPublishedName = buildPrefix + (now - 72 * 60 * 60 * 1000) + "-c";
  const coverCache = "wanwu-mini-covers-v1";
  for (const name of [oldName, recentName, olderPublishedName, coverCache]) {
    const cache = await caches.open(name);
    await cache.put(scope + "app.js", asset());
  }
  const prior = await caches.open(olderPublishedName);
  await prior.put(scope + "styles.css", asset());
  await prior.put(scope + "index.html", new Response(html, { headers: { "x-wanwu-shell-revision": "older" } }));

  const prepare = openWorker(caches, async url => url.pathname.endsWith("index.html") ? page() : asset());
  assert.equal((await prepare()).version, "1.0.5");
  const keys = await caches.keys();
  assert.ok(!keys.includes(oldName));
  assert.ok(keys.includes(recentName));
  assert.ok(keys.includes(olderPublishedName));
  assert.ok(keys.includes(coverCache));
});
