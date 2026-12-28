import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { extname, resolve, sep } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

const require = createRequire(new URL("../../../auto/package.json", import.meta.url));
const { chromium, expect } = await import("@playwright/test").catch(() => require("@playwright/test"));
const root = fileURLToPath(new URL("../", import.meta.url));
const prefix = "/buildings.github.io/";
const appPath = prefix + "mini%20program/";
const readyCover = prefix + "assets/offline-ready.png";
const repairedCover = prefix + "assets/offline-retry.png";
const image = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l2kAAAAASUVORK5CYII=";
const png = Buffer.from(image.split(",")[1], "base64");
const coverRequests = [];
const requests = [];
const signedPath = "/signed-cover.png?name=old%20photo&signature=%7e%2b";
const externalCoverRequests = [];
const lateSignedPath = "/unvisited-cover.png?name=old%20photo&signature=%7e%2b";
const shellBuildPrefix = "wanwu-mini-shell-v2-";
const mime = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" };

let browser;
let server;
let origin;
let externalServer;
let externalOrigin;
let retryAvailable = false;
let revision = "first";
let appVersion = "1.0.0";
let brokenDeployment = false;
let brokenStylesheetRequests = 0;
let delayedStylesheet;
let emptyBundle = false;
let readyCoverUnavailable = false;
let delayedCover;

