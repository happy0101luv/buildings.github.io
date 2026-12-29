import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(new URL("../../../auto/package.json", import.meta.url));
const { chromium, webkit, devices, expect } = await import("@playwright/test").catch(() => require("@playwright/test"));
const useWebKit = process.env.WORKSPACE_TEST_WEBKIT === "1";
const root = resolve(fileURLToPath(new URL("../", import.meta.url)));
const image = await readFile(new URL("../assets/brand/shoufang-180.png", import.meta.url));
let server, browser, origin;
let disconnect = false;

before(async () => {
  server = createServer(async (request, response) => {
    if (disconnect) {
      request.socket.destroy();
      return;
    }
    const path = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
    const file = resolve(root, `.${path.endsWith("/") ? `${path}index.html` : path}`);
    if (!file.startsWith(root + sep)) return response.writeHead(403).end();
    try {
      const bytes = await readFile(file);
      const mime = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".json": "application/json", ".css": "text/css", ".png": "image/png", ".webp": "image/webp" };
      response.writeHead(200, { "Content-Type": mime[extname(file)] || "application/octet-stream", "Cache-Control": "no-store" }).end(bytes);
    } catch {
      response.writeHead(404).end();
    }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
  browser = await (useWebKit ? webkit : chromium).launch();
});

after(async () => {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
});

async function contextFor(t, options) {
  const context = await browser.newContext({
    ...(useWebKit ? devices["iPhone 13"] : {}),
    viewport: { width: 390, height: 844 }, locale: "zh-CN", timezoneId: "Asia/Shanghai",
    ...options,
  });
  t.after(() => context.close());
  return context;
}

async function open(context, section) {
  const page = await context.newPage();
  const entry = {
    buyer: "/buyer/?workspace=1&view=mini",
    my: "/mini%20program/workspace.html?workspace=1&view=mini#/profile",
    wanwu: "/mini%20program/workspace.html?workspace=1&view=mini#/dashboard",
  };
  await page.goto(origin + (entry[section] || "/?view=mini"));
  if (!section) return page;
  if (section === "buyer") await expect(page.locator("#recordList")).toHaveAttribute("aria-busy", "false");
  else {
    await page.waitForFunction(() => Boolean(window.wanwuReady));
    await page.evaluate(() => window.wanwuReady);
  }
  return page;
}

async function seedOrder(page) {
  const order = await page.evaluate(async () => {
    const { normalizeRecord } = await import("./records.js");
    const { saveRecord } = await import("./workspace-records.js");
    return saveRecord(normalizeRecord({ id: crypto.randomUUID(), name: "审计样例订单", buyer: "测试买家", sold: true, channel: "xianyu",
      recipient: "测试收件人", phone: "13800000000", address: "测试花园 A7 栋", purchaseDate: "2025-12-24", dealDate: "2026-01-02",
      shippedDate: "2026-01-03", confirmedDate: "2026-01-06", payoutDate: "2026-01-07", cost: 49500, price: 60000,
      payoutAmount: 59640, expectedFee: 360, sellerPostage: 0, mailMode: "collect", shippingBasis: "by-method" }));
  });
  await page.reload();
  await expect(page.locator(".card-title")).toHaveText(order.name);
  return order;
}

async function editOrder(page) {
  await page.locator(".card-title").click();
  await page.locator("#editRecord").click();
  await page.locator("#editor summary").filter({ hasText: "备注与售后" }).click();
}

async function saveOrder(page) {
  await page.locator("#saveRecord").click();
  await expect(page.locator("#editor")).toBeHidden();
  await page.locator("[data-close=orderDetail]").click();
}

test("an after-sales flag preserves earnings and dated refunds update one order across periods", async t => {
  const context = await contextFor(t);
  const buyer = await open(context, "buyer");
  await seedOrder(buyer);
  const account = await open(context, "my");
  await editOrder(buyer);
  await buyer.locator('[name="afterSale"]').check();
  await saveOrder(buyer);
  await expect(buyer.locator("#profitValue")).toHaveText("+¥101.40");
  await expect(buyer.locator(".record-card").getByText("售后待处理", { exact: true })).toBeVisible();
  await editOrder(buyer);
  await buyer.locator("#addAfterSaleEntry").click();
  await buyer.locator("[data-adjustment-amount]").fill("20");
  await buyer.locator("[data-adjustment-date]").fill("2026-02-03");
  await saveOrder(buyer);
  await expect(buyer.locator("#profitValue")).toHaveText("+¥81.40");
  const totals = () => account.evaluate(() => {
    const rows = allLifeExpenses();
    return [rows.length, ...["2025-12", "2026-01", "2026-02"].map(period => {
      const { payment, revenue, buyerRefund, profit } = collectionLedger.totals(rows, period);
      return [payment, revenue, buyerRefund, profit];
    })];
  });
  await expect.poll(totals).toEqual([1, [49500, 0, 0, 0], [0, 59640, 0, 10140], [0, 0, 2000, -2000]]);
});

test("a later matching manual expense links to Buyer once and My updates in another page", async t => {
  const context = await contextFor(t);
  await seedOrder(await open(context, "buyer"));
  const account = await open(context, "my");
  const editor = await open(context, "wanwu");
  await editor.evaluate(() => navigate("life-add"));
  const form = editor.locator("#lifeExpenseForm");
  await form.locator('[name="name"]').fill("审计样例订单");
  await form.locator('[data-life-pick="收藏"]').click();
  await form.locator('[name="amount"]').fill("495");
  await form.locator('[name="date"]').evaluate(input => { input.value = "2025-12-24"; input.dispatchEvent(new Event("change")); });
  await editor.locator("#formSaveButton").click();
  await editor.getByRole("dialog", { name: "已有一笔相同的买手付款" }).getByRole("button", { name: "返回关联" }).click();
  const link = form.locator('[name="collectionPaymentRef"]');
  await expect(link.locator("option").last()).toContainText("买手购入");
  await link.selectOption({ index: 1 });
  await editor.locator("#formSaveButton").click();
  await expect(account.locator(".data-backup-status")).toContainText("1 笔支出");
  assert.equal(await account.evaluate(() => collectionLedger.totals(allLifeExpenses()).payment), 49500);
  await account.getByRole("button", { name: "买手订单 · 1 单" }).click();
  await account.getByRole("button", { name: "查看 审计样例订单" }).click();
  await expect(account.locator("#workspaceTabMy")).toHaveAttribute("aria-current", "page");
  await account.locator("#headerBack").click();
  await expect(account.locator("#pageTitle")).toHaveText("买手订单");
  await account.locator("#headerBack").click();
  await expect(account.locator("#pageTitle")).toHaveText("我的");
});

async function downloadBackup(page, option) {
  await page.locator("#backupContent").selectOption(option);
  const pending = page.waitForEvent("download");
  await page.locator("#exportBackup").click();
  return readFile(await (await pending).path());
}

test("portable snapshots restore original versions and redacted copies exclude shipping details", async t => {
  const context = await contextFor(t);
  const account = await open(context, "my");
  for (const amount of [32, 39, 42]) await account.evaluate(async amount => {
    await persistAllData(state.records, [{ id: "history-expense", name: "样例支出", category: "食", amount, date: "2026-12-20" }], "审计模拟");
    render();
  }, amount);
  const archive = await downloadBackup(account, "history");
  const target = await open(await contextFor(t), "my");
  await target.locator("#backupImportFile").setInputFiles({ name: "history.json", mimeType: "application/json", buffer: archive });
  await target.locator("[data-workspace-confirm]").click();
  await expect(target.locator("#toast")).toContainText("3 个历史版本");
  await target.locator("#workspaceTabMy").click();
  await target.locator("#backupHistory").click();
  const dialog = target.locator("#backupHistoryDialog");
  await expect(dialog.getByRole("option", { name: /来自备份/ })).toHaveCount(3);
  const options = dialog.locator("select option").filter({ hasText: /1 笔支出.*来自备份/ });
  const option = await options.first().getAttribute("value");
  await dialog.locator("select").selectOption(option);
  await dialog.getByRole("button", { name: "恢复所选版本" }).click();
  await target.locator("[data-workspace-confirm]").click();
  await expect(target.locator("#toast")).toContainText("已恢复上版");
  assert.ok([32, 39].includes(await target.evaluate(() => state.lifeRecords[0].amount)));

  const buyer = await open(context, "buyer");
  await seedOrder(buyer);
  await expect(account.locator(".data-backup-status")).toContainText("1 单买手订单");
  const redacted = JSON.parse(await downloadBackup(account, "redacted"));
  assert.equal(redacted.redactedBuyerContact, true);
  assert.equal(redacted.buyerOrders[0].cost, 49500);
  for (const field of ["recipient", "phone", "address"]) assert.equal(Object.hasOwn(redacted.buyerOrders[0], field), false);
  assert.deepEqual(redacted.operationLogs, []);
});

test("Buyer restores edited text and unsaved receipts and recognizes address-first shipping text", async t => {
  const buyer = await open(await contextFor(t), "buyer");
  await buyer.locator("#newRecord").click();
  const name = buyer.getByRole("textbox", { name: /商品名/ });
  await name.fill("未保存的测试订单");
  await buyer.locator("#receipts").setInputFiles({ name: "test.png", mimeType: "image/png", buffer: image });
  await expect(buyer.locator("#receiptCount")).toHaveText("1 / 5 张");
  await buyer.reload();
  await expect(name).toHaveValue("未保存的测试订单");
  await expect(buyer.locator("#receiptCount")).toHaveText("1 / 5 张");
  const { parseShippingDetails } = await import("../buyer/shipping-address.mjs");
  assert.deepEqual(parseShippingDetails("深圳市测试花园A7栋904 陈小明 13800000000"), {
    recipient: "陈小明", phone: "13800000000", address: "深圳市测试花园A7栋904",
  });
});

test("the standalone entry and both modules open offline without the HTTP cache", async t => {
  const context = await contextFor(t);
  const home = await open(context);
  await home.waitForFunction(() => navigator.serviceWorker.controller);
  disconnect = true;
  t.after(() => { disconnect = false; });
  if (!useWebKit) await context.setOffline(true);
  const cold = await context.newPage();
  if (!useWebKit) {
    const cdp = await context.newCDPSession(cold);
    await cdp.send("Network.enable");
    await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
  }
  await cold.goto(`${origin}/`);
  const logo = cold.locator("#wanwuEntry img");
  await expect.poll(() => logo.evaluate(img => img.naturalWidth)).toBeGreaterThan(0);
  await cold.locator("#buyerEntry").click();
  await expect(cold.locator("#recordList")).toHaveAttribute("aria-busy", "false");
  await expect(cold.getByText("还没有交易记录")).toBeVisible();
  await cold.locator("#workspaceHome").click();
  await cold.locator("#wanwuEntry").click();
  await expect(cold.locator("#tabbar")).toBeVisible();
  await expect(cold.locator("#pageTitle")).toHaveText("总览");
  await cold.locator("#floatingAdd").click();
  await expect(cold.locator(".ant-picker-input input").first()).toBeVisible();
  await cold.locator("#workspaceHome").click();
  await cold.locator("#myEntry, #workspaceTabMy").click();
  await expect(cold.locator("#pageTitle")).toHaveText("我的");
});

test("top-level navigation keeps Buyer filters and restores the mobile tab geometry", async t => {
  const context = await contextFor(t);
  const page = await open(context);
  const home = page.locator("#wanwuEntry img");
  await expect.poll(() => home.evaluate(img => img.naturalWidth)).toBeGreaterThan(0);
  await expect(page.locator("#buyerEntry strong")).toHaveCSS("color", "rgb(255, 254, 250)");

  await page.locator("#buyerEntry").click();
  await expect(page).toHaveURL(/\/buyer\//);
  await expect(page.locator("#recordList")).toHaveAttribute("aria-busy", "false");
  const search = page.locator('input[placeholder="搜商品、买家、店铺或单号"]:visible');
  await expect(page.locator(".buyer-control input").first()).toBeVisible();
  await search.fill("保留筛选");
  await page.goBack();
  await expect(home).toBeVisible();
  await page.goForward();
  await expect(search).toHaveValue("保留筛选");
  await page.locator("#workspaceHome").click();
  await page.locator("#myEntry").click();
  await expect(page.locator("#pageTitle")).toHaveText("我的");
  await expect(page.locator("#workspaceHome")).toBeHidden();
  await expect(page.locator("#exportBackup")).toBeVisible();
  const before = await page.locator("#workspaceTabs").boundingBox();
  await page.locator("#workspaceTabHome").click();
  await expect(page.locator("#switchView")).toBeVisible();
  assert.deepEqual(await page.locator("#workspaceTabs").boundingBox(), before);
  await page.locator("#switchView").click();
  await page.locator("#buyerEntry").click();
  await expect(page.locator("html")).toHaveAttribute("data-view", "web");
  await expect(search).toHaveValue("保留筛选");
  await page.goto(`${origin}/?screen=wanwu`);
  await expect(page.locator("#pageTitle")).toHaveText("总览");
  await expect(page.locator("#tabbar")).toBeVisible();
  assert.equal(await page.locator("#tabbar").evaluate(bar => Math.round(bar.getBoundingClientRect().bottom)), 844);
  assert.equal(await page.locator("#tabbar").evaluate(bar => bar.offsetHeight), 56);
  assert.equal(page.frames().length, 1);
});

test("Buyer offers a retry when a module fails to load", async t => {
  const context = await contextFor(t, { serviceWorkers: "block" });
  const page = await context.newPage();
  const bundle = "**/buyer/app.js?*";
  await page.route(bundle, route => route.abort());
  await page.goto(`${origin}/buyer/?workspace=1&view=mini`);
  await expect(page.locator("#buyerStartup")).toContainText("买手页面资源加载失败");
  await expect(page.locator("#recordList")).toHaveAttribute("aria-busy", "false");
  await expect(page.locator("#workspaceHome")).toBeVisible();
  await page.unroute(bundle);
  await page.locator("#retryBuyerStartup").click();
  await expect(page.getByText("还没有交易记录")).toBeVisible();
  await expect(page.locator("#shipCount")).toHaveText("0");
});

test("a stalled buyer database stops loading, keeps the editor accessible, and can reopen storage", async t => {
  const context = await contextFor(t, { serviceWorkers: "block" });
  await context.addInitScript(() => {
    const open = IDBFactory.prototype.open;
    const success = Object.getOwnPropertyDescriptor(IDBRequest.prototype, "onsuccess");
    IDBFactory.prototype.open = function (name, version) {
      const request = open.call(this, name, version);
      if (!location.pathname.includes("/buyer/") || name !== "wanwu-operation-journal-v1") return request;
      window.buyerStorageOpens = (window.buyerStorageOpens || 0) + 1;
      if (window.buyerStorageOpens > 1) return request;
      Object.defineProperty(request, "onsuccess", {
        set(callback) {
          success.set.call(this, event => { window.releaseBuyerRead = () => callback.call(this, event); });
        },
      });
      return request;
    };
  });
  const page = await context.newPage();
  await page.goto(`${origin}/buyer/?workspace=1&view=mini`);
  await expect(page.locator("#newRecord")).toBeEnabled();
  await page.locator("#newRecord").click();
  await expect(page.locator("#editor")).toBeVisible();
  await page.locator('[data-close="editor"]').click();
  await expect(page.locator("#storageNoticeText")).toHaveText("本机记录读取超时，请重试。");
  await expect(page.locator("#recordList")).toHaveAttribute("aria-busy", "false");
  await expect(page.locator("#shipCount")).toHaveText("—");
  await page.locator("#retryRecords").click();
  await page.evaluate(() => window.releaseBuyerRead());
  await expect(page.getByText("还没有交易记录")).toBeVisible();
  await expect(page.locator("#shipCount")).toHaveText("0");
  assert.equal(await page.evaluate(() => window.buyerStorageOpens), 2);
});
