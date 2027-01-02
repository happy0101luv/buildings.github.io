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
  await buyer.locator("#profitPeriod").selectOption("2026-02");
  await expect(buyer.locator("#profitValue")).toHaveText("−¥20.00");
  await buyer.locator("#periodOrders").click();
  await expect(buyer.locator("#periodSummary")).toContainText("1 单 · 本期净收益 −¥20.00");
  await expect(buyer.locator("#periodRows")).toContainText("2026-02-03 · 售后退款 −¥20.00");
  await buyer.locator("[data-close=periodBoard]").click();
  await expect(buyer.locator("#profitPeriod")).toHaveValue("2026-02");
  await buyer.locator("#profitPeriod").selectOption("2026-01");
  await expect(buyer.locator("#profitValue")).toHaveText("+¥101.40");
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
  await buyer.locator("[data-remove-photo]").click();
  await expect(buyer.locator("#receiptCount")).toHaveText("0 / 5 张");
  await buyer.reload();
  await expect(name).toHaveValue("未保存的测试订单");
  await expect(buyer.locator("#receiptCount")).toHaveText("0 / 5 张");
  await buyer.locator("#receipts").setInputFiles({ name: "replacement.png", mimeType: "image/png", buffer: image });
  await expect(buyer.locator("#receiptCount")).toHaveText("1 / 5 张");
  await buyer.reload();
  await expect(buyer.locator("#receiptCount")).toHaveText("1 / 5 张");
  await buyer.locator("#saveRecord").click();
  await expect(buyer.locator("#editor")).toBeHidden();
  await buyer.reload();
  await buyer.locator(".card-title").click();
  await expect(buyer.locator(".detail-receipts img")).toHaveCount(1);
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
  assert.equal(await page.locator("#tabbar").evaluate(bar => bar.offsetHeight), 46);
  assert.equal(page.frames().length, 1);
});

test("Buyer can filter while controls load and keeps the active input through enhancement", async t => {
  const context = await contextFor(t, { serviceWorkers: "block" });
  const page = await context.newPage();
  let release;
  const paused = new Promise(resolve => { release = resolve; });
  const requested = page.waitForRequest("**/buyer/controls.js?*");
  const filterTop = () => page.locator("#filters").evaluate(el => el.getBoundingClientRect().top);
  let top;
  await page.route("**/buyer/controls.js?*", async route => {
    await paused;
    await route.continue();
  });
  await page.goto(origin + "/buyer/?workspace=1&view=mini", { waitUntil: "domcontentloaded" });
  await requested;
  try {
    await expect(page.locator("#recordList")).toHaveAttribute("aria-busy", "false");
    await page.locator("#channelFilter").selectOption("xianyu");
    await page.locator("#search").fill("模型");
    top = await filterTop();
    await expect(page.locator("#recordList")).toContainText("没有符合条件");
  } finally { release(); }
  await page.evaluate(() => import(document.querySelector("[data-buyer-controls]").href).then(() => true));
  await expect(page.locator("#search")).toBeFocused();
  await page.keyboard.type("123");
  await page.locator("#search").blur();
  await expect(page.locator(".search-field .buyer-control input").first()).toHaveValue("模型123");
  await expect(page.locator(".channel-field .ant-select")).toContainText("闲鱼");
  // The native and enhanced toolbars must occupy the same grid row.
  assert.equal(await filterTop(), top, "enhancement must not move the filters");
});

test("Buyer keeps native editing and discard protection when enhanced styles fail", async t => {
  const context = await contextFor(t, { serviceWorkers: "block" });
  await context.route("**/buyer/controls.css?*", route => route.abort());
  const page = await open(context, "buyer");
  await page.locator("#newRecord").click();
  const name = page.locator("#editorForm [name=name]");
  await name.fill("模型");
  await page.locator("[data-close=editor]").click();
  await page.locator("[data-workspace-cancel]").click();
  await expect(name).toHaveValue("模型");
  await page.locator("[data-close=editor]").click();
  await page.locator("[data-workspace-confirm]").click();
  await expect(page.locator("#editor")).not.toBeVisible();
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

test("a manual purchase stays single before settlement, after reload and after later settlement", async t => {
  const context = await contextFor(t, { serviceWorkers: "block" });
  const buyer = await open(context, "buyer");
  const page = await open(context, "my");
  const expense = () => page.evaluate(() => savingsExpenseTotal("2026-02"));
  await page.evaluate(async () => {
    await persistAllData([], [{ id: "manual", name: "模型 A", category: "收藏", amount: 320, date: "2026-02-10" }], "新增支出");
    render();
  });
  const saved = await buyer.evaluate(async () => {
    const { normalizeRecord } = await import("./records.js");
    const { saveRecord } = await import("./workspace-records.js");
    return saveRecord(normalizeRecord({ id: crypto.randomUUID(), name: "模型 A", purchaseDate: "2026-02-10", cost: 32000 }));
  });
  await page.locator('[data-go="buyer-orders"]').click();
  await page.locator(".buyer-ledger-card").click();
  assert.equal(await expense(), 320);
  await page.locator('input[name="links"]').check();
  await page.locator('select[name="choice"]').selectOption("link");
  await page.locator('[data-buyer-review] button[type=submit]').click();
  await expect(page.locator("[data-buyer-review]")).toHaveCount(0);
  assert.equal(await expense(), 320);
  await page.reload();
  await expect(page.locator("[data-unlink-order]")).toBeVisible();
  assert.equal(await expense(), 320);
  await buyer.evaluate(async id => {
    const { getRecordDetail, saveRecord } = await import("./workspace-records.js");
    const before = await getRecordDetail(id);
    await saveRecord({ ...before, sold: true, buyer: "测试", channel: "xianyu", dealDate: "2026-03-01", shippedDate: "2026-03-02",
      confirmedDate: "2026-03-05", payoutDate: "2026-03-07", price: 42000, payoutAmount: 42000, expectedFee: 0,
      sellerPostage: 0, mailMode: "collect", shippingBasis: "by-method" });
  }, saved.id);
  await expect.poll(() => page.evaluate(() => collectionLedger.totals(allLifeExpenses(), "2026-03").profit)).toBe(10000);
  assert.equal(await expense(), 320);
  await page.locator("[data-unlink-order]").click();
  await page.getByRole("dialog").getByRole("button", { name: "解除合并" }).click();
  await expect.poll(expense).toBe(640);
});

test("an estimated payout date alone cannot settle an order, and a verified amount survives re-editing", async t => {
  const page = await open(await contextFor(t), "buyer");
  const id = await page.evaluate(async () => {
    const { normalizeRecord } = await import("./records.js");
    const { saveRecord } = await import("./workspace-records.js");
    const record = await saveRecord(normalizeRecord({ id: crypto.randomUUID(), name: "模型 B", purchaseDate: "2026-02-10", cost: 32000,
      sold: true, buyer: "买家", channel: "xianyu", dealDate: "2026-03-01", shippedDate: "2026-03-02", confirmedDate: "2026-03-05",
      price: 42000, mailMode: "collect", shippingBasis: "by-method", feeBasis: "xianyu-estimate", payoutBasis: "calculated" }));
    return record.id;
  });
  await page.reload();
  const enter = async (name, value) => {
    await page.locator(".card-title").click();
    await page.locator("#editRecord").click();
    await page.locator('[name="' + name + '"]').evaluate((input, value) => {
      input.value = value;
      for (const name of ["input", "change"]) input.dispatchEvent(new Event(name, { bubbles: true }));
    }, value);
    await saveOrder(page);
  };
  const summary = () => page.evaluate(async id => {
    const { accounting, getRecordDetail } = await import("./workspace-records.js");
    const facts = accounting(await getRecordDetail(id));
    return [facts.needsReceipt, facts.posted, facts.profit];
  }, id);
  await enter("payoutDate", "2026-03-07");
  assert.deepEqual(await summary(), [true, false, null]);
  await expect(page.locator("#reviewCount")).toHaveText("1");
  await enter("verifiedPayout", "415");
  assert.deepEqual(await summary(), [false, true, 9500]);
  await enter("price", "430");
  assert.deepEqual(await summary(), [false, true, 9500]);
});

test("collection handoff retains the original payment and the ledger can explain its source", async t => {
  const context = await contextFor(t, { serviceWorkers: "block" });
  const page = await open(context, "wanwu");
  await page.evaluate(async () => {
    const item = MiniInvestment.prepareRecord({ id: "source-a", name: "模型 C", category: "高达模型", quantity: 1,
      status: "已入库", price: 320, paid: 320, date: "2026-02-10" }, null, "2026-02-10");
    await persistAllData([item], [], "收藏购入");
    navigate("record-detail", { kind: "collection", id: item.id });
  });
  await page.locator("[data-buyer-handoff]").click();
  await expect(page.locator("#originItem")).toHaveValue("source-a");
  await expect(page.locator('[name="name"]')).toHaveValue("模型 C");
  await page.locator("#saveRecord").click();
  await expect(page.locator("#editor")).toBeHidden();
  await page.getByRole("link", { name: "返回原页" }).click();
  await expect(page.locator("[data-buyer-handoff]")).toContainText("买手已留单 · 打开关联买手订单");
  await expect(page.getByRole("button", { name: "加入闲鱼待卖" })).toHaveCount(0);
  const account = await open(context, "wanwu");
  await account.locator("#yearSelect").selectOption("2026");
  await account.locator('[data-statement="paid"]').click();
  await expect(account.locator("#ledgerYearSelect")).toHaveValue("2026");
  await expect(account.locator("#ledgerRows")).toContainText("藏品 ¥320 · 买手 ¥0 · 手工 ¥0");
  assert.equal(await account.evaluate(() => state.buyerOrders[0].collectionId), "source-a");
  await account.locator("#ledgerSource").selectOption("collection");
  await expect(account.locator("#ledgerRows .expense-card")).toHaveCount(1);
});

test("home tasks open the matching Buyer filter, and a buyer-only ledger has a dashboard", async t => {
  const context = await contextFor(t, { serviceWorkers: "block" });
  const buyer = await open(context, "buyer");
  await buyer.evaluate(async () => {
    const { normalizeRecord } = await import("./records.js");
    const { saveRecord } = await import("./workspace-records.js");
    await saveRecord(normalizeRecord({ id: crypto.randomUUID(), name: "待发货样例", purchaseDate: "2026-02-10", cost: 32000,
      sold: true, channel: "xianyu", buyer: "买家", price: 42000, dealDate: "2026-03-01" }));
  });
  const home = await open(context);
  await expect(home.locator(".home-tasks")).toContainText("1 单待发货");
  await home.locator(".home-tasks a").first().click();
  await expect(home.locator('#filters [data-filter="ship"]')).toHaveAttribute("aria-pressed", "true");
  const page = await open(context, "wanwu");
  await page.locator("#yearSelect").selectOption("2026");
  await expect(page.locator(".annual-amount")).toContainText("320");
  await expect(page.locator(".inv-recent")).toContainText("买手 · 待发货");
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
});

test("independent double-purchase, stale edit and backup comparison", async t => {
  const context = await contextFor(t, { serviceWorkers: "block" });
  const b = await open(context, "buyer");
  const saved = await seedOrder(b);
  const page = await open(context, "my");
  const editor = await open(context, "wanwu");
  await editor.evaluate(() => navigate("life-add"));
  const form = editor.locator("#lifeExpenseForm");
  await form.locator('[name="name"]').fill("审计样例订单");
  await form.locator('[data-life-pick="收藏"]').click();
  await form.locator('[name="amount"]').fill("495");
  await form.locator('[name="date"]').evaluate(input => { input.value = "2025-12-24"; input.dispatchEvent(new Event("change")); });
  await editor.locator("#formSaveButton").click();
  await editor.getByRole("dialog", { name: "已有一笔相同的买手付款" }).getByRole("button", { name: "确认为独立支出" }).click();
  const total = () => page.evaluate(() => collectionLedger.totals(allLifeExpenses()).payment);
  await expect.poll(total).toBe(99000);
  const stale = await b.evaluate(async old => {
    const { saveRecord } = await import("./workspace-records.js");
    try { await saveRecord({ ...old, name: "不应覆盖" }); return false; } catch (error) { return error.message.includes("其他页面"); }
  }, saved);
  assert.equal(stale, true);
  const archive = await page.evaluate(() => buildDataArchive());
  const target = await open(await contextFor(t, { serviceWorkers: "block" }), "my");
  const upload = p => p.locator("#backupImportFile").setInputFiles({ name: "copy.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(archive)) });
  await upload(target);
  await target.locator("[data-workspace-confirm]").click();
  await target.locator("[data-buyer-import-confirm]").click();
  await expect.poll(() => target.evaluate(() => collectionLedger.totals(allLifeExpenses()).payment)).toBe(99000);
  archive.buyerOrders[0].address = "新地址保密测试";
  archive.buyerOrders[0].sellerPostage = 1200;
  archive.buyerOrders[0].sellerPostageDate = "2026-01-03";
  await upload(page);
  await page.locator("[data-workspace-confirm]").click();
  const diff = page.locator("[data-buyer-preview-row] details");
  await expect(diff).toContainText("实付运费");
  await expect(diff).toContainText("内容已隐藏");
  await expect(diff).not.toContainText("新地址保密测试");
  await expect(page.locator("[data-buyer-use]")).not.toBeChecked();
  await page.locator("[data-import-cancel]").click();
  assert.equal(await total(), 99000);
});

test("a long life ledger paginates the view while search and category totals cover all records", async t => {
  const page = await open(await contextFor(t, { serviceWorkers: "block" }), "wanwu");
  await page.evaluate(() => {
    state.lifeRecords = Array.from({ length: 3000 }, (_, index) => ({
      id: "l" + index, name: index === 2999 ? "最后一笔" : "午饭", amount: 12, category: "食",
      date: index === 2999 ? "2026-02-01" : "2026-02-02",
    }));
    Object.assign(state, { lifeYear: 2026, lifePeriod: "year", lifeCategory: "食" });
    navigate("life");
  });
  await expect(page.locator("#lifeExpenseResults .expense-card")).toHaveCount(40);
  const meta = page.locator("#lifeExpenseResults .list-meta");
  await expect(meta).toContainText("食类合计 ¥36,000");
  await expect(meta).toContainText("共 3000 笔");
  await expect(meta).toContainText("已加载 40 笔");
  await page.locator("[data-load-rows]").click();
  await expect(page.locator("#lifeExpenseResults .expense-card")).toHaveCount(80);
  await expect(meta).toContainText("已加载 80 笔");
  await page.locator("#lifeSearch").fill("午饭");
  await expect(meta).toContainText("匹配 2999 笔");
  await expect(meta).toContainText("已加载 40 笔");
  await page.locator("#lifeSearch").fill("最后一笔");
  await expect(page.locator("#lifeExpenseResults .expense-card")).toHaveCount(1);
  await expect(page.locator("#lifeExpenseResults")).toContainText("匹配 1 笔 · 支出 ¥12");
  await expect(page.locator("#lifeExpenseResults")).toContainText("最后一笔");
  await expect(meta.locator(".life-progress")).toHaveCount(0);
});

test("collection controls hold their screen position through category, status, view and empty results", async t => {
  const page = await open(await contextFor(t, { serviceWorkers: "block" }), "wanwu");
  await page.evaluate(async () => {
    const date = "2026-03-01";
    const records = Array.from({ length: 32 }, (_, i) => MiniInvestment.prepareRecord({
      id: "item-" + i, name: "模型" + i, date, category: i % 2 ? "高达模型" : "机娘", price: 20, paid: 20, status: "已入库"
    }, null, date));
    await persistAllData(records, [], "位置测试");
    navigate("collection");
  });
  const segment = page.locator("#statusSegment");
  await expect(segment).toBeVisible();
  await page.evaluate(() => content.scrollTo({ top: 180, behavior: "instant" }));
  const y = () => segment.evaluate(element => element.getBoundingClientRect().top);
  const initial = await y();
  for (const [selector, count] of [['[data-category="高达模型"]', 16], ['[data-status="已入库"]', 16],
    ['[data-list-view="grid"]', 16], ['[data-status="待补款"]', 0], ['[data-status="全部"]', 16]]) {
    await page.locator(selector).click();
    await expect(page.locator("#collectionResultCount")).toContainText("当前显示 " + count + " 件");
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    assert.ok(Math.abs(await y() - initial) <= 1, selector);
  }
  const last = page.locator("[data-category]").last();
  await last.scrollIntoViewIfNeeded();
  await last.click();
  await expect(last).toHaveClass(/active/);
  assert.ok(await last.evaluate(el => {
    const button = el.getBoundingClientRect(), bar = el.parentElement.getBoundingClientRect();
    return bar.left <= button.left + 1 && bar.right >= button.right - 1;
  }));
  const top = await page.evaluate(() => content.scrollTop);
  await page.locator("#manageCategories").click();
  await page.locator("#finishCategoryManager").click();
  assert.equal(await page.evaluate(() => content.scrollTop), top);
  await page.reload();
  await expect(last).toHaveClass(/active/);
  await expect(last).toBeInViewport({ ratio: 0.95 });
});

test("collection search drafts survive view changes and navigation without changing results", async t => {
  const page = await open(await contextFor(t, { serviceWorkers: "block" }), "wanwu");
  await page.evaluate(async () => {
    const date = "2026-03-01";
    await persistAllData(["甲", "乙"].map((name, i) => MiniInvestment.prepareRecord({
      id: "model-" + i, name, date, category: "高达模型", price: 30, paid: 30, status: "已入库"
    }, null, date)), [], "搜索草稿");
    navigate("collection");
  });
  const search = page.locator("#collectionSearch");
  const count = page.locator("#collectionResultCount");
  const rows = page.locator(".record-list [data-record-id]");
  await search.fill("甲");
  await page.locator("[data-list-view=grid]").click();
  await expect(count).toHaveText("点搜索更新结果");
  await expect(rows).toHaveCount(2);
  await page.locator("#collectionSearchButton").click();
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("甲");
  await search.fill("乙");
  await page.locator("#manageCategories").click();
  await page.locator("#finishCategoryManager").click();
  await page.locator('[data-category="高达模型"]').click();
  await page.locator('[data-status="已入库"]').click();
  await expect(rows.first()).toContainText("甲");
  await rows.first().click();
  await expect(page.locator(".inv-detail")).toBeVisible();
  await page.locator("#headerBack").click();
  await expect(search).toHaveValue("乙");
  await expect(rows.first()).toContainText("甲");
  await page.reload();
  await expect(search).toHaveValue("乙");
  await expect(count).toContainText("点搜索更新结果");
  await expect(count.locator(".applied-query")).toHaveText("当前搜索：甲");
  await expect(rows.first()).toContainText("甲");
  await search.press("Enter");
  await expect(rows.first()).toContainText("乙");
  await expect(count).toHaveText("当前显示 1 件");
  await search.fill("");
  await expect(rows).toHaveCount(2);
  await expect(search).toBeFocused();
});

test("month activity opens the full collection without changing previous archive history", async t => {
  const page = await open(await contextFor(t, { serviceWorkers: "block" }));
  await page.locator("#wanwuEntry").click();
  await page.waitForFunction(() => Boolean(window.wanwuReady));
  await page.evaluate(() => window.wanwuReady);
  await page.evaluate(async () => {
    const date = MiniInvestment.today();
    await persistAllData(["甲", "乙"].map((name, i) => MiniInvestment.prepareRecord({
      id: "model-" + i, name, date, category: i ? "其他" : "机娘", price: 30, paid: 30, status: "已入库"
    }, null, date)), [], "本月新增");
    navigate("collection");
  });
  const search = page.locator("#collectionSearch");
  await page.locator("[data-list-view=grid]").click();
  await page.locator('[data-status="待补款"]').click();
  await page.locator('[data-category="机娘"]').click();
  await search.fill("甲");
  await search.press("Enter");
  await search.fill("草稿");
  await page.evaluate(() => workspaceHomeLink.click());
  await page.locator("[data-activity=collection]").click();
  await page.locator("#activitySearch").fill("乙");
  await expect(page.locator(".activity-summary")).toContainText("匹配 1 件");
  await page.locator("[data-go=collection]").click();
  await expect(search).toHaveValue("");
  await expect(page.locator("#collectionResultCount")).toHaveText("当前显示 2 件");
  await expect(page.locator(".showcase-item")).toHaveCount(2);
  await expect(page.locator("[data-status].active")).toHaveText("全部");
  await expect(page.locator("[data-category].active")).toHaveText("全部分类");
  await page.goBack();
  await expect(page.locator("#activitySearch")).toHaveValue("乙");
  await page.goBack();
  await expect(page.locator("[data-activity=collection]")).toBeVisible();
  await page.goBack();
  await expect(page.locator("[data-status].active")).toHaveText("待补款");
  await expect(page.locator("[data-category].active")).toHaveText("机娘");
  await expect(search).toHaveValue("草稿");
  assert.equal(await page.evaluate(() => state.collectionSearch), "甲");
  await page.goForward();
  await page.goForward();
  await page.goForward();
  await expect(page.locator("#collectionResultCount")).toHaveText("当前显示 2 件");
});

test("all life bills from month activity clear stale year, category and text without altering Back", async t => {
  const page = await open(await contextFor(t, { serviceWorkers: "block" }));
  await page.locator("#wanwuEntry").click();
  await page.waitForFunction(() => Boolean(window.wanwuReady));
  await page.evaluate(() => window.wanwuReady);
  const lastYear = await page.evaluate(async () => {
    const date = MiniInvestment.today();
    const year = String(Number(date.slice(0, 4)) - 1);
    await persistAllData([], [
      { id: "rent", name: "房租", date: year + "-12-02", amount: 800, category: "住" },
      { id: "food", name: "午饭", date, amount: 19, category: "食" },
      { id: "metro", name: "地铁", date, amount: 5, category: "行" }
    ], "全部账单");
    navigate("life");
    return year;
  });
  const year = page.locator("#lifeYearSelect");
  const search = page.locator("#lifeSearch");
  await year.selectOption(lastYear);
  await page.locator('[data-life-category="住"]').click();
  await search.fill("房租");
  await expect(page.locator("#lifeExpenseResults")).toContainText("匹配 1 笔");
  await page.locator("#workspaceHome").click();
  await page.locator("[data-activity=life]").click();
  await expect(page.locator(".activity-summary")).toContainText("共 2 笔");
  await page.locator("[data-go=life]").click();
  await expect(year).toHaveValue("all");
  await expect(search).toHaveValue("");
  await expect(page.locator("[data-life-category].active")).toHaveText("全部");
  await expect(page.locator(".expense-card")).toHaveCount(3);
  await page.goBack();
  await page.goBack();
  await page.goBack();
  await expect(year).toHaveValue(lastYear);
  await expect(search).toHaveValue("房租");
  await expect(page.locator("[data-life-category].active")).toHaveText("住");
});

test("month activity keeps the latest settled position and loaded pages on reload", async t => {
  const page = await open(await contextFor(t, { serviceWorkers: "block" }), "wanwu");
  await page.evaluate(async () => {
    await persistAllData([], Array.from({ length: 47 }, (_, i) => ({
      id: "metro-" + i, name: "地铁" + i, amount: 5, date: "2026-04-01", category: "行"
    })), "滚动测试");
    location.hash = "#/life?activity=2026-04";
  });
  await page.locator("#activitySearch").fill("地铁");
  await page.locator("[data-load-rows=activity]").click();
  await expect(page.locator(".expense-card")).toHaveCount(47);
  await page.evaluate(() => content.scrollTo({ top: 1000, behavior: "instant" }));
  await page.waitForFunction(() => history.state?.scrollTop === 1000, null, { timeout: 5000 });
  await page.reload();
  await expect(page.locator("#activitySearch")).toHaveValue("地铁");
  await expect(page.locator(".expense-card")).toHaveCount(47);
  await page.waitForFunction(() => content.scrollTop === 1000, null, { timeout: 5000 });
});

test("list add actions stay above amounts on tall phones and open the intended form", async t => {
  const page = await open(await contextFor(t, { serviceWorkers: "block" }), "wanwu");
  await page.evaluate(async () => {
    const date = "2026-12-03";
    const records = Array.from({ length: 20 }, (_, i) => MiniInvestment.prepareRecord({
      id: "r" + i, name: "模型" + i, category: "其他", price: 320, paid: 320, status: "已入库", date
    }, null, date));
    await persistAllData(records, records.map((_, i) => ({
      id: "e" + i, name: "地铁" + i, amount: 5, date, category: "行"
    })), "列表位置测试");
    state.lifeYear = 2026;
  });
  const add = page.locator("#floatingAdd");
  for (const route of ["life", "collection", "life?activity=2026-12", "collection?activity=2026-12"]) {
    await page.evaluate(route => { location.hash = "#/" + route; }, route);
    const life = route.startsWith("life");
    await expect(page.locator(route.includes("?") ? "#activitySearch" : life ? "#lifeSearch" : "#collectionSearch")).toBeVisible();
    await expect(add).toHaveAccessibleName(life ? "新增支出" : "新增收藏");
    for (const [width, height] of [[320, 710], [390, 844], [430, 932]]) {
      await page.setViewportSize({ width, height });
      await page.evaluate(() => content.scrollTo({ top: 65, behavior: "instant" }));
      assert.ok(await add.evaluate(el => {
        const box = el.getBoundingClientRect();
        return box.width >= 44 && box.height >= 44 && box.bottom <= document.querySelector("#pageContent").getBoundingClientRect().top
          && el.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2));
      }), route + " at " + width);
    }
    await add.click();
    await expect(page.locator(life ? "#lifeExpenseForm" : "#collectionForm")).toBeVisible();
    await page.goBack();
    await expect(add).toBeVisible();
  }
});

test("category manager fits scrolled screens, keeps focus and disappears on navigation", async t => {
  const context = await contextFor(t, { serviceWorkers: "block", hasTouch: true, viewport: { width: 360, height: 690 } });
  const page = await open(context, "wanwu");
  await page.evaluate(async () => {
    const date = "2026-04-03";
    const records = Array.from({ length: 31 }, (_, i) => MiniInvestment.prepareRecord({
      id: "m" + i, name: "模型" + i, category: "系列" + i, price: 10, paid: 10, status: "已入库", date
    }, null, date));
    await persistAllData(records, [], "分类测试", MiniProgramData.normalizeCategoryConfig([], records, DEFAULT_COLLECTION_CATEGORIES));
    navigate("collection");
    content.scrollTo({ top: 190, behavior: "instant" });
  });
  const manage = page.locator("#manageCategories");
  const dialog = page.locator("#categoryManagerBackdrop");
  const close = page.locator("#closeCategoryManager");
  const done = page.locator("#finishCategoryManager");
  await manage.tap();
  await expect(close).toBeFocused();
  await expect(close).toHaveCSS("outline-style", "none");
  for (const button of [close, done]) await expect(button).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Shift+Tab");
  await expect(done).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(close).toBeFocused();
  await expect(close).toHaveCSS("outline-style", "solid");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(manage).toBeFocused();
  assert.equal(await page.evaluate(() => content.scrollTop), 190);

  await manage.press("Enter");
  const list = page.locator(".category-manager-list");
  const tail = list.locator("[data-category-visibility]").last();
  await tail.scrollIntoViewIfNeeded();
  const top = await list.evaluate(el => el.scrollTop);
  assert.ok(top > 0);
  await tail.press("Enter");
  await expect(tail).toHaveAttribute("aria-pressed", "true");
  await expect(tail).toBeFocused();
  assert.equal(await list.evaluate(el => el.scrollTop), top);
  await list.locator('[data-category-move="-1"]').last().press("Enter");
  await expect(page.getByRole("button", { name: "上移 系列30", exact: true })).toBeFocused();
  await done.click();
  await expect(page.locator('[data-category="系列30"]')).toHaveCount(0);
  await manage.tap();
  await page.goBack();
  await expect(dialog).toBeHidden();
  await page.locator("[data-route=collection]").click();
  await expect(manage).toBeVisible();
  await expect(dialog).toBeHidden();
});

test("profile collection entry opens by Enter or Space and still works by pointer", async t => {
  const page = await open(await contextFor(t, { serviceWorkers: "block" }), "my");
  const link = page.locator(".portrait-link");
  await expect(link).toHaveAccessibleName("打开收藏库");
  for (const key of ["Enter", "Space"]) {
    await link.press(key);
    await expect(page.locator("#collectionSearch")).toBeVisible();
    await page.goBack();
    await expect(link).toBeVisible();
  }
  await link.click();
  await expect(page.locator("#collectionSearch")).toBeVisible();
});

test("ledger holds filters still and reviews only visible checks when a search narrows history", async t => {
  const page = await open(await contextFor(t, { serviceWorkers: "block", hasTouch: true }), "wanwu");
  await page.evaluate(async () => {
    const rows = Array.from({ length: 12 }, (_, i) => collectionLedger.migrateRecord({
      id: "legacy-" + i, name: "历史藏品" + i, category: "其他", series: "旧档", status: "已卖出",
      quantity: 1, price: 520, paid: 520, soldPrice: 514, date: "2026-12-03"
    }));
    await persistAllData(rows, [], "历史核对测试");
    Object.assign(state.ledger, { year: 2026, month: 12 });
    navigate("collection-ledger");
  });
  const search = page.locator("#ledgerSearch");
  await expect(search).toBeVisible();
  await page.evaluate(() => content.scrollTo({ top: 230, behavior: "instant" }));
  const position = () => page.locator("[data-ledger-filter=all]").evaluate(el => el.getBoundingClientRect().top);
  const top = await position();
  await page.locator("[data-ledger-filter=paid]").tap();
  assert.equal(await position(), top);
  await page.locator("#ledgerSource").selectOption("buyer");
  await expect(page.locator("[data-clear-ledger-source]")).toBeVisible();
  assert.equal(await position(), top);
  await page.locator("[data-clear-ledger-source]").tap();
  await expect(page.locator("#ledgerSource")).toHaveValue("");
  await page.locator("[data-ledger-filter=history]").tap();
  const checked = page.locator("[data-ledger-review]:checked");
  const batch = page.locator("#ledgerHistoryBatch");
  await page.getByLabel("选择 历史藏品2", { exact: true }).check();
  await page.getByLabel("选择 历史藏品3", { exact: true }).check();
  await search.fill("未匹配");
  await expect(batch).toBeDisabled();
  await page.locator("[data-clear-ledger-search]").press("Enter");
  await expect(search).toBeFocused();
  await expect(checked).toHaveCount(2);
  await search.fill("历史藏品3");
  await expect(checked).toHaveCount(1);
  await batch.click();
  await expect(page.locator(".ledger-review-fields")).toHaveCount(1);
  await expect(page.locator(".ledger-review-fields")).toContainText("历史藏品3");
});

test("activity clears empty searches in place and distinguishes no matches from no sales", async t => {
  const page = await open(await contextFor(t, { serviceWorkers: "block", hasTouch: true }), "wanwu");
  for (const route of ["life", "collection", "buyer-orders"]) {
    await page.evaluate(route => { location.hash = "#/" + route + "?activity=2026-12"; }, route);
    const search = page.locator("#activitySearch");
    await expect(page.locator(".month-activity [data-go=" + route + "]")).toBeVisible();
    await search.fill("查不到");
    await expect(page.locator("#activityResults")).not.toContainText("暂无成交");
    await page.locator("[data-clear-activity-search]").press("Enter");
    await expect(search).toBeFocused();
    await expect(search).toHaveValue("");
    await expect(page.locator(".month-activity")).toHaveAttribute("data-month", "2026-12");
    await expect(page.locator("[data-clear-activity-search]")).toHaveCount(0);
  }
  await page.locator("#activitySearch").fill("不存在");
  await page.locator("[data-go=buyer-orders]").tap();
  await page.locator(".buyer-orders-page [data-clear-activity-search]").tap();
  await expect(page.locator("#activitySearch")).toHaveValue("");
  await expect(page.locator("#activitySearch")).not.toBeFocused();
});

test("dashboard retains the report period on reload and the active tab holds its position", async t => {
  const page = await open(await contextFor(t, { serviceWorkers: "block", hasTouch: true }), "wanwu");
  await page.evaluate(async () => {
    const date = MiniInvestment.today();
    await persistAllData([MiniInvestment.prepareRecord({
      id: "sample", name: "模型", category: "其他", price: 110, paid: 110, status: "已入库", date
    }, null, date)], [], "总览测试");
    render();
    rememberRouteState();
  });
  const year = page.locator("[data-dashboard-period=year]");
  const month = page.locator("[data-dashboard-period=month]");
  await page.evaluate(() => content.scrollTo({ top: 60, behavior: "instant" }));
  await year.tap();
  assert.equal(await page.evaluate(() => content.scrollTop), 60);
  await month.press("Enter");
  await expect(month).toBeFocused();
  await expect(month).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Tab");
  await expect(page.locator(".annual-report-title [data-statement]")).toBeFocused();
  await page.reload();
  await expect(month).toHaveAttribute("aria-pressed", "true");
});

test("life keeps loaded rows for the active period and keyboard selection leads to the month", async t => {
  const page = await open(await contextFor(t, { serviceWorkers: "block", hasTouch: true }), "wanwu");
  await page.evaluate(async () => {
    const date = "2026-12-03";
    await persistAllData([], Array.from({ length: 81 }, (_, i) => ({
      id: "ride-" + i, name: "地铁" + (i + 1), date, amount: 5, category: "行"
    })), "账期分页测试");
    Object.assign(state, { lifeYear: 2026, lifeCategory: "行", lifeMonth: 12 });
    navigate("life");
  });
  const more = page.locator("[data-load-rows=life]");
  const rows = page.locator(".expense-card");
  await more.tap();
  await expect(rows).toHaveCount(80);
  await page.locator("[data-life-period=year]").tap();
  await expect(rows).toHaveCount(80);
  const monthly = page.locator("[data-life-period=month]");
  await monthly.press("Enter");
  await expect(monthly).toHaveAttribute("aria-pressed", "true");
  await expect(rows).toHaveCount(40);
  await page.keyboard.press("Tab");
  await expect(page.locator("#lifeMonthSelect")).toBeFocused();
  await more.tap();
  await monthly.tap();
  await expect(rows).toHaveCount(80);
});

test("collection clear by keyboard allows typing again while a touch does not reopen search", async t => {
  const page = await open(await contextFor(t, { serviceWorkers: "block", hasTouch: true }), "wanwu");
  await page.evaluate(async () => {
    const date = "2026-12-03";
    await persistAllData([MiniInvestment.prepareRecord({
      id: "model", name: "手办2", category: "其他", price: 30, paid: 30, status: "已入库", date
    }, null, date)], [], "清除搜索测试");
    navigate("collection");
  });
  const search = page.locator("#collectionSearch");
  for (const id of ["clearCollectionSearch", "clearCollectionFilters"]) {
    await search.fill("未匹配");
    await search.press("Enter");
    await page.locator("#" + id).press("Enter");
    await expect(search).toBeFocused();
    await page.keyboard.type("2");
    await expect(search).toHaveValue("2");
  }
  await page.locator("#clearCollectionSearch").tap();
  await expect(search).toHaveValue("");
  await expect(search).not.toBeFocused();
});

test("activity search ignores hidden IDs and keyboard paging and Back follow the selected row", async t => {
  const page = await open(await contextFor(t, { serviceWorkers: "block" }), "wanwu");
  await page.evaluate(async () => {
    const date = "2026-12-03";
    const rows = Array.from({ length: 81 }, (_, i) => MiniInvestment.prepareRecord({
      id: "record-804d-" + i, name: "玩具" + (i + 1), category: "其他", price: 30, paid: 30, status: "已入库", date
    }, null, date));
    await persistAllData(rows, rows.map((_, i) => ({
      id: "ride-804d-" + i, name: "地铁" + (i + 1), date, amount: 5, category: "行"
    })), "键盘测试");
  });
  for (const route of ["life", "collection"]) {
    await page.evaluate(route => { location.hash = "#/" + route + "?activity=2026-12"; }, route);
    const search = page.locator("#activitySearch");
    const rows = page.locator(route === "life" ? "#activityResults [data-expense-id]" : "#activityResults [data-record-id]");
    await search.fill("804d");
    await expect(rows).toHaveCount(0);
    await search.fill("80");
    await expect(rows).toHaveCount(1);
    await expect(rows.first().locator("h3")).toContainText("80");
    await search.fill("2026-12");
    await expect(rows).toHaveCount(40);
    const more = page.locator("[data-load-rows=activity]");
    await more.press("Enter");
    await expect(rows.nth(40)).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(rows.nth(41)).toBeFocused();
    await rows.nth(42).press("Space");
    await expect(page.locator(route === "life" ? "#lifeExpenseForm" : ".inv-detail")).toBeVisible();
    await page.goBack();
    await expect(rows.nth(42)).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(rows.nth(43)).toBeFocused();
    await more.press("Space");
    await expect(rows.nth(80)).toBeFocused();
    await expect(more).toHaveCount(0);
  }
});

test("failed mini worker installation rejects promptly without waiting for controllerchange", async t => {
  const page = await open(await contextFor(t, { serviceWorkers: "block" }), "my");
  const result = await page.evaluate(async () => {
    const service = new EventTarget();
    service.controller = { scriptURL: new URL("/workspace-offline.js", location.href).href };
    const worker = Object.assign(new EventTarget(), { state: "installing" });
    const registration = { installing: worker };
    const test = () => prepareProfileUpdate(service, "1.0.1", registration).catch(error => error.message);
    const pending = test();
    worker.state = "redundant";
    worker.dispatchEvent(new Event("statechange"));
    return Promise.race([
      Promise.all([pending, test()]),
      new Promise(resolve => setTimeout(() => resolve("timeout"), 1000))
    ]);
  });
  assert.deepEqual(result, ["离线资源安装失败，请重试更新", "离线资源安装失败，请重试更新"]);
});

test("month activity searches normalize full-width names and combine words across fields", async t => {
  const page = await open(await contextFor(t, { serviceWorkers: "block" }), "wanwu");
  await page.evaluate(async () => {
    const date = "2026-04-01";
    const record = MiniInvestment.prepareRecord({ id: "c1", name: "ＲＸ－７８", quantity: 2, series: "模型",
      category: "其他", status: "已入库", date, price: 320, paid: 320 }, null, date);
    await persistAllData([record], [
      { id: "e1", date, name: "ＣＡＦＥ１２ 午餐", amount: 28, category: "食", note: "中山公园" },
      { id: "e2", date, name: "午餐", amount: 9, category: "食", note: "车站" },
    ], "隔离测试");
  });
  await page.evaluate(() => { location.hash = "#/life?activity=2026-04"; });
  const search = page.locator("#activitySearch");
  await search.fill("cafe12");
  await expect(page.locator(".activity-summary")).toContainText("匹配 1 笔 · 支出 ¥28");
  await search.fill("中山公园　午餐");
  await expect(page.locator(".activity-summary")).toContainText("匹配 1 笔 · 支出 ¥28");
  await page.evaluate(() => { location.hash = "#/collection?activity=2026-04"; });
  await expect(page.locator(".archive-intro h2")).toContainText("新增收藏");
  await search.fill("2026-04 模型 rx-78");
  await expect(page.locator(".activity-summary")).toContainText("匹配 2 件 · 实付净额 ¥320");
  await page.locator("[data-go=collection]").click();
  for (const query of ["模型 rx-78", "rx-78 模型", "rx-78 2026.04.01", "2026-04 模型 rx-78", "2026 年 4 月 rx-78"]) {
    await page.locator("#collectionSearch").fill(query);
    await page.locator("#collectionSearchButton").click();
    await expect(page.locator("#collectionResultCount")).toContainText("当前显示 2 件");
  }
  await page.evaluate(() => { location.hash = "#/life?activity=2026-04"; });
  await search.fill("2026年4月1日 中山公园");
  await expect(page.locator(".activity-summary")).toContainText("匹配 1 笔 · 支出 ¥28");
  await page.evaluate(() => { Object.assign(state, { lifeYear: 2026, lifePeriod: "year", lifeCategory: "食" }); });
  await page.locator("[data-go=life]").click();
  for (const query of ["2026-04-01 中山公园", "中山公园 2026.4.1", "cafe12 2026/4/1", "2026-04 中山公园", "２０２６年４月 cafe12"]) {
    await page.locator("#lifeSearch").fill(query);
    await expect(page.locator("#lifeExpenseResults .list-meta")).toContainText("匹配 1 笔 · 支出 ¥28");
  }
  await page.locator("#lifeSearch").fill("2026-04-02");
  await expect(page.locator("#lifeExpenseResults .list-meta")).toContainText("匹配 0 笔");
});

test("life search and a subsequent period change both survive a reload", async t => {
  const page = await open(await contextFor(t, { serviceWorkers: "block" }), "wanwu");
  await page.evaluate(async () => {
    const rows = ["2025-01-08", "2026-01-08", "2026-04-02"].map((date, i) =>
      ({ id: "search-" + i, name: "午饭", category: "食", date, amount: 10 }));
    await persistAllData([], rows, "搜索测试");
    Object.assign(state, { lifeYear: 2026, lifePeriod: "year", lifeCategory: "食" });
    navigate("life");
  });
  const search = page.locator("#lifeSearch");
  const results = page.locator("#lifeExpenseResults .list-meta");
  await search.fill("午饭");
  await expect(results).toContainText("匹配 2 笔");
  await page.reload();
  await page.evaluate(() => window.wanwuReady);
  await expect(search).toHaveValue("午饭");
  await expect(results).toContainText("匹配 2 笔");
  await page.locator('[data-life-period="month"]').click();
  await page.locator("#lifeMonthSelect").selectOption("1");
  await page.locator("#lifeYearSelect").selectOption("2025");
  await page.reload();
  await page.evaluate(() => window.wanwuReady);
  await expect(page.locator(".life-card-title")).toContainText("2025 年 01 月");
  await expect(search).toHaveValue("午饭");
  await expect(results).toContainText("匹配 1 笔");
});

test("life filters clear independently while keeping the year, month and keyword", async t => {
  const page = await open(await contextFor(t, { serviceWorkers: "block", viewport: { width: 320, height: 700 } }), "wanwu");
  await page.evaluate(() => {
    state.lifeRecords = [{ id: "alone", date: "2026-04-01", category: "食", name: "咖啡", amount: 12 }];
    Object.assign(state, { lifeYear: 2026, lifePeriod: "month", lifeMonth: 4, lifeCategory: "住" });
    navigate("life");
  });
  const results = page.locator("#lifeExpenseResults");
  const search = page.locator("#lifeSearch");
  await expect(results).toContainText("所选期间没有「住」类流水");
  const showAll = results.getByRole("button", { name: "查看全部分类" });
  assert.ok(await showAll.evaluate(button => button.getBoundingClientRect().bottom <= content.getBoundingClientRect().bottom));
  await search.fill("咖啡");
  await expect(results).toContainText("「住」分类中没有匹配的流水");
  await results.getByRole("button", { name: "查看全部分类" }).click();
  await expect(search).toHaveValue("咖啡");
  await expect(results.locator(".expense-card")).toHaveCount(1);
  await page.locator('[data-life-category="住"]').click();
  await results.getByRole("button", { name: "清除搜索" }).click();
  await expect(search).toHaveValue("");
  await expect(results).toContainText("所选期间没有「住」类流水");
  await expect(page.locator('#lifeSegment .active')).toHaveText("住");
  await expect(page.locator(".life-card-title")).toContainText("2026 年 04 月");
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth || content.scrollWidth > content.clientWidth), false);
});