before(async () => {
  server = createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost");
    requests.push(url.pathname + url.search);
    if ([readyCover, repairedCover].includes(url.pathname)) {
      coverRequests.push(url);
      if (url.pathname === readyCover && delayedCover) await delayedCover;
      if ((url.pathname === repairedCover && !retryAvailable) || (url.pathname === readyCover && readyCoverUnavailable)) {
        res.writeHead(404, { "cache-control": "no-store" }).end();
      } else {
        res.writeHead(200, { "content-type": "image/png", "cache-control": "no-store" }).end(png);
      }
      return;
    }
    const pathname = decodeURIComponent(url.pathname);
    if (!pathname.startsWith(prefix)) return res.writeHead(404).end();
    const file = resolve(root, pathname.slice(prefix.length) + (pathname.endsWith("/") ? "index.html" : ""));
    if (!file.startsWith(resolve(root) + sep)) return res.writeHead(403).end();
    if (brokenDeployment && pathname.endsWith("/styles.css")) {
      brokenStylesheetRequests++;
      return res.writeHead(503).end();
    }
    if (pathname.endsWith("/styles.css") && delayedStylesheet) await delayedStylesheet;
    if (pathname.endsWith("/app.js") && emptyBundle) {
      return res.writeHead(200, { "content-type": "text/javascript", "cache-control": "no-store" }).end("");
    }
    try {
      let body = await readFile(file);
      if (file === resolve(root, "mini program", "index.html")) {
        body = body.toString("utf8")
          .replace("<head>", '<head><meta name="test-release" content="' + revision + '">')
          .replace(/(name="wanwu-app-version" content=")[^"]+/, (tag, start) => start + appVersion);
      }
      res.writeHead(200, { "content-type": (mime[extname(file)] || "application/octet-stream") + "; charset=utf-8", "cache-control": "no-store" }).end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  origin = "http://127.0.0.1:" + server.address().port;
  externalServer = createServer((req, res) => {
    externalCoverRequests.push(req.url);
    if (![signedPath, lateSignedPath].includes(req.url) || externalCoverRequests.filter(path => path === req.url).length === 1) {
      return res.writeHead(503, { "cache-control": "no-store" }).end();
    }
    res.writeHead(200, { "content-type": "image/png", "cache-control": "no-store" }).end(png);
  });
  await new Promise(resolve => externalServer.listen(0, "127.0.0.1", resolve));
  externalOrigin = "http://127.0.0.1:" + externalServer.address().port;
  browser = await chromium.launch();
});

after(async () => {
  await browser?.close();
  if (server) await new Promise(resolve => server.close(resolve));
  if (externalServer) await new Promise(resolve => externalServer.close(resolve));
});

async function waitForOfflineWorker(page) {
  try {
    await page.waitForFunction(() => navigator.serviceWorker.controller, null, { timeout: 6000 });
  } catch (error) {
    const cacheKeys = await page.evaluate(() => caches.keys());
    throw new Error(`Offline worker did not activate. Cache keys: ${cacheKeys}. Requests: ${requests.join(", ")}`, { cause: error });
  }
}

async function seedCoverRecord(page, id, { imageUrl = "", historicalCover = "" } = {}) {
  await page.evaluate(async ({ id, imageUrl, historicalCover }) => {
    const record = MiniInvestment.normalizeRecord({
      id, name: id, series: "封面测试", category: "高达模型", imageUrl, status: "已入库",
      date: "2026-01-01", purchaseDate: "2026-01-01", price: 20, paid: 20,
    });
    state.records = [record];
    if (!await saveRecords("封面测试")) throw new Error("Fixture failed");
    if (historicalCover) {
      localStorage.setItem(FULL_BACKUP_KEY, JSON.stringify([{
        createdAt: new Date().toISOString(),
        payload: JSON.stringify({ records: [{ ...record, imageUrl: historicalCover }] }),
      }]));
    }
  }, { id, imageUrl, historicalCover });
}

async function exportBackup(page) {
  const [download] = await Promise.all([page.waitForEvent("download"), page.locator("#exportBackup").click()]);
  return readFile(await download.path());
}

test("107 saved collections open offline, warm covers survive reopening, and failed covers can be retried", async t => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, deviceScaleFactor: 2 });
  t.after(() => context.close());
  const records = Array.from({ length: 107 }, (_, index) => ({
    id: "offline-" + index, name: "离线测试 " + index,
    date: "2026-12-03", purchaseDate: "2026-12-03",
    category: "高达模型", status: "已入库", quantity: 1, price: 100, paid: 100,
    imageUrl: index === 0 ? repairedCover : index === 106 ? readyCover : image,
  }));
  const page = await context.newPage();
  await page.goto(origin + appPath + "?v=20260814-12#/collection");
  await page.evaluate(() => window.wanwuReady);
  await page.evaluate(async records => {
    state.records = records.map(MiniInvestment.normalizeRecord);
    if (!await saveRecords("离线测试")) throw new Error("Failed to seed data");
    render();
  }, records);
  await waitForOfflineWorker(page);

  const collection = page.locator(".record-list");
  const failed = collection.locator('[data-record-id="offline-0"]');
  await expect(collection.locator(".record-card")).toHaveCount(107);
  await expect(page.locator("#collectionImageProgress")).toHaveCount(0);
  await expect(page.locator(".investment-card")).toContainText("10,700");
  await expect.poll(() => page.evaluate(async url => Boolean(await caches.match(url)), origin + readyCover)).toBe(true);
  await failed.scrollIntoViewIfNeeded();
  await expect(failed.locator(".image-load-failed")).toBeVisible();

  const readyBeforeRetry = coverRequests.filter(url => url.pathname === readyCover).length;
  retryAvailable = true;
  await page.locator('#tabbar [data-route="profile"]').click();
  await page.locator("#reloadCollectionImages").click();
  const result = page.getByRole("dialog", { name: "封面检查完成" });
  await expect(result).toContainText("0 张加载失败");
  await expect(page.locator("#collectionCoverStatus")).toHaveCount(0);
  await expect(result.getByRole("heading")).toBeFocused();
  const confirm = result.getByRole("button", { name: "确定" });
  await page.keyboard.press("Tab");
  await expect(confirm).toBeFocused();
  await expect(confirm).toHaveCSS("outline-style", "none");
  await confirm.click();
  await expect(result).toHaveCount(0);
  await failed.scrollIntoViewIfNeeded();
  await expect(failed.locator("img.loaded")).toHaveCount(1);
  await expect(failed.locator("img")).toHaveAttribute("src", /offline-retry\.png/);
  await expect.poll(() => page.evaluate(async url => Boolean(await caches.match(url)), origin + repairedCover)).toBe(true);
  assert.equal(coverRequests.filter(url => url.pathname === readyCover).length, readyBeforeRetry);

  const beforeReopen = coverRequests.length;
  await page.reload();
  await failed.scrollIntoViewIfNeeded();
  await expect(failed.locator("img.loaded")).toHaveCount(1);
  assert.equal(coverRequests.length, beforeReopen);
  await page.close();
  const reopened = await context.newPage();
  await context.setOffline(true);
  await reopened.goto(origin + appPath + "?v=20260814-12#/collection");
  await expect(reopened.locator(".record-card")).toHaveCount(107);
  await expect(reopened.locator(".investment-card")).toContainText("10,700");
  const reopenedCover = reopened.locator('[data-record-id="offline-106"]');
  await reopenedCover.scrollIntoViewIfNeeded();
  await expect(reopenedCover.locator("img.loaded")).toHaveCount(1);
  assert.equal(coverRequests.length, beforeReopen);

  await reopened.evaluate(async () => {
    state.records = state.records.map(record => record.id === "offline-106" ? { ...record, note: "保存于离线状态" } : record);
    if (!await saveRecords("离线修改备注")) throw new Error("Failed to save offline");
  });
  await reopened.reload();
  await reopened.evaluate(() => window.wanwuReady);
  assert.equal(await reopened.evaluate(() => state.records.find(record => record.id === "offline-106").note), "保存于离线状态");
});

