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

before(async () => {
  server = createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost");
    requests.push(url.pathname + url.search);
    if ([readyCover, repairedCover].includes(url.pathname)) {
      coverRequests.push(url);
      if (url.pathname === repairedCover && !retryAvailable) {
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
    if (req.url !== signedPath || externalCoverRequests.filter(path => path === signedPath).length === 1) {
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
  const cachedHtml = () => page.evaluate(async path => (await caches.match(path))?.text(), origin + appPath + "index.html");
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

test("profile shows the running release and restarts only after its replacement is cached", async t => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true });
  t.after(() => context.close());
  const page = await context.newPage();
  await page.goto(origin + appPath + "?v=offline-1#/collection");
  await waitForOfflineWorker(page);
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
  await expect(refresh).toHaveText("重试更新");

  brokenDeployment = false;
  let releaseStylesheet;
  delayedStylesheet = new Promise(resolve => { releaseStylesheet = resolve; });
  t.after(() => { releaseStylesheet(); delayedStylesheet = undefined; });
  await refresh.click();
  await expect(progress.locator("progress")).toHaveAttribute("max", "16");
  await expect(progress.locator("progress")).toHaveAttribute("value", "2");
  await expect(progress.locator("#appUpdatePercent")).toHaveText("12%");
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
  const late = prefix + "assets/offline-ready.png";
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