test("mobile overview keeps navigation at the bottom and opens real monthly cash entries", async t => {
  const context = await contextFor(t, { serviceWorkers: "block", viewport: { width: 430, height: 932 } });
  await context.clock.setFixedTime(new Date("2026-01-20T04:00:00Z"));
  await seedOrder(await open(context, "buyer"));
  const page = await open(context, "wanwu");
  await page.evaluate(async () => {
    const record = MiniInvestment.prepareRecord({ id: "monthly", name: "限定模型", category: "高达模型", quantity: 4,
      status: "已入库", price: 320, paid: 320, date: "2026-01-11" }, null, "2026-01-11");
    const expenses = ["2026-01-03", "2026-01-02", "2025-12-31"].map((date, index) =>
      ({ id: "manual" + index, date, amount: 10, name: "配件" + index, category: "收藏" }));
    await persistAllData([record], [...expenses, { id: "food", date: "2026-01-15", name: "晚饭", amount: 12, category: "食" }], "测试");
    render();
  });
  await expect(page.locator(".inv-recent-empty")).toContainText("暂无待办");
  const rows = page.locator(".cash-row");
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText("限定模型");
  await expect(rows.last()).toContainText("买手到账");
  await expect(rows.last()).toContainText("+¥596.40");
  await expect(page.locator(".cash-summary strong")).toHaveText(["¥340", "+¥101.40", "¥238.60"]);
  for (const [width, height] of [[320, 640], [390, 844], [430, 980], [430, 932]]) {
    await page.setViewportSize({ width, height });
    const tab = await page.locator("#tabbar").boundingBox();
    const scroll = await page.locator("#pageContent").boundingBox();
    const plus = await page.locator("#floatingAdd").boundingBox();
    const card = await page.locator(".dashboard-cash").boundingBox();
    assert.equal(tab.y + tab.height, height);
    assert.equal(scroll.y + scroll.height, tab.y);
    assert.ok(plus.y + plus.height <= card.y);
    if (width >= 390) assert.ok(card.y + card.height <= tab.y);
  }
  await rows.last().click();
  await expect(page.locator("[data-buyer-detail]")).toContainText("审计样例订单");
  await page.locator("#headerBack").click();
  await rows.first().click();
  await expect(page.locator(".inv-detail")).toContainText("限定模型");
  await page.locator("#headerBack").click();
  await page.locator("[data-month-ledger=paid]").click();
  await expect(page.locator("#ledgerMonthSelect")).toHaveValue("1");
  await expect(page.locator("#ledgerYearSelect")).toHaveValue("2026");
  assert.equal(await page.evaluate(() => state.ledger.filter), "paid");
  await page.locator("#headerBack").click();
  await page.locator("[data-dashboard-period=month]").click();
  await expect(page.locator(".cash-summary")).toHaveCount(0);
  await expect(rows).toHaveCount(4);
  await rows.last().click();
  await expect(page.locator("#lifeExpenseForm")).toBeVisible();
  assert.equal(await page.evaluate(() => state.editingExpenseId), "manual1");
});

test("home counts and all drill-down links roll over at Shanghai month boundaries without writes", async t => {
  const context = await contextFor(t, { serviceWorkers: "block", timezoneId: "America/Los_Angeles" });
  await context.clock.setFixedTime(new Date("2026-12-31T15:59:35Z"));
  const page = await open(context, "wanwu");
  await page.evaluate(async () => {
    const life = ["2026-12-31", "2027-01-01", "2027-01-01"].map((date, i) =>
      ({ id: "month-" + i, name: "咖啡", category: "食", amount: 10, date }));
    await persistAllData([], life, "跨年记录");
    navigate("workspace-home");
  });
  const revision = await page.evaluate(() => operationStore.revision);
  const standalone = await open(context);
  for (const tab of [page, standalone]) await expect(tab.locator(".home-activity b")).toHaveText(["1", "0", "0"]);
  await context.clock.setFixedTime(new Date("2026-12-31T16:00:05Z"));
  for (const tab of [page, standalone]) {
    await tab.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await expect(tab.locator(".home-activity b")).toHaveText(["2", "0", "0"]);
    for (const section of ["life", "collection", "buyer-orders"]) {
      await expect(tab.locator('[data-activity="' + section + '"]')).toHaveAttribute("href", /activity=2027-01$/);
    }
  }
  assert.equal(await page.evaluate(() => operationStore.revision), revision);
  await context.clock.setFixedTime(new Date("2027-01-31T16:01:00Z"));
  await page.locator("[data-activity=life]").click();
  await expect(page.locator(".archive-intro h2")).toContainText("2027 年 02 月生活记账");
});

test("Home activity shows an empty month, counts quantities and links only to that month's entries", async t => {
  const context = await contextFor(t, { serviceWorkers: "block" });
  await context.clock.setFixedTime(new Date("2026-01-20T04:00:00Z"));
  const page = await open(context, "wanwu");
  await page.locator("#workspaceHome").click();
  await expect(page.locator(".home-activity b")).toHaveText(["0", "0", "0"]);
  await expect(page.locator(".home-tasks")).toContainText("暂无待办");
  await seedOrder(await open(context, "buyer"));
  await page.reload();
  await page.waitForFunction(() => Boolean(window.wanwuReady));
  await page.evaluate(() => window.wanwuReady);
  await page.evaluate(async () => {
    const records = ["2026-01-08", "2025-12-29"].map((date, i) => MiniInvestment.prepareRecord({
      id: "test" + i, name: "模型" + i, category: "高达模型", quantity: 4,
      status: "已入库", price: 80, paid: 80, date,
    }, null, date));
    const life = ["2026-01-08", "2026-01-17", "2025-12-29"].map((date, i) =>
      ({ id: "l" + i, date, category: "食", amount: 20, name: "午饭" + i }));
    await persistAllData(records, life, "测试");
    render();
  });
  const panel = page.locator(".home-activity");
  await expect(panel.locator("b")).toHaveText(["2", "4", "1"]);
  for (const [route, title, selector, count] of [
    ["life", "生活记账", ".expense-card", 2], ["collection", "新增收藏", ".record-card", 1], ["buyer-orders", "买手成交", ".buyer-ledger-card", 1],
  ]) {
    await page.goto(origin + "/?view=mini");
    await expect(panel.locator("b")).toHaveText(["2", "4", "1"]);
    await expect(panel).not.toContainText("¥");
    await panel.locator('[data-activity="' + route + '"]').click();
    await expect(page.locator(".archive-intro h2")).toContainText("2026 年 01 月" + title);
    await expect(page.locator(selector)).toHaveCount(count);
    await page.locator(selector).first().click();
    await expect(page.locator("#headerBack")).toBeVisible();
    await page.locator("#headerBack").click();
    await expect(page.locator(selector)).toHaveCount(count);
    if (route === "collection") await expect(page.locator(".record-main")).toContainText("4 件");
    if (route === "buyer-orders") {
      await page.locator("#headerBack").click();
      await expect(panel).toBeVisible();
      await panel.locator("[data-activity=buyer-orders]").click();
    }
    await page.locator("[data-go=" + route + "]").click();
    await expect(page).toHaveURL(new RegExp("#/" + route + "$"));
  }
});

test("phone navigation uses a compact gesture gap without reducing tap targets or covering content", async t => {
  const context = await contextFor(t, { serviceWorkers: "block", viewport: { width: 430, height: 932 } });
  const page = await open(context);
  async function check(nav, scroll) {
    const bar = page.locator(nav);
    await expect(bar).toBeVisible();
    for (const inset of [0, 8, 34]) {
      const expected = 46 + Math.min(inset, 12);
      await page.evaluate(value => document.documentElement.style.setProperty("--safe-bottom", value + "px"), inset);
      const box = await bar.boundingBox();
      const area = await page.locator(scroll).boundingBox();
      assert.equal(box.height, expected);
      assert.equal(box.y + box.height, 932);
      assert.equal(area.y + area.height, box.y);
      for (const control of await bar.locator("a,button").all()) {
        const target = await control.boundingBox();
        assert.ok(target.height >= 44 && target.width >= 44);
        assert.equal(target.y + target.height, 932 - Math.min(inset, 12));
      }
    }
  }
  await check(".workspace-tabs", ".workspace-home");
  await page.locator("#myEntry").click();
  await check("#workspaceTabs", "#pageContent");
  await page.locator("#workspaceTabHome").click();
  await expect(page.locator("#wanwuEntry")).toBeVisible();
  await check("#workspaceTabs", "#pageContent");
  await page.locator("#wanwuEntry").click();
  await page.locator("[data-route=life]").click();
  await expect(page.locator("#pageTitle")).toHaveText("生活记账");
  await check("#tabbar", "#pageContent");
  await page.locator("#floatingAdd").click();
  await expect(page.locator("#formSaveBar")).toBeVisible();
  const save = await page.locator("#formSaveBar").boundingBox();
  assert.equal(save.y + save.height, (await page.locator("#tabbar").boundingBox()).y);
});

test("Home always shows both cards, including before first use and on a read failure", async t => {
  const context = await contextFor(t, { serviceWorkers: "block", viewport: { width: 430, height: 932 } });
  const page = await open(context);
  const tasks = page.locator(".home-tasks");
  const panel = page.locator(".home-activity");
  await expect(tasks).toContainText("暂无待办");
  await expect(panel.locator("b")).toHaveText(["0", "0", "0"]);
  await expect(panel.locator("a[href]")).toHaveCount(3);
  await expect(panel).toBeInViewport({ ratio: 1 });
  const nav = await page.locator(".workspace-tabs").boundingBox();
  const activity = await panel.boundingBox();
  assert.ok(activity.y + activity.height <= nav.y);
  await page.locator("[data-activity=life]").click();
  await expect(page.locator(".month-activity")).toContainText("这个月暂无记录");
  await page.locator("#workspaceHome").click();
  await expect(tasks).toContainText("暂无待办");
  await expect(panel.locator("b")).toHaveText(["0", "0", "0"]);
  await page.addInitScript(() => {
    const open = indexedDB.open.bind(indexedDB);
    indexedDB.open = (...args) => {
      if (!window.allowRead) throw new Error("storage unavailable");
      return open(...args);
    };
  });
  await page.goto(origin + "/?view=mini");
  await expect(tasks.getByRole("button")).toContainText("重试");
  await expect(panel.locator("b")).toHaveText(["—", "—", "—"]);
  await page.evaluate(() => { window.allowRead = true; });
  await tasks.getByRole("button").click();
  await expect(tasks).toContainText("暂无待办");
  await expect(panel.locator("b")).toHaveText(["0", "0", "0"]);
});

test("Home reads pre-migration activity without creating or replacing the journal", async t => {
  const context = await contextFor(t, { serviceWorkers: "block" });
  const page = await open(context);
  await expect(page.locator(".home-tasks")).toContainText("暂无待办");
  await page.evaluate(() => {
    const date = MiniInvestment.today();
    localStorage.setItem("hangar07-collection-v1", JSON.stringify([
      { id: "toy", name: "模型", price: 42, paid: 42, date, status: "已入库", quantity: 2 },
    ]));
    localStorage.setItem("wanwu-life-expenses-v1", JSON.stringify([
      { id: "food", name: "午餐", amount: 10, category: "食", date },
    ]));
  });
  await page.reload();
  await expect(page.locator(".home-activity b")).toHaveText(["1", "2", "0"]);
  await page.locator("[data-activity=collection]").click();
  await expect(page.locator(".month-activity")).toContainText("模型");
});

test("a partial collection sale reaches all pending entry points without booking the balance", async t => {
  const context = await contextFor(t, { serviceWorkers: "block" });
  await context.clock.setFixedTime(new Date("2026-12-29T04:00:00Z"));
  const page = await open(context, "wanwu");
  await page.evaluate(async () => {
    const base = MiniInvestment.prepareRecord({ id: "sale", name: "待收尾款", category: "高达模型", quantity: 1, status: "已入库",
      price: 320, paid: 320, date: "2026-12-05" });
    const sold = collectionLedger.syncSale(MiniInvestment.updateSale(base, { status: "sold", soldDate: "2026-12-08", soldPrice: 500 }), base);
    const id = collectionLedger.salePaymentState(sold).sale.id;
    await persistAllData([collectionLedger.setReceipt(sold, id, { amount: 200, date: "2026-12-10", partial: true })], [], "首款");
    render();
  });
  await expect(page.locator(".annual-meta")).toContainText("当前 1 项待办");
  await expect(page.locator(".inv-recent")).toContainText("预计还收 ¥300");
  await page.locator(".notice-btn").click();
  await page.locator("[data-receipts]").click();
  await expect(page.locator('[data-receipt-filter="pending"]')).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".receivables-card .big-money")).toHaveText("¥300");
  await expect(page.locator(".receivables-card")).toContainText("已收部分¥200");
  assert.equal(await page.evaluate(() => collectionLedger.totals(allLifeExpenses()).revenue), 20000);
  await page.locator("#workspaceHome").click();
  await expect(page.locator(".home-tasks")).toContainText("1 笔收藏待回款");
  await expect(page.locator(".home-tasks")).not.toContainText("¥");
  await page.locator(".home-tasks a").click();
  await expect(page.locator('[data-receipt-filter="pending"]')).toHaveAttribute("aria-pressed", "true");
  await page.evaluate(async () => {
    const row = state.records[0];
    const paid = collectionLedger.setReceipt(row, collectionLedger.salePaymentState(row).sale.id,
      { amount: 250, date: "2026-12-27", final: true }, { add: true, receiptId: crypto.randomUUID() });
    await persistAllData([paid], [], "少收结清");
    navigate("workspace-home");
  });
  await expect(page.locator(".home-tasks")).toContainText("暂无待办");
  assert.equal(await page.evaluate(() => collectionLedger.totals(allLifeExpenses()).revenue), 45000);
});

test("month activity preserves page size, scroll and entry after editing a later row", async t => {
  const context = await contextFor(t, { serviceWorkers: "block" });
  await context.clock.setFixedTime(new Date("2026-12-29T04:00:00Z"));
  const page = await open(context, "wanwu");
  await page.evaluate(async () => {
    const life = Array.from({ length: 81 }, (_, i) => ({ id: "e" + i, name: "早餐 " + i, amount: 12, category: "食", date: "2026-12-01" }));
    await persistAllData([], life, "手工记录");
    navigate("workspace-home");
  });
  await page.locator("[data-activity=life]").click();
  await expect(page.locator(".month-activity .expense-card")).toHaveCount(40);
  await page.locator("#activitySearch").fill("早餐 80");
  await expect(page.locator(".activity-summary")).toContainText("匹配 1 笔 · 支出 ¥12");
  await expect(page.locator(".month-activity .expense-card")).toHaveCount(1);
  await page.locator("#activitySearch").fill("");
  await page.locator("[data-load-rows=activity]").click();
  await expect(page.locator(".month-activity .expense-card")).toHaveCount(80);
  const last = page.locator(".expense-card").nth(79);
  await last.click();
  await page.locator('#lifeExpenseForm [name="amount"]').fill("16");
  await page.locator("#formSaveButton").click();
  await expect(page.locator(".month-activity .expense-card")).toHaveCount(80);
  await expect(last).toBeInViewport();
  await expect(last).toContainText("¥16");
  await page.goBack();
  await expect(page.locator(".home-activity")).toBeVisible();
});

test("both entry orders require choosing between a voucher and an independent purchase", async t => {
  for (const [first, link] of [["manual", true], ["manual", false], ["collection", true], ["collection", false]]) {
    const context = await contextFor(t, { serviceWorkers: "block" });
    await context.clock.setFixedTime(new Date("2026-12-29T04:00:00Z"));
    const page = await open(context, "wanwu");
    await page.evaluate(async first => {
      const item = MiniInvestment.prepareRecord({ id: "m", name: "模型", category: "其他", quantity: 1,
        status: "已入库", price: 320, paid: 320, date: todayValue() });
      const life = { id: "expense", name: item.name, category: "收藏", amount: 320, date: todayValue() };
      await persistAllData(first === "manual" ? [] : [item], first === "manual" ? [life] : [], "起始记录");
      navigate(first === "manual" ? "add" : "life-add");
    }, first);
    const form = page.locator(first === "manual" ? "#collectionForm" : "#lifeExpenseForm");
    await form.locator("[name=name]").fill("模型");
    if (first === "manual") {
      await form.locator("[name=series]").fill("系列");
      await form.locator("[name=price]").fill("320");
    } else {
      await form.locator('[data-life-pick="收藏"]').click();
      await form.locator("[name=amount]").fill("320");
    }
    await page.locator("#formSaveButton").click();
    await expect(page.locator("[data-workspace-alternate]")).toContainText("合计 ¥320");
    await expect(page.locator("[data-workspace-confirm]")).toContainText("合计 ¥640");
    await page.locator(link ? "[data-workspace-alternate]" : "[data-workspace-confirm]").click();
    await expect(form).toHaveCount(0);
    await page.reload();
    await page.waitForFunction(() => Boolean(window.wanwuReady));
    await page.evaluate(() => window.wanwuReady);
    assert.equal(await page.evaluate(() => collectionLedger.totals(allLifeExpenses()).payment), link ? 32000 : 64000);
    await page.evaluate(() => navigate("collection-ledger"));
    await expect(page.locator("#duplicateReview")).toHaveCount(0);
    if (link) {
      await page.locator("#workspaceHome").click();
      await page.locator("[data-activity=life]").click();
      await expect(page.locator(".month-activity")).toContainText("仅作凭证");
      await page.locator("[data-voucher-target]").click();
      await expect(page.locator("#collectionTimeline")).toContainText("模型");
    }
  }
});