test("background updates leave the running page readable and only publish a complete version", async t => {
  const context = await browser.newContext();
  t.after(() => context.close());
  const page = await context.newPage();
  await page.goto(origin + appPath + "#/collection");
  await waitForOfflineWorker(page);

  const release = page.locator('meta[name="test-release"]');
  const cachedHtml = () => page.evaluate(async ({ url, prefix }) => {
    const builds = (await caches.keys()).filter(name => name.startsWith(prefix)).sort().reverse();
    for (const cacheName of builds) {
      const entry = await caches.match(url, { cacheName });
      if (entry) return entry.text();
    }
  }, { url: origin + appPath + "index.html", prefix: shellBuildPrefix });
  await expect(release).toHaveAttribute("content", "first");

  revision = "second";
  brokenDeployment = true;
  await page.reload();
  await expect(release).toHaveAttribute("content", "first");
  await expect.poll(() => brokenStylesheetRequests).toBeGreaterThan(0);
  await expect.poll(cachedHtml).toContain('name="test-release" content="first"');

  brokenDeployment = false;
  await expect.poll(async () => {
    await page.reload();
    return cachedHtml();
  }).toContain('name="test-release" content="second"');
  await page.reload();
  await expect(release).toHaveAttribute("content", "second");

  revision = "first";
  await expect.poll(async () => {
    await page.reload();
    return cachedHtml();
  }).toContain('name="test-release" content="first"');
  await context.setOffline(true);
  await page.reload();
  await expect(release).toHaveAttribute("content", "first");
  await expect(page.locator(".archive-intro")).toBeVisible();
});

test("the running and cached releases stay newer than an older server response", async t => {
  const originalVersion = appVersion;
  const context = await browser.newContext();
  t.after(async () => { appVersion = originalVersion; await context.close(); });
  appVersion = "1.10.0";
  const page = await context.newPage();
  await page.goto(origin + appPath + "#/profile");
  await waitForOfflineWorker(page);
  appVersion = "1.9.9";
  await page.locator("#refreshAppVersion").click();
  await expect(page.locator("#appVersionStatus")).toHaveText("当前已运行较新的 v1.10.0");
  await page.reload();
  await expect(page.locator("#appVersionCard h3")).toHaveText("当前版本 v1.10.0");
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator("#appVersionCard h3")).toHaveText("当前版本 v1.10.0");
});