test("touch opening leaves the close button quiet while Tab and safe cancellation still work", async t => {
  const context = await contextFor(t, { hasTouch: true, isMobile: true, serviceWorkers: "block" });
  const page = await open(context);
  await page.locator('[data-quick="buyer"]').tap();
  const close = page.locator('[data-close="editor"]');
  await expect(page.locator("#editorTitle")).toBeFocused();
  await expect(close).toHaveCSS("outline-style", "none");
  await page.keyboard.press("Tab");
  await expect(close).toBeFocused();
  await expect(close).toHaveCSS("outline-width", "2px");
  await page.keyboard.press("Enter");
  await expect(page.locator("#editor")).toBeHidden();
  const mini = await open(context, "wanwu");
  await mini.evaluate(() => {
    const trigger = document.body.appendChild(document.createElement("button"));
    trigger.style.cssText = "position:fixed;top:10px;left:10px;z-index:10000";
    trigger.id = "testConfirm";
    trigger.textContent = "确认测试";
    trigger.onclick = async () => { window.answer = await WorkspaceDialog.confirm({ title: "测试", danger: true, confirmText: "删除" }); };
  });
  await mini.locator("#testConfirm").tap();
  const cancel = mini.locator("[data-workspace-cancel]");
  await expect(cancel).toBeFocused();
  await expect(cancel).toHaveCSS("outline-style", "none");
  await mini.keyboard.press("Tab");
  await expect(mini.locator("[data-workspace-confirm]")).toBeFocused();
  await mini.keyboard.press("Shift+Tab");
  await expect(cancel).toHaveCSS("outline-style", "solid");
  await mini.keyboard.press("Enter");
  await mini.waitForFunction(() => window.answer === false);
});

test("Home buyer shortcut applies once and clearing list filters preserves the profit period", async t => {
  const context = await contextFor(t, { serviceWorkers:"block" });
  const page = await open(context, "buyer");
  await seedOrder(page);
  await page.goto(origin + "/buyer/?workspace=1&view=mini&todo=confirm");
  await expect(page.locator("#filters [data-filter=confirm]")).toHaveAttribute("aria-pressed","true");
  await page.locator("#profitPeriod").selectOption("2026-01");
  await page.locator("#filters [data-filter=settled]").click();
  const search = page.locator('.buyer-control input[placeholder="搜商品、买家、店铺或单号"]');
  await search.fill("没有此商品");
  await expect(page.locator("#recordList")).toHaveAttribute("aria-busy", "false");
  await page.reload();
  await expect(page.locator("#filters [data-filter=settled]")).toHaveAttribute("aria-pressed","true");
  await expect(search).toHaveValue("没有此商品");
  await page.locator("#recordList [data-reset]").click();
  await expect(page.locator("#recordList")).toHaveAttribute("aria-busy", "false");
  await expect(page.locator("#profitPeriod")).toHaveValue("2026-01");
  await expect(search).toHaveValue("");
  await expect(page.locator("#filters [data-filter=all]")).toHaveAttribute("aria-pressed","true");
});

test("the saved settlement period survives Home and is cleared when missing", async t => {
  const context = await contextFor(t, { serviceWorkers: "block" });
  const page = await open(context, "buyer");
  await seedOrder(page);
  await page.locator("#profitPeriod").selectOption("2026-01");
  await page.locator("#workspaceHome").click();
  await page.locator("#buyerEntry").click();
  await expect(page.locator("#profitPeriod")).toHaveValue("2026-01");
  await page.locator("#profitPeriod").selectOption("");
  await page.reload();
  await expect(page.locator("#recordList")).toHaveAttribute("aria-busy", "false");
  await expect(page.locator("#profitPeriod")).toHaveValue("");
  await page.addInitScript(() => sessionStorage.setItem("buyer-workspace-list", JSON.stringify({period:"2001-12"})));
  await page.reload();
  await expect(page.locator("#toast")).toContainText("已切回全部账期");
  await expect(page.locator("#profitPeriod")).toHaveValue("");
});

test("payment chooser cancels cleanly, links the second of two identical payments or records a separate purchase", async t => {
  for (const independent of [false, true]) {
    const context = await contextFor(t, { serviceWorkers: "block" });
    const page = await open(context, "wanwu");
    await page.evaluate(async () => {
      const rows = ["北店", "南店"].map((series,index) => MiniInvestment.prepareRecord({ id: "model-" + index, name: "模型",
        category: "其他", series, quantity: 1, status: "已入库", price: 320, paid: 320, date: todayValue() }));
      await persistAllData(rows, [], "同名原付款");
      navigate("life-add");
    });
    const form = page.locator("#lifeExpenseForm");
    await form.locator("[name=name]").fill("模型");
    await form.locator('[data-life-pick="收藏"]').click();
    await form.locator("[name=amount]").fill("320");
    await page.locator("#formSaveButton").click();
    await expect(page.locator("[data-workspace-alternate]")).toBeDisabled();
    await page.locator("[data-workspace-cancel]").click();
    assert.equal(await page.evaluate(() => state.lifeRecords.length), 0);
    await page.locator("#formSaveButton").click();
    const row = page.locator(".payment-choice").nth(1);
    await expect(row).toContainText("南店");
    await row.locator("summary").click();
    await expect(row.locator("details p")).toContainText("model-1");
    if (!independent) await row.locator("input").check();
    await page.locator(independent ? "[data-workspace-confirm]" : "[data-workspace-alternate]").click();
    await page.waitForFunction(() => state.lifeRecords.length === 1 && !operationSaving);
    await page.reload();
    await page.waitForFunction(() => Boolean(window.wanwuReady));
    const result = await page.evaluate(async () => {
      await window.wanwuReady;
      return [state.lifeRecords[0].collectionPaymentRef || "", collectionLedger.totals(allLifeExpenses()).payment,
        MiniBuyerBackup.duplicateReview(state.buyerOrders, allLifeExpenses()).payments.length];
    });
    if (!independent) assert.match(result[0], /^collection:model-1:payment:/);
    assert.deepEqual(result.slice(1), [independent ? 96000 : 64000, 0]);
  }
});

test("a new handoff never steals a different item's draft and a blank sale count cannot consume stock", async t => {
  const context = await contextFor(t, { serviceWorkers: "block" });
  const page = await open(context, "wanwu");
  await page.evaluate(async () => {
    const records = ["甲", "乙"].map((name, i) => MiniInvestment.prepareRecord({
      id: "toy-" + i, name, series: "系列", quantity: 3, price: 600, paid: 600, preorderShop: i ? "" : "北店",
      status: "已入库", category: "其他", date: todayValue(),
    }));
    await persistAllData(records, [], "准备草稿");
    navigate("record-detail", { id: "toy-0", kind: "collection" });
  });
  await page.locator("[data-buyer-handoff]").click();
  await expect(page.locator("#editor [name=store]")).toHaveValue("北店");
  await page.locator("#originItem").selectOption("toy-1");
  await expect(page.locator("#editor [name=store]")).toHaveValue("");
  await page.locator("#originItem").selectOption("toy-0");
  await page.locator("[name=collectionUnits]").fill("");
  await page.locator("#saveRecord").click();
  await expect(page.locator("#editorMessage")).toContainText("件数");
  await page.goBack();
  await page.waitForSelector(".inv-detail");
  await page.evaluate(() => navigate("record-detail", { id: "toy-1", kind: "collection" }));
  await page.locator("[data-buyer-handoff]").click();
  await expect(page.locator("#editor [name=name]")).toHaveValue("乙");
  await expect(page.locator("#originItem")).toHaveValue("toy-1");
  await page.locator("#saveRecord").click();
  await expect(page.locator("#editor")).toBeHidden();
  await page.locator("#orderDrafts summary").click();
  await page.locator("#orderDrafts [data-resume-draft]").click();
  await expect(page.locator("#originItem")).toHaveValue("toy-0");
  await expect(page.locator("[name=collectionUnits]")).toHaveValue("");
});

test("payment search preserves the original id and never submits a now hidden match", async t => {
  const page = await open(await contextFor(t, { serviceWorkers: "block" }), "wanwu");
  await page.evaluate(async () => {
    const rows = Array.from({ length: 12 }, (_, i) => MiniInvestment.prepareRecord({
      id: "p-" + (1000 + i), name: "同款", series: "系列" + i, preorderShop: "店铺" + i,
      category: "其他", quantity: 1, status: "已入库", price: 320, paid: 320, date: todayValue(),
    }));
    await persistAllData(rows, [], "筛选付款");
    navigate("life-add");
  });
  const form = page.locator("#lifeExpenseForm");
  await form.locator("[name=name]").fill("同款");
  await form.locator("[data-life-pick=收藏]").click();
  await form.locator("[name=amount]").fill("320");
  await page.locator("#formSaveButton").click();
  const input = page.locator(".payment-filter input"), attach = page.locator("[data-workspace-alternate]");
  await input.fill("店铺11");
  await page.locator(".payment-choice:visible input").check();
  await expect(attach).toContainText("#p-1011");
  await input.fill("系列9");
  await expect(attach).toBeDisabled();
  await input.press("Enter");
  await expect(attach).toBeVisible();
  await input.fill("1007");
  await page.locator(".payment-choice:visible input").check();
  await attach.click();
  await page.waitForFunction(() => !operationSaving && state.lifeRecords.length === 1);
  assert.match(await page.evaluate(() => state.lifeRecords[0].collectionPaymentRef), /^collection:p-1007:payment:/);
});

test("period rows distinguish identical orders, link to their own source and return to the same period", async t => {
  const context = await contextFor(t, { serviceWorkers: "block" });
  const page = await open(context, "wanwu");
  await page.evaluate(async () => {
    const rows = [0, 1].map(i => MiniInvestment.prepareRecord({ id: "source" + i, name: "同名收藏", series: "系列" + i,
      category: "其他", quantity: 1, price: 320, paid: 320, status: "已入库", date: "2026-01-01" }));
    await persistAllData(rows, [], "原藏品");
  });
  await page.goto(origin + "/buyer/?workspace=1&view=mini");
  await page.evaluate(async () => {
    const { normalizeRecord } = await import("./records.js");
    const { saveRecord } = await import("./workspace-records.js");
    for (const i of [0, 1]) await saveRecord(normalizeRecord({ id: crypto.randomUUID(), name: "同名收藏",
      collectionId: "source" + i, purchaseDate: "2026-01-01", cost: 32000, sold: true, channel: "xianyu",
      buyer: "客户" + i, price: 42000, dealDate: "2026-02-01", shippedDate: "2026-02-02",
      confirmedDate: "2026-02-03", payoutDate: "2026-02-04", payoutAmount: 41500,
      sellerPostage: 0, mailMode: "collect", shippingBasis: "by-method" }));
  });
  await page.reload();
  await page.locator("#profitPeriod").selectOption("2026-02");
  await page.locator("#periodOrders").click();
  const row = page.locator("[data-period-record]").filter({ hasText: "客户1" });
  await expect(row.locator(".profit-order-meta")).toContainText("1 件");
  await expect(row).toContainText("订单编号：#");
  await row.click();
  await expect(page.locator("[data-original-item]")).toContainText("藏品编号：#ource1");
  await page.locator("[data-original-item]").click();
  await expect(page.locator(".inv-detail")).toContainText("系列1");
  await page.locator("#headerBack").click();
  await expect(page.locator("#orderDetail")).toBeVisible();
  await expect(page.locator("#orderDetail")).toContainText("客户1");
  await page.locator("[data-close=orderDetail]").click();
  await expect(page.locator("#periodBoard")).toBeVisible();
  await expect(page.locator("#profitPeriod")).toHaveValue("2026-02");
});

test("reselecting a sold batch preserves partial costs and physical return dates even across reload", async t => {
  const context = await contextFor(t, { serviceWorkers: "block" });
  const page = await open(context, "wanwu");
  await page.evaluate(async () => {
    const rows = [0, 1].map(i => MiniInvestment.prepareRecord({ id: "batch-" + i, name: "模型" + i,
      category: "其他", quantity: 3, price: 600, paid: 600, status: "已入库", date: "2026-01-01" }));
    await persistAllData(rows, [], "测试收回件数");
  });
  const buyer = await open(context, "buyer");
  const order = await buyer.evaluate(async () => {
    const { saveRecord } = await import("./workspace-records.js");
    const { normalizeRecord } = await import("./records.js");
    return saveRecord(normalizeRecord({ id: crypto.randomUUID(), name: "模型0", buyer: "测试", collectionId: "batch-0",
      collectionUnits: 2, cost: 40000, purchaseDate: "2026-01-01", sold: true, channel: "xianyu", mailMode: "collect",
      dealDate: "2026-02-01", price: 50000, shippedDate: "2026-02-02", confirmedDate: "2026-02-03",
      payoutDate: "2026-02-04", payoutAmount: 50000, sellerPostage: 0, shippingBasis: "by-method",
      adjustments: [{ id: crypto.randomUUID(), cents: -25000, date: "2026-03-05" }],
      returnedUnits: 1, stockReturns: [{ units: 1, date: "2026-03-10" }] }));
  });
  await buyer.reload();
  await buyer.locator(".card-title").click();
  await expect(buyer.locator("#orderDetail")).toContainText("实物收回 1 件 · 恢复库存成本 ¥200");
  await buyer.locator("#editRecord").click();
  const select = buyer.locator("#originItem");
  if (!await select.isVisible()) await buyer.locator("[data-open-stage=productSection]").click();
  await select.selectOption("batch-1");
  await buyer.locator("#saveRecord").click();
  await expect(buyer.locator("#workspace-dialog-message")).toContainText("原单");
  await buyer.locator("[data-workspace-cancel]").click();
  await buyer.reload();
  await expect(select).toHaveValue("batch-1");
  await select.selectOption("batch-0");
  await expect(buyer.locator("[name=collectionUnits]")).toHaveValue("2");
  const returned = buyer.locator("[name=returnDate0]");
  await expect(returned).toHaveValue("2026-03-10");
  await buyer.locator("#editor .record-extra summary").first().click();
  await returned.fill("");
  await buyer.reload();
  await expect(select).toHaveValue("batch-0");
  await expect(returned).toHaveValue("");
  await buyer.locator("#saveRecord").click();
  await expect(buyer.locator("#editorMessage")).toContainText("实物收回日期");
  await returned.fill("2026-03-10");
  await buyer.locator("#saveRecord").click();
  await expect(buyer.locator("#editor")).toBeHidden();
  assert.equal(await buyer.evaluate(async id => {
    const store = await import("./workspace-records.js");
    return store.accounting(await store.getRecordDetail(id)).profit;
  }, order.id), 5000);
});

test("purchase photos retain their source through reload and can be reviewed before a reassignment", async t => {
  const context = await contextFor(t, { serviceWorkers:"block" });
  const page = await open(context, "wanwu");
  await page.evaluate(async () => {
    const rows = ["first", "second"].map(id => MiniInvestment.prepareRecord({ id, name:id,
      category:"其他", quantity:1, price:320, paid:320, status:"已入库", date:"2026-01-01" }));
    await persistAllData(rows, [], "核对小票归属");
    navigate("record-detail", { kind:"collection", id:"first" });
  });
  await page.locator("[data-buyer-handoff]").click();
  await expect(page.locator("[name=name]")).toHaveValue("first");
  await page.locator("#receipts").setInputFiles({ name:"first.png", mimeType:"image/png", buffer:image });
  await expect(page.locator("#receiptCount")).toHaveText("1 / 5 张");
  await page.locator("#originItem").selectOption("second");
  await page.reload();
  await expect(page.locator("#originItem")).toHaveValue("second");
  await expect(page.locator("#receiptCount")).toHaveText("1 / 5 张");
  await page.locator("#saveRecord").click();
  await expect(page.locator("#workspace-dialog-message")).toContainText("小票 1");
  await page.locator("[data-workspace-cancel]").click();
  await page.locator("#originItem").selectOption("first");
  await page.locator("#saveRecord").click();
  await expect(page.locator("#editor")).toBeHidden();
  await page.reload();
  await expect(page.locator(".card-title")).toHaveText("first");
  await expect(page.locator("#orderDrafts")).toBeHidden();
});

test("an existing order opened through the list resumes its draft and protects stale revisions", async t => {
  const context = await contextFor(t, { serviceWorkers: "block" });
  const page = await open(context, "buyer");
  const order = await seedOrder(page);
  const returnToList = async () => {
    await page.goto(origin + "/?view=mini");
    await page.goto(origin + "/buyer/?workspace=1&view=mini");
    await expect(page.locator("#orderDrafts")).toBeVisible();
  };
  await page.locator(".card-title").click();
  await page.locator("#editRecord").click();
  await page.locator("#editor .record-extra summary").first().click();
  await page.locator('#editor textarea[placeholder^="邮费约定"]:visible').fill("待补原始凭证");
  await returnToList();
  await page.locator(".card-title").click();
  await page.locator("#editRecord").click();
  await expect(page.locator("#editor [name=note]")).toHaveValue("待补原始凭证");
  await returnToList();
  await page.evaluate(async id => {
    const store = await import("./workspace-records.js");
    await store.saveRecord({ ...await store.getRecordDetail(id), note:"另一个页面的备注" });
  }, order.id);
  await page.locator("#orderDrafts summary").click();
  await page.locator("[data-resume-draft]").click();
  await expect(page.locator("#draftNote")).toHaveValue("待补原始凭证");
  await expect(page.locator("#draftComparison")).toContainText("另一个页面的备注");
  await page.locator("#discardDraft").click();
  await page.locator("[data-workspace-confirm]").click();
  await expect(page.locator("#orderDrafts")).toBeHidden();
  assert.equal(await page.evaluate(async id => (await (await import("./workspace-records.js")).getRecordDetail(id)).note, order.id), "另一个页面的备注");
});

test("saving a future plan never posts money and an edited salary updates both projections", async t => {
  const context = await contextFor(t, { serviceWorkers: "block" });
  await context.clock.setFixedTime(new Date("2026-12-15T04:00:00Z"));
  const page = await open(context, "wanwu");
  await page.evaluate(async () => {
    const row = MiniInvestment.prepareRecord({ id:"later", name:"预定", category:"其他", quantity:1,
      status:"预定中", price:1000, paid:200, date:"2026-12-01", dueDate:"2026-12-22", preorderChannel:"淘宝" });
    await persistAllData([row], [], "测试预计储蓄");
    navigate("savings");
  });
  const save = page.locator("#saveSavingsMonth");
  await page.locator("#savingsSalary").fill("7000");
  // December already includes the ¥200 deposit as well as the upcoming ¥800.
  await expect(page.locator("[data-outlook]")).toContainText("6,000.00");
  await save.click();
  await expect(save).toHaveText("编辑本月记录");
  await save.click();
  await page.locator("#confirmSavingsEdit").click();
  await page.locator("#savingsSalary").fill("3000");
  await expect(page.locator("[data-outlook]")).toContainText("2,000.00");
  await page.reload();
  await expect(page.locator("[data-outlook]")).toContainText("2,000.00");
  await page.locator("#cancelSavingsEdit").click();
  await expect(page.locator("[data-outlook]")).toContainText("6,000.00");
  await expect(page.locator("[data-month-expenses]")).toHaveCSS("border-right-width","0px");
  await page.locator("#savingsNextMonth").click();
  await expect(page.locator("#savingsActual")).not.toBeEditable();
  await page.locator("#savingsSalary").fill("9000");
  await save.click();
  await expect(page.locator(".savings-status")).toHaveText("已存计划");
  assert.deepEqual(await page.evaluate(() => [state.savings.transactions.length, state.savings.currentBalance]), [0,0]);
});

test("monthly sales distinguish WeChat receipts and collection receivables include pending buyer orders", async t => {
  const context = await contextFor(t, { serviceWorkers: "block" });
  await context.clock.setFixedTime(new Date("2026-12-15T04:00:00Z"));
  const page = await open(context, "wanwu");
  await page.evaluate(async () => {
    await persistAllData([0, 1].map(i => MiniInvestment.prepareRecord({ id: "model" + i, name: "同款",
      category: "其他", quantity: 1, price: 320, paid: 320, status: "已入库", date: "2026-01-01" })), [], "同款");
  });
  const buyer = await open(context, "buyer");
  const id = await buyer.evaluate(async () => {
    const { normalizeRecord } = await import("./records.js");
    const { saveRecord } = await import("./workspace-records.js");
    const common = { name:"同款", purchaseDate:"2026-01-01", cost:32000, sold:true, dealDate:"2026-12-02",
      shippedDate:"2026-12-03", confirmedDate:"2026-12-04", shippingBasis:"by-method" };
    const first = await saveRecord(normalizeRecord({ ...common, id:crypto.randomUUID(), collectionId:"model0",
      channel:"wechat", wechatState:"received", wechatDate:"2026-12-02", wechatAmount:42000, buyer:"甲买家",
      sellerPostage:2000, courierTotal:2000, mailMode:"included", sellerPostageDate:"2026-12-03" }));
    await saveRecord(normalizeRecord({ ...common, id:crypto.randomUUID(), collectionId:"model1",
      channel:"xianyu", price:50000, expectedFee:500, mailMode:"collect", buyer:"乙买家" }));
    return first.id;
  });
  await page.reload();
  await page.waitForFunction(() => Boolean(window.wanwuReady));
  await page.evaluate(async () => { await window.wanwuReady; navigate("workspace-home"); });
  await page.locator("[data-activity=buyer-orders]").click();
  await expect(page.locator(".activity-summary")).toContainText("成交价合计 ¥500 · 微信实收 ¥420");
  await page.locator("#activitySearch").fill("甲买家");
  await expect(page.locator("#activityResults")).toContainText("甲买家");
  await expect(page.locator("#activityResults [data-copy-number]")).toHaveText("订单编号：#" + id.slice(-6));
  const suffix = "#" + id.slice(-6).toUpperCase();
  await page.locator("#activitySearch").fill(suffix);
  await expect(page.locator(".activity-summary")).toContainText("匹配 1 单");
  await expect(page.locator("#activityResults")).toContainText("#" + id.slice(-6));
  await buyer.reload();
  await expect(buyer.locator("#recordList")).toHaveAttribute("aria-busy", "false");
  const buyerSearch = buyer.locator('.buyer-control input[placeholder="搜商品、买家、店铺或单号"]');
  for (const query of [suffix.slice(1), suffix, "＃ " + suffix.slice(1)]) {
    await buyerSearch.fill(query);
    await expect(buyer.locator("#recordList .record-card")).toHaveCount(1);
    await expect(buyer.locator("#recordList")).toContainText("甲买家");
  }
  await page.evaluate(() => navigate("collection"));
  await page.locator("[data-status=已卖出]").click();
  await expect(page.locator(".sold-investment-split")).toContainText("购入成本¥320");
  await expect(page.locator("#collectionReceiptShortcut")).toContainText("¥495");
  await page.locator("[data-receipt-filter=pending]").click();
  await expect(page.locator("#pageContent")).toContainText("当前显示 1 件");
  await expect(page.locator("#pageContent")).toContainText("待到账");
});

test("buyer cash is searchable only in its own period and a prepayment links to the posted profit month", async t => {
  const context = await contextFor(t, { serviceWorkers:"block", viewport:{width:320,height:720} });
  const buyer = await open(context, "buyer");
  const id = await buyer.evaluate(async () => {
    const { normalizeRecord } = await import("./records.js");
    const { saveRecord } = await import("./workspace-records.js");
    const id = crypto.randomUUID();
    await saveRecord(normalizeRecord({ id, name:"跨年核对", buyer:"春天买家", purchaseDate:"2025-11-03", cost:32000,
      sold:true, channel:"both", dealDate:"2025-12-20", wechatDate:"2025-12-23", wechatAmount:10000, wechatState:"received",
      shippedDate:"2026-01-01", confirmedDate:"2026-01-03", payoutDate:"2026-01-04", price:42000, payoutAmount:41500,
      sellerPostage:0, mailMode:"collect", shippingBasis:"by-method",
      adjustments:[{id:crypto.randomUUID(), cents:-2500, date:"2026-02-01"}] }));
    return id;
  });
  const page = await open(context, "wanwu");
  await page.evaluate(() => { Object.assign(state, { lifeYear:2025, lifePeriod:"month", lifeMonth:12 }); navigate("life"); });
  const jump = page.locator("[data-profit-month]");
  await page.locator("#lifeSearch").fill("春天买家");
  await expect(page.locator("#lifeExpenseResults")).toContainText("匹配 1 笔");
  await expect(jump).toHaveAttribute("data-profit-month", "2026-01");
  await expect(page.locator(".buyer-ledger-card")).not.toContainText("待核对");
  assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
  await jump.click();
  await expect(page.locator("#ledgerMonthSelect")).toHaveValue("1");
  await expect(page.locator("#ledgerYearSelect")).toHaveValue("2026");
  await expect(page.locator("#ledgerRows .ledger-focused")).toHaveAttribute("data-source-id", id);
  await expect(page.locator("#ledgerRows")).toContainText("+¥95");
  await page.reload();
  await expect(page.locator("#ledgerRows .ledger-focused")).toHaveAttribute("data-source-id", id);
  await page.goBack();
  await expect(page.locator("#lifeSearch")).toHaveValue("春天买家");
  await expect(page.locator("#lifeMonthSelect")).toHaveValue("12");
  await page.locator(".finance-link[data-statement=all]").click();
  await page.locator("#ledgerSource").selectOption("buyer");
  await page.locator("#ledgerSearch").fill("微信收款");
  await expect(page.locator("#ledgerRows")).toContainText("¥100");
  await jump.click();
  await page.goBack();
  await expect(page.locator("#ledgerSource")).toHaveValue("buyer");
  await expect(page.locator("#ledgerSearch")).toHaveValue("微信收款");
  await page.locator("#ledgerYearSelect").selectOption("2026");
  await page.locator("#ledgerMonthSelect").selectOption("1");
  await expect(page.locator("#ledgerRows .buyer-ledger-card")).toHaveCount(0);
  await page.locator("#ledgerMonthSelect").selectOption("2");
  await page.locator("#ledgerSearch").fill("售后退款");
  await expect(page.locator("#ledgerRows .buyer-ledger-card")).toHaveCount(1);
  await expect(page.locator(".ledger-match-summary")).toContainText("买家退款 ¥25");
  await expect(page.locator(".ledger-match-summary")).toContainText("盈亏 -¥25");
  await expect(page.locator(".buyer-refund-note")).toContainText("净收入已扣除买家退款 ¥25");
  await expect(jump).toHaveCount(0);
  await page.locator("[data-ledger-period=year]").click();
  const breakdown = page.locator("#ledgerRows .buyer-cash-parts");
  await expect(breakdown).toContainText("2026.01.04 · 到账");
  await expect(breakdown).toContainText("+¥315");
  await expect(breakdown).toContainText("2026.02.01 · 售后退款");
  await expect(breakdown).toContainText("-¥25");
  await expect(breakdown).not.toContainText("微信收款");
  assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
  assert.equal(await page.evaluate(() => collectionLedger.totals(allLifeExpenses()).profit), 7000);
  await page.evaluate(() => { Object.assign(state, {lifeYear:2026, lifeMonth:2, lifePeriod:"month", lifeSearch:"售后退款"}); navigate("life"); });
  await expect(page.locator("#lifeExpenseResults .list-meta")).toContainText("匹配 1 笔 · 买家退款 ¥25");
  await expect(page.locator("#lifeExpenseResults .list-meta")).not.toContainText("支出 ¥25");
});

test("identical same-day payments remain distinct in both journals and open the matching buyer order", async t => {
  const context = await contextFor(t, { serviceWorkers:"block" });
  const buyer = await open(context, "buyer");
  const ids = await buyer.evaluate(async () => {
    const { normalizeRecord } = await import("./records.js");
    const { saveRecord } = await import("./workspace-records.js");
    const ids = [crypto.randomUUID(), crypto.randomUUID()];
    for (const [index,id] of ids.entries()) {
      await saveRecord(normalizeRecord({ id, name:"同款", buyer:["小陈","小林"][index], purchaseDate:"2026-01-03",
        cost:20000, sold:true, channel:"xianyu", dealDate:"2026-02-01", shippedDate:"2026-02-02", confirmedDate:"2026-02-03",
        payoutDate:"2026-02-04", price:32000, payoutAmount:31500, sellerPostage:0, mailMode:"collect", shippingBasis:"by-method" }));
    }
    return ids;
  });
  const page = await open(context, "wanwu");
  await page.evaluate(() => { state.lifeYear = 2026; navigate("life"); });
  const cards = page.locator(".buyer-ledger-card");
  await expect(cards).toHaveCount(2);
  await expect(cards.filter({hasText:"小陈"})).toContainText("订单编号：#" + ids[0].slice(-6));
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", { configurable: true,
      value: { writeText: async value => { window.copiedNumber = value; } } });
  });
  await cards.filter({ hasText: "小陈" }).locator("[data-copy-number]").click();
  assert.equal(await page.evaluate(() => window.copiedNumber), "#" + ids[0].slice(-6));
  await expect(cards).toHaveCount(2);
  await page.locator("#lifeSearch").fill("#" + ids[0].slice(-6) + " ＃" + ids[1].slice(-6));
  await expect(cards).toHaveCount(2);
  await page.locator("#lifeSearch").fill(ids[1].slice(-6).toUpperCase());
  await expect(cards).toHaveCount(1);
  await expect(cards).toContainText("小林");
  await page.locator(".finance-link[data-statement=all]").click();
  await expect(cards).toHaveCount(2);
  await page.locator("#ledgerSearch").fill("＃" + ids[0].slice(-6));
  await expect(cards).toHaveCount(1);
  await expect(page.locator(".ledger-match-summary")).toContainText("到账 ¥315");
  await expect(page.locator(".ledger-match-summary")).toContainText("盈亏 +¥115");
  await expect(page.locator(".ledger-statement")).toContainText("¥630");
  await page.locator("[data-go=buyer-orders]").click();
  await expect(page.locator("#activitySearch")).toHaveValue("＃" + ids[0].slice(-6));
  await expect(cards).toHaveCount(1);
  await page.locator("#activitySearch").fill("");
  await expect(cards).toHaveCount(2);
  await page.locator("#activitySearch").fill("小林 #" + ids[1].slice(-6));
  await expect(cards).toHaveCount(1);
  await cards.click();
  await expect(page.locator("[data-buyer-detail]")).toHaveAttribute("data-buyer-detail", ids[1]);
  await page.goBack();
  await expect(page.locator("#activitySearch")).toHaveValue("小林 #" + ids[1].slice(-6));
  await page.goBack();
  await expect(page.locator("#ledgerSearch")).toHaveValue("＃" + ids[0].slice(-6));
  await cards.click();
  await expect(page.locator("[data-buyer-detail]")).toHaveAttribute("data-buyer-detail", ids[0]);
  assert.equal(await page.evaluate(() => collectionLedger.totals(allLifeExpenses()).revenue), 63000);
});

test("buyer filters distinguish selected matches, other orders and all orders in a task", async t => {
  const context = await contextFor(t, {serviceWorkers:"block", viewport:{width:320,height:690}});
  const page = await open(context, "buyer");
  await page.evaluate(async () => {
    const { normalizeRecord } = await import("./records.js");
    const { saveRecord } = await import("./workspace-records.js");
    for (let i=1; i<=4; i++) {
      const settled = i < 3;
      await saveRecord(normalizeRecord({ id:crypto.randomUUID(), name:"商品" + i, buyer:"顾客" + i, cost:20000,
        purchaseDate:"2026-01-01", sold:true, price:32000, channel:"xianyu", dealDate:"2026-02-01",
        shippedDate:"2026-02-02", sellerPostage:0, mailMode:"collect", shippingBasis:"by-method",
        confirmedDate:settled ? "2026-02-03" : "", payoutDate:settled ? "2026-02-04" : "", payoutAmount:settled ? 31500 : null }));
    }
  });
  await page.reload();
  await page.locator("#profitPeriod").selectOption("2026-02");
  const count = page.locator("#selectedOrderCount");
  const search = page.locator('.buyer-control input[placeholder="搜商品、买家、店铺或单号"]');
  await page.locator("#filters [data-filter=settled]").click();
  await page.locator("#toggleOrderSelection").click();
  await page.locator("#selectMatchingOrders").click();
  await expect(count).toContainText("已选 2 单 · 当前 2 单");
  await search.fill("商品1");
  await page.locator(".overview-actions [data-filter=confirm]").click();
  await expect(page.locator("#filterExplanation")).toContainText("关键词筛选，匹配 0 单");
  await expect(page.locator("#showFilterGroup")).toHaveText("查看全部待确认（2 单）");
  await expect(count).toContainText("当前 0 单 · 其他 2 单");
  await expect(page.locator("#keepMatchingOrders")).toBeHidden();
  await page.locator("#showFilterGroup").click();
  await expect(page.locator("#recordList .record-card")).toHaveCount(2);
  await expect(page.locator("#profitPeriod")).toHaveValue("2026-02");
  await expect(page.locator("#filters [data-filter=confirm]")).toHaveAttribute("aria-pressed","true");
  await expect(search).toHaveValue("");
  await page.locator("#selectMatchingOrders").click();
  await expect(count).toHaveText("已选 4 单 · 当前 2 单 · 其他 2 单");
  await page.locator("#openProfitBoard").click();
  await expect(page.locator("#profitBoardSummary")).toContainText("含其他结果 2 单");
  await expect(page.locator("#selectedProfitTotal")).toHaveText("+¥470.00");
  await expect(page.locator("#selectedSettledProfit")).toHaveText("+¥230.00");
  await expect(page.locator("#selectedEstimatedProfit")).toHaveText("+¥240.00");
  await page.locator("[data-close=profitBoard]").click();
  await page.locator("[data-select-order]").first().uncheck();
  await page.locator("#keepMatchingOrders").click();
  await expect(count).toHaveText("已选 1 单 · 当前 1 单 · 其他 0 单");
  await expect(page.locator("[data-select-order]:checked")).toHaveCount(1);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
});

test("bulk selection counts matching orders beyond the visible page", async t => {
  const context = await contextFor(t, {serviceWorkers:"block"});
  const page = await open(context, "buyer");
  await page.evaluate(async () => {
    const { normalizeRecord } = await import("./records.js");
    const { saveRecord } = await import("./workspace-records.js");
    for (let i=1; i<=32; i++) await saveRecord(normalizeRecord({id:crypto.randomUUID(),
      name:"样品"+i, purchaseDate:"2026-01-01", cost:1000}));
  });
  await page.reload();
  await expect(page.locator("#recordList .record-card")).toHaveCount(30);
  await page.locator("#toggleOrderSelection").click();
  await page.locator("#selectMatchingOrders").click();
  await expect(page.locator("#selectedOrderCount")).toHaveText("已选 32 单 · 当前 32 单 · 其他 0 单");
  await expect(page.locator("[data-select-order]:checked")).toHaveCount(30);
  await page.locator('.buyer-control input[placeholder="搜商品、买家、店铺或单号"]').fill("样品3");
  await expect(page.locator("#selectedOrderCount")).toContainText("当前 4 单 · 其他 28 单");
  await page.locator("#keepMatchingOrders").click();
  await expect(page.locator("#selectedOrderCount")).toContainText("已选 4 单 · 当前 4 单");
  await page.locator("#clearOrderSelection").click();
  await expect(page.locator("#openProfitBoard")).toBeDisabled();
});

test("identical profit rows show the right suffix and preserve the board after viewing the original purchase", async t => {
  const context = await contextFor(t, {serviceWorkers:"block"});
  const mini = await open(context, "wanwu");
  await mini.evaluate(async () => {
    await persistAllData([MiniInvestment.prepareRecord({ id:"toy-0", name:"同款", quantity:2, price:400, paid:400,
      status:"已入库", category:"其他", date:"2026-01-01" }, null, todayValue())], [], "多选测试");
  });
  const page = await open(context, "buyer");
  await page.evaluate(async () => {
    const { normalizeRecord } = await import("./records.js");
    const { saveRecord } = await import("./workspace-records.js");
    for (let i=0; i<2; i++) await saveRecord(normalizeRecord({ id:crypto.randomUUID(), collectionId:"toy-0",
      collectionUnits:1, name:"同款", buyer:"小林", cost:20000, purchaseDate:"2026-01-01", sold:true,
      price:32000, channel:"xianyu", dealDate:"2026-02-01", shippedDate:"2026-02-02", confirmedDate:"2026-02-03",
      payoutDate:"2026-02-04", payoutAmount:31500, sellerPostage:0, mailMode:"collect", shippingBasis:"by-method" }));
  });
  await page.reload();
  await page.locator("#toggleOrderSelection").click();
  await page.locator("#selectMatchingOrders").click();
  await page.locator("#openProfitBoard").click();
  const rows = page.locator("[data-profit-record]");
  await expect(rows).toHaveCount(2);
  const id = await rows.last().getAttribute("data-profit-record");
  await expect(rows.last()).toContainText("小林");
  await expect(rows.last()).toContainText("订单编号：#" + id.slice(-6));
  await rows.last().click();
  await expect(page.locator("#orderDetail [data-copy-number]")).toContainText("#" + id.slice(-6));
  await page.locator("[data-original-item]").click();
  await page.waitForSelector(".inv-detail");
  await page.goBack();
  await expect(page.locator("#orderDetail[open] [data-copy-number]")).toContainText("#" + id.slice(-6));
  await page.locator("[data-close=orderDetail]").click();
  await expect(page.locator("#profitBoard[open] [data-profit-record]")).toHaveCount(2);
  await page.locator("[data-close=profitBoard]").click();
  await expect(page.locator("[data-select-order]:checked")).toHaveCount(2);
});

test("quick profit stays accessible at the end of a long list and reload restores later pages", async t => {
  const context = await contextFor(t, { serviceWorkers:"block", viewport:{ width:390, height:780 } });
  const page = await open(context, "buyer");
  await page.evaluate(async () => {
    const { normalizeRecord } = await import("./records.js");
    const { saveRecord } = await import("./workspace-records.js");
    for (let i=0; i<32; i++) await saveRecord(normalizeRecord({ id:crypto.randomUUID(),
      name:"末页商品" + i, purchaseDate:"2026-01-01", cost:1000 }));
  });
  await page.reload();
  const quick = page.locator("#quickProfit");
  const cards = page.locator("#recordList .record-card");
  await expect(cards).toHaveCount(30);
  await page.locator("#toggleOrderSelection").click();
  const end = () => page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await end();
  await expect(cards).toHaveCount(32);
  await end();
  await expect(quick).toBeHidden();
  const last = page.locator("[data-select-order]").last();
  const id = await last.getAttribute("data-select-order");
  await last.check();
  await expect(quick).toBeVisible();
  await expect(quick).toContainText("已选 1 单");
  const pos = await page.evaluate(() => {
    const btn = document.querySelector("#quickProfit").getBoundingClientRect();
    return { gap:btn.top - document.querySelector(".record-card:last-child").getBoundingClientRect().bottom,
      inside:btn.bottom <= innerHeight, y:scrollY };
  });
  assert.ok(pos.gap >= 0 && pos.inside && pos.y > 0);
  await quick.click();
  await expect(page.locator("[data-profit-record]")).toHaveAttribute("data-profit-record", id);
  await expect(page.locator("#selectedProfitTotal")).toHaveText("—");
  await expect(page.locator("#profitScope")).toContainText("本金 ¥10.00");
  await expect(page.locator("#toggleProfitDetails")).toBeDisabled();
  await page.locator("[data-close=profitBoard]").click();
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(pos.y);
  await page.reload();
  await page.locator("#restoreOrderSelection").click();
  await expect(cards).toHaveCount(32);
  await expect(page.locator("[data-select-order]:checked")).toHaveAttribute("data-select-order", id);
  await end();
  await expect(quick).toBeVisible();
  await last.uncheck();
  await expect(quick).toBeHidden();
  await last.check();
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(quick).toBeHidden();
});

test("a reload offers only existing selected orders, with a fresh start after dismissal or ending selection", async t => {
  const context = await contextFor(t, { serviceWorkers:"block" });
  const page = await open(context, "buyer");
  await seedOrder(page);
  await page.locator("#toggleOrderSelection").click();
  await page.locator("#selectMatchingOrders").click();
  await page.locator("#filters [data-filter=confirm]").click();
  const count = page.locator("#selectedOrderCount");
  await expect(count).toContainText("当前 0 单 · 其他 1 单");
  // Simulate a second order removed from the ledger before the next read.
  await page.evaluate(() => window.addEventListener("pagehide", () => {
    const key = "buyer-reload-selection";
    const saved = JSON.parse(sessionStorage.getItem(key));
    saved.ids.push("missing-order", saved.ids[0]);
    sessionStorage.setItem(key, JSON.stringify(saved));
  }, { once:true }));
  await page.reload();
  const restore = page.locator("#restoreOrderSelection");
  await expect(restore).toHaveText("恢复上次选择（1 单）");
  await expect(page.locator("#toggleOrderSelection")).toHaveAttribute("aria-pressed", "false");
  await restore.click();
  await expect(count).toContainText("当前 0 单 · 其他 1 单");
  await page.locator("#openProfitBoard").click();
  await expect(page.locator("#selectedProfitTotal")).toHaveText("+¥101.40");
  await page.locator("[data-close=profitBoard]").click();
  await page.reload();
  await page.locator("#dismissOrderSelection").click();
  await page.reload();
  await expect(page.locator("#recordList")).toHaveAttribute("aria-busy","false");
  await expect(restore).toBeHidden();
  await page.locator("#filters [data-filter=all]").click();
  await page.locator("#toggleOrderSelection").click();
  await page.locator("#selectMatchingOrders").click();
  await page.locator("#toggleOrderSelection").click();
  await page.reload();
  await expect(page.locator("#recordList")).toHaveAttribute("aria-busy","false");
  await expect(restore).toBeHidden();
});

test("selected buyer profits include estimates once and move them to settled without changing period bookings", async t => {
  const context = await contextFor(t, { serviceWorkers:"block", viewport:{width:430,height:932} });
  const page = await open(context, "buyer");
  const ids = await page.evaluate(async () => {
    const { normalizeRecord } = await import("./records.js");
    const { saveRecord } = await import("./workspace-records.js");
    const ids = Array.from({length:3}, () => crypto.randomUUID());
    const base = { purchaseDate:"2026-01-01", sold:true, dealDate:"2026-02-01", shippedDate:"2026-02-02",
      mailMode:"collect", shippingBasis:"by-method", buyer:"测试买家", channel:"xianyu" };
    await saveRecord(normalizeRecord({ ...base, id:ids[0], name:"结算样本", cost:1028400, price:1412500,
      confirmedDate:"2026-02-03", payoutDate:"2026-02-04", payoutAmount:1400062 }));
    await saveRecord(normalizeRecord({ ...base, id:ids[1], name:"微信样本", cost:50000, channel:"wechat",
      wechatState:"received", wechatDate:"2026-02-01", wechatAmount:70000 }));
    await saveRecord(normalizeRecord({ ...base, id:ids[2], name:"闲鱼样本", cost:46600, price:67500, expectedFee:405 }));
    return ids;
  });
  await page.reload();
  await page.locator("#profitPeriod").selectOption("2026-02");
  await page.locator("#toggleOrderSelection").click();
  await page.locator("#selectMatchingOrders").click();
  await page.locator("#openProfitBoard").click();
  const rows = page.locator("[data-profit-record]");
  const totals = async (pending, settled) => {
    await expect(page.locator("#selectedProfitTotal")).toHaveText("+¥4,121.57");
    await expect(page.locator("#selectedCost")).toHaveText("¥11,250.00");
    await expect(page.locator("#selectedSales")).toHaveText("¥15,500.00");
    await expect(page.locator("#selectedSettledProfit")).toHaveText(settled);
    await expect(page.locator("#selectedPeriodProfit")).toHaveText("+¥3,716.62");
    if (pending) await expect(page.locator("#showEstimatedOrders")).toHaveText("（含预计 " + pending + "）");
    else await expect(page.locator("#showEstimatedOrders")).toBeHidden();
  };
  await totals("+¥404.95", "+¥3,716.62");
  await page.locator("#showEstimatedOrders").click();
  await expect(rows).toHaveCount(2);
  await expect(page.locator("#profitOrderList")).toContainText("微信实收 ¥700.00");
  await page.locator("#toggleProfitDetails").click();
  await expect(page.locator("#profitCalculations")).toContainText("平台手续费−¥4.05");
  await expect(page.locator("#profitCalculations")).toContainText("到账差额−¥124.38");
  await page.locator('[data-profit-record="' + ids[1] + '"]').click();
  await expect(page.locator("#orderDetail")).toBeVisible();
  await page.goBack();
  await expect(page.locator("#orderDetail")).toBeHidden();
  await expect(rows).toHaveCount(2);
  await expect(page.locator("#profitDetails")).toBeVisible();
  await page.locator("[data-profit-filter=settled]").click();
  await expect(rows).toHaveCount(1);
  await totals("+¥404.95", "+¥3,716.62");
  await page.locator("[data-profit-filter=all]").click();
  await expect(rows).toHaveCount(3);
  // BroadcastChannel notifies other pages, not the page that wrote the order.
  const writer = await open(context, "buyer");
  for (const i of [1, 2]) {
    await writer.evaluate(async ({id,i}) => {
      const { getRecordDetail, saveRecord } = await import("./workspace-records.js");
      const record = await getRecordDetail(id);
      await saveRecord({ ...record, confirmedDate:"2026-03-01",
        ...(i===2 ? {payoutDate:"2026-03-02",payoutAmount:67095} : {}) });
    }, { id:ids[i], i });
    await totals(i===1 ? "+¥204.95" : "", i===1 ? "+¥3,916.62" : "+¥4,121.57");
  }
});

test("selected buyer profits separate inventory, unknown costs and zero-sum estimates", async t => {
  const context = await contextFor(t, { serviceWorkers:"block", viewport:{width:320,height:690} });
  const page = await open(context, "buyer");
  await page.evaluate(async () => {
    const { normalizeRecord } = await import("./records.js");
    const { saveRecord } = await import("./workspace-records.js");
    const base = { purchaseDate:"2026-01-01", sold:true, dealDate:"2026-02-01", price:10000,
      mailMode:"collect", shippingBasis:"by-method", buyer:"买家", channel:"xianyu" };
    for (const cost of [8000,12000,null]) await saveRecord(normalizeRecord({ ...base, id:crypto.randomUUID(), name:"样本"+cost, cost }));
    await saveRecord(normalizeRecord({ id:crypto.randomUUID(), name:"未卖出", cost:31000, purchaseDate:"2026-01-01" }));
  });
  await page.reload();
  await expect(page.locator(".record-card")).toHaveCount(4);
  await page.locator("#toggleOrderSelection").click();
  await page.locator("#selectMatchingOrders").click();
  await page.locator("#openProfitBoard").click();
  await expect(page.locator("#selectedProfitTotal")).toHaveText("¥0.00");
  await expect(page.locator("#showEstimatedOrders")).toHaveText("（含预计 ¥0.00）");
  await expect(page.locator("#selectedSettledProfit")).toHaveText("¥0.00");
  await expect(page.locator("#selectedCost")).toHaveText("¥200.00");
  await expect(page.locator("#selectedSales")).toHaveText("¥200.00");
  await expect(page.locator("#profitScope")).toContainText("本金 ¥310.00");
  await expect(page.locator("#profitScope")).toContainText("1 单成本待补");
  await page.locator("[data-profit-filter=excluded]").click();
  await expect(page.locator("[data-profit-record]")).toHaveCount(2);
  await expect(page.locator("#profitOrderList")).toContainText("成本待补");
  await expect(page.locator("#profitOrderList")).toContainText("待卖出");
  assert.ok(await page.locator("#profitBoardBody").evaluate(e => e.scrollWidth <= e.clientWidth));
});

test("selected period profit counts each order once and uses only its own posted entries", async t => {
  const context = await contextFor(t, { serviceWorkers:"block", viewport:{width:320, height:690} });
  const page = await open(context, "buyer");
  await page.evaluate(async () => {
    const { normalizeRecord } = await import("./records.js");
    const { saveRecord } = await import("./workspace-records.js");
    const order = { name:"跨期订单", buyer:"春天", purchaseDate:"2026-01-03", cost:32000,
      sold:true, channel:"xianyu", dealDate:"2026-02-20", price:42000, shippedDate:"2026-03-01",
      confirmedDate:"2026-03-02", payoutDate:"2026-03-03", payoutAmount:41500,
      sellerPostage:0, mailMode:"collect", shippingBasis:"by-method" };
    await saveRecord(normalizeRecord({ ...order, id:crypto.randomUUID(),
      adjustments:[{ id:crypto.randomUUID(), cents:-2500, date:"2026-04-04" },
        { id:crypto.randomUUID(), cents:500, date:"2026-05-05" }] }));
    await saveRecord(normalizeRecord({ ...order, id:crypto.randomUUID(), name:"另单", payoutDate:"2026-04-07" }));
  });
  await page.reload();
  await page.locator('.buyer-control input[placeholder="搜商品、买家、店铺或单号"]').fill("跨期订单");
  await expect(page.locator("#recordList .record-card")).toHaveCount(1);
  await page.locator("#toggleOrderSelection").click();
  await page.locator("#selectMatchingOrders").click();
  for (const [period, amount, kind] of [["2026-03","+¥95.00","结算收益"], ["2026-04","−¥25.00","售后退款"],
    ["2026-05","+¥5.00","售后补收"], ["2026","+¥75.00","售后退款"], ["","",""]]) {
    await page.locator("#profitPeriod").selectOption(period);
    await page.locator("#openProfitBoard").click();
    await expect(page.locator("#selectedProfitTotal")).toHaveText("+¥75.00");
    if (period) {
      await expect(page.locator("#selectedPeriodProfit")).toHaveText(amount);
      await expect(page.locator("#selectedPeriodCount")).toContainText("1 单有入账");
      await expect(page.locator("#profitOrderList")).toContainText(kind);
      if (period === "2026") await expect(page.locator(".profit-period-part")).toHaveCount(3);
      if (period === "2026-04") await expect(page.locator("#profitValue")).toHaveText("+¥70.00");
    } else {
      await expect(page.locator("#selectedPeriodPanel")).toBeHidden();
      await expect(page.locator(".profit-period-part")).toHaveCount(0);
    }
    assert.ok(await page.locator("#profitBoardBody").evaluate(e => e.scrollWidth <= e.clientWidth));
    await page.locator("[data-close=profitBoard]").click();
  }
});

test("explicit order suffix ignores matching product text and backfilled adjustments sort by posting date", async t => {
  const context = await contextFor(t, { serviceWorkers:"block" });
  const page = await open(context, "buyer");
  await page.evaluate(async () => {
    const { normalizeRecord } = await import("./records.js");
    const { saveRecord } = await import("./workspace-records.js");
    const order = { buyer:"小林", purchaseDate:"2026-01-03", cost:32000, sold:true, channel:"xianyu",
      dealDate:"2026-02-20", price:42000, shippedDate:"2026-03-01", confirmedDate:"2026-03-02",
      payoutDate:"2026-03-03", payoutAmount:41500, sellerPostage:0, mailMode:"collect", shippingBasis:"by-method" };
    const entry = (date, cents) => ({id:crypto.randomUUID(), date, cents});
    await saveRecord(normalizeRecord({ ...order, id:"35e0d249-e8de-4bd3-b134-723a9bab8132", name:"目标订单",
      adjustments:[entry("2026-04-28",600), entry("2026-04-02",-1000)] }));
    await saveRecord(normalizeRecord({ ...order, id:crypto.randomUUID(), name:"联名款 #ab8132",
      adjustments:[entry("2026-04-15",-2000)] }));
  });
  await page.reload();
  const input = page.locator('.buyer-control input[placeholder="搜商品、买家、店铺或单号"]');
  for (const word of ["#ab8132", "＃AB8132", "小林 # ab8132"]) {
    await input.fill(word);
    await expect(page.locator("#recordList")).toHaveAttribute("aria-busy","false");
    await expect(page.locator(".card-title")).toHaveText("目标订单");
  }
  await page.locator("#profitPeriod").selectOption("2026-04");
  await page.locator("#periodOrders").click();
  const rows = page.locator("[data-period-record]");
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText("目标订单");
  await expect(rows.first()).toHaveText(/04-02.*04-28/s);
  await expect(page.locator("#periodSummary")).toContainText("−¥24.00");
  await page.locator("[data-close=periodBoard]").click();
  await page.locator("#toggleOrderSelection").click();
  await page.locator("#selectMatchingOrders").click();
  await page.locator("#openProfitBoard").click();
  await expect(page.locator("#selectedPeriodProfit")).toHaveText("−¥4.00");
  await expect(page.locator("#selectedProfitTotal")).toHaveText("+¥91.00");
  await expect(page.locator(".profit-period-part").first()).toContainText("04-02");
});

test("browser Back, Forward, Escape and close share one history entry per buyer layer", async t => {
  const context = await contextFor(t, {serviceWorkers:"block"});
  const page = await open(context);
  await page.locator("#buyerEntry").click();
  await expect(page.locator("#recordList")).toHaveAttribute("aria-busy","false");
  await seedOrder(page);
  await page.locator("#toggleOrderSelection").click();
  await page.locator("#selectMatchingOrders").click();
  const board = page.locator("#profitBoard");
  const detail = page.locator("#orderDetail");
  await page.locator("#openProfitBoard").click();
  await page.locator("[data-profit-record]").click();
  await expect(detail).toBeVisible();
  const length = await page.evaluate(() => history.length);
  await page.goBack();
  await expect(detail).toBeHidden();
  await expect(board).toBeVisible();
  assert.ok(await board.evaluate(d => document.activeElement !== d || getComputedStyle(d).outlineStyle === "none"));
  await page.goBack();
  await expect(board).toBeHidden();
  await expect(page.locator("[data-select-order]:checked")).toHaveCount(1);
  await page.goForward();
  await expect(board).toBeVisible();
  await page.goForward();
  await expect(detail).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(detail).toBeHidden();
  await page.locator("[data-close=profitBoard]").click();
  await expect(board).toBeHidden();
  await page.locator("#openProfitBoard").click();
  await page.locator("[data-profit-record]").click();
  await expect(detail).toBeVisible();
  assert.equal(await page.evaluate(() => history.length), length);
  await page.locator("[data-close=orderDetail]").click();
  await page.locator("[data-close=profitBoard]").click();
  await expect(board).toBeHidden();
  await page.goBack();
  await expect(page.locator("#buyerEntry")).toBeVisible();
});

test("period-only selected rows keep the original totals and expose archived entries separately", async t => {
  const context = await contextFor(t, {serviceWorkers:"block", viewport:{width:320,height:690}});
  const page = await open(context, "buyer");
  const ids = await page.evaluate(async () => {
    const { normalizeRecord } = await import("./records.js");
    const { saveRecord } = await import("./workspace-records.js");
    const ids = Array.from({length:3}, () => crypto.randomUUID());
    for (const [i,id] of ids.entries()) {
      await saveRecord(normalizeRecord({id, name:"同款", buyer:"同买家", archived:i===2,
        purchaseDate:"2026-01-01", cost:32000, sold:true, price:42000, channel:"xianyu",
        dealDate:"2026-02-01", shippedDate:"2026-02-02", confirmedDate:"2026-02-03",
        payoutDate:"2026-02-04", payoutAmount:41500, sellerPostage:0, mailMode:"collect", shippingBasis:"by-method",
        adjustments:i===0 ? [{id:crypto.randomUUID(),date:"2026-04-05",cents:-2500}] : [] }));
    }
    return ids;
  });
  await page.reload();
  await page.locator("#profitPeriod").selectOption("2026-02");
  await page.locator("#periodOrders").click();
  await expect(page.locator("#periodSummary")).toContainText("3 单 · 本期净收益 +¥285.00");
  await expect(page.locator("#periodSummary")).toContainText("含已归档 1 单");
  const archived = page.locator("[data-period-record]:has(.period-archived)");
  await expect(archived).toHaveAttribute("data-period-record",ids[2]);
  await archived.click();
  await expect(page.locator("#orderDetail [data-copy-number]")).toContainText(ids[2].slice(-6));
  await page.goBack();
  await expect(page.locator("#orderDetail")).toBeHidden();
  await expect(page.locator("#periodBoard")).toBeVisible();
  await page.goBack();
  await expect(page.locator("#periodBoard")).toBeHidden();
  await page.locator("#profitPeriod").selectOption("2026-04");
  await page.locator("#toggleOrderSelection").click();
  await page.locator("#selectMatchingOrders").click();
  await page.locator("#openProfitBoard").click();
  const rows = page.locator("[data-profit-record]");
  await expect(rows).toHaveCount(2);
  await page.locator("#onlyPostedOrders").click();
  await expect(rows).toHaveAttribute("data-profit-record",ids[0]);
  await expect(page.locator("#selectedPeriodProfit")).toHaveText("−¥25.00");
  await expect(page.locator("#selectedProfitTotal")).toHaveText("+¥165.00");
  await expect(page.locator("#profitBoardSummary")).toContainText("已选 2 单");
  await rows.click();
  await expect(page.locator("#orderDetail")).toBeVisible();
  await page.goBack();
  await expect(page.locator("#orderDetail")).toBeHidden();
  await expect(rows).toHaveCount(1);
  await page.locator("#onlyPostedOrders").click();
  await expect(rows).toHaveCount(2);
  await page.locator("[data-close=profitBoard]").click();
  await expect(page.locator("[data-select-order]:checked")).toHaveCount(2);
  await page.locator("#profitPeriod").selectOption("");
  await page.locator("#openProfitBoard").click();
  await expect(rows).toHaveCount(2);
  await expect(page.locator("#onlyPostedOrders")).toBeHidden();
});

test("refreshing a nested buyer order offers its selection without leaving ghost history", async t => {
  const context = await contextFor(t, {serviceWorkers:"block"});
  const page = await open(context);
  await page.locator("#buyerEntry").click();
  await expect(page.locator("#recordList")).toHaveAttribute("aria-busy","false");
  await seedOrder(page);
  await page.locator("#toggleOrderSelection").click();
  await page.locator("#selectMatchingOrders").click();
  await page.locator("#openProfitBoard").click();
  await page.locator("[data-profit-record]").click();
  await expect(page.locator("#orderDetail")).toBeVisible();
  await page.reload();
  await page.locator("#restoreOrderSelection").click();
  await expect(page.locator("[data-select-order]:checked")).toHaveCount(1);
  await page.goBack();
  await expect(page.locator("#buyerEntry")).toBeVisible();
});

test("editing a later period row keeps the loaded pages and board position", async t => {
  const context = await contextFor(t, {serviceWorkers:"block"});
  const page = await open(context, "buyer");
  await page.evaluate(async () => {
    const { normalizeRecord } = await import("./records.js");
    const { saveRecord } = await import("./workspace-records.js");
    for (let i=1; i<=42; i++) await saveRecord(normalizeRecord({
      id:crypto.randomUUID(), name:"核账"+i, buyer:"小林", cost:20000, purchaseDate:"2026-01-01",
      sold:true, price:32000, channel:"xianyu", dealDate:"2026-02-01", shippedDate:"2026-02-02",
      confirmedDate:"2026-02-03", payoutDate:"2026-02-04", payoutAmount:31500, sellerPostage:0,
      mailMode:"collect", shippingBasis:"by-method" }));
  });
  await page.reload();
  await page.locator("#profitPeriod").selectOption("2026-02");
  await page.locator("#periodOrders").click();
  await page.locator("#morePeriod").click();
  const rows = page.locator("[data-period-record]");
  const position = () => page.locator("#periodBoard .profit-board-body").evaluate(e => e.scrollTop);
  await expect(rows).toHaveCount(42);
  await rows.last().scrollIntoViewIfNeeded();
  const y = await position();
  assert.ok(y > 0);
  await rows.last().click();
  await page.locator("#editRecord").click();
  await page.locator("#editor summary").filter({hasText:"备注与售后"}).click();
  await page.locator("#editor textarea[placeholder='邮费约定、待补资料或售后情况']:visible").fill("已核对");
  await page.locator("#saveRecord").click();
  await expect(page.locator("#orderDetailBody")).toContainText("已核对");
  await page.locator("[data-close=orderDetail]").click();
  await expect(page.locator("#orderDetail")).toBeHidden();
  await expect(rows).toHaveCount(42);
  await expect(rows.last()).toBeInViewport();
  assert.ok(Math.abs(await position() - y) < 2);
});