test("profile shows the running release and restarts only after its replacement is cached", async t => {
  t.after(() => { brokenDeployment = false; });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true });
  t.after(() => context.close());
  const page = await context.newPage();
  await page.goto(origin + appPath + "?v=offline-1#/collection");
  await waitForOfflineWorker(page);
  const releaseFiles = await page.locator("script[src], link[rel=stylesheet][href]").count() + 1;
  await page.evaluate(async () => {
    state.records = [MiniInvestment.normalizeRecord({
      id: "release-record", name: "保留收藏", status: "已入库", price: 100, paid: 100,
    })];
    if (!await saveRecords("版本测试")) throw new Error("Failed to seed a record");
  });

  appVersion = "1.0.1";
  brokenDeployment = true;
  await page.locator('#tabbar [data-route="profile"]').click();
  const version = page.locator("#appVersionCard h3");
  const status = page.locator("#appVersionStatus");
  const refresh = page.locator("#refreshAppVersion");
  await expect(version).toHaveText("当前版本 v1.0.0");
  await expect(status).toHaveText("发现新版 v1.0.1，需要重启");
  await expect(refresh).toHaveText("更新并重启");

  await refresh.click();
  await expect(status).toHaveText("新版下载失败，点击重试");
  await expect(version).toHaveText("当前版本 v1.0.0");
  const progress = page.locator("#appUpdateProgress");
  await expect(progress).toHaveAttribute("data-stage", "failed");
  await expect(progress.locator("details")).toHaveAttribute("open", "");
  await expect(progress.locator("li[data-state=failed]")).toContainText("下载失败（HTTP 503）");
  await expect(progress.locator("#appUpdateStatus")).toContainText(`准备到 2 / ${releaseFiles} 项时中断`);
  await expect(progress.locator("li[data-state=discarded]")).toHaveCount(2);
  await expect(progress.locator("li[data-state=ready]")).toHaveCount(0);
  await expect(progress.locator("progress")).toBeHidden();
  assert.equal(await page.evaluate(async prefix => (await caches.keys()).filter(name => name.startsWith(prefix)).length, shellBuildPrefix), 1);
  await expect(refresh).toHaveText("重试更新");

  brokenDeployment = false;
  let releaseStylesheet;
  delayedStylesheet = new Promise(resolve => { releaseStylesheet = resolve; });
  t.after(() => { releaseStylesheet(); delayedStylesheet = undefined; });
  await refresh.click();
  await expect(progress.locator("progress")).toHaveAttribute("max", String(releaseFiles));
  await expect(progress.locator("progress")).toHaveAttribute("value", "2");
  await expect(progress.locator("#appUpdatePercent")).toHaveText(`${Math.floor(200 / releaseFiles)}%`);
  await expect(progress.locator("li[data-state=downloading]")).toContainText("页面样式");
  await expect(version).toHaveText("当前版本 v1.0.0");
  releaseStylesheet();
  delayedStylesheet = undefined;
  await expect(version).toHaveText("当前版本 v1.0.1");
  await expect(status).toHaveText("已是最新版");
  await expect(progress).toBeHidden();
  await expect(page.locator("#toast")).toHaveText("已更新到 v1.0.1");
  await expect(refresh).toHaveText("检查更新");
  assert.match(page.url(), /\?v=offline-1#\/profile$/);
  assert.equal(await page.evaluate(() => state.records[0]?.name), "保留收藏");

  await context.setOffline(true);
  await page.reload();
  await expect(version).toHaveText("当前版本 v1.0.1");
  await expect(status).toHaveText("当前离线，联网后可检查更新");
});