test("multi-unit orders distinguish returned stock and actual adjustment dates from posting dates", async t => {
  const context = await contextFor(t, { serviceWorkers:"block", viewport:{width:320,height:690} });
  const ledger = await open(context, "wanwu");
  await ledger.evaluate(async () => {
    const item = MiniInvestment.prepareRecord({ id:"batch", name:"模型", quantity:3, category:"高达模型",
      status:"已入库", price:600, paid:600, date:"2026-01-01" }, null, "2026-01-01");
    await persistAllData([item], [], "收藏购入");
  });
  const page = await open(context, "buyer");
  await page.evaluate(async () => {
    const { normalizeRecord } = await import("./records.js");
    const { saveRecord } = await import("./workspace-records.js");
    await saveRecord(normalizeRecord({ id:crypto.randomUUID(), name:"模型", buyer:"小林", collectionId:"batch",
      cost:60000, collectionUnits:3, returnedUnits:1, sold:true, purchaseDate:"2026-01-01",
      price:96000, channel:"wechat", wechatAmount:96000, wechatDate:"2026-02-04", wechatState:"received",
      dealDate:"2026-02-01", shippedDate:"2026-02-02", confirmedDate:"2026-03-02",
      mailMode:"collect", sellerPostage:0, shippingBasis:"by-method",
      adjustments:[{ id:crypto.randomUUID(), date:"2026-02-15", cents:-32000 },
        { id:crypto.randomUUID(), date:"2026-02-18", cents:1000 }] }));
  });
  await page.reload();
  await expect(page.locator("#recordList")).toHaveAttribute("aria-busy","false");
  await expect(page.locator("#listCount")).toHaveText("1 单 · 原单 3 件");
  await expect(page.locator("#recordList")).toContainText("原单 3 件 · 已收回 1 件");
  await expect(page.locator("#recordList")).toContainText("收回库存成本+¥200.00");
  await expect(page.locator('#profitPeriod option[value="2026-02"]')).toHaveCount(0);
  await page.locator("#profitPeriod").selectOption("2026-03");
  await page.locator("#periodOrders").click();
  await expect(page.locator("#periodSummary")).toContainText("本期净收益 +¥250.00");
  const checkParts = async selector => {
    const rows = page.locator(selector);
    await expect(rows).toContainText(selector === "#periodRows" ? "原单 3 件 · 本期收回 1 件" : "原单 3 件 · 累计收回 1 件");
    for (const label of ["实际退款 2026-02-15","实际收回 2026-02-15","实际补收 2026-02-18"]) {
      await expect(rows).toContainText(label);
    }
    await expect(rows.getByText("核算日 2026-03-02", {exact:true})).toHaveCount(3);
    assert.ok(await rows.evaluate(e => e.scrollWidth <= e.clientWidth + 1));
  };
  await checkParts("#periodRows");
  await page.locator("[data-period-record]").click();
  await expect(page.locator("#orderDetailBody .timeline li").filter({hasText:"售后退款"})).toContainText("核算日 2026-03-02");
  await page.locator("[data-close=orderDetail]").click();
  await page.locator("[data-close=periodBoard]").click();
  await page.locator("#toggleOrderSelection").click();
  await page.locator("#selectMatchingOrders").click();
  await page.locator("#openProfitBoard").click();
  await expect(page.locator("#profitBoardSummary")).toContainText("已选 1 单 · 原单 3 件 · 已收回 1 件");
  await checkParts("#profitOrderList");
  await page.locator("#toggleProfitDetails").click();
  await expect(page.locator("#profitCalculations")).toContainText("收回库存成本+¥200.00");
  await expect(page.locator("#profitCalculations")).toContainText("售后退款−¥320.00");
  await expect(page.locator("#profitCalculations")).toContainText("售后补收+¥10.00");
  await expect(page.locator("#profitCalculations")).not.toContainText("到账差额");
});

test("period archive filter finds records beyond page one and restores the full list", async t => {
  const context = await contextFor(t, {serviceWorkers:"block"});
  const page = await open(context, "buyer");
  await page.evaluate(async () => {
    const { normalizeRecord } = await import("./records.js");
    const { saveRecord } = await import("./workspace-records.js");
    for (let i=1; i<=42; i++) await saveRecord(normalizeRecord({
      id:crypto.randomUUID(), name:"核账"+i, archived:i===42, buyer:"小林", cost:20000, purchaseDate:"2026-01-01",
      sold:true, price:32000, channel:"xianyu", dealDate:"2026-02-01", shippedDate:"2026-02-02",
      confirmedDate:"2026-02-03", payoutDate:"2026-02-04", payoutAmount:31500, sellerPostage:0,
      mailMode:"collect", shippingBasis:"by-method" }));
  });
  await page.reload();
  await page.locator("#profitPeriod").selectOption("2026-02");
  await page.locator("#periodOrders").click();
  const rows = page.locator("[data-period-record]");
  const toggle = page.locator("#onlyArchivedOrders");
  const position = () => page.locator("#periodBoard .profit-board-body").evaluate(e => e.scrollTop);
  await expect(rows).toHaveCount(40);
  await expect(page.locator("#periodRows .period-archived")).toHaveCount(0);
  await expect(page.locator("#morePeriod")).toContainText("还剩 2 单");
  const y = (await toggle.boundingBox()).y;
  await toggle.click();
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("核账42");
  await expect(page.locator("#periodSummary")).toContainText("已归档 1 单 · 小计 +¥115.00");
  await expect(page.locator("#morePeriod")).toBeHidden();
  assert.ok(Math.abs((await toggle.boundingBox()).y - y) <= 1);
  await page.goBack();
  await expect(page.locator("#periodBoard")).toBeHidden();
  await page.goForward();
  await expect(page.locator("#periodBoard")).toBeVisible();
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("核账42");
  await rows.click();
  await expect(page.locator("#orderDetail")).toBeVisible();
  await page.goBack();
  await expect(page.locator("#orderDetail")).toBeHidden();
  await expect(rows).toHaveCount(1);
  await toggle.click();
  await expect(rows).toHaveCount(40);
  await expect(page.locator("#periodSummary")).toContainText("42 单 · 本期净收益 +¥4,830.00");
  await page.locator("#morePeriod").click();
  await rows.last().scrollIntoViewIfNeeded();
  const scroll = await position();
  assert.ok(scroll > 0);
  await toggle.click();
  await expect(rows).toHaveCount(1);
  await toggle.click();
  await expect(rows).toHaveCount(42);
  assert.ok(Math.abs(await position() - scroll) < 2);
  await page.locator("[data-close=periodBoard]").click();
  await expect(page.locator("#listCount")).toHaveText("41 单 · 41 件");
  await expect(page.locator("#loadMoreRecords")).toContainText("已显示 30 单");
  await page.locator("#filters [data-filter=archived]").click();
  await expect(page.locator("#listCount")).toHaveText("1 单 · 1 件");
});

test("a refund before confirmation changes the estimate without posting profit", async t => {
  const context = await contextFor(t, { serviceWorkers:"block" });
  const page = await open(context, "buyer");
  await page.evaluate(async () => {
    const { normalizeRecord } = await import("./records.js");
    const { saveRecord } = await import("./workspace-records.js");
    await saveRecord(normalizeRecord({ id:crypto.randomUUID(), name:"先付款", buyer:"小林",
      cost:32000, sold:true, purchaseDate:"2026-01-01", price:42000, channel:"wechat",
      wechatAmount:42000, wechatDate:"2026-02-04", wechatState:"received",
      dealDate:"2026-02-01", shippedDate:"2026-02-02", mailMode:"collect", sellerPostage:0,
      shippingBasis:"by-method", adjustments:[{ id:crypto.randomUUID(), date:"2026-02-15", cents:-2500 }] }));
  });
  await page.reload();
  await expect(page.locator("#estimatedProfitValue")).toHaveText("+¥75.00");
  await expect(page.locator("#profitValue")).toHaveText("¥0.00");
  await expect(page.locator("#recordList")).toContainText("售后退款−¥25.00");
  await page.locator(".card-title").click();
  await expect(page.locator("#orderDetailBody")).toContainText("+¥75.00");
  await page.locator("#editRecord").click();
  await expect(page.locator("#draftProfit")).toHaveText("+¥75.00");
  await expect(page.locator("#draftProfitHint")).toContainText("已计入");
});

test("buyer text queries match both widths while archived results keep channel, query and selection", async t => {
  const context = await contextFor(t, { serviceWorkers:"block" });
  const page = await open(context, "buyer");
  await page.evaluate(async () => {
    const { normalizeRecord } = await import("./records.js");
    const { saveRecord } = await import("./workspace-records.js");
    const order = { purchaseDate:"2026-01-03", cost:32000, sold:true, channel:"xianyu", buyer:"小Ｍ",
      dealDate:"2026-02-01", price:42000, shippedDate:"2026-02-02", confirmedDate:"2026-02-03",
      payoutDate:"2026-02-04", payoutAmount:41500, sellerPostage:0, mailMode:"collect", shippingBasis:"by-method" };
    await saveRecord(normalizeRecord({ ...order, id:crypto.randomUUID(), name:"RX-78 模型", store:"ＧＫ店", tracking:"SF18001234" }));
    await saveRecord(normalizeRecord({ ...order, id:crypto.randomUUID(), name:"ＲＸ－７７", archived:true }));
    await saveRecord(normalizeRecord({ ...order, id:crypto.randomUUID(), name:"RX-77 微信", archived:true,
      channel:"wechat", wechatDate:"2026-02-04", wechatAmount:42000, wechatState:"received", payoutDate:"", payoutAmount:null }));
  });
  await page.reload();
  await page.locator("#profitPeriod").selectOption("2026-02");
  await page.locator("#toggleOrderSelection").click();
  await page.locator("#selectMatchingOrders").click();
  const input = page.locator(".search-field input:visible");
  const jump = page.locator("[data-search-archive]");
  const search = async q => {
    await input.fill(q);
    await expect(page.locator("#recordList")).toHaveAttribute("aria-busy","false");
  };
  for (const q of ["ＲＸ－７８", "小m　Ｇｋ店", "ＳＦ１８００１２３４", "运单号：SF18001234", "SF-1800-1234", "rx-78 小Ｍ"]) {
    await search(q);
    await expect(page.locator(".card-title")).toHaveText("RX-78 模型");
    await expect(jump).toHaveCount(0);
  }
  await search("rx-77");
  await expect(jump).toContainText("已归档有 2 单");
  await page.locator(".channel-field .ant-select").click();
  await page.locator('.ant-select-item-option[title="闲鱼"]').click();
  await expect(jump).toContainText("已归档有 1 单");
  await search("rx-79");
  await expect(jump).toHaveCount(0);
  await search("ＲＸ－７７");
  await jump.click();
  await expect(input).toHaveValue("ＲＸ－７７");
  await expect(page.locator("#channelFilter")).toHaveValue("xianyu");
  await expect(page.locator(".channel-field .ant-select")).toContainText("闲鱼");
  await expect(page.locator("#profitPeriod")).toHaveValue("2026-02");
  await expect(page.locator("#filters [data-filter=archived]")).toHaveAttribute("aria-pressed","true");
  await expect(page.locator(".card-title")).toHaveText("ＲＸ－７７");
  await expect(page.locator("#selectedOrderCount")).toContainText("当前 0 单 · 其他 1 单");
  await expect(jump).toHaveCount(0);
});

test("signed buyer totals fit narrow screens, including selected orders and period entries", async t => {
  const context = await contextFor(t, { serviceWorkers:"block", viewport:{width:320,height:690} });
  const page = await open(context,"buyer");
  await page.evaluate(async () => {
    const { normalizeRecord } = await import("./records.js");
    const { saveRecord } = await import("./workspace-records.js");
    const order = { purchaseDate:"2026-01-03", cost:2500000, sold:true, channel:"xianyu", buyer:"小林",
      dealDate:"2026-02-01", price:12854000, shippedDate:"2026-02-02", confirmedDate:"2026-02-03",
      expectedFee:10000, payoutDate:"2026-02-04", payoutAmount:12844000, sellerPostage:0, mailMode:"collect", shippingBasis:"by-method" };
    await saveRecord(normalizeRecord({ ...order, id:crypto.randomUUID(), name:"大额结算" }));
    await saveRecord(normalizeRecord({ ...order, id:crypto.randomUUID(), name:"预计亏损", confirmedDate:"",
      payoutDate:"", payoutAmount:null, cost:12844000, price:2510000 }));
  });
  await page.reload();
  const check = async selector => {
    const amount = page.locator(selector);
    await expect(amount.first()).toBeVisible();
    const fits = await amount.evaluateAll(nodes => nodes.every(el => {
      const r = document.createRange();
      r.selectNodeContents(el);
      const box = r.getBoundingClientRect(), parent = el.parentElement.getBoundingClientRect();
      // Mixed CJK and Latin glyphs can form multiple runs on a single line.
      const mid = box.y + box.height / 2;
      return box.width > 0 && [...r.getClientRects()].every(run => run.top < mid && run.bottom > mid)
        && box.left >= parent.left - 1 && box.right <= parent.right + 1;
    }) && document.documentElement.scrollWidth <= document.documentElement.clientWidth);
    assert.ok(fits, selector + " / " + JSON.stringify(await page.evaluate(() => [innerWidth, document.documentElement.clientWidth, document.documentElement.scrollWidth])));
  };
  await expect(page.locator("#profitValue")).toHaveText("+¥103,440.00");
  await expect(page.locator("#estimatedProfitValue")).toHaveText("−¥103,440.00");
  await check("#profitValue, #estimatedProfitValue");
  await page.locator("#profitPeriod").selectOption("2026-02");
  await page.locator("#periodOrders").click();
  await expect(page.locator("[data-period-record]")).toBeVisible();
  await check("#periodTitle, #periodRows .profit-order-amount strong");
  await page.locator("[data-close=periodBoard]").click();
  await page.locator("#toggleOrderSelection").click();
  await page.locator("#selectMatchingOrders").click();
  await page.locator("#openProfitBoard").click();
  await expect(page.locator("[data-profit-record]")).toHaveCount(2);
  for (const width of [320,375,430,768]) {
    await page.setViewportSize({width,height:730});
    await check("#selectedProfitTotal, #selectedEstimatedProfit, #selectedPeriodProfit, .profit-stats dd, #profitOrderList .profit-order-amount strong");
    assert.ok(await page.locator("#profitBoardBody").evaluate(e => e.scrollWidth <= e.clientWidth));
  }
});

test("a returned collection sale keeps fees visible and links to its own timeline", async t => {
  const context = await contextFor(t, { serviceWorkers:"block" });
  const page = await open(context, "wanwu");
  await page.evaluate(async () => {
    const ledger = MiniCollectionLedger;
    let item = MiniInvestment.prepareRecord({ id:"manual", name:"独立藏品", category:"其他", status:"已卖出",
      quantity:3, price:600, paid:600, soldPrice:960, soldDate:"2026-02-01", date:"2026-01-01" });
    item = ledger.syncSale(item, null);
    const id = ledger.salesOf(item)[0].id;
    item = ledger.setReceipt(item, id, { amount:945, date:"2026-02-04" });
    item = ledger.recordBuyerRefund(item, id, { amount:960, date:"2026-04-15", returned:true });
    await persistAllData([item], [], "独立售出退款");
    navigate("collection");
  });
  await page.locator("[data-status=已卖出]").click();
  await expect(page.locator(".sale-headline")).toHaveText("-¥15");
  await expect(page.locator("#collectionResultCount")).toHaveText("当前显示 0 件");
  await page.locator(".full-returns summary").click();
  await page.locator("[data-return-record]").click();
  await expect(page.locator("#collectionTimeline")).toContainText("买家退款");
});

test("sold collection counts full returns separately and subtracts postage once on resale", async t => {
  const context = await contextFor(t, { serviceWorkers:"block", viewport:{width:430,height:932} });
  const page = await open(context, "wanwu");
  await page.evaluate(() => persistAllData([MiniInvestment.prepareRecord({ id:"batch", name:"同批",
    quantity:3, category:"其他", price:600, paid:600, status:"已入库", date:"2026-01-01" })], [], "售后"));
  const buyer = await open(context, "buyer");
  const recordSale = returned => buyer.evaluate(async returned => {
    const { normalizeRecord } = await import("./records.js");
    const { saveRecord } = await import("./workspace-records.js");
    const order = normalizeRecord({ id:crypto.randomUUID(), name:"同批", collectionId:"batch", collectionUnits:3,
      cost:60000, buyer:"小林", purchaseDate:"2026-01-01", sold:true, channel:"xianyu", dealDate:"2026-02-01",
      shippedDate:"2026-02-02", confirmedDate:"2026-02-03", payoutDate:"2026-02-04", price:96000,
      payoutAmount:94500, expectedFee:1500, shippingBasis:"by-method",
      ...(returned ? { sellerPostage:0, mailMode:"collect", returnedUnits:3,
        adjustments:[{ id:crypto.randomUUID(), date:"2026-04-15", cents:-96000 }] }
        : { mailMode:"included", sellerPostage:2000, courierTotal:2000, sellerPostageDate:"2026-02-02" }) });
    await saveRecord(order);
    return order.id;
  }, returned);
  const sold = async () => {
    await page.reload();
    await page.waitForFunction(() => Boolean(window.wanwuReady));
    await page.evaluate(async () => { await window.wanwuReady; navigate("collection"); });
    await page.locator("[data-status=已卖出]").click();
  };
  const id = await recordSale(true);
  await sold();
  await expect(page.locator(".sale-headline")).toHaveText("-¥15");
  await expect(page.locator("#collectionResultCount")).toHaveText("当前显示 0 件");
  await page.locator(".full-returns summary").click();
  await page.locator("[data-return-order]").click();
  await expect(page.locator("[data-buyer-detail]")).toContainText(id);
  await page.evaluate(() => navigate("record-detail", { kind:"collection", id:"batch" }));
  await page.getByRole("button", { name:"编辑资料", exact:true }).click();
  await expect(page.locator("#pageContent")).toContainText("累计收回 3 件 · 已售 0 件 · 可售 3 件");
  await expect(page.locator("#pageContent")).not.toContainText("买手已售出");
  const resaleId = await recordSale(false);
  await sold();
  await expect(page.locator(".sale-headline")).toHaveText("+¥310");
  await expect(page.locator(".sold-freight")).toContainText("¥20");
  await expect(page.locator(".full-returns summary")).toContainText("损益 -¥15");
  await page.locator(".full-returns summary").click();
  assert.ok(await page.locator("#floatingAdd").evaluate(el =>
    el.getBoundingClientRect().bottom <= document.querySelector("#pageContent").getBoundingClientRect().top));
  await expect(page.locator("#collectionResultCount")).toHaveText("当前显示 3 件");
  const search = page.locator("#collectionSearch");
  await search.fill(id);
  await search.press("Enter");
  await expect(page.locator(".sale-headline")).toHaveText("-¥15");
  await expect(page.locator("#collectionResultCount")).toHaveText("当前显示 0 件");
  await expect(page.locator("[data-return-order]")).toBeVisible();
  await search.fill("小林 #" + resaleId.slice(-10));
  await search.press("Enter");
  await expect(page.locator(".sale-headline")).toHaveText("+¥325");
  await expect(page.locator(".full-returns")).toHaveCount(0);
  await expect(page.locator(".sale-matches .linked-order")).toHaveCount(1);
  await page.locator("[data-list-view=grid]").click();
  await page.locator(".showcase-item").click();
  await expect(page.locator("#collectionTimeline .receipt-target")).toContainText("+¥325");
  await expect(page.locator("#collectionTimeline .linked-order").filter({ hasText:"已全退" })).toContainText("-¥15");
  assert.equal(await page.evaluate(() => collectionLedger.totals(allLifeExpenses()).profit), 31000);
});

test("buyer order number has its own line and copies only the searchable reference", async t => {
  const context = await contextFor(t, { serviceWorkers: "block", hasTouch: true });
  const page = await open(context, "buyer");
  await page.evaluate(async () => {
    const { normalizeRecord } = await import("./records.js");
    const { saveRecord } = await import("./workspace-records.js");
    await saveRecord(normalizeRecord({ id: "72608332-af0a-4298-ae00-f6befadb7562", name: "同款手办",
      cost: 18000, purchaseDate: "2026-02-01", buyer: "长昵称用于测试换行的买家" }));
  });
  await page.reload();
  const button = page.locator("#recordList [data-copy-number]");
  await expect(button).toHaveText("订单编号：#db7562");
  for (const width of [430, 320]) {
    await page.setViewportSize({ width, height: 800 });
    assert.ok(await button.evaluate(el => {
      const rect = el.getBoundingClientRect();
      const buyer = el.previousElementSibling.getBoundingClientRect();
      const number = el.querySelector("b").getBoundingClientRect();
      return number.top > buyer.bottom && Math.abs(rect.left - buyer.left) < 1 &&
        number.right <= el.closest(".record-card").getBoundingClientRect().right &&
        document.documentElement.scrollWidth <= innerWidth;
    }));
  }
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", { configurable: true,
      value: { writeText: async text => { window.copiedNumber = text; } } });
  });
  await button.tap();
  await expect(page.locator("#toast")).toContainText("已复制订单编号 #db7562");
  assert.equal(await page.evaluate(() => window.copiedNumber), "#db7562");
  await expect(page.locator("#orderDetail")).not.toBeVisible();
  await page.locator("#toggleOrderSelection").click();
  await page.evaluate(() => { Object.defineProperty(navigator, "clipboard", { value: undefined }); });
  await button.press("Enter");
  const manual = page.locator(".workspace-dialog textarea");
  await expect(manual).toHaveValue("#db7562");
  assert.ok(await manual.evaluate(el => el.readOnly && el.selectionStart === 0 && el.selectionEnd === el.value.length));
  await page.locator("[data-workspace-confirm]").click();
  await expect(page.locator("[data-select-order]")).not.toBeChecked();
  await expect(page.locator("#orderDetail")).not.toBeVisible();
});

test("buyer order suffix collisions stay distinct and copying uses the actual whole ID", async t => {
  const context = await contextFor(t, { serviceWorkers:"block" });
  const page = await open(context, "buyer");
  const ids = ["ffc15884-e96f-49d1-a5cf-052f2fed4391", "ac131664-e96f-49d1-a5cf-052fa4ed4391"];
  await page.evaluate(async ids => {
    const { normalizeRecord } = await import("./records.js");
    const { saveRecord } = await import("./workspace-records.js");
    for (const id of ids) await saveRecord(normalizeRecord({ id, name:"同名", buyer:"小林", purchaseDate:"2026-01-01", cost:20000 }));
  }, ids);
  await page.reload();
  await expect(page.locator(".card-suffix")).toHaveCount(2);
  assert.deepEqual((await page.locator(".card-suffix").allTextContents()).sort(), ["#2fed4391", "#a4ed4391"]);
  await page.locator('[data-record="' + ids[1] + '"].card-title').click();
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", { configurable:true,
      value:{ writeText:async value => { window.testCopiedId = value; } } });
  });
  await expect(page.locator(".order-copy")).toContainText("收放有度生成的订单编号");
  await page.locator(".order-copy [data-copy-number]").click();
  await expect(page.locator(".order-copy [role=status]")).toContainText("#a4ed4391");
  assert.equal(await page.evaluate(() => window.testCopiedId), "#a4ed4391");
  await page.locator("[data-copy-order]").click();
  await expect(page.locator(".order-copy")).toContainText("完整订单编号已复制");
  assert.equal(await page.evaluate(() => window.testCopiedId), ids[1]);
  await page.evaluate(() => { Object.defineProperty(navigator, "clipboard", { value:undefined }); });
  await page.locator("[data-copy-order]").click();
  await expect(page.locator(".order-copy input")).toHaveValue(ids[1]);
});

test("buyer status changes keep the toolbar and scroll position stable until the latest query completes", async t => {
  const context = await contextFor(t, { serviceWorkers:"block", viewport:{width:1440,height:730}, isMobile:false });
  const page = await open(context, "buyer");
  await page.evaluate(async () => {
    const { normalizeRecord } = await import("./records.js");
    const { saveRecord } = await import("./workspace-records.js");
    for (let i = 0; i < 8; i++) {
      await saveRecord(normalizeRecord({ id:crypto.randomUUID(), name:"测试订单" + i, buyer:"顾客" + i, cost:20000,
        purchaseDate:"2026-01-02", sold:true, price:32000, channel:"xianyu", dealDate:"2026-02-01",
        shippedDate:"2026-02-02", sellerPostage:0, mailMode:"collect", shippingBasis:"by-method" }));
    }
  });
  await page.goto(origin + "/buyer/?workspace=1&view=web");
  await expect(page.locator("#recordList .record-card")).toHaveCount(8);
  for (const width of [1440,390]) {
    await page.setViewportSize({width, height:730});
    const frames = await page.evaluate(async () => {
      const get = selector => document.querySelector(selector);
      const tick = () => new Promise(resolve => requestAnimationFrame(resolve));
      window.scrollTo(0, 120);
      await tick();
      const positions = [];
      const sample = () => {
        const bar = get("#filters").getBoundingClientRect();
        const stats = get(".overview-actions").getBoundingClientRect();
        positions.push([scrollY, bar.y, stats.x, stats.width, !!get("#listCount").textContent, !!get("#recordList .loading")]);
      };
      sample();
      for (const selector of [".overview-actions [data-filter=review]", "#filters [data-filter=confirm]", "#filters [data-filter=all]"]) {
        get(selector).click();
        sample();
        do { await tick(); sample(); } while (get("#recordList").getAttribute("aria-busy") === "true");
      }
      for (const key of ["review", "all", "ship", "confirm"]) get("#filters [data-filter=" + key + "]").click();
      return positions;
    });
    assert.ok(frames[0][0] > 0);
    for (const frame of frames) assert.deepEqual(frame, frames[0]);
    await expect(page.locator("#recordList")).toHaveAttribute("aria-busy", "false");
    await expect(page.locator("#filters [data-filter=confirm]")).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("#recordList .record-card")).toHaveCount(8);
    assert.equal(await page.locator("#recordList").evaluate(list => list.inert), false);
  }
});