test("older covers recover from one failure or use a saved alternate, and rendered external covers survive offline reopening", async t => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true });
  t.after(() => context.close());
  const page = await context.newPage();
  await page.goto(origin + appPath + "#/collection");
  await waitForOfflineWorker(page);
  const signed = externalOrigin + signedPath;
  const broken = externalOrigin + "/gone.png";
  const original = prefix + "assets/cover-no-longer-available.png";
  await page.evaluate(({signed, broken, original, readyCover}) => {
    state.records = [
      { id: "signed", name: "旧版外链", imageUrl: signed },
      { id: "alternate", name: "保留备用封面", imageUrl: original, catalogCoverImage: readyCover },
      { id: "gone", name: "已失效外链", imageUrl: broken },
    ].map(record => MiniInvestment.normalizeRecord({ ...record, status: "已入库", price: 100, paid: 100 }));
    return saveRecords("旧版封面测试").then(saved => {
      if (!saved) throw new Error("Failed to seed previous collection");
      render();
    });
  }, {signed, broken, original, readyCover});
  const external = page.locator('[data-record-id="signed"]');
  const alternate = page.locator('[data-record-id="alternate"]');
  await expect(external.locator("img.loaded")).toHaveCount(1);
  assert.deepEqual(externalCoverRequests.filter(path => path.startsWith("/signed-cover.png")), [signedPath, signedPath]);
  await expect(alternate.locator("img.loaded")).toHaveAttribute("src", readyCover);
  await expect(page.locator('[data-record-id="gone"] .image-load-failed')).toBeVisible();
  await expect.poll(() => page.evaluate(async url => {
    return (await caches.match(url, { cacheName: "wanwu-mini-rendered-covers-v1" }))?.type;
  }, signed)).toBe("opaque");
  assert.equal(await page.evaluate(async url => Boolean(await caches.match(url)), broken), false);
  assert.equal(await page.evaluate(() => state.records.find(record => record.id === "alternate").imageUrl), original);

  await context.setOffline(true);
  await page.reload();
  await expect(external.locator("img.loaded")).toHaveCount(1);
  await expect(alternate.locator("img.loaded")).toHaveAttribute("src", readyCover);
  await expect(page.locator("#collectionImageProgress")).toHaveCount(0);
});

test("checking images from profile includes unvisited covers and recovers missing photos from local history", async t => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true });
  t.after(() => context.close());
  const page = await context.newPage();
  await page.goto(origin + appPath + "#/profile");
  await waitForOfflineWorker(page);
  const late = externalOrigin + lateSignedPath;
  const broken = prefix + "assets/cover-audit-missing.png";
  await page.evaluate(async ({inline, late, broken}) => {
    const id = "historical";
    const makeRecord = (id, imageUrl) => MiniInvestment.normalizeRecord({
      id, name: id, imageUrl, status: "已入库", price: 100, paid: 100,
    });
    state.records = [makeRecord(id, inline)];
    if (!await saveRecords("保留老封面")) throw new Error("Fixture failed");
    state.records = [
      ...Array.from({ length: 103 }, (_, index) => makeRecord("saved-" + index, inline)),
      makeRecord(id, ""),
      makeRecord("unvisited", late),
      makeRecord("unavailable", broken),
      makeRecord("no-source", ""),
    ];
    if (!await saveRecords("收藏数据")) throw new Error("Fixture failed");
  }, {inline:image, late, broken});
  await expect(page.locator("[data-record-id]")).toHaveCount(0);
  await page.locator("#reloadCollectionImages").click();
  const result = page.getByRole("dialog", { name: "封面检查完成" });
  await expect(result).toContainText("已检查 107 张 · 105 张可显示（补回 1 张） · 1 张加载失败 · 1 张未找到原图");
  assert.deepEqual(externalCoverRequests.filter(path => path.startsWith("/unvisited-cover.png")), [lateSignedPath, lateSignedPath]);
  await expect(page.locator("#collectionCoverStatus")).toHaveCount(0);
  await result.getByRole("button", { name: "确定" }).click();
  await expect(result).toHaveCount(0);
  assert.equal(await page.evaluate(() => state.records.find(record => record.id === "historical").imageUrl), "");
  await page.locator('[data-list-view="grid"]').click();
  const historical = page.locator('[data-record-id="historical"] img');
  await historical.scrollIntoViewIfNeeded();
  await expect(historical).toHaveClass(/loaded/);
  const unvisited = page.locator('[data-record-id="unvisited"] img');
  await unvisited.scrollIntoViewIfNeeded();
  await expect(unvisited).toHaveClass(/loaded/);
  await context.setOffline(true);
  await page.reload();
  await historical.scrollIntoViewIfNeeded();
  await expect(historical).toHaveClass(/loaded/);
});

test("a recovered legacy cover travels in the downloaded backup and displays after import", async t => {
  const source = await browser.newContext();
  const destination = await browser.newContext();
  t.after(() => Promise.all([source.close(), destination.close()]));
  const page = await source.newPage();
  await page.goto(origin + appPath + "#/profile");
  await page.evaluate(() => window.wanwuReady);
  await page.evaluate(async inline => {
    const record = MiniInvestment.normalizeRecord({
      id: "legacy-backup-cover", name: "历史封面藏品", status: "已入库", price: 20, paid: 20, imageUrl: "",
      date: "2026-01-01", purchaseDate: "2026-01-01", category: "高达模型",
    });
    state.records = [record];
    if (!await saveRecords("保存旧版藏品")) throw new Error("Failed to seed legacy record");
    localStorage.setItem(FULL_BACKUP_KEY, JSON.stringify([{
      createdAt: new Date().toISOString(),
      payload: JSON.stringify({ records: [{ ...record, imageUrl: inline }] }),
    }]));
  }, image);
  await page.locator("#reloadCollectionImages").click();
  const result = page.getByRole("dialog", { name: "封面检查完成" });
  await expect(result).toContainText("补回 1 张");
  await result.getByRole("button", { name: "确定" }).click();
  await page.locator('#tabbar [data-route="profile"]').click();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.locator("#exportBackup").click(),
  ]);
  const archive = await readFile(await download.path());
  assert.equal(JSON.parse(archive).records.find(record => record.id === "legacy-backup-cover").imageUrl, image);

  const imported = await destination.newPage();
  await imported.goto(origin + appPath + "#/profile");
  await imported.evaluate(() => window.wanwuReady);
  imported.once("dialog", dialog => dialog.accept());
  await imported.locator("#backupImportFile").setInputFiles({ name: download.suggestedFilename(), mimeType: "application/json", buffer: archive });
  await expect.poll(() => imported.evaluate(() => state.records.find(record => record.id === "legacy-backup-cover")?.imageUrl)).toBe(image)
    .catch(async error => { throw new Error(await imported.locator("#pageContent").innerText(), { cause: error }); });
  await imported.locator('#tabbar [data-route="collection"]').click();
  await expect(imported.locator('[data-record-id="legacy-backup-cover"] img.loaded')).toHaveCount(1);

  const currentCover = image.replace("image/png;", "image/x-png;");
  assert.equal(await page.evaluate(async url => {
    const saved = operationStore.snapshot;
    const record = { ...saved.records[0], imageUrl: url };
    const { recoveredCovers } = await operationStore.archive({ includeRecoveredCovers: true });
    return (await buildDataArchiveFrom({ snapshot: { ...saved, records: [record] }, recoveredCovers })).records[0].imageUrl;
  }, currentCover), currentCover);
});