test("month activity, all orders and detail agree on the partial payment", async t => {
  const context = await contextFor(t, { serviceWorkers:"block", viewport:{width:320,height:670} });
  const buyer = await open(context, "buyer");
  await buyer.evaluate(async () => {
    const { normalizeRecord } = await import("./records.js");
    const { saveRecord } = await import("./workspace-records.js");
    await saveRecord(normalizeRecord({ id:crypto.randomUUID(), name:"预收测试", buyer:"小陈", cost:20000, purchaseDate:"2026-01-02",
      sold:true, channel:"both", price:42000, expectedFee:500, dealDate:"2026-02-01", shippedDate:"2026-02-02", confirmedDate:"2026-02-03",
      wechatDate:"2026-02-01", wechatAmount:10000, wechatState:"received", sellerPostage:0, mailMode:"collect", shippingBasis:"by-method" }));
  });
  const page = await open(context, "wanwu");
  await buyer.reload();
  await expect(buyer.locator("#recordList .card-suffix")).toHaveText(/^#.{6}$/);
  await expect(buyer.locator("#recordList .card-finance")).toContainText("已收款¥100.00");
  await expect(buyer.locator("#recordList .card-finance")).toContainText("预计待收¥315.00");
  await page.goto(origin + "/mini%20program/workspace.html?workspace=1&view=mini#/buyer-orders?activity=2026-02");
  await page.locator("#activitySearch").fill("小陈 微信收款");
  for (const selector of ["[data-go=buyer-orders]", ".buyer-card-open"]) {
    await expect(page.locator(".buyer-ledger-money")).toContainText("已收款¥100");
    await expect(page.locator(".buyer-ledger-money")).toContainText("预计待收¥315");
    await expect(page.locator(".buyer-ledger-money")).toContainText("预计收益+¥215");
    await page.locator(selector).click();
  }
  await expect(page.locator("[data-buyer-detail]")).toContainText("预计待收¥315");
  assert.equal(await page.evaluate(() => collectionLedger.totals(allLifeExpenses()).revenue), 10000);
});

test("pending view excludes settled siblings and nets early WeChat receipts without mutating the ledger", async t => {
  const context = await contextFor(t, { serviceWorkers:"block", viewport:{width:320,height:660} });
  const page = await open(context, "wanwu");
  await page.evaluate(async () => {
    await persistAllData([MiniInvestment.prepareRecord({ id:"batch", name:"一批", category:"其他", quantity:3,
      price:600, paid:600, status:"已入库", date:"2026-01-01" })], [], "同批订单");
  });
  const buyer = await open(context, "buyer");
  await buyer.evaluate(async () => {
    const { normalizeRecord } = await import("./records.js");
    const { saveRecord } = await import("./workspace-records.js");
    const common = { name:"一批", collectionId:"batch", collectionUnits:1, cost:20000, purchaseDate:"2026-01-01",
      sold:true, price:42000, expectedFee:500, dealDate:"2026-02-01", shippedDate:"2026-02-02",
      confirmedDate:"2026-02-03", mailMode:"collect", shippingBasis:"by-method" };
    await saveRecord(normalizeRecord({ ...common, id:crypto.randomUUID(), buyer:"已结算", channel:"xianyu",
      payoutAmount:41500, payoutDate:"2026-02-04" }));
    await saveRecord(normalizeRecord({ ...common, id:crypto.randomUUID(), buyer:"待到账", channel:"both",
      wechatState:"received", wechatDate:"2026-02-01", wechatAmount:10000 }));
  });
  await page.reload();
  await page.waitForFunction(() => Boolean(window.wanwuReady));
  await page.evaluate(async () => { await window.wanwuReady; navigate("collection"); });
  await page.locator("[data-status=已卖出]").click();
  await expect(page.locator("#pageContent")).toContainText("当前显示 2 件");
  await page.locator("[data-receipt-filter=pending]").click();
  await expect(page.locator("#pageContent")).toContainText("当前显示 1 件");
  await expect(page.locator("#collectionReceiptShortcut")).toContainText("¥315");
  await expect(page.locator(".receivables-card .big-money")).toHaveText("¥315");
  await expect(page.locator(".receivables-card")).toContainText("已收部分¥100");
  await expect(page.locator(".receivables-card")).toContainText("预计手续费¥5");
  await expect(page.locator(".record-list .row-receivable")).toHaveText("¥315");
  const shortcut = page.locator(".receipt-entry [data-buyer-handoff]");
  await expect(shortcut).toHaveCount(1);
  await expect(shortcut).toContainText("核对到账");
  await shortcut.click();
  await expect(page.locator("#settlementStage")).toBeVisible();
  await expect(page.locator('[name=buyer]')).toHaveValue("待到账");
  await expect(page.locator("#payoutHint")).toContainText("微信已收 ¥100.00，预计尾款 ¥315.00");
  await page.locator('[data-close="editor"]').click();
  await page.locator("#workspaceHome").click();
  await expect(shortcut).toBeVisible();
  await page.locator("[data-list-view=grid]").click();
  await expect(page.locator(".showcase-receivable")).toHaveText("¥315");
  await page.reload();
  await expect(page.locator(".showcase-item")).toHaveAccessibleName(/预计待到账 ¥315/);
  await page.locator("[data-list-view=list]").click();
  await page.locator("#collectionSearch").fill("不匹配的名称");
  await page.locator("#collectionSearchButton").click();
  await expect(page.locator(".collection-empty")).toContainText("当前筛选下没有待到账款项");
  await page.locator("#clearCollectionFilters").click();
  await expect(shortcut).toBeVisible();
  const add = page.locator("#floatingAdd");
  await expect(add).toHaveAccessibleName("新增收藏");
  assert.ok(await add.evaluate(el => el.getBoundingClientRect().bottom <= document.querySelector("#pageContent").getBoundingClientRect().top));
  await page.locator("#manageCategories").click();
  await page.locator("#finishCategoryManager").click();
  await page.locator("#collectionReceiptShortcut").click();
  await expect(page.locator(".sold-investment-split")).toContainText("购入成本¥200");
  await expect(page.locator("#pageContent")).toContainText("当前显示 2 件");
  assert.equal(await page.evaluate(() => collectionLedger.totals(allLifeExpenses()).revenue), 51500);
  await page.evaluate(() => navigate("life"));
  await expect(add).toHaveAccessibleName("新增支出");
  await add.click();
  await expect(page.locator("#lifeExpenseForm")).toBeVisible();
});

test("batch receipt choices exclude settled orders, prioritize balances and open the right payment fields", async t => {
  const context = await contextFor(t, { serviceWorkers:"block", viewport:{width:430,height:932} });
  const page = await open(context, "wanwu");
  await page.evaluate(async () => {
    await persistAllData([MiniInvestment.prepareRecord({ id:"three", name:"同日三笔", category:"其他", quantity:3,
      price:600, paid:600, status:"已入库", date:"2026-01-01" })], [], "同日订单");
  });
  const buyer = await open(context, "buyer");
  await buyer.evaluate(async () => {
    const { normalizeRecord } = await import("./records.js");
    const { saveRecord } = await import("./workspace-records.js");
    const base = { name:"同日三笔", collectionId:"three", collectionUnits:1, cost:20000, purchaseDate:"2026-01-01",
      sold:true, channel:"xianyu", price:42000, expectedFee:500, dealDate:"2026-02-01", shippedDate:"2026-02-02",
      confirmedDate:"2026-02-03", mailMode:"collect", shippingBasis:"by-method" };
    for (const changes of [{ buyer:"甲", payoutAmount:41500, payoutDate:"2026-02-04" },
      { buyer:"乙", channel:"both", wechatState:"received", wechatDate:"2026-02-01", wechatAmount:10000 },
      { buyer:"丙", channel:"wechat", wechatState:"pending", expectedFee:0, price:19400, tracking:"SF18001234" }]) {
      await saveRecord(normalizeRecord({ ...base, ...changes, id:crypto.randomUUID() }));
    }
  });
  await page.reload();
  await page.waitForFunction(() => Boolean(window.wanwuReady));
  await page.evaluate(async () => { await window.wanwuReady; navigate("collection"); });
  await page.locator("[data-status=已卖出]").click();
  await page.locator("[data-receipt-filter=pending]").click();
  const channel = page.locator("#receiptChannel");
  await channel.selectOption("both");
  await expect(page.locator(".receivables-card .big-money")).toHaveText("¥315");
  await page.locator("#collectionSearch").fill("微信");
  await page.locator("#collectionSearch").press("Enter");
  await expect(channel).toHaveValue("wechat");
  await expect(page.locator(".receivables-card .big-money")).toHaveText("¥194");
  await channel.selectOption("xianyu");
  await expect(page.locator(".receivables-card .big-money")).toHaveText("¥0");
  await channel.selectOption("");
  await expect(page.locator(".receivables-card .big-money")).toHaveText("¥509");
  await page.locator(".receipt-entry summary").click();
  const choices = page.locator(".receipt-entry .linked-order");
  await expect(choices).toHaveCount(2);
  await expect(page.locator(".receipt-entry")).not.toContainText("甲");
  const allOrders = await open(context, "wanwu");
  await allOrders.evaluate(() => navigate("buyer-orders"));
  await allOrders.locator("#activitySearch").fill("快递单号：ｓｆ１８００－１２３４");
  await expect(allOrders.locator("#activityResults")).toContainText("匹配 1 单");
  await expect(allOrders.locator("#activityResults")).toContainText("丙");
  await allOrders.close();
  await expect(choices.filter({ hasText:"乙" })).toContainText("¥315");
  await expect(choices.filter({ hasText:"丙" })).toContainText("¥194");
  await expect(choices.filter({ hasText:"乙" })).toContainText("闲鱼＋微信 · 微信已收 ¥100");
  await expect(choices.filter({ hasText:"丙" }).locator(".receipt-payment")).toHaveText("微信");
  const selected = choices.filter({ hasText:"丙" });
  const id = new URL(await selected.getAttribute("href")).searchParams.get("edit");
  await selected.click();
  await expect(page.locator('[name=buyer]')).toHaveValue("丙");
  await page.locator("[data-close=editor]").click();
  await expect(page.locator("#editor")).not.toBeVisible();
  await page.locator("#workspaceHome").click();
  await expect(page.locator(".receipt-entry details")).toHaveJSProperty("open", true);
  const search = page.locator("#collectionSearch");
  const total = page.locator(".receivables-card .big-money");
  await search.fill("乙");
  await page.locator("#collectionSearchButton").click();
  await expect(choices).toHaveCount(1);
  await expect(choices).toContainText("乙");
  await expect(total).toHaveText("¥315");
  await expect(page.locator(".list-meta")).toContainText("当前显示 1 件");
  await search.fill("#" + id.slice(-6).toUpperCase());
  await search.press("Enter");
  await expect(choices).toHaveCount(1);
  await expect(choices).toContainText("丙");
  await expect(total).toHaveText("¥194");
  await page.locator("[data-list-view=grid]").click();
  await expect(page.locator(".showcase-name")).toBeVisible();
  await expect(page.locator(".showcase-name")).toHaveText("同日三笔");
  await expect(page.locator(".showcase-order")).toHaveText("订单编号：#" + id.slice(-6));
  await expect(page.locator(".showcase-receivable")).toHaveText("¥194");
  await page.locator(".showcase-item").click();
  const target = page.locator("#collectionTimeline .receipt-target");
  await expect(target).toHaveCount(1);
  await expect(target).toBeInViewport({ ratio:1 });
  await expect(target).toContainText("本次查找");
  assert.equal(new URL(await target.getAttribute("href")).searchParams.get("edit"), id);
  await page.goBack();
  await expect(total).toHaveText("¥194");
  await search.fill("乙");
  await expect(page.locator("#collectionResultCount")).toContainText("点搜索更新结果");
  await page.locator("[data-list-view=list]").click();
  await expect(total).toHaveText("¥194");
  await expect(search).toHaveValue("乙");
  await expect(page.locator("#collectionResultCount")).toContainText("点搜索更新结果");
  await search.press("Enter");
  await expect(total).toHaveText("¥315");
  await search.fill("");
  await expect(total).toHaveText("¥509");
  await search.fill("丙");
  await page.locator("#collectionSearchButton").click();
  await expect(total).toHaveText("¥194");
  await page.locator("#clearCollectionSearch").click();
  await expect(total).toHaveText("¥509");
  await page.locator("[data-list-view=list]").click();
  await expect(page.locator(".receipt-entry details")).toHaveJSProperty("open", true);
  assert.ok(await page.locator("#floatingAdd").evaluate(el => el.getBoundingClientRect().bottom <= document.querySelector("#pageContent").getBoundingClientRect().top));
  await page.locator("[data-list-view=grid]").click();
  await expect(page.locator(".showcase-receivable")).toHaveText("¥509");
  await expect(page.locator(".showcase-order")).toHaveText("2 单");
  await search.fill("同日三笔");
  await search.press("Enter");
  await page.locator("[data-receipt-filter=all]").click();
  await expect(page.locator(".showcase-order")).toHaveText("3 单 · 2 待收");
  await expect(page.locator(".showcase-receivable")).toHaveText("¥509");
  await page.locator("[data-receipt-filter=pending]").click();
  await page.locator(".showcase-item").click();
  await expect(target).toHaveCount(2);
  await expect(target.filter({ hasText:"甲" })).toHaveCount(0);
  await page.goBack();
  await page.locator("#clearCollectionSearch").click();
  await page.locator(".showcase-item").click();
  const links = page.locator("#collectionTimeline .linked-order");
  await expect(links).toHaveCount(3);
  await expect(target).toHaveCount(0);
  await expect(links.last()).toContainText("已结算");
  await expect(links.first()).toContainText("成本 ¥200");
  await links.filter({ hasText:"丙" }).click();
  await expect(page.locator("#wechatPanel")).toBeVisible();
  await expect(page.locator('[name=buyer]')).toHaveValue("丙");
});

test("receipt month narrows the same batch by deal day across views, reload and reset", async t => {
  const context = await contextFor(t, { serviceWorkers:"block", viewport:{ width:320, height:740 } });
  const page = await open(context, "wanwu");
  await page.evaluate(() => persistAllData([MiniInvestment.prepareRecord({ id:"batch", name:"跨月", category:"其他",
    quantity:2, price:200, paid:200, status:"已入库", date:"2026-01-01" })], [], "跨月"));
  const buyer = await open(context, "buyer");
  await buyer.evaluate(async () => {
    const { normalizeRecord } = await import("./records.js");
    const { saveRecord } = await import("./workspace-records.js");
    const common = { name:"跨月", collectionId:"batch", collectionUnits:1, cost:10000, purchaseDate:"2026-01-01",
      sold:true, shippedDate:"2026-03-31", confirmedDate:"2026-04-02", mailMode:"collect", shippingBasis:"by-method" };
    for (const sale of [
      { buyer:"甲", channel:"both", price:42000, dealDate:"2026-02-28", expectedFee:500,
        wechatState:"received", wechatDate:"2026-03-01", wechatAmount:10000 },
      { buyer:"乙", channel:"xianyu", price:19500, dealDate:"2026-03-31", expectedFee:100 },
    ]) await saveRecord(normalizeRecord({ ...common, ...sale, id:crypto.randomUUID() }));
  });
  await page.reload();
  await page.waitForFunction(() => Boolean(window.wanwuReady));
  await page.evaluate(async () => { await window.wanwuReady; navigate("collection", { review:"receipts" }); });
  const total = page.locator(".receivables-card .big-money");
  const month = page.locator("#receiptMonth");
  const search = page.locator("#collectionSearch");
  await expect(total).toHaveText("¥509");
  const id = await page.evaluate(() => state.buyerOrders.find(order => order.buyer === "甲").id);
  const otherId = await page.evaluate(() => state.buyerOrders.find(order => order.buyer === "乙").id);
  await search.fill("#" + id.slice(-6) + " ＃" + otherId.slice(-6) + " #" + id.slice(-6));
  await search.press("Enter");
  await expect(total).toHaveText("¥509");
  await expect(page.locator("#receiptOrderNote")).toHaveCount(0);
  await search.fill("#" + id + " #not-found");
  await search.press("Enter");
  await expect(page.locator("#receiptOrderNote")).toContainText("未匹配的订单编号：#not-found");
  await expect(total).toHaveText("¥315");
  await search.fill("3月31日 乙");
  await search.press("Enter");
  await expect(month).toHaveValue("03-31");
  await expect(total).toHaveText("¥194");
  await search.fill("2026年2月29日 仅闲鱼 乙");
  await search.press("Enter");
  await expect(search).toHaveAttribute("aria-invalid", "true");
  await expect(page.locator("#receiptDateWarning")).toContainText("成交日期无效");
  await expect(total).toHaveCount(0);
  await expect(month).toHaveValue("");
  await expect(month.locator('[value="2026-03"]')).toContainText("1 笔");
  await page.locator('[data-deal-month=""]').click();
  await expect(search).toHaveValue("乙");
  await expect(page.locator("#receiptChannel")).toHaveValue("xianyu");
  await expect(total).toHaveText("¥194");
  await search.fill("2026-02 2026-03-31 乙");
  await search.press("Enter");
  await page.locator('[data-deal-month="2026-03-31"]').click();
  await expect(month).toHaveValue("2026-03-31");
  await expect(total).toHaveText("¥194");
  await search.fill("2026/03/31 2026年3月 仅闲鱼 乙");
  await search.press("Enter");
  await expect(page.locator("#receiptOrderNote")).toHaveCount(0);
  await expect(month).toHaveValue("2026-03-31");
  await expect(total).toHaveText("¥194");
  await page.locator('[data-deal-month="2026-03"]').click();
  await expect(month).toHaveValue("2026-03");
  await search.fill("全部渠道");
  await search.press("Enter");
  await expect(search).toHaveValue("乙");
  await expect(page.locator("#receiptChannel")).toHaveValue("");
  await expect(month).toHaveValue("2026-03");
  await search.fill("全部月份");
  await search.press("Enter");
  await expect(month).toHaveValue("");
  await expect(search).toHaveValue("乙");
  await expect(total).toHaveText("¥194");
  await search.fill("２０２６年２月 甲 #" + id.slice(-6));
  await search.press("Enter");
  await expect(month).toHaveValue("2026-02");
  await expect(search).toHaveValue("甲 #" + id.slice(-6));
  await expect(total).toHaveText("¥315");
  await page.locator("[data-receipt-filter=all]").click();
  await expect(search).toHaveValue("甲 #" + id.slice(-6));
  await expect(page.locator("#collectionResultCount")).toHaveText("当前显示 1 件");
  await expect(page.locator("#collectionReceiptShortcut")).toContainText("¥315");
  await page.locator("[data-receipt-filter=pending]").click();
  await expect(month).toHaveValue("");
  await page.locator("#clearCollectionSearch").click();
  await month.selectOption("2026-02");
  await expect(total).toHaveText("¥315");
  await expect(page.locator(".receivables-card")).toContainText(/已收部分\s*¥100\s*预计手续费\s*¥5/);
  await search.fill("2026-03");
  await search.press("Enter");
  await expect(month).toHaveValue("2026-03");
  await expect(total).toHaveText("¥194");
  await expect(page.locator(".receivables-card")).toContainText(/已收部分\s*¥0\s*预计手续费\s*¥1/);
  await page.locator("[data-list-view=grid]").click();
  await page.reload();
  await expect(page.locator(".showcase-receivable")).toHaveText("¥194");
  await expect(month).toHaveValue("2026-03");
  const shortcut = page.locator("#collectionReceiptShortcut");
  await shortcut.click();
  await expect(page.locator(".sold-investment-split")).toBeVisible();
  await expect(shortcut).toContainText("¥194");
  await page.reload();
  await shortcut.click();
  await expect(month).toHaveValue("2026-03");
  await expect(total).toHaveText("¥194");
  await search.fill("甲");
  await search.press("Enter");
  await expect(total).toHaveText("¥0");
  await page.locator("#clearCollectionFilters").click();
  await expect(month).toHaveValue("");
  await expect(total).toHaveText("¥509");
  await search.fill("３ 月 混合收款 乙");
  await search.press("Enter");
  await expect(total).toHaveText("¥0");
  await page.locator("#showAllReceiptChannels").click();
  await expect(month).toHaveValue("03");
  await expect(search).toHaveValue("乙");
  await expect(total).toHaveText("¥194");
  await search.fill("仅闲鱼 甲");
  await search.press("Enter");
  await expect(total).toHaveText("¥0");
  await page.locator("#relaxReceiptFilters").click();
  await expect(search).toHaveValue("甲");
  await expect(month).toHaveValue("");
  await expect(total).toHaveText("¥315");
  await page.locator("#clearCollectionSearch").click();
  await month.selectOption("2026-02");
  await page.locator("[data-receipt-filter=all]").click();
  await search.fill("查无此单");
  await search.press("Enter");
  await page.locator("#clearCollectionFilters").click();
  await expect(page.locator("[data-status=已卖出]")).toHaveClass("active");
  await expect(shortcut).toContainText("¥509");
  await search.fill("２０２６ 年 ２ 月 闲鱼 + 微信 甲");
  await search.press("Enter");
  await expect(shortcut).toContainText("¥315");
  await expect(page.locator("#collectionResultCount")).toHaveText("当前显示 1 件");
  await shortcut.click();
  await expect(month).toHaveValue("2026-02");
  await expect(page.locator("#receiptChannel")).toHaveValue("both");
  await month.selectOption("2026-03");
  await expect(total).toHaveText("¥0");
  await expect(month.locator('[value="2026-03"]')).toContainText("0 笔");
  await page.locator("#showAllReceiptMonths").click();
  await expect(month).toHaveValue("");
  await expect(search).toHaveValue("甲");
  await expect(page.locator("#receiptChannel")).toHaveValue("both");
  await expect(total).toHaveText("¥315");
  assert.equal(await page.evaluate(() => collectionLedger.totals(allLifeExpenses()).revenue), 10000);
  await page.evaluate(() => { state.lifeYear = 2026; state.lifeSearch = "混合收款"; navigate("life"); });
  await expect(page.locator("#lifeExpenseResults")).toContainText("匹配 1 笔");
  await expect(page.locator("#lifeExpenseResults")).toContainText("收入 ¥100");
});

test("clearing an actual deposit followed by a note edit preserves blank versus explicit zero", async t => {
  const context = await contextFor(t, { serviceWorkers:"block" });
  await context.clock.setFixedTime(new Date("2026-12-15T04:00:00Z"));
  const page = await open(context, "wanwu");
  await page.evaluate(() => navigate("savings"));
  const save = page.locator("#saveSavingsMonth");
  const actual = page.locator("#savingsActual");
  const edit = async () => { await save.click(); await page.locator("#confirmSavingsEdit").click(); await expect(actual).toBeEditable(); };
  await page.locator("#savingsSalary").fill("7000");
  await actual.fill("200");
  await save.click();
  await expect(actual).not.toBeEditable();
  await edit();
  await actual.fill("");
  await save.click();
  await expect(page.locator(".savings-status")).toHaveText("仅测算");
  await page.reload();
  await expect(actual).toHaveValue("");
  await edit();
  await page.locator("#savingsNote").fill("补备注");
  await save.click();
  await expect(page.locator(".savings-status")).toHaveText("仅测算");
  assert.equal(await page.evaluate(() => state.savings.months["2026-12"].actual), null);
  await edit();
  await actual.fill("0");
  await save.click();
  await expect(page.locator(".savings-status")).toHaveText("已入账");
  assert.deepEqual(await page.evaluate(() => [state.savings.months["2026-12"].actual, state.savings.currentBalance,
    state.savings.transactions.map(row => row.amount)]), [0,0,[200,-200]]);
});

async function openPaymentScheduleSample(t) {
  const context = await contextFor(t, { serviceWorkers: "block", hasTouch: true });
  await context.clock.setFixedTime(new Date("2026-12-14T04:00:00Z"));
  const page = await open(context, "wanwu");
  await page.evaluate(async () => {
    const date = "2026-12-03";
    const rows = [
      { id: "plan", name: "星际 预定款", category: "高达模型", price: 320, paid: 20, status: "预定中", preorderChannel: "淘宝", date, dueDate: "2026-12-25" },
      { id: "stock", name: "手办 现货", category: "其他", price: 50, paid: 50, status: "已入库", date }
    ].map(row => MiniInvestment.prepareRecord(row, null, date));
    await persistAllData(rows, [], "补款与范围");
    location.hash = "#/investment-records?month=2026-12&view=list&date=2026-12-03&type=all";
  });
  await page.locator("[data-monthly-calendar]").waitFor();
  return page;
}

async function openPreorderReview(t, overrides, route = "investment") {
  const context = await contextFor(t, { serviceWorkers: "block", hasTouch: true });
  await context.clock.setFixedTime(new Date("2026-12-14T04:00:00Z"));
  const page = await open(context, "wanwu");
  await page.evaluate(async ({ overrides, route }) => {
    const rows = overrides.map((row, i) => MiniInvestment.prepareRecord({
      id: "review-" + i, name: "模型" + i, category: "其他", price: 320, paid: 20, date: "2026-12-03",
      preorderChannel: "淘宝", status: "预定中", dueDate: "2026-12-25", ...row
    }, null, "2026-12-14"));
    await persistAllData(rows, [], "排期检查");
    navigate(route);
  }, { overrides, route });
  return page;
}

test("investment outlook keeps the exact window across both entry points and clears stale searches", async t => {
  const page = await openPreorderReview(t, [{}, { dueDate: "2027-01-13" }, { paid: 320, arrivalDate: "2026-12-24" }]);
  const rows = page.locator(".inv-notes-list .inv-note");
  const link = page.locator("[data-outlook]");
  await expect(link).toContainText("1 笔");
  await expect(link).toContainText("¥300");
  await link.tap();
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("模型0");
  await page.reload();
  await expect(page.locator("[data-inv-filter] [name=status]")).toHaveValue("upcoming");
  const search = page.locator("[data-inv-filter] [name=search]");
  await search.fill("无结果");
  await search.press("Enter");
  await expect(rows).toHaveCount(0);
  await page.locator("#headerBack").tap();
  await link.tap();
  await expect(search).toHaveValue("");
  await expect(rows).toHaveCount(1);
  await page.evaluate(() => navigate("savings"));
  await link.tap();
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("模型0");
  await page.locator("[data-notes-all]").tap();
  await expect(rows).toHaveCount(3);
});

test("investment outlook opens unscheduled tasks if only quarter and undated payments qualify", async t => {
  const page = await openPreorderReview(t, [
    { dueDate: "", dueQuarter: "2026-Q4" }, { dueDate: "" }, { dueDate: "2027-01-13" }
  ]);
  const link = page.locator("[data-outlook]");
  await expect(link).toContainText("未定日期补款 · 2 笔");
  await link.tap();
  await expect(page.locator("[data-inv-filter] [name=status]")).toHaveValue("unscheduled");
  await expect(page.locator(".inv-notes-list .inv-note")).toHaveCount(2);
  await expect(page.locator(".inv-notes-list")).not.toContainText("模型2");
});

test("investment outlook separates mixed dates on both the board and savings without overstating the forecast", async t => {
  const page = await openPreorderReview(t, [
    {}, { dueDate: "", dueQuarter: "2026-Q4" }, { dueDate: "" }, { dueDate: "2027-03-01" }
  ]);
  const due = page.locator("[data-payment-scope=upcoming]");
  const undated = page.locator("[data-payment-scope=unscheduled]");
  const rows = page.locator(".inv-notes-list .inv-note");
  await expect(due).toContainText("1 笔");
  await expect(due).toContainText("¥300");
  await expect(undated).toContainText("未定日期补款 · 2 笔");
  await undated.locator("span").tap();
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText("模型1");
  await expect(rows.last()).toContainText("模型2");
  await page.locator("#headerBack").tap();
  await due.tap();
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("模型0");
  await page.evaluate(() => navigate("savings"));
  await page.locator("#savingsSalary").fill("1000");
  await expect(due).toContainText("¥620.00");
  await expect(undated).not.toContainText("¥");
  await undated.press("Enter");
  await expect(rows).toHaveCount(2);
  await page.reload();
  await expect(page.locator("[data-inv-filter] [name=status]")).toHaveValue("unscheduled");
  await expect(rows).toHaveCount(2);
});

test("investment outlook keyboard pricing keeps the action on its item after cancel and save", async t => {
  const page = await openPreorderReview(t, Array.from({ length: 12 }, (_, i) => ({
    price: null, pricePending: true, dueDate: "2026-12-" + (15 + i)
  })));
  await page.locator("[data-outlook]").tap();
  const rows = page.locator(".inv-notes-list .inv-note");
  const trigger = rows.nth(7).locator("[data-inv-action=confirm-price]");
  await trigger.scrollIntoViewIfNeeded();
  await trigger.focus();
  const top = await page.evaluate(() => content.scrollTop);
  await trigger.press("Enter");
  const price = page.locator(".inv-modal [name=price]");
  await price.press("Escape");
  await expect(trigger).toBeFocused();
  await trigger.press("Enter");
  await price.fill("320");
  await price.press("Enter");
  await expect(rows.nth(7).locator("[data-inv-action=payment]")).toBeFocused();
  assert.equal(await page.evaluate(() => content.scrollTop), top);
  await page.keyboard.press("Tab");
  await expect(rows.nth(8)).toBeFocused();
});

test("investment outlook keyboard settlement targets the adjacent task then the empty list link", async t => {
  const page = await openPreorderReview(t, [{}, { dueDate: "2026-12-26" }]);
  await page.locator("[data-outlook]").tap();
  const rows = page.locator(".inv-notes-list .inv-note");
  for (const remaining of [1, 0]) {
    await rows.first().locator("[data-inv-action=payment]").press("Enter");
    await page.locator(".inv-modal [name=amount]").fill("300");
    await page.locator(".inv-modal [type=submit]").press("Enter");
    await expect(rows).toHaveCount(remaining);
    if (remaining) await expect(rows.first()).toBeFocused();
    else await expect(page.locator("[data-notes-all]")).toBeFocused();
  }
});

test("investment outlook touch pricing avoids moving keyboard focus after save", async t => {
  const page = await openPreorderReview(t, [{ price: null, pricePending: true }], "preorder-notes");
  await page.locator(".inv-notes-list [data-inv-action=confirm-price]").tap();
  await page.locator(".inv-modal [name=price]").fill("320");
  await page.locator(".inv-modal [type=submit]").tap();
  await expect(page.locator(".inv-modal")).toHaveCount(0);
  await expect(page.locator(".inv-notes-list [data-inv-action=payment]")).toBeVisible();
  await expect(page.locator(".inv-notes-list :focus")).toHaveCount(0);
});

test("life and ledger share short day searches within the selected year", async t => {
  const item = { status: "已入库", price: 89, paid: 89, dueDate: "" };
  const page = await openPreorderReview(t, [
    { ...item, name: "展示架", date: "2026-12-26" },
    { ...item, name: "收纳盒", date: "2026-12-02" },
    { ...item, name: "上年款", date: "2025-12-26" }
  ], "life");
  for (const [input, output] of [["#lifeSearch", "#lifeExpenseResults"], ["#ledgerSearch", "#ledgerRows"]]) {
    const search = page.locator(input);
    const results = page.locator(output);
    for (const [query, want, other] of [
      ["12/26", "展示架", "收纳盒"], ["１２ ／ ２", "收纳盒", "展示架"], ["12 月 26 日 展示架", "展示架", "收纳盒"],
      ["20261202", "收纳盒", "展示架"]
    ]) {
      await search.fill(query);
      await expect(results).toContainText(want);
      await expect(results).not.toContainText(other);
      await expect(results).not.toContainText("上年款");
    }
    if (input === "#lifeSearch") await page.evaluate(() => navigate("collection-ledger"));
  }
});

test("investment quarter searches keep the year and visible query after reload", async t => {
  const page = await openPreorderReview(t, [
    { name: "冬季款", dueDate: "", dueQuarter: "2026-Q4" },
    { name: "次年款", dueDate: "", dueQuarter: "2027-Q4" },
    { name: "当月款", dueDate: "2026-12-26" }
  ]);
  await page.evaluate(() => { location.hash = "#/investment-records?month=2026-12&view=calendar&type=all"; });
  const input = page.locator("[data-monthly-search] [name=search]");
  await input.fill("淘宝 2026 - Q4");
  await input.press("Enter");
  await expect(page.locator(".inv-schedule .inv-note")).toHaveCount(1);
  await expect(page.locator(".inv-schedule .inv-note")).toContainText("冬季款");
  await expect(page.locator("[data-matched-year]")).toHaveCount(0);
  await page.reload();
  await expect(input).toHaveValue("淘宝 2026 - Q4");
  await expect(page.locator(".inv-schedule-total strong")).toHaveText("¥300");
  await expect(page.locator(".inv-schedule .inv-note")).toContainText("冬季款");
});

test("investment outlook finds Chinese dates, short days and quarters in the current note scope", async t => {
  const page = await openPreorderReview(t, [
    { name: "冬季款", dueDate: "2026-12-26" }, { name: "春季款", dueDate: "2027-01-02" },
    { name: "限量款", dueDate: "", dueQuarter: "2026-Q4" }
  ], "preorder-notes");
  const input = page.locator("[data-inv-filter] [name=search]");
  const rows = page.locator(".inv-notes-list .inv-note");
  for (const [query, result] of [
    ["12/26", "冬季款"], ["淘宝 12月26日", "冬季款"], ["20261226", "冬季款"],
    ["１／２", "春季款"], ["第四季度", "限量款"], ["2026-Q4", "限量款"], ["2026 - Q4", "限量款"]
  ]) {
    await input.fill(query);
    await input.press("Enter");
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText(result);
  }
  await input.fill("2026.12.2");
  await input.press("Enter");
  await expect(rows).toHaveCount(0);
});

test("investment outlook restores once on history traversal and keeps the user's next focus", async t => {
  const page = await openPreorderReview(t, [{}, { dueDate: "" }], "savings");
  const trigger = page.locator("[data-payment-scope=unscheduled]");
  await trigger.press("Enter");
  await expect(page.locator("[data-notes-all]")).toBeVisible();
  await page.evaluate(() => {
    let control;
    window.addEventListener("popstate", () => {
      control = document.querySelector("#savingsSalary");
      control?.focus();
    }, { once: true });
    window.addEventListener("hashchange", () => {
      window.focusSurvivedTraversal = !!control && control.isConnected && document.activeElement === control;
    }, { once: true });
  });
  await page.locator("#headerBack").press("Enter");
  await expect(page.locator("#savingsSalary")).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.focusSurvivedTraversal)).toBe(true);
  await page.goForward();
  await expect(page.locator("[data-inv-filter] [name=status]")).toHaveValue("unscheduled");
  await page.goBack();
  await expect(trigger).toBeFocused();
  await page.evaluate(() => { location.hash = "#/investment-records?month=2027-01&view=calendar"; });
  await expect(page.locator("[data-inv-year]")).toHaveValue("2027");
  await page.evaluate(() => { location.hash = "#/investment-records?month=2028-03&view=calendar"; });
  await expect(page.locator("[data-inv-year]")).toHaveValue("2028");
});

test("investment outlook restores the precise keyboard trigger on both pages but not for touch", async t => {
  const page = await openPreorderReview(t, [{}, { dueDate: "" }]);
  const undated = page.locator("[data-payment-scope=unscheduled]");
  const due = page.locator("[data-payment-scope=upcoming]");
  const notes = page.locator("[data-notes-all]");
  for (const route of ["investment", "savings"]) {
    if (route === "savings") {
      await page.evaluate(() => navigate("savings"));
      await page.locator("#savingsSalary").fill("1000");
    }
    await undated.press("Enter");
    await expect(notes).toBeVisible();
    await page.reload();
    // The static header exists before the saved route is ready for input.
    await expect(notes).toBeVisible();
    await page.locator("#headerBack").press("Enter");
    await expect(undated).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.locator(route === "investment" ? "[data-inv-more=preorder]" : "#savingsSalary")).toBeFocused();
    await due.press("Enter");
    await expect(notes).toBeVisible();
    await page.goBack();
    await expect(due).toBeFocused();
    await undated.tap();
    await expect(notes).toBeVisible();
    await page.locator("#headerBack").tap();
    await expect(undated).toBeVisible();
    await expect(undated).not.toBeFocused();
  }
});

test("investment outlook falls back to the remaining group or page control after the last settlement", async t => {
  const page = await openPreorderReview(t, [{}, { dueDate: "" }], "savings");
  const undated = page.locator("[data-payment-scope=unscheduled]");
  const due = page.locator("[data-payment-scope=upcoming]");
  for (const [link, next] of [[due, undated], [undated, page.locator("#openSavingsMonths")]]) {
    await link.press("Enter");
    await page.locator(".inv-notes-list [data-inv-action=payment]").press("Enter");
    await page.locator(".inv-modal [name=amount]").fill("300");
    await page.locator(".inv-modal [type=submit]").press("Enter");
    await expect(page.locator(".inv-modal")).toHaveCount(0);
    await page.locator("#headerBack").press("Enter");
    await expect(next).toBeFocused();
    await expect(link).toHaveCount(0);
  }
});

test("investment shortcuts restore copied arrival and payment links independently from cash type", async t => {
  const page = await openPreorderReview(t, [{ name: "联名款", paid: 320, arrivalDate: "2027-02-07" }]);
  await page.evaluate(() => { location.hash = "#/investment-records?month=2026-12&view=calendar&type=purchase"; });
  const field = page.locator("[data-monthly-search] [name=search]");
  await field.fill("2027 / 2 / 7");
  await field.press("Enter");
  await page.locator("[data-matched-stage=arrival]").tap();
  await expect(page.locator(".inv-schedule-total strong")).toHaveText("¥320");
  const copied = page.url();
  const fresh = await page.context().newPage();
  await fresh.goto(copied);
  await expect(fresh.locator("[data-inv-schedule=arrival]")).toHaveAttribute("aria-selected", "true");
  await expect(fresh.locator("[data-monthly-type=purchase]")).toHaveClass(/active/);
  await expect(fresh.locator("[data-monthly-search] [name=search]")).toHaveValue("2027 / 2 / 7");
  await expect(fresh.locator(".inv-schedule .inv-note h3")).toHaveText("联名款");
  await expect(fresh.locator(".inv-schedule-total strong")).toHaveText("¥320");
  await fresh.locator("[data-inv-schedule=payment]").tap();
  await expect(fresh.locator(".inv-schedule-total strong")).toHaveText("¥0");
  await page.goto(fresh.url());
  await expect(page.locator("[data-inv-schedule=payment]")).toHaveAttribute("aria-selected", "true");
  await page.goBack();
  await expect(page.locator("[data-inv-schedule=arrival]")).toHaveAttribute("aria-selected", "true");
  await fresh.close();
});

test("investment shortcuts show separate undated counts and preserve the year, category and search", async t => {
  const page = await openPreorderReview(t, [
    { name: "预定已排期", dueDate: "2026-12-20" },
    { name: "预定补款", dueDate: "" },
    { name: "预定到货", paid: 320, arrivalDate: "" },
    { name: "预定季度", dueDate: "", dueQuarter: "2027-Q2" },
    { name: "预定归档", archived: true, paid: 320, arrivalDate: "" },
    { name: "预定另一类", category: "高达模型", paid: 320, arrivalDate: "" },
    { name: "无关记录", dueDate: "" }
  ]);
  await page.setViewportSize({ width: 320, height: 568 });
  await page.evaluate(() => { location.hash = "#/investment-records?month=2026-12&view=calendar&type=all"; });
  const field = page.locator("[data-monthly-search] [name=search]");
  await page.locator("[data-records-category]").selectOption("其他");
  await field.fill("预定");
  await field.press("Enter");
  const payment = page.locator("[data-undated-stage=payment]");
  const arrival = page.locator("[data-undated-stage=arrival]");
  const heading = page.locator(".inv-undated > h3");
  await expect(payment).toHaveAccessibleName("查看日期待定的 1 项待补款");
  await expect(arrival).toHaveAccessibleName("查看日期待定的 1 项待到货");
  await expect(page.locator(".inv-schedule-total strong")).toHaveText("¥300");
  await arrival.press("Enter");
  await expect(heading).toBeFocused();
  await expect(page.locator(".inv-undated .inv-note h3")).toHaveText("预定到货");
  await expect(page.locator(".inv-schedule-total strong")).toHaveText("¥0");
  await page.reload();
  await expect(page.locator("[data-inv-year]")).toHaveValue("2026");
  await expect(page.locator("[data-records-category]")).toHaveValue("其他");
  await expect(field).toHaveValue("预定");
  await expect(page.locator("[data-inv-schedule=arrival]")).toHaveAttribute("aria-selected", "true");
  await payment.tap();
  await expect(heading).not.toBeFocused();
  await expect(page.locator(".inv-undated .inv-note h3")).toHaveText("预定补款");
  await expect(page.locator(".inv-schedule-total strong")).toHaveText("¥300");
  await field.fill("预定已排期");
  await field.press("Enter");
  await expect(page.locator(".inv-undated-links")).toHaveCount(0);
});

test("investment shortcuts jump past long dated lists and keep the expanded undated page", async t => {
  const page = await openPreorderReview(t, Array.from({ length: 48 }, (_, i) => ({ dueDate: i < 25 ? "2026-12-26" : "" })));
  await page.evaluate(() => { location.hash = "#/investment-records?month=2026-12&view=calendar&type=all"; });
  const jump = page.locator("[data-undated-stage=payment]");
  await expect(jump).toContainText("待补款 23");
  await jump.press("Enter");
  const heading = page.locator(".inv-undated > h3");
  await expect(heading).toBeFocused();
  await expect(heading).toBeInViewport();
  await expect(page.locator(".inv-schedule > .inv-note")).toHaveCount(20);
  await page.locator(".inv-undated [data-inv-load]").press("Enter");
  await jump.press("Enter");
  await expect(page.locator(".inv-undated .inv-note")).toHaveCount(23);
  await expect(heading).toBeFocused();
  await expect(page.locator(".inv-schedule > .inv-note")).toHaveCount(20);
});

test("investment matches spaced dates in cash, notes and schedules without changing the input on reload", async t => {
  const page = await openPreorderReview(t, [{ dueDate: "2026-12-26" }, { dueDate: "2026-12-02" }]);
  await page.locator("[data-payment-scope=upcoming]").tap();
  const term = page.locator("[data-inv-filter] [name=search]");
  await term.fill("淘宝 １２ 月 ２６ 号");
  await term.press("Enter");
  await expect(page.locator(".inv-notes-list .inv-note")).toHaveCount(1);
  await expect(page.locator(".inv-notes-list h3")).toHaveText("模型0");
  await page.evaluate(() => { location.hash = "#/investment-records?month=2026-12&view=calendar&type=all"; });
  const field = page.locator("[data-monthly-search] [name=search]");
  await field.fill("2026 年 12 月 26 日");
  await field.press("Enter");
  await page.reload();
  await expect(field).toHaveValue("2026 年 12 月 26 日");
  await expect(page.locator("[data-monthly-type=due] b")).toHaveText("1");
  await expect(page.locator("[data-monthly-type=purchase] b")).toHaveText("0");
  await expect(page.locator(".inv-schedule .inv-note h3")).toHaveText("模型0");
  await field.fill("12 月 3 日");
  await field.press("Enter");
  await expect(page.locator("[data-monthly-type=purchase] b")).toHaveText("2");
  await expect(page.locator(".inv-schedule .inv-note")).toHaveCount(0);
});

test("investment matches both stages across years and opens the correct stage without changing the current total", async t => {
  const page = await openPreorderReview(t, [
    { name: "联名补款", dueDate: "2028-01-10" },
    { name: "联名到货", paid: 320, arrivalDate: "2027-02-07" },
    { name: "联名已归档", archived: true, paid: 320, arrivalDate: "2027-02-07" },
    { name: "无关到货", paid: 320, arrivalDate: "2027-03-30" },
    { name: "联名远期", paid: 320, arrivalDate: "2029-07-01" }
  ]);
  await page.evaluate(() => { location.hash = "#/investment-records?month=2026-12&view=calendar&type=all"; });
  const field = page.locator("[data-monthly-search] [name=search]");
  const total = page.locator(".inv-schedule-total strong");
  const arrival = page.locator("[data-matched-stage=arrival]");
  const payment = page.locator("[data-matched-stage=payment]");
  await expect(arrival).toHaveCount(0);
  await field.fill("联名");
  await field.press("Enter");
  await expect(total).toHaveText("¥0");
  await expect(payment).toContainText("2028 年的 1 项待补款");
  await expect(arrival).toContainText("2027 年的 1 项待到货");
  await arrival.press("Enter");
  const heading = page.locator('[data-schedule-month="2027-02"]');
  await expect(heading).toBeFocused();
  await expect(page.locator(".inv-day.selected")).toHaveAttribute("data-inv-date", "2027-02-07");
  await page.reload();
  await expect(field).toHaveValue("联名");
  await expect(page.locator("[data-inv-schedule=arrival]")).toHaveAttribute("aria-selected", "true");
  await expect(page.locator(".inv-schedule .inv-note h3")).toHaveText("联名到货");
  await expect(total).toHaveText("¥320");
  await field.fill("联名补款");
  await field.press("Enter");
  await expect(total).toHaveText("¥0");
  await payment.tap();
  await expect(page.locator("[data-inv-schedule=payment]")).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("[data-inv-year]")).toHaveValue("2028");
  await expect(total).toHaveText("¥300");
});

test("investment matches same-day and quarter-only arrivals without inventing dates or including archived entries", async t => {
  const page = await openPreorderReview(t, [
    { paid: 320, arrivalDate: "2026-12-14" },
    { paid: 320, arrivalDate: "", arrivalQuarter: "2027-Q2" },
    { paid: 320, arrivalDate: "2027-03-30", archived: true }
  ]);
  await page.evaluate(() => { location.hash = "#/investment-records?month=2026-12&view=calendar&type=all&date=2026-12-14"; });
  const field = page.locator("[data-monthly-search] [name=search]");
  const search = async value => { await field.fill(value); await field.press("Enter"); };
  const link = page.locator("[data-matched-stage=arrival]");
  await search("12 月 14 日");
  await link.tap();
  await expect(page.locator(".inv-schedule .inv-note h3")).toHaveText("模型0");
  await page.locator("[data-inv-schedule=payment]").tap();
  await search("2027 年 3 月 30 日");
  await expect(page.locator("[data-matched-year]")).toHaveCount(0);
  await search("2027 年 第 二 季 度");
  await expect(link).toContainText("2027 年的 1 项待到货");
  await link.press("Enter");
  await expect(page.locator("[data-inv-schedule=arrival]")).toBeFocused();
  await expect(page.locator(".inv-schedule .inv-note h3")).toHaveText("模型1");
  await expect(page.locator(".inv-schedule-total")).toContainText("仅确定季度");
  await expect(page.locator("[data-matched-day]")).toHaveCount(0);
});

test("investment scope calendar matches active plans and keeps each monthly event on its own day", async t => {
  const page = await openPreorderReview(t, [
    { name: "标准模型", dueDate: "2026-12-26" },
    { name: "季度模型", dueDate: "", dueQuarter: "2026-Q4" },
    { name: "待收模型", paid: 320, arrivalDate: "2026-12-27" }
  ]);
  await page.evaluate(() => { location.hash = "#/investment-records?month=2026-12&view=calendar&type=all"; });
  const field = page.locator("[data-monthly-search] [name=search]");
  const plans = page.locator(".inv-schedule .inv-note");
  const search = async value => {
    await field.fill(value);
    await field.press("Enter");
  };
  await expect(plans).toHaveCount(2);
  await search("12月26日");
  await expect(plans).toHaveCount(1);
  await expect(plans).toContainText("标准模型");
  await expect(page.locator(".inv-schedule-total strong")).toHaveText("¥300");
  await expect(page.locator("[data-monthly-type=due] b")).toHaveText("1");
  await expect(page.locator("[data-monthly-type=purchase] b")).toHaveText("0");
  await search("第四季度");
  await expect(plans).toContainText("季度模型");
  await expect(page.locator("[data-monthly-type=all] b")).toHaveText("0");
  await page.reload();
  await expect(plans).toContainText("季度模型");
  await search("12/27");
  await page.locator("[data-inv-schedule=arrival]").tap();
  await expect(plans).toContainText("待收模型");
  await expect(page.locator("[data-monthly-type=all] b")).toHaveText("0");
  await search("12/3");
  await expect(plans).toHaveCount(0);
  await expect(page.locator("[data-monthly-type=purchase] b")).toHaveText("3");
});

test("investment scope shows deadlines and links to matching days and years without changing totals early", async t => {
  const page = await openPreorderReview(t, [
    { dueDate: "2026-12-10" }, { dueDate: "2026-12-26" },
    { dueDate: "2027-01-10" }, { dueDate: "2027-01-11", archived: true },
    { dueDate: "", dueQuarter: "2028-Q2" }
  ]);
  await page.evaluate(() => { location.hash = "#/investment-records?month=2026-12&view=calendar&type=all&date=2026-12-14"; });
  const field = page.locator("[data-monthly-search] [name=search]");
  const search = async term => { await field.fill(term); await field.press("Enter"); };
  const plans = page.locator(".inv-schedule .inv-note");
  const total = page.locator(".inv-schedule-total strong");
  await expect(plans).toHaveCount(2);
  await expect(plans.first()).toContainText("补款 2026.12.10 · 已逾期");
  await expect(plans.last()).toContainText("补款 2026.12.26");
  await expect(plans.last()).not.toContainText("已逾期");
  await expect(page.locator("[data-matched-day]")).toHaveCount(0);
  await search("12月26日");
  await expect(page.locator(".inv-day.selected")).toHaveAttribute("data-inv-date", "2026-12-14");
  await page.locator(".inv-schedule").scrollIntoViewIfNeeded();
  await page.locator("[data-matched-day]").press("Enter");
  await expect(page.locator(".inv-day.selected")).toBeFocused();
  await expect.poll(() => page.locator(".inv-day.selected").evaluate(button => {
    const rect = button.getBoundingClientRect();
    return rect.top >= document.querySelector(".records-view-tabs").getBoundingClientRect().bottom
      && button.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
  })).toBe(true);
  await expect(page.locator(".inv-day-events")).toContainText("模型1");
  await expect(page.locator("[data-matched-day]")).toHaveCount(0);
  await search("2027年1月");
  await expect(total).toHaveText("¥0");
  const next = page.locator("[data-matched-year]");
  await expect(next).toContainText("2027 年的 1 项待补款");
  await next.tap();
  await expect(page.locator("[data-inv-year]")).toHaveValue("2027");
  await expect(field).toHaveValue("2027年1月");
  await expect(total).toHaveText("¥300");
  await expect(plans).toContainText("2027.01.10");
  await expect(page.locator(".inv-day.selected")).toHaveAttribute("data-inv-date", "2027-01-10");
  await search("2028-Q2");
  await next.press("Enter");
  await expect(page.locator("[data-inv-schedule=payment]")).toBeFocused();
  await expect(total).toHaveText("¥300");
  await expect(plans).toContainText("模型4");
  await expect(plans).not.toContainText("已逾期");
  await expect(page.locator("[data-matched-day]")).toHaveCount(0);
});

test("investment scope clearing a keyword preserves applied category, range and pending status", async t => {
  const page = await openPreorderReview(t, [{}, { category: "高达模型" }, { dueDate: "" }]);
  await page.locator("[data-payment-scope=upcoming]").tap();
  const form = page.locator("[data-inv-filter]");
  const rows = page.locator(".inv-notes-list .inv-note");
  const field = form.locator("[name=search]");
  const category = form.locator("[name=category]");
  const status = form.locator("[name=status]");
  const clear = form.locator("[data-notes-clear]");
  await expect(clear).toBeHidden();
  await category.selectOption("其他");
  await field.fill("无结果");
  await field.press("Enter");
  await expect(rows).toHaveCount(0);
  await status.selectOption("arrival");
  await clear.press("Enter");
  await expect(field).toBeFocused();
  await expect(field).toHaveValue("");
  await expect(category).toHaveValue("其他");
  await expect(status).toHaveValue("arrival");
  await expect(form.locator("[role=status]")).toBeVisible();
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("模型0");
  await expect(clear).toBeHidden();
  await page.reload();
  await expect(rows).toHaveCount(1);
  await form.locator("[data-inv-reset]").tap();
  await expect(status).toHaveValue("upcoming");
  await expect(category).toHaveValue("全部分类");
  await expect(rows).toHaveCount(2);
  await page.locator("[data-notes-all]").tap();
  await expect(rows).toHaveCount(3);
});

test("investment scope touch clear and reset keep undated or archived tasks in their own list", async t => {
  const page = await openPreorderReview(t, [{}, { dueDate: "" }, { archived: true }]);
  const form = page.locator("[data-inv-filter]");
  const field = form.locator("[name=search]");
  const rows = page.locator(".inv-notes-list .inv-note");
  await page.locator("[data-payment-scope=unscheduled]").tap();
  for (const [scope, name] of [["unscheduled", "模型1"], ["archived", "模型2"]]) {
    await form.locator("[name=status]").selectOption(scope);
    await field.fill("无结果");
    await field.press("Enter");
    await expect(rows).toHaveCount(0);
    await form.locator("[data-notes-clear]").tap();
    await expect(field).not.toBeFocused();
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText(name);
    await field.fill("草稿");
    await form.locator("[data-inv-reset]").tap();
    await expect(field).toHaveValue("");
    await expect(form.locator("[name=status]")).toHaveValue(scope);
    await expect(rows).toHaveCount(1);
  }
});

test("investment outlook explains calendar exclusions and links to archived tasks", async t => {
  const page = await openPreorderReview(t, [
    { archived: true }, { paid: 320, arrivalDate: "2026-12-29", archived: true }, { dueDate: "2027-01-13" }
  ]);
  await page.evaluate(() => { location.hash = "#/investment-records?month=2026-12&view=list"; });
  await expect(page.locator(".monthly-summary strong").last()).toHaveText("¥0");
  await expect(page.locator("[data-preorder-filter=archived]").first()).toBeVisible();
  await page.locator("[data-records-view=calendar]").tap();
  await page.locator(".inv-schedule [data-preorder-filter=archived]").tap();
  await expect(page.locator("[data-inv-filter] [name=status]")).toHaveValue("archived");
  await expect(page.locator(".inv-notes-list .inv-note")).toHaveCount(2);
  await expect(page.locator(".inv-notes-list")).not.toContainText("模型2");
});

test("investment outlook keeps dated payments ahead of quarters and finds the displayed channel and date", async t => {
  const page = await openPreorderReview(t, [
    ...Array.from({ length: 20 }, () => ({ dueDate: "", dueQuarter: "2026-Q4" })),
    { name: "紧急补款", dueDate: "2026-12-10" }
  ], "preorder-notes");
  const rows = page.locator(".inv-notes-list .inv-note");
  await expect(rows).toHaveCount(20);
  await expect(rows.first()).toContainText("紧急补款");
  await expect(rows.first()).toContainText("2026.12.10 · 已逾期");
  const search = page.locator("[data-inv-filter] [name=search]");
  for (const term of ["淘宝 2026.12.10", "2026-12-10", "紧急 2026.12.10"]) {
    await search.fill(term);
    await search.press("Enter");
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText("紧急补款");
    await expect(page.locator("[data-inv-load=notes]")).toHaveCount(0);
  }
});

test("investment outlook validates and saves a total without a second cash payment", async t => {
  const page = await openPreorderReview(t, [{ price: null, pricePending: true }], "preorder-notes");
  await page.locator(".inv-notes-list [data-inv-action=confirm-price]").tap();
  const price = page.locator(".inv-modal [name=price]");
  await expect(price).toBeFocused();
  await price.fill("19.99");
  await page.locator(".inv-modal [type=submit]").tap();
  await expect(page.locator(".inv-form-error")).toContainText("不能低于累计实付");
  await price.fill("320");
  await expect(page.locator(".inv-modal [role=status]")).toContainText("预计应补 ¥300");
  await expect(page.locator(".inv-form-error")).toBeEmpty();
  await page.locator(".inv-modal [type=submit]").tap();
  await expect(page.locator(".inv-notes-list [data-inv-action=payment]")).toBeVisible();
  await page.reload();
  await expect(page.locator(".inv-notes-list [data-inv-action=payment]")).toBeVisible();
  assert.deepEqual(await page.evaluate(() => {
    const row = state.records[0];
    return [row.payments.length, MiniInvestment.paidCents(row), MiniInvestment.dueCents(row), row.dueDate];
  }), [1, 2000, 30000, "2026-12-25"]);
});

test("investment unknown prices display pending in all payment summaries while empty months stay zero", async t => {
  const context = await contextFor(t, { serviceWorkers: "block", hasTouch: true });
  await context.clock.setFixedTime(new Date("2026-12-14T04:00:00Z"));
  const page = await open(context, "wanwu");
  await page.evaluate(async () => {
    const date = "2026-12-03";
    const row = MiniInvestment.prepareRecord({ id: "pending", name: "价格未定", category: "其他", price: null,
      pricePending: true, paid: 20, status: "预定中", preorderChannel: "淘宝", date, dueDate: "2026-12-25" }, null, date);
    await persistAllData([row], [], "未定价格");
    navigate("dashboard");
  });
  await expect(page.locator(".stat-payment")).toHaveText("金额待定");
  await page.locator('[data-trend-month="12"]').tap();
  await expect(page.locator(".trend-totals strong")).toHaveText(["¥20", "金额待定"]);
  await page.evaluate(() => { location.hash = "#/investment"; });
  await expect(page.locator(".inv-month-summary strong")).toHaveText(["¥20", "金额待定"]);
  await expect(page.locator("[data-outlook] span")).toContainText("金额待定");
  await page.evaluate(() => navigate("savings"));
  await page.locator("#savingsSalary").fill("1000");
  await expect(page.locator("[data-outlook] span")).toContainText("金额待定");
  await expect(page.locator("[data-outlook-estimate]")).toHaveCount(0);
  await page.evaluate(() => { location.hash = "#/investment-records?month=2026-12&view=list"; });
  await expect(page.locator(".monthly-summary strong")).toHaveText(["¥20", "金额待定"]);
  await expect(page.locator('[data-monthly-chart-month="12"]')).toHaveAccessibleName(/预计补款金额待定/);
  await page.locator("[data-monthly-calendar]").tap();
  await expect(page.locator(".inv-schedule-total strong")).toHaveText("金额待定");
  await page.reload();
  await expect(page.locator(".inv-schedule-total strong")).toHaveText("金额待定");
  await page.locator("[data-inv-schedule=arrival]").tap();
  await expect(page.locator(".inv-schedule-total strong")).toHaveText("¥0");
  await page.locator("[data-records-return]").tap();
  await page.locator('[data-monthly-chart-month="11"]').tap();
  await expect(page.locator(".monthly-summary strong")).toHaveText(["¥0", "¥0"]);
  await expect(page.locator("[data-monthly-calendar]")).toBeDisabled();
});

test("investment mixed amounts separate known totals and pending counts even after filtering", async t => {
  const context = await contextFor(t, { serviceWorkers: "block", hasTouch: true });
  await context.clock.setFixedTime(new Date("2026-12-14T04:00:00Z"));
  const page = await open(context, "wanwu");
  await page.evaluate(async () => {
    const date = "2026-12-03";
    const rows = [true, false].map(pricePending => MiniInvestment.prepareRecord({
      id: pricePending ? "pending" : "known", name: pricePending ? "价格未定" : "标准版", category: "其他",
      price: pricePending ? null : 320, pricePending, paid: 20, status: "预定中",
      preorderChannel: "淘宝", date, dueDate: "2026-12-25"
    }, null, date));
    await persistAllData(rows, [], "混合价格");
    location.hash = "#/investment-records?month=2026-12&view=list";
  });
  await expect(page.locator(".monthly-summary strong")).toHaveText(["¥40", "¥300"]);
  await expect(page.locator(".monthly-summary")).toContainText("另 1 笔待定");
  await expect(page.locator('[data-monthly-chart-month="12"]')).toHaveAccessibleName(/预计补款已知¥300，另1笔待定/);
  await page.locator("[data-records-view=calendar]").tap();
  await expect(page.locator(".inv-schedule-total")).toContainText("待补金额（已知）");
  const input = page.locator("[data-monthly-search] [name=search]");
  await input.fill("价格未定");
  await input.press("Enter");
  await expect(page.locator(".inv-schedule-total strong")).toHaveText("金额待定");
  await expect(page.locator(".monthly-summary strong")).toHaveText(["¥40", "¥300"]);
  await input.fill("标准版");
  await input.press("Enter");
  await expect(page.locator(".inv-schedule-total strong")).toHaveText("¥300");
  await expect(page.locator(".inv-schedule-total")).not.toContainText("已知");
});

test("investment payment return restores the keyboard trigger after refresh without forcing touch focus", async t => {
  const page = await openPaymentScheduleSample(t);
  const link = page.locator("[data-monthly-calendar]");
  const back = page.locator("[data-records-return]");
  await link.press("Enter");
  await back.waitFor();
  await page.reload();
  await back.press("Enter");
  await expect(link).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.locator("[data-records-view=list]")).toBeFocused();
  await link.press("Enter");
  await back.waitFor();
  await page.goBack();
  await expect(link).toBeFocused();
  await link.tap();
  await back.tap();
  await expect(link).toBeVisible();
  await expect(link).not.toBeFocused();
});

test("investment payment link opens the full month and restores the filtered list and draft on return", async t => {
  const page = await openPaymentScheduleSample(t);
  const input = page.locator("[data-monthly-search] [name=search]");
  const category = page.locator("[data-records-category]");
  await category.selectOption("其他");
  await input.fill("现货");
  await input.press("Enter");
  await page.locator("[data-monthly-type=purchase]").tap();
  await input.fill("未提交");
  await page.locator("[data-monthly-calendar]").tap();
  await expect(page.locator('[data-schedule-month="2026-12"]')).toBeVisible();
  await expect(page.locator(".inv-schedule .inv-note")).toContainText("星际 预定款");
  await expect(page.locator(".inv-schedule-total strong")).toHaveText("¥300");
  await expect(input).toHaveValue("");
  await expect(category).toHaveValue("全部分类");
  await expect(page.locator("[data-monthly-type=due]")).toHaveAttribute("aria-pressed", "true");
  assert.equal(await page.evaluate(() => state.investment.monthlyDate), "2026-12-25");
  await page.reload();
  await page.locator("[data-records-return]").tap();
  await expect(input).toHaveValue("未提交");
  await expect(page.locator("[data-monthly-draft]")).toBeVisible();
  await expect(category).toHaveValue("其他");
  await expect(page.locator("[data-monthly-type=purchase]")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".monthly-list [data-event-id]")).toContainText("手办 现货");
  assert.equal(await page.evaluate(() => state.investment.monthlySearch), "现货");
});

test("investment date counts track the day before type selection while totals stay monthly", async t => {
  const page = await openPaymentScheduleSample(t);
  const all = page.locator("[data-monthly-type=all] b");
  const due = page.locator("[data-monthly-type=due]");
  const list = page.locator(".monthly-list [data-event-id]");
  await page.locator("[data-records-view=calendar]").tap();
  await expect(all).toHaveText("3");
  await page.locator("[data-records-day-details]").tap();
  await expect(all).toHaveText("2");
  await expect(page.locator("[data-monthly-type=purchase] b")).toHaveText("2");
  await expect(due.locator("b")).toHaveText("0");
  await expect(list).toHaveCount(2);
  await due.tap();
  await expect(list).toHaveCount(0);
  await expect(page.locator(".monthly-list .inv-empty")).toContainText("当天");
  await page.reload();
  await expect(all).toHaveText("2");
  await expect(due.locator("b")).toHaveText("0");
  await expect(page.locator(".monthly-summary strong")).toHaveText(["¥70", "¥300"]);
  await page.locator("[data-records-whole-month]").tap();
  await expect(all).toHaveText("3");
  await expect(due.locator("b")).toHaveText("1");
  await expect(list).toHaveCount(1);
});

test("investment filtered schedule explains empty results and clears filters on the current schedule", async t => {
  const page = await openPaymentScheduleSample(t);
  const input = page.locator("[data-monthly-search] [name=search]");
  await input.fill("现货");
  await input.press("Enter");
  await page.locator("[data-records-view=calendar]").tap();
  const empty = page.locator(".inv-schedule .inv-empty");
  await expect(input).toHaveValue("现货");
  await expect(empty).toContainText("当前筛选下没有 2026 年的待补款项目");
  await page.locator("[data-inv-schedule=arrival]").tap();
  await expect(empty).toContainText("当前筛选下没有 2026 年的待到货项目");
  await page.locator("[data-inv-schedule=payment]").tap();
  await page.locator("[data-schedule-clear]").press("Enter");
  await expect(page.locator("[data-inv-schedule=payment]")).toBeFocused();
  await expect(page.locator("[data-schedule-clear]")).toHaveCount(0);
  await expect(input).toHaveValue("");
  await expect(page.locator(".inv-schedule .inv-note")).toContainText("星际 预定款");
});