test("an incomplete cached release falls back offline and is repaired when checked again", async t => {
  const context = await browser.newContext();
  t.after(() => context.close());
  revision = "first";
  appVersion = "1.0.0";
  const page = await context.newPage();
  const url = origin + appPath;
  await page.goto(url + "#/collection");
  await waitForOfflineWorker(page);
  const prepare = async (target, version) => target.evaluate(version => new Promise(resolve => {
    const channel = new MessageChannel();
    channel.port1.onmessage = ({ data }) => {
      channel.port1.close();
      resolve(data.version);
    };
    navigator.serviceWorker.controller.postMessage({ type: "prepare-app-update", version }, [channel.port2]);
  }), version);

  revision = "second";
  appVersion = "1.0.1";
  assert.equal(await prepare(page, "1.0.1"), "1.0.1");
  const removed = await page.evaluate(async ({ url, prefix }) => {
    const builds = (await caches.keys()).filter(name => name.startsWith(prefix)).sort().reverse();
    const cache = await caches.open(builds[0]);
    const entry = await cache.match(url);
    const dependency = (await cache.keys()).find(request => new URL(request.url).pathname.endsWith("/app.js"));
    return (await entry.text()).includes('name="wanwu-app-version" content="1.0.1"') && await cache.delete(dependency);
  }, { url: url + "index.html", prefix: shellBuildPrefix });
  assert.ok(removed);

  await page.close();
  await context.setOffline(true);
  const reopened = await context.newPage();
  const devtools = await context.newCDPSession(reopened);
  await devtools.send("Network.enable");
  await devtools.send("Network.setCacheDisabled", { cacheDisabled: true });
  await reopened.goto(url + "#/collection");
  await expect(reopened.locator('meta[name="wanwu-app-version"]')).toHaveAttribute("content", "1.0.0");
  await expect(reopened.locator(".archive-intro")).toBeVisible();

  await context.setOffline(false);
  const start = requests.length;
  assert.equal(await prepare(reopened, "1.0.1"), "1.0.1");
  assert.ok(requests.slice(start).some(request => request.includes("/app.js?")));
  await context.setOffline(true);
  await reopened.reload();
  await expect(reopened.locator('meta[name="wanwu-app-version"]')).toHaveAttribute("content", "1.0.1");
  await expect(reopened.locator(".archive-intro")).toBeVisible();
});

test("a successful HTTP response with an empty bundle is rejected, keeping the previous shell readable", async t => {
  const context = await browser.newContext();
  t.after(() => {
    emptyBundle = false;
    return context.close();
  });
  appVersion = "1.0.5";
  const page = await context.newPage();
  await page.goto(origin + appPath + "#/collection");
  await waitForOfflineWorker(page);
  appVersion = "1.0.6";
  emptyBundle = true;
  await page.locator('#tabbar [data-route="profile"]').click();
  await expect(page.locator("#refreshAppVersion")).toHaveText("更新并重启");
  await page.locator("#refreshAppVersion").click();
  await expect(page.locator("#appUpdateProgress li[data-state=failed]")).toContainText("文件校验失败");
  await expect(page.locator("#appVersionCard h3")).toContainText("v1.0.5");
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator("#appVersionCard h3")).toContainText("v1.0.5");

  emptyBundle = false;
  await context.setOffline(false);
  await page.locator("#refreshAppVersion").click();
  await expect(page.locator("#appVersionCard h3")).toContainText("v1.0.6");
});

test("checking the same release repairs an incomplete offline shell without first restarting", async t => {
  const context = await browser.newContext();
  t.after(() => context.close());
  appVersion = "1.0.6";
  const page = await context.newPage();
  await page.goto(origin + appPath + "#/profile");
  await waitForOfflineWorker(page);
  const removed = await page.evaluate(async prefix => {
    const name = (await caches.keys()).find(name => name.startsWith(prefix));
    const cache = await caches.open(name);
    const request = (await cache.keys()).find(key => new URL(key.url).pathname.endsWith("/app.js"));
    return await cache.delete(request);
  }, shellBuildPrefix);
  assert.ok(removed);
  await expect(page.locator("#appVersionStatus")).toHaveText("已是最新版");
  await page.locator("#refreshAppVersion").click();
  await expect(page.locator("#appVersionStatus")).toHaveText("离线资源已修复");
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator("#appVersionCard h3")).toContainText("v1.0.6");
});

test("a different open tab exports recovered cached bytes and the imported image survives a broken source link", async t => {
  const context = await browser.newContext();
  const destination = await browser.newContext();
  t.after(() => {
    readyCoverUnavailable = false;
    return Promise.all([context.close(), destination.close()]);
  });
  const page = await context.newPage();
  await page.goto(origin + appPath + "#/profile");
  await waitForOfflineWorker(page);
  await seedCoverRecord(page, "portable-cover", { historicalCover: readyCover });
  const other = await context.newPage();
  await other.goto(origin + appPath + "#/profile");
  await other.evaluate(() => window.wanwuReady);

  await page.locator("#reloadCollectionImages").click();
  const result = page.getByRole("dialog", { name: "封面检查完成" });
  await expect(result).toContainText("补回 1 张");
  await result.getByRole("button", { name: "确定" }).click();
  const archive = await exportBackup(other);
  assert.equal(JSON.parse(archive).records[0].imageUrl, image);

  readyCoverUnavailable = true;
  const imported = await destination.newPage();
  await imported.goto(origin + appPath + "#/profile");
  await imported.evaluate(() => window.wanwuReady);
  imported.once("dialog", dialog => dialog.accept());
  await imported.locator("#backupImportFile").setInputFiles({ name: "portable-cover.json", mimeType: "application/json", buffer: archive });
  await expect.poll(() => imported.evaluate(() => state.records.find(record => record.id === "portable-cover")?.imageUrl)).toBe(image);
  await imported.locator('#tabbar [data-route="collection"]').click();
  await expect(imported.locator('[data-record-id="portable-cover"] img.loaded')).toHaveCount(1);
});

test("removing a recovered cover persists across reload and another full scan", async t => {
  const context = await browser.newContext();
  t.after(() => context.close());
  const page = await context.newPage();
  await page.goto(origin + appPath + "#/profile");
  await waitForOfflineWorker(page);
  const id = "removed-recovered-cover";
  await seedCoverRecord(page, id, { historicalCover: image });
  await page.locator("#reloadCollectionImages").click();
  const result = page.getByRole("dialog", { name: "封面检查完成" });
  await expect(result).toContainText("补回 1 张");
  await result.getByRole("button", { name: "确定" }).click();

  await page.evaluate(id => navigate("add", { editingId: id }), id);
  await expect(page.locator("#imagePreview img")).toHaveAttribute("src", image);
  await page.locator("#clearImage").click();
  await page.locator("#formSaveButton").click();
  await expect(page.locator("#toast")).toContainText("收藏已更新");
  await expect.poll(() => page.evaluate(() => state.records[0].coverRemoved)).toBe(true);
  await page.reload();
  await page.locator('#tabbar [data-route="profile"]').click();
  await page.locator("#reloadCollectionImages").click();
  await expect(result).toContainText("1 张已手动移除");
  await result.getByRole("button", { name: "确定" }).click();
  await expect(page.locator('[data-record-id="removed-recovered-cover"] img')).toHaveCount(0);
});

test("a late cover scan waits for the collection page before opening the result dialog", async t => {
  const context = await browser.newContext();
  let release;
  t.after(() => {
    release?.();
    delayedCover = undefined;
    return context.close();
  });
  const page = await context.newPage();
  await page.goto(origin + appPath + "#/profile");
  await waitForOfflineWorker(page);
  await seedCoverRecord(page, "delayed-cover", { imageUrl: readyCover });
  delayedCover = new Promise(resolve => { release = resolve; });
  await page.locator("#reloadCollectionImages").click();
  await expect(page.locator("#collectionCoverStatus")).toBeVisible();
  await page.locator('#tabbar [data-route="life"]').click();
  release();
  await expect(page.locator("#toast")).toHaveText("封面检查完成，返回收藏查看结果");
  const result = page.getByRole("dialog", { name: "封面检查完成" });
  await expect(result).toHaveCount(0);
  await page.locator('#tabbar [data-route="collection"]').click();
  await expect(result).toContainText("1 张可显示");
  await result.getByRole("button", { name: "确定" }).click();
  await expect(result).toHaveCount(0);
});