test("investment payment link shows a full page from the month and keeps keyboard focus there", async t => {
  const context = await contextFor(t, { serviceWorkers: "block" });
  await context.clock.setFixedTime(new Date("2026-12-14T04:00:00Z"));
  const page = await open(context, "wanwu");
  await page.evaluate(async () => {
    const date = "2026-01-01";
    const records = Array.from({ length: 23 }, (_, i) => MiniInvestment.prepareRecord({
      id: "plan-" + i, name: (i < 19 ? "年初" : "本月") + i, category: "其他", price: 320, paid: 20,
      status: "预定中", preorderChannel: "淘宝", date, dueDate: i < 19 ? "2026-01-05" : "2026-12-" + (i + 1)
    }, null, date));
    await persistAllData(records, [], "跨页排期");
    location.hash = "#/investment-records?month=2026-12&view=list";
  });
  await page.locator("[data-monthly-calendar]").press("Enter");
  const heading = page.locator('[data-schedule-month="2026-12"]');
  const december = page.locator(".inv-schedule .inv-note").filter({ hasText: "本月" });
  await expect(heading).toBeFocused();
  await expect(december).toHaveCount(4);
  await page.keyboard.press("Tab");
  await expect(december.first()).toBeFocused();
  await page.reload();
  await expect(december).toHaveCount(4);
  await expect(heading).toBeInViewport();
});

test("investment quarterly payment schedules identify the quarter without claiming zero months", async t => {
  const context = await contextFor(t, { serviceWorkers: "block" });
  const page = await open(context, "wanwu");
  await page.evaluate(async () => {
    const date = "2026-01-01";
    const plan = MiniInvestment.prepareRecord({
      id: "quarter", name: "季度预定", category: "其他", price: 320, paid: 20, status: "预定中",
      preorderChannel: "淘宝", date, dueQuarter: "2026-Q4"
    }, null, date);
    await persistAllData([plan], [], "季度排期");
    location.hash = "#/investment-records?month=2026-12&view=calendar";
  });
  await expect(page.locator(".inv-schedule-total")).toContainText("1 项 · 仅确定季度");
  await expect(page.locator(".inv-schedule-total strong")).toHaveText("¥300");
  await expect(page.locator(".inv-month-group")).toHaveText("2026 年第 4 季度");
});

test("investment reselecting the calendar keeps the selected date and its events", async t => {
  const page = await openPaymentScheduleSample(t);
  const calendar = page.locator("[data-records-view=calendar]");
  await calendar.tap();
  await page.locator("[data-records-day-details]").tap();
  await calendar.tap();
  await page.locator('[data-inv-date="2026-12-25"]').tap();
  const selected = page.url();
  await calendar.tap();
  assert.equal(page.url(), selected);
  await page.reload();
  await expect(page.locator(".inv-day-events [data-event-id]")).toHaveAttribute("data-event-id", "due-plan");
  await page.locator("[data-records-day-details]").tap();
  await expect(page.locator(".records-range")).toContainText("2026.12.25");
});

test("investment dated and undated schedules paginate independently at the end of each group", async t => {
  const context = await contextFor(t, { serviceWorkers: "block", hasTouch: true });
  await context.clock.setFixedTime(new Date("2026-12-14T04:00:00Z"));
  const page = await open(context, "wanwu");
  await page.evaluate(async () => {
    const date = "2026-12-03";
    const rows = Array.from({ length: 46 }, (_, i) => MiniInvestment.prepareRecord({
      id: "plan-" + i, name: "预定" + i, category: "其他", price: 25, paid: 5, date,
      status: "预定中", preorderChannel: "淘宝", dueDate: i < 23 ? "2026-12-29" : ""
    }, null, date));
    await persistAllData(rows, [], "独立加载排期");
    location.hash = "#/investment-records?month=2026-12&view=calendar&type=all";
  });
  const dated = page.locator(".inv-schedule > .inv-note");
  const undated = page.locator(".inv-undated .inv-note");
  await expect(dated).toHaveCount(20);
  await expect(undated).toHaveCount(20);
  await page.locator(".inv-undated [data-inv-load=schedule]:last-child").press("Enter");
  await expect(undated.nth(20)).toBeFocused();
  await expect(undated).toHaveCount(23);
  await expect(dated).toHaveCount(20);
  await page.locator(".inv-schedule > [data-inv-load=schedule]").press("Enter");
  await expect(dated.nth(20)).toBeFocused();
  await expect(dated).toHaveCount(23);
  await expect(undated).toHaveCount(23);
  await expect(page.locator("[data-inv-load=schedule]")).toHaveCount(0);
});

test("investment and notes find mixed-width terms in any order without changing names or totals", async t => {
  const context = await contextFor(t, { serviceWorkers: "block", hasTouch: true });
  await context.clock.setFixedTime(new Date("2026-12-14T04:00:00Z"));
  const page = await open(context, "wanwu");
  await page.evaluate(async () => {
    const date = "2026-12-03";
    const rows = ["ＲＸ－７８ 初版", "RX-79 初版", "RX-78 初版"].map((name, i) => MiniInvestment.prepareRecord({
      id: "search-" + i, name, series: i === 2 ? "其他" : "星际系列", category: i === 0 ? "ＧＫ" : "GK",
      price: 320, paid: 20, status: "预定中", preorderChannel: "淘宝", date, dueDate: "2026-12-25"
    }, null, date));
    await persistAllData(rows, [], "搜索一致性");
    location.hash = "#/investment-records?month=2026-12&view=list&date=2026-12-03&category=gk";
  });
  const input = page.locator("[data-monthly-search] [name=search]");
  const list = page.locator(".monthly-list [data-event-id]");
  await expect(list).toHaveCount(6);
  const before = await page.locator(".monthly-summary strong").allTextContents();
  await input.fill("星际　rx-78 初版");
  await input.press("Enter");
  await expect(list).toHaveCount(2);
  await expect(list.first()).toContainText("ＲＸ－７８ 初版");
  const purchase = await list.first().getAttribute("data-event-id");
  await page.locator("[data-records-view=calendar]").tap();
  const daily = page.locator(".inv-day-events [data-event-id]");
  await expect(daily).toHaveCount(1);
  await expect(daily).toHaveAttribute("data-event-id", purchase);
  await expect(page.locator(".inv-schedule .inv-note")).toHaveCount(1);
  await page.reload();
  await expect(input).toHaveValue("星际　rx-78 初版");
  await expect(page.locator(".monthly-summary strong")).toHaveText(before);
  await page.locator('[data-inv-date="2026-12-25"]').tap();
  await expect(daily).toHaveAttribute("data-inv-detail", "search-0");
  await page.locator("[data-records-view=list]").tap();
  await expect(list).toHaveCount(2);
  await page.locator("[data-monthly-reset]").tap();
  await expect(list).toHaveCount(6);
  await page.evaluate(() => navigate("preorder-notes"));
  const field = page.locator("[data-inv-filter] [name=search]");
  await field.fill("初版 rx-78 星际");
  await field.press("Enter");
  await expect(page.locator(".inv-notes-list .inv-note")).toHaveCount(1);
  await expect(page.locator(".inv-notes-list .inv-note")).toContainText("ＲＸ－７８ 初版");
});

test("investment repeat searches preserve paging for equivalent terms, but changed terms restart it", async t => {
  const page = await openInvestmentList(t);
  const input = page.locator("[data-monthly-search] [name=search]");
  const rows = page.locator(".monthly-list .trend-detail-row");
  await input.fill("模 型");
  await input.press("Enter");
  await page.locator("[data-monthly-load]").tap();
  await expect(rows).toHaveCount(40);
  await input.fill("型　模 模");
  await input.press("Enter");
  await expect(rows).toHaveCount(40);
  await page.locator("[data-records-view=calendar]").tap();
  await page.locator('[data-inv-date="2026-12-03"]').tap();
  const daily = page.locator(".inv-day-events [data-event-id]");
  await page.locator("[data-records-day-load]").tap();
  await input.press("Enter");
  await expect(daily).toHaveCount(40);
  await page.locator("[data-records-view=list]").tap();
  await expect(rows).toHaveCount(40);
  await input.fill("模型１");
  await input.press("Enter");
  await expect(rows).toHaveCount(11);
  await input.fill("模 型");
  await input.press("Enter");
  await expect(rows).toHaveCount(20);
});

async function openInvestmentList(t) {
  const context = await contextFor(t, { serviceWorkers: "block", hasTouch: true });
  await context.clock.setFixedTime(new Date("2026-12-14T04:00:00Z"));
  const page = await open(context, "wanwu");
  await page.evaluate(async () => {
    const date = "2026-12-03";
    const rows = Array.from({ length: 43 }, (_, i) => MiniInvestment.prepareRecord({
      id: "event-" + i, name: "模型" + (i + 1), category: "其他", price: 5, paid: 5, status: "已入库", date
    }, null, date));
    await persistAllData(rows, [], "投资返回与搜索测试");
    location.hash = "#/investment-records?month=2026-12&view=list&type=all";
  });
  await page.locator("[data-monthly-load]").waitFor();
  return page;
}

test("investment day details show the first row on small phones and keep a revisited day's expanded list", async t => {
  const page = await openInvestmentList(t);
  await page.setViewportSize({ width: 375, height: 667 });
  const calendar = page.locator("[data-records-view=calendar]");
  const day = page.locator("[data-records-day-details]");
  const rows = page.locator(".monthly-list .trend-detail-row");
  await calendar.tap();
  await page.locator('[data-inv-date="2026-12-03"]').tap();
  await day.tap();
  await expect(rows).toHaveCount(20);
  const visible = node => {
    const box = node.getBoundingClientRect();
    const viewport = content.getBoundingClientRect();
    return box.top >= viewport.top && box.bottom <= viewport.bottom;
  };
  assert.ok(await rows.first().evaluate(visible));
  assert.ok(await page.locator(".records-range").evaluate(visible));
  await page.locator("[data-monthly-load]").tap();
  await expect(rows).toHaveCount(40);
  const top = await page.evaluate(() => content.scrollTop);
  await calendar.tap();
  await day.tap();
  await expect(rows).toHaveCount(40);
  assert.equal(await page.evaluate(() => content.scrollTop), top);
  await page.locator("[data-records-whole-month]").press("Enter");
  await expect(page.locator(".monthly-list-heading h3")).toBeFocused();
  await expect(page.locator(".records-range")).toHaveCount(0);
  await page.keyboard.press("Tab");
  await expect(rows.first()).toBeFocused();
  assert.ok(await rows.first().evaluate(visible));
});

test("investment back restores the keyboard event in a paged list without forcing touch focus", async t => {
  const page = await openInvestmentList(t);
  const rows = page.locator(".monthly-list .trend-detail-row");
  await page.locator("[data-monthly-load]").press("Enter");
  await expect(rows.nth(20)).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(rows.nth(21)).toBeFocused();
  // Compare exact positions with the row fully visible, away from either sticky edge.
  await rows.nth(21).evaluate(row => row.scrollIntoView({ block: "center", behavior: "instant" }));
  await page.waitForFunction(() => content.scrollTop > 0 && !content.classList.contains("is-scrolling")
    && history.state?.scrollTop === content.scrollTop);
  const top = await page.evaluate(() => content.scrollTop);
  await page.keyboard.press("Enter");
  await expect(page.locator(".inv-detail")).toBeVisible();
  await page.goBack();
  await expect(rows).toHaveCount(40);
  await expect(rows.nth(21)).toBeFocused();
  assert.equal(await page.evaluate(() => content.scrollTop), top);
  await page.keyboard.press("Tab");
  await expect(rows.nth(22)).toBeFocused();
  // Simulate opening the next item while its Tab scroll is still pending.
  await rows.nth(22).evaluate(row => content.scrollBy({
    top: row.getBoundingClientRect().top - content.getBoundingClientRect().bottom, behavior: "instant"
  }));
  await page.keyboard.press("Enter");
  await expect(page.locator(".inv-detail")).toBeVisible();
  await page.goBack();
  await expect(rows.nth(22)).toBeFocused();
  await page.waitForFunction(() => document.activeElement.getBoundingClientRect().bottom
    <= content.getBoundingClientRect().bottom + 1);
  await rows.nth(22).tap();
  await expect(page.locator(".inv-detail")).toBeVisible();
  await page.locator("#headerBack").tap();
  await expect(rows).toHaveCount(40);
  await expect(rows.nth(22)).not.toBeFocused();
});

test("investment search draft survives chart, view, category and reload without changing applied results", async t => {
  const page = await openInvestmentList(t);
  const input = page.locator("[data-monthly-search] [name=search]");
  const hint = page.locator("[data-monthly-draft]");
  const rows = page.locator(".monthly-list .trend-detail-row");
  await input.fill("模型1");
  const toggle = page.locator("[data-records-chart-toggle]");
  await toggle.press("Enter");
  await expect(toggle).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(input).toHaveValue("模型1");
  await page.locator("[data-records-view=calendar]").tap();
  await expect(input).toHaveValue("模型1");
  await page.locator("[data-records-category]").selectOption("其他");
  await page.locator("[data-records-view=list]").tap();
  await expect(input).toHaveValue("模型1");
  await expect(hint).toBeVisible();
  await expect(rows).toHaveCount(20);
  assert.equal(await page.evaluate(() => state.investment.monthlySearch), "");
  await input.fill("模型12");
  await page.waitForFunction(() => history.state?.investment?.monthlySearchDraft === "模型12");
  await page.reload();
  await expect(input).toHaveValue("模型12");
  await expect(rows).toHaveCount(20);
  await input.fill("模型1");
  await input.press("Enter");
  await expect(rows).toHaveCount(11);
  await expect(hint).toBeHidden();
  await input.fill("");
  await page.locator("[data-records-chart-toggle]").tap();
  await expect(input).toHaveValue("");
  await expect(hint).toContainText("模型1");
  await expect(rows).toHaveCount(11);
  await page.locator("[data-monthly-reset]").press("Enter");
  await expect(input).toHaveValue("");
  await expect(hint).toBeHidden();
  await expect(rows).toHaveCount(20);
});

test("investment notes preserve pending filters across paging and only apply on submit", async t => {
  const context = await contextFor(t, { serviceWorkers: "block", hasTouch: true });
  await context.clock.setFixedTime(new Date("2026-12-14T04:00:00Z"));
  const page = await open(context, "wanwu");
  await page.evaluate(async () => {
    const date = "2026-12-03";
    const rows = Array.from({ length: 24 }, (_, i) => MiniInvestment.prepareRecord({
      id: "note-" + i, name: "模型" + (i + 1), category: "其他", price: 25, paid: 5,
      status: "预定中", preorderChannel: "淘宝", date
    }, null, date));
    await persistAllData(rows, [], "待办筛选测试");
    navigate("preorder-notes");
  });
  const form = page.locator("[data-inv-filter]");
  const input = form.locator("[name=search]");
  const category = form.locator("[name=category]");
  const rows = page.locator(".inv-notes-list .inv-note");
  await input.fill("模型12");
  await category.selectOption("其他");
  await page.locator("[data-inv-load=notes]").press("Enter");
  await expect(rows).toHaveCount(24);
  await expect(rows.nth(20)).toBeFocused();
  await expect(input).toHaveValue("模型12");
  await expect(category).toHaveValue("其他");
  await page.keyboard.press("Enter");
  await expect(page.locator(".inv-detail")).toBeVisible();
  await page.goBack();
  await expect(rows.nth(20)).toBeFocused();
  await expect(input).toHaveValue("模型12");
  await input.press("Enter");
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("模型12");
  await expect(form.locator("[role=status]")).toBeHidden();
  await input.fill("新草稿");
  await form.locator("[data-inv-reset]").press("Enter");
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("");
  await expect(rows).toHaveCount(20);
  await input.fill("模 型");
  await input.press("Enter");
  await page.locator("[data-inv-load=notes]").tap();
  await input.fill("型　模");
  await input.press("Enter");
  await expect(rows).toHaveCount(24);
});

test("investment schedule paging finds the first new undated item and keeps an active tab expanded", async t => {
  const context = await contextFor(t, { serviceWorkers: "block", hasTouch: true });
  await context.clock.setFixedTime(new Date("2026-12-14T04:00:00Z"));
  const page = await open(context, "wanwu");
  await page.evaluate(async () => {
    const date = "2026-12-03";
    const rows = Array.from({ length: 28 }, (_, i) => MiniInvestment.prepareRecord({
      id: "plan-" + i, name: "模型" + i, category: "其他", price: 25, paid: 5, date,
      status: "预定中", preorderChannel: "淘宝", dueDate: i < 5 ? "2026-12-29" : ""
    }, null, date));
    await persistAllData(rows, [], "混合排期测试");
    location.hash = "#/investment-records?month=2026-12&view=calendar&type=all";
  });
  const schedule = page.locator(".inv-schedule .inv-note");
  await expect(schedule).toHaveCount(25);
  await page.locator("[data-inv-load=schedule]").press("Enter");
  await expect(page.locator(".inv-undated .inv-note").nth(20)).toBeFocused();
  await page.locator("[data-inv-schedule=payment]").tap();
  await expect(schedule).toHaveCount(28);
  const arrival = page.locator("[data-inv-schedule=arrival]");
  await arrival.press("Enter");
  await expect(arrival).toBeFocused();
  await expect(schedule).toHaveCount(0);
});

test("investment navigation keeps the focused month, visible filter and loaded rows across repeated actions", async t => {
  const context = await contextFor(t, { serviceWorkers: "block", hasTouch: true });
  await context.clock.setFixedTime(new Date("2026-12-14T04:00:00Z"));
  const page = await open(context, "wanwu");
  await page.evaluate(async () => {
    const date = "2026-12-03";
    const rows = Array.from({ length: 43 }, (_, i) => MiniInvestment.prepareRecord({
      id: "month-" + i, name: "模型" + i, category: "其他", price: 5, paid: 5, status: "已入库", date
    }, null, date));
    await persistAllData(rows, [], "投资分页测试");
    navigate("investment");
  });
  await page.locator('[data-inv-month-step="1"]').press("Enter");
  await page.keyboard.press("Enter");
  await expect(page.locator("[data-inv-month]")).toHaveValue("2027-02");
  await page.evaluate(() => { location.hash = "#/investment-records?month=2026-12&view=list&type=refund"; });
  await expect(page.locator("[data-monthly-type=refund]")).toHaveAttribute("aria-pressed", "true");
  const all = page.locator("[data-monthly-type=all]");
  await all.tap();
  const rows = page.locator(".monthly-list .trend-detail-row");
  await page.locator("[data-monthly-load]").press("Enter");
  await expect(rows.nth(20)).toBeFocused();
  await all.tap();
  await expect(rows).toHaveCount(40);
  const purchase = page.locator("[data-monthly-type=purchase]");
  await page.evaluate(() => content.scrollTo({ top: 214, behavior: "instant" }));
  const top = () => page.locator(".monthly-type-tabs").evaluate(el => el.getBoundingClientRect().top);
  const before = await top();
  await purchase.press("Enter");
  await expect(purchase).toBeFocused();
  await expect(rows).toHaveCount(20);
  assert.equal(await top(), before);
  await page.locator("[data-monthly-type=balance]").tap();
  await expect(rows).toHaveCount(0);
  assert.equal(await top(), before);
  await all.tap();
  await page.locator("[data-records-view=calendar]").tap();
  const day = page.locator('[data-inv-date="2026-12-03"]');
  await day.press("Enter");
  await expect(day).toBeFocused();
  const events = page.locator(".inv-day-events .inv-event-row");
  await page.locator("[data-records-day-load]").press("Enter");
  await expect(events.nth(20)).toBeFocused();
  await day.tap();
  await expect(events).toHaveCount(40);
  await page.locator('[data-monthly-step="1"]').press("Enter");
  await page.keyboard.press("Enter");
  await expect(page.locator("[data-monthly-month]")).toHaveValue("2027-02");
  await page.reload();
  await expect(page.locator("[data-monthly-month]")).toHaveValue("2027-02");
});

test("savings keyboard navigation repeats across years and returns to the picker without losing drafts", async t => {
  const context = await contextFor(t, { serviceWorkers: "block", hasTouch: true });
  await context.clock.setFixedTime(new Date("2026-12-15T04:00:00Z"));
  const page = await open(context, "wanwu");
  await page.evaluate(() => navigate("savings"));
  const next = page.locator("#savingsNextMonth");
  const prev = page.locator("#savingsPrevMonth");
  const picker = page.locator("#openSavingsMonths");
  const input = page.locator("#savingsMonthInput");
  await page.locator("#savingsSalary").fill("8600");
  await next.press("Enter");
  await page.keyboard.press("Enter");
  await expect(input).toHaveValue("2027-02");
  await expect(next).toBeFocused();
  await prev.press("Space");
  await page.keyboard.press("Space");
  await expect(input).toHaveValue("2026-12");
  await expect(prev).toBeFocused();
  await expect(page.locator("#savingsSalary")).toHaveValue("8600");
  await page.keyboard.press("Tab");
  await expect(picker).toBeFocused();
  await page.keyboard.press("Enter");
  await page.locator('[data-savings-month="2026-05"]').press("Enter");
  await expect(picker).toBeFocused();
  await expect(input).toHaveValue("2026-05");
  await picker.press("Enter");
  await page.locator("[data-current-month]").press("Enter");
  await expect(picker).toBeFocused();
  await expect(input).toHaveValue("2026-12");
  await expect(page.locator("#savingsSalary")).toHaveValue("8600");
  await prev.tap();
  await expect(input).toHaveValue("2026-11");
  await expect(prev).not.toBeFocused();
  await page.reload();
  await expect(input).toHaveValue("2026-11");
});

test("life search clears on tap without refocusing and Enter is ready for the next query", async t => {
  const page = await open(await contextFor(t, { serviceWorkers: "block", hasTouch: true }), "wanwu");
  await page.evaluate(async () => {
    await persistAllData([], [{ id: "trip", date: "2026-12-01", amount: 6, name: "地铁", category: "行" }], "搜索测试");
    Object.assign(state, { lifeYear: 2026, lifePeriod: "month", lifeMonth: 12, lifeCategory: "行" });
    navigate("life");
  });
  const search = page.locator("#lifeSearch");
  const clear = page.locator("[data-clear-life-search]");
  await search.fill("无结果");
  await search.blur();
  await clear.tap();
  await expect(search).not.toBeFocused();
  await expect(search).toHaveValue("");
  await expect(page.locator(".expense-card")).toHaveCount(1);
  await search.fill("无结果");
  await clear.press("Enter");
  await expect(search).toBeFocused();
  await page.keyboard.type("2026-12");
  await expect(search).toHaveValue("2026-12");
  await expect(page.locator(".expense-card")).toHaveCount(1);
  await expect(page.locator("#lifeSegment .active")).toHaveText("行");
  await expect(page.locator("#lifeMonthSelect")).toHaveValue("12");
});

test("savings calendar distinguishes a zero deposit, draft, salary only and next year's plan", async t => {
  const context = await contextFor(t, { serviceWorkers:"block", viewport:{width:320,height:640} });
  await context.clock.setFixedTime(new Date("2026-12-15T04:00:00Z"));
  const page = await open(context, "wanwu");
  await page.evaluate(() => navigate("savings"));
  await expect(page.locator(".savings-balance-meta")).toContainText("未入账");
  await page.locator("#savingsSalary").fill("7000");
  await page.locator("#savingsActual").fill("0");
  await page.locator("#saveSavingsMonth").click();
  await expect(page.locator(".savings-status")).toHaveText("已入账");
  await page.locator("#savingsPrevMonth").click();
  await page.locator("#savingsSalary").fill("6800");
  await page.locator("#saveSavingsMonth").click();
  await expect(page.locator(".savings-status")).toHaveText("仅测算");
  await page.locator("#savingsPrevMonth").click();
  await page.locator("#savingsSalary").fill("6000");
  await expect(page.locator(".savings-status")).toHaveText("草稿");
  const openMonths = page.locator("#openSavingsMonths");
  const month = key => page.locator('[data-savings-month="' + key + '"]');
  await openMonths.click();
  await expect(page.locator("#savingsMonthsHeading")).toBeFocused();
  await expect(page.locator("[data-savings-month]")).toHaveCount(12);
  assert.ok(await page.locator("#savingsMonths").evaluate(el => el.scrollWidth <= el.clientWidth));
  await expect(month("2026-12")).toContainText("已入账");
  await expect(month("2026-11")).toContainText("仅测算");
  await expect(page.locator(".savings-month-key")).toContainText("0 元");
  await expect(month("2026-10")).toContainText("草稿");
  await page.locator('[data-year-step="1"]').click();
  await month("2027-01").click();
  await page.locator("#savingsSalary").fill("8000");
  await page.locator("#saveSavingsMonth").click();
  await expect(page.locator(".savings-status")).toHaveText("已存计划");
  await openMonths.click();
  await expect(month("2027-01")).toContainText("已存计划");
  await page.locator("[data-current-month]").click();
  await expect(page.locator("#savingsMonthInput")).toHaveValue("2026-12");
  await openMonths.click();
  await month("2026-10").click();
  await expect(page.locator("#savingsSalary")).toHaveValue("6000");
  assert.equal(await page.evaluate(() => state.savings.transactions.length), 0);
});

test("a plan stays unconfirmed at midnight, both when foregrounded and when tapping a stale button", async t => {
  const context = await contextFor(t, { serviceWorkers:"block" });
  await context.clock.setFixedTime(new Date("2026-12-31T15:58:00Z"));
  const page = await open(context, "wanwu");
  await page.evaluate(() => navigate("savings"));
  const save = page.locator("#saveSavingsMonth");
  await page.locator("#savingsNextMonth").click();
  await page.locator("#savingsSalary").fill("7000");
  await save.click();
  await expect(page.locator(".savings-status")).toHaveText("已存计划");
  await context.clock.setFixedTime(new Date("2026-12-31T16:02:00Z"));
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(page.locator(".savings-status")).toHaveText("待确认");
  await expect(page.locator("#savingsActual")).toBeEditable();
  assert.equal(await page.evaluate(() => state.savings.months["2027-01"].confirmed), false);
  await page.locator("#savingsNextMonth").click();
  await page.locator("#savingsSalary").fill("8000");
  await expect(save).toHaveText("保存储蓄计划");
  await context.clock.setFixedTime(new Date("2027-01-31T16:02:00Z"));
  await save.click();
  await expect(save).toHaveText("确认本月记录");
  await expect(page.locator("#savingsSalary")).toHaveValue("8000");
  assert.equal(await page.evaluate(() => state.savings.months["2027-02"] == null), true);
  await page.locator("#savingsActual").fill("200");
  await save.click();
  await expect(page.locator(".savings-status")).toHaveText("已入账");
  assert.equal(await page.evaluate(() => state.savings.transactions.length), 1);
});

test("order days follow the same Shanghai calendar as savings across New Year", async t => {
  const context = await contextFor(t, { serviceWorkers:"block", timezoneId:"America/Los_Angeles" });
  await context.clock.setFixedTime(new Date("2026-12-31T16:30:00Z"));
  const buyer = await open(context, "buyer");
  assert.equal(await buyer.evaluate(async () => (await import("./records.js")).localDate()), "2027-01-01");
  const page = await open(context, "wanwu");
  await page.evaluate(() => navigate("savings"));
  await expect(page.locator("#savingsMonthInput")).toHaveValue("2027-01");
});

test("mixed receipts display only the unpaid portion at settlement and never show WeChat twice", async t => {
  const context = await contextFor(t, { serviceWorkers:"block" });
  const buyer = await open(context, "buyer");
  await buyer.evaluate(async () => {
    const { saveRecord } = await import("./workspace-records.js");
    const { normalizeRecord } = await import("./records.js");
    for (const amount of [10000, 41500]) {
      await saveRecord(normalizeRecord({ id:crypto.randomUUID(), name:amount === 10000 ? "分笔实收" : "全额实收",
        buyer:"买家", cost:32000, purchaseDate:"2026-01-01", sold:true, channel:"both", mailMode:"collect",
        dealDate:"2026-02-01", price:42000, shippedDate:"2026-02-02", confirmedDate:"2026-02-03",
        expectedFee:500, wechatState:"received", wechatAmount:amount, wechatDate:"2026-02-01",
        payoutDate:"2026-02-04", payoutAmount:41500, sellerPostage:0, shippingBasis:"by-method" }));
    }
  });
  for (const [name, final] of [["分笔实收", "尾款到账 ¥315.00"], ["全额实收", "核对整单 · 微信已收齐"]]) {
    await buyer.reload();
    await buyer.locator(".card-title").filter({ hasText:name }).click();
    const timeline = buyer.locator("#orderDetail .timeline");
    await expect(timeline).toContainText(final);
    await expect(timeline).not.toContainText("实际到账 ¥415.00");
    await expect(buyer.locator("#orderDetail")).toContainText("实际净到账¥415.00");
  }
});

test("multiple stock returns show cumulative rounded cost and the remaining units just once", async t => {
  const context = await contextFor(t, { serviceWorkers:"block" });
  const page = await open(context, "wanwu");
  await page.evaluate(async () => {
    await persistAllData([MiniInvestment.prepareRecord({ id:"batch", name:"模型", category:"其他", quantity:3,
      price:320, paid:320, status:"已入库", date:"2026-01-01" })], [], "分次退回");
  });
  const buyer = await open(context, "buyer");
  await buyer.evaluate(async () => {
    const { saveRecord } = await import("./workspace-records.js");
    const { normalizeRecord } = await import("./records.js");
    await saveRecord(normalizeRecord({ id:crypto.randomUUID(), name:"模型", buyer:"买家", collectionId:"batch",
      collectionUnits:3, cost:32000, purchaseDate:"2026-01-01", sold:true, channel:"xianyu", mailMode:"collect",
      dealDate:"2026-02-01", price:45000, shippedDate:"2026-02-02", confirmedDate:"2026-02-03",
      payoutDate:"2026-02-04", payoutAmount:45000, sellerPostage:0, shippingBasis:"by-method",
      adjustments:["2026-03-05", "2026-04-01"].map(date => ({ id:crypto.randomUUID(), cents:-15000, date })),
      returnedUnits:2, stockReturns:[{ date:"2026-03-10", units:1 }, { date:"2026-04-03", units:1 }] }));
  });
  await buyer.reload();
  await buyer.locator(".card-title").click();
  await expect(buyer.locator("#orderDetail .return-summary")).toHaveText("累计收回 2 件 · 仍售出 1 件 · 累计恢复成本 ¥213.33");
  await expect(buyer.locator("#orderDetail")).toContainText("恢复库存成本 ¥106.66");
  await page.reload();
  await page.waitForFunction(() => Boolean(window.wanwuReady));
  await page.evaluate(async () => { await window.wanwuReady; navigate("record-detail", { kind:"collection", id:"batch" }); });
  const linked = page.locator("#collectionTimeline .linked-order");
  await expect(linked).toContainText("已售 1 件 · 收回 2 件 · 已售成本 ¥106.67");
  await expect(linked).toContainText("+¥43.33");
});
