import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createServer } from "node:http";
import { readFile, mkdir } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
await import("../mini program/investment-data.js");
await import("../mini program/data-utils.js");
await import("../mini program/operation-store.js");
await import("../mini program/investment-fixtures.js");
const { chromium, expect } = await import("@playwright/test").catch(() => createRequire(new URL("../../../auto/package.json", import.meta.url))("@playwright/test"));
const root = resolve(fileURLToPath(new URL("../", import.meta.url)));
const output = fileURLToPath(new URL("../../outputs/investment-qa/", import.meta.url));
const key = "hangar07-collection-v1:本地镜像";
const lifeKey = "wanwu-life-expenses-v1";
const savingsKey = "wanwu-savings-v1";
const checkpointKey = "wanwu-investment-test-checkpoint-v1";
const baseDate = "2026-12-03";
const testImage = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l2kAAAAASUVORK5CYII=";
const errors = [];
let server, browser, origin;
before(async () => {
  await mkdir(output, { recursive: true });
  server = createServer(async (req, res) => {
    const path = resolve(root, `.${decodeURIComponent(new URL(req.url, "http://localhost").pathname)}`);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    try { const file = path.endsWith(sep) ? `${path}index.html` : path; const body = await readFile(file); res.writeHead(200, { "content-type": ({ ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml" })[extname(file)] || "application/octet-stream", "cache-control": "no-store" }); res.end(body); }
    catch { res.writeHead(404).end(); }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({ headless: true });
});
after(async () => { await browser?.close(); await new Promise((resolve) => server?.close(resolve)); assert.deepEqual(errors, [], "Unexpected browser runtime errors"); });
async function pageFor(t, seed = null, width = 390, withFixtures = true, { timezoneId = "Asia/Shanghai", instant = `${baseDate}T04:00:00Z` } = {}) {
  const context = await browser.newContext({ viewport: { width, height: 844 }, timezoneId, locale: "zh-CN", reducedMotion: "reduce" });
  t.after(() => context.close());
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  await page.clock.setFixedTime(new Date(instant));
  if (seed) await page.addInitScript((data) => { if (!sessionStorage.getItem("test-seeded")) { for (const [key, value] of Object.entries(data)) localStorage.setItem(key, value); sessionStorage.setItem("test-seeded", "1"); } }, seed);
  await page.goto(`${origin}/mini%20program/index.html#/profile`);
  await expect(page.locator("#clearTestData")).toBeAttached();
  await page.evaluate(() => window.wanwuReady);
  if (withFixtures) await page.evaluate(() => {
    // Development fixture controls are injected into this isolated test page.
    // The regular profile retains its five backup actions and one clear action.
    const original = profileView;
    profileView = () => original() + `<div data-test-fixture-controls><button id="writeInvestmentTestData" type="button">写入测试数据</button>${MiniInvestmentUI.testToolsMarkup()}</div>`;
    render();
  });
  return page;
}
async function writeFixtures(page, suite = "complete", mode = "merge") {
  await page.locator("#writeInvestmentTestData").click();
  const dialog = page.locator("dialog.inv-modal");
  await dialog.locator('[name="suite"]').selectOption(suite);
  await dialog.locator('[name="mode"]').selectOption(mode);
  await dialog.locator('[name="baseDate"]').fill(baseDate);
  await dialog.getByRole("button", { name: "备份并写入" }).click();
  await expect(dialog).toHaveCount(0);
}
async function stored(page) { await page.waitForFunction(() => !operationSaving); return page.evaluate((key) => JSON.parse(localStorage.getItem(key) || "[]"), key); }

test("preorder channels and one-time settlement move actual cash and clear the original balance", async t => {
  const page = await pageFor(t, null, 390, false);
  const tab = name => page.locator(`#tabbar [data-route="${name}"]`);
  const dialog = page.locator("dialog.inv-modal");
  async function create(name, channel, method) {
    await tab("collection").click();
    await page.locator("#floatingAdd").click();
    const form = page.locator("#collectionForm");
    await form.locator('[name="name"]').fill(name);
    await form.locator('[name="series"]').fill("预定样品");
    await form.getByRole("button", { name: "预定中", exact: true }).click();
    const channelInput = form.locator('[name="preorderChannel"]');
    await expect(channelInput.locator("option")).toHaveText(["请选择", "抖音", "抖音商城", "拼多多", "淘宝"]);
    await channelInput.selectOption(channel);
    await form.locator('[name="preorderShop"]').fill("模型旗舰店");
    await form.locator('[name="price"]').fill("1000");
    if (method) {
      await form.locator('[name="paymentStatus"]').selectOption("paid");
      await expect(form.locator('[name="paymentMethod"] option')).toHaveText(["定金", "全款"]);
      await form.locator('[name="paymentMethod"]').selectOption(method);
      if (method === "deposit") {
        await form.locator('[name="depositAmount"]').fill("100");
        await form.locator('[name="date"]').evaluate(input => { input.value = "2026-11-28"; input.dispatchEvent(new Event("change")); });
        await expect(form.locator('[name="initialPaymentDate"]')).toHaveValue("2026-11-28");
        await form.locator('[name="initialPaymentDate"]').fill("2026-11-30");
      }
    }
    await page.locator("#formSaveButton").click();
    await expect(form).toHaveCount(0);
  }
  async function settle(name, paid, due, difference) {
    await tab("investment").click();
    const card = page.locator(".inv-note").filter({ hasText: name });
    await expect(card).toContainText("模型旗舰店");
    await card.getByRole("button", { name: "登记补款" }).click();
    await expect(dialog.locator('[name="amount"]')).toHaveValue("");
    await dialog.locator('[name="amount"]').fill(paid);
    await expect(dialog.getByRole("status")).toContainText(`扣除待补 ¥${due} · 结算差额 ${difference}`);
    await dialog.getByRole("button", { name: "保存并结清" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(card.getByRole("button", { name: "确认到货" })).toBeVisible();
    await expect(card.getByRole("button", { name: "登记补款" })).toHaveCount(0);
  }
  async function dashboard(paid, due) {
    await tab("dashboard").click();
    await page.locator('[data-dashboard-period="month"]').click();
    await expect(page.locator(".annual-amount strong")).toHaveText(paid);
    await expect(page.locator(".stat-card").filter({ hasText: "当前待补款" })).toContainText(`¥${due} 待支付`);
  }

  await create("未付款预定", "抖音", null);
  await create("定金预定", "抖音商城", "deposit");
  await create("全款预定", "拼多多", "full");
  await dashboard("1,000", "1,900");
  await settle("定金预定", "908", "900", "+¥8");
  await dashboard("1,908", "1,000");
  await settle("未付款预定", "880", "1,000", "-¥120");
  await dashboard("2,788", "0");

  const records = await stored(page);
  const deposit = records.find(record => record.name === "定金预定");
  assert.equal(deposit.preorderChannel, "抖音商城");
  assert.deepEqual(deposit.payments.map(entry => [entry.amount, entry.date]), [[100, "2026-11-30"], [908, baseDate]]);
  assert.deepEqual(records.map(record => globalThis.MiniInvestment.dueCents(record)), [0, 0, 0]);
  const copy = await pageFor(t, null, 390, false);
  const archive = await downloadBackup(page);
  await importArchiveFile(copy, archive);
  await importArchiveFile(copy, archive);
  const restored = await stored(copy);
  assert.equal(restored.find(record => record.name === "定金预定").paid, 1008);
  assert.equal(restored.find(record => record.name === "未付款预定").paid, 880);
  assert.deepEqual(restored.map(record => globalThis.MiniInvestment.dueCents(record)), [0, 0, 0]);
});
async function downloadBackup(page) {
  await page.locator('#tabbar [data-route="profile"]').click();
  const downloaded = page.waitForEvent('download');
  await page.locator('#exportBackup').click();
  return readFile(await (await downloaded).path());
}
async function importArchiveFile(page, buffer) {
  await beginImport(page, buffer);
  await expect(page.locator('#importPage h2')).toHaveText('导入完成');
  await page.locator('#tabbar [data-route="profile"]').click();
}
async function beginImport(page, archive, confirmation = "accept") {
  await page.locator('#tabbar [data-route="profile"]').click();
  page.once("dialog", dialog => confirmation === "accept" ? dialog.accept() : dialog.dismiss());
  const buffer = Buffer.isBuffer(archive) ? archive : Buffer.from(JSON.stringify(archive));
  await page.locator("#backupImportFile").setInputFiles({ name: "backup.json", mimeType: "application/json", buffer });
}
const confirmedMonth = (salary, actual) => ({ salary, actual, confirmed: true, confirmedAt: `${baseDate}T02:00:00Z` });

async function openImportConflict(page, name) {
  await page.locator("[data-import-review]").and(page.getByRole("button", { name, exact: true })).click();
  await expect(page.locator("#pageTitle")).toHaveText("冲突校验");
  await expect(page.locator("#importPage h2")).toHaveText(name);
}

async function openConflictEditor(page, name) {
  await openImportConflict(page, name);
  await page.getByRole("button", { name: "编辑后合并" }).click();
}

async function saveImportConflict(page) {
  await page.getByRole("button", { name: "保存并合并" }).click();
  await expect(page.locator("#importPage h2")).toHaveText("导入完成");
}

const auditInvestment = globalThis.MiniInvestment;

test("collection ledger records dated installments and restores them without closing the buyer early", async t => {
  const page = await pageFor(t, null, 390, false);
  const previous = await page.evaluate(async () => {
    const record = MiniInvestment.prepareRecord({ id: "split-receipt", name: "分次买家到账", category: "其他",
      status: "预定中", price: 100, paid: 100, date: "2026-10-01", preorderChannel: "淘宝" });
    const order = MiniInvestment.beginPreorderSale(record, { id: "buyer", date: "2026-11-20", platform: "闲鱼", expectedAmount: 1000 });
    const first = collectionLedger.setReceipt(order, "buyer", { amount: 800, date: "2026-11-30" });
    await persistBusiness({ ...businessSnapshot(), records: [first] }, "设置合成数据", { mode: "fixture" });
    navigate("record-detail", { id: first.id });
    return { version: 6, records: [first] };
  });
  const dialog = page.locator("dialog.inv-modal");
  const timeline = page.locator("#collectionTimeline");
  await page.getByRole("button", { name: "买家已收货，等待到账", exact: true }).click();
  await dialog.locator('[name="date"]').fill("2026-12-01");
  await dialog.getByRole("button", { name: "确认保存", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator(".inv-detail-title")).toContainText("已收货 · 待到账");
  await timeline.getByRole("button", { name: "登记下一笔到账" }).click();
  await dialog.locator('[name="amount"]').fill("200");
  await dialog.locator('[name="date"]').fill("2026-12-02");
  await dialog.getByRole("button", { name: "确认保存", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const second = timeline.locator(".ledger-timeline-row").filter({ hasText: "+¥200" });
  await second.getByRole("button", { name: "更正到账" }).click();
  await dialog.locator('[name="amount"]').fill("190");
  await dialog.getByRole("button", { name: "确认保存", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await page.getByRole("button", { name: "确认全部结清", exact: true }).click();
  await expect(dialog).toContainText("已登记到账 ¥990");
  await dialog.getByRole("button", { name: "确认结清", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const amounts = page => page.evaluate(() => ["2026-11", "2026-12"].map(month => collectionLedger.totals(allLifeExpenses(), month).revenue));
  assert.deepEqual(await amounts(page), [80000, 19000]);
  const backup = await downloadBackup(page);
  const copy = await pageFor(t, null, 390, false);
  await importArchiveFile(copy, backup);
  await importArchiveFile(copy, previous);
  assert.deepEqual(await amounts(copy), [80000, 19000]);
  assert.equal((await stored(copy))[0].preorderSales[0].receipts.length, 2);
  assert.equal((await stored(copy))[0].preorderSales[0].status, "confirmed");
});

test("collection ledger keeps undated receipts visible and archives an unsplit old payment", async t => {
  const page = await pageFor(t, null, 390, false);
  await page.evaluate(async () => {
    const record = { id: "old-cost", name: "原始购买", category: "其他", status: "已入库", price: 500, paid: 500, date: "2026-11-01" };
    const current = MiniInvestment.prepareRecord({ ...record, id: "undated-sale", name: "日期待核对收藏", status: "已卖出",
      price: 100, paid: 100, soldPrice: 600, soldDate: "2026-11-02" });
    const order = collectionLedger.syncSale(current, null);
    const received = collectionLedger.setReceipt(order, collectionLedger.salePaymentState(order).sale.id, { amount: 600, date: "" });
    await persistBusiness({ ...businessSnapshot(), records: [record, received] }, "设置合成数据", { mode: "fixture" });
    navigate("record-detail", { id: record.id });
  });
  await page.getByRole("button", { name: "编辑资料", exact: true }).click();
  await expect(page.locator("#deleteRecord")).toHaveText("归档这条收藏");
  page.once("dialog", dialog => dialog.accept());
  await page.locator("#deleteRecord").click();
  await expect(page.locator("#toast")).toContainText("账单已保留");
  await openCollectionLedger(page);
  await page.locator("#ledgerYearSelect").selectOption("all");
  await expect(page.locator("#ledgerRows .ledger-undated")).toHaveText("日期待补");
  await expect(page.locator("#ledgerRows")).toContainText("原始购买");
  await expect(page.locator("#ledgerRows")).toContainText("+¥600");
  assert.equal(await page.evaluate(() => collectionLedger.totals(allLifeExpenses()).payment), 60000);
});

async function openCollectionLedger(page) {
  await page.locator('#tabbar [data-route="profile"]').click();
  await page.getByRole("button", { name: "收藏账单", exact: true }).click();
  await expect(page.locator("#pageTitle")).toHaveText("收藏账单");
}

test("collection ledger defaults a V3 sale, lets it be verified, and round-trips the same sale", async t => {
  const sold = { id: "legacy-sold-example", name: "历史藏品", category: "其他", series: "旧档", status: "已卖出", quantity: 1, price: 520, paid: 520, soldPrice: 514, date: "2026-02-10" };
  const other = { ...sold, id: "legacy-buy-example", name: "普通收藏", status: "已入库", price: 9480, paid: 9480, soldPrice: null };
  const original = { version: 3, records: [sold, other], lifeRecords: [{ id: "manual-only", name: "餐费", category: "食", amount: 20, date: "2026-11-01" }] };
  const page = await pageFor(t, { [key]: JSON.stringify(original.records), [lifeKey]: JSON.stringify(original.lifeRecords) }, 390, false);
  const life = page => page.locator('#tabbar [data-route="life"]');
  await life(page).click();
  await page.locator('[data-life-category="收藏"]').click();
  await expect(page.locator(".life-investment .big-money")).toHaveText("¥10,006");
  await expect(page.getByText("查看金额明细", { exact: true })).toHaveCount(0);
  await expect(page.getByText("历史到账已默认补录", { exact: true })).toHaveCount(0);
  await page.locator('#tabbar [data-route="dashboard"]').click();
  await expect(page.getByRole("button", { name: /收藏账单/ })).toHaveCount(0);
  await openCollectionLedger(page);
  const net = page => page.locator(".ledger-statement-head strong");
  await expect(net(page)).toHaveText("¥10,006");
  await expect(page.locator(".ledger-amounts")).toContainText("收藏现金净流出");
  await page.locator('[data-ledger-period="month"]').click();
  await expect(net(page)).toHaveText("¥0");
  await page.locator('[data-ledger-period="year"]').click();
  await page.locator('[data-ledger-filter="history"]').click();
  await expect(page.locator("#ledgerRows")).toContainText("按旧成交价及 2026 年默认补录");
  await page.locator("[data-ledger-review]").check();
  await page.locator("#ledgerHistoryBatch").click();
  const dialog = page.locator("dialog.inv-modal");
  await expect(dialog.locator('[name="amount-0"]')).toHaveValue("514");
  await expect(dialog.locator('[name="date-0"]')).toHaveValue("2026");
  await dialog.locator('[name="date-0"]').fill("");
  await dialog.getByRole("button", { name: "确认保存" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(net(page)).toHaveText("¥10,000");
  await expect(page.locator("#ledgerRows")).toContainText("到账日期待补");
  await page.locator("[data-ledger-review]").check();
  await page.locator("#ledgerHistoryBatch").click();
  await expect(dialog.locator('[name="amount-0"]')).toHaveValue("514");
  await dialog.locator('[name="date-0"]').fill("2026-10-01");
  await dialog.getByRole("button", { name: "确认保存" }).click();
  await expect(net(page)).toHaveText("¥10,006");
  await page.locator('[data-ledger-filter="profit"]').click();
  const saleCard = page.locator("#ledgerRows .expense-card").filter({ hasText: "售出到账" });
  await expect(saleCard).toContainText("亏损 ¥6");
  await saleCard.click();
  await expect(page.locator(".ledger-focused")).toContainText("售出到账");
  await expect(page.locator("#collectionTimeline")).toContainText("历史购入");
  await page.locator("#headerBack").click();
  await expect(page.locator("#pageTitle")).toHaveText("收藏账单");
  await expect(page.locator('[data-ledger-filter="profit"]')).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator('#tabbar [data-route="profile"]')).toHaveAttribute("aria-current", "page");
  const backup = await downloadBackup(page);
  const parsed = JSON.parse(backup);
  assert.equal(parsed.version, 6);
  assert.equal(parsed.collectionLedgerVersion, 1);
  assert.equal(parsed.lifeRecords.length, 1);
  const archivedSale = parsed.records.find(r => r.id === sold.id).saleTransactions[0];
  assert.equal(archivedSale.actualAmountCents, 51400);
  assert.equal(archivedSale.actualDate, "2026-10-01");
  const copy = await pageFor(t, null, 390, false);
  await beginImport(copy, original);
  await expect(copy.locator("#importPage h2")).toHaveText("导入完成");
  const report = copy.locator("#importLegacyReceipts");
  await expect(report.locator("summary")).toHaveText("已补录 1 笔历史售出");
  await report.locator("summary").click();
  await expect(report.locator("dd")).toContainText("¥514");
  await expect(report.locator("dd")).toContainText("2026 年到账");
  await importArchiveFile(copy, backup);
  await importArchiveFile(copy, backup);
  await beginImport(copy, original);
  await expect(copy.locator("#importPage h2")).toHaveText("导入完成");
  await expect(report).toHaveCount(0);
  await life(copy).click();
  await copy.locator('[data-life-category="收藏"]').click();
  await expect(copy.locator(".life-investment .big-money")).toHaveText("¥10,006");
  await expect(copy.locator("#lifeExpenseResults .expense-card").filter({ hasText: "售出到账" })).toHaveCount(1);
  await openCollectionLedger(copy);
  await copy.locator('[data-ledger-filter="history"]').click();
  await expect(copy.locator("[data-ledger-review]")).toHaveCount(0);
});

test("collection ledger reviews same-day payments before merging and preserves both when verified", async t => {
  const base = auditInvestment.prepareRecord({ id: "duplicate-balance", name: "双端补款", category: "其他", status: "预定中", price: 500, paid: 100,
    date: "2026-02-01", preorderChannel: "淘宝" }, null, baseDate);
  const pay = id => auditInvestment.recordPayment(base, { id, amount: 100, date: "2026-03-01" }, baseDate);
  const page = await pageFor(t, { [key]: JSON.stringify([pay("mobile")]) }, 390, false);
  await beginImport(page, { version: 6, records: [pay("tablet")] });
  await expect(page.locator("#importPage h2")).toHaveText("有待处理的冲突");
  assert.equal(await page.evaluate(() => MiniInvestment.paidCents(state.records[0])), 20000);
  await openConflictEditor(page, "双端补款");
  const check = page.locator("#importPage tr").filter({ hasText: "同日同金额付款重复" }).getByRole("checkbox", { name: "保留" });
  await expect(check).not.toBeChecked();
  await expect(page.locator("[data-import-preview]")).toContainText("¥200");
  await check.check();
  await expect(page.locator("[data-import-preview]")).toContainText("¥300");
  await saveImportConflict(page);
  assert.equal(await page.evaluate(() => MiniInvestment.paidCents(state.records[0])), 30000);
});

test("collection ledger conflict editor does not count a reviewed legacy deposit twice", async t => {
  const old = { id: "split-overlap", name: "重复定金核对", category: "其他", status: "预定中", price: 500, paid: 100,
    date: "2026-02-05", preorderChannel: "淘宝", note: "本机资料" };
  const detail = auditInvestment.prepareRecord({ ...old, note: "备份资料" }, null, baseDate);
  const page = await pageFor(t, { [key]: JSON.stringify([{ ...old, legacyPayment: { id: "legacy-paid:split-overlap", parts: [
    { id: "historical-deposit", type: "deposit", date: "2026-02-05", amountCents: 10000 },
  ] } }]) }, 390, false);
  await beginImport(page, { version: 6, records: [detail] });
  await openConflictEditor(page, old.name);
  await expect(page.locator("[data-import-preview]")).toContainText("¥100");
  await saveImportConflict(page);
  assert.deepEqual(await page.evaluate(() => [MiniInvestment.paidCents(state.records[0]), allLifeExpenses().filter(row => row.type === "payment").length]), [10000, 1]);
});

test("collection ledger reviews overlapping buyer refunds before counting both", async t => {
  const page = await pageFor(t, null, 390, false);
  const backup = await page.evaluate(async () => {
    const base = MiniInvestment.prepareRecord({ id: "duplicate-buyer-refund", name: "双端退款", category: "其他", status: "已卖出", price: 500, paid: 500,
      date: "2026-02-01", soldPrice: 600, soldDate: "2026-03-01" });
    const order = collectionLedger.syncSale(base, null);
    const id = collectionLedger.salesOf(order)[0].id;
    const paid = collectionLedger.setReceipt(order, id, { amount: 600, date: "2026-03-01" });
    const refund = ref => collectionLedger.recordBuyerRefund(paid, id, { id: ref, amount: 50, date: "2026-03-08" });
    await persistBusiness({ ...businessSnapshot(), records: [refund("local")] }, "设置合成数据", { mode: "fixture" });
    return { version: 6, records: [refund("backup")] };
  });
  await beginImport(page, backup);
  await openConflictEditor(page, "双端退款");
  const readRefunds = () => page.evaluate(() => collectionLedger.totals(allLifeExpenses()).buyerRefund);
  assert.equal(await readRefunds(), 5000);
  await page.getByLabel("售出到账与退款来源").selectOption("both");
  await saveImportConflict(page);
  assert.equal(await readRefunds(), 10000);
});

test("collection ledger keeps one duplicate buyer refund and preserves independent installments on repeat import", async t => {
  const page = await pageFor(t, null, 390, false);
  const backup = await page.evaluate(async () => {
    const base = MiniInvestment.prepareRecord({ id: "refund-installments", name: "退款分次核对", category: "其他", status: "已卖出",
      price: 500, paid: 500, date: "2026-02-01", soldPrice: 600, soldDate: "2026-03-01" });
    const order = collectionLedger.syncSale(base, null);
    const id = collectionLedger.salesOf(order)[0].id;
    const paid = collectionLedger.setReceipt(order, id, { amount: 600, date: "2026-03-01" });
    const refund = (record, idOfRefund, amount, date) => collectionLedger.recordBuyerRefund(record, id, { id: idOfRefund, amount, date });
    const local = refund(refund(paid, "local-50", 50, "2026-03-08"), "local-20", 20, "2026-03-09");
    const incoming = refund(refund(paid, "incoming-50", 50, "2026-03-08"), "incoming-80", 80, "2026-03-10");
    await persistBusiness({ ...businessSnapshot(), records: [local] }, "设置合成数据", { mode: "fixture" });
    return { version: 6, records: [incoming] };
  });
  await beginImport(page, backup);
  await openConflictEditor(page, "退款分次核对");
  await page.getByLabel("售出到账与退款来源").selectOption("both");
  await page.getByLabel("核对退款 2026-03-08").selectOption("local");
  await saveImportConflict(page);
  const refundTotal = page => page.evaluate(() => collectionLedger.totals(allLifeExpenses()).buyerRefund);
  assert.equal(await refundTotal(page), 15000);
  const copy = await pageFor(t, null, 390, false);
  await importArchiveFile(copy, await downloadBackup(page));
  await importArchiveFile(copy, backup);
  assert.equal(await refundTotal(copy), 15000);
});

test("collection ledger remembers the checked payment and its manual expense when the backup ID is chosen", async t => {
  const base = auditInvestment.prepareRecord({ id: "payment-link-swap", name: "付款编号待合并", category: "其他", status: "预定中",
    price: 500, paid: 100, date: "2026-02-01", preorderChannel: "淘宝" }, null, baseDate);
  const pay = id => auditInvestment.recordPayment(base, { id, amount: 100, date: "2026-03-01" }, baseDate, { settle: id === "tablet" });
  const expense = { id: "linked-payment", name: "补款手工账", category: "收藏", amount: 100, date: "2026-03-01",
    collectionPaymentRef: "collection:payment-link-swap:payment:mobile" };
  const page = await pageFor(t, { [key]: JSON.stringify([pay("mobile")]), [lifeKey]: JSON.stringify([expense]) }, 390, false);
  const backup = { version: 6, records: [pay("tablet")] };
  const total = page => page.evaluate(() => collectionLedger.totals(allLifeExpenses()).payment);
  assert.equal(await total(page), 20000);
  await beginImport(page, backup);
  await openConflictEditor(page, base.name);
  const local = page.locator("#importPage tr").filter({ hasText: "补款" }).filter({ has: page.locator('[data-import-payment][data-source="local"]') });
  const incoming = page.locator("#importPage tr").filter({ hasText: "同日同金额付款重复" });
  await local.getByRole("checkbox", { name: "保留" }).uncheck();
  await incoming.getByRole("checkbox", { name: "保留" }).check();
  await saveImportConflict(page);
  assert.equal(await total(page), 20000);
  const copy = await pageFor(t, null, 390, false);
  await importArchiveFile(copy, await downloadBackup(page));
  await importArchiveFile(copy, { version: 6, records: [pay("mobile")] });
  assert.equal(await total(copy), 20000);
  assert.deepEqual((await stored(copy))[0].payments.map(payment => payment.id), [base.payments[0].id, "tablet"]);
  assert.equal((await stored(copy))[0].payments[1].settlesOrder, true);
});

test("collection ledger restores ordinary full refunds, records physical return and reopens a mistaken refund", async t => {
  const page = await pageFor(t, null, 390, false);
  const id = await page.evaluate(async () => {
    const base = MiniInvestment.prepareRecord({ id: "ordinary-refund-restore", name: "普通收藏整单退款", category: "其他", status: "已卖出",
      price: 500, paid: 500, date: "2026-02-01", soldPrice: 600, soldDate: "2026-03-01" });
    const order = collectionLedger.syncSale(base, null);
    const record = collectionLedger.setReceipt(order, collectionLedger.salesOf(order)[0].id, { amount: 600, date: "2026-03-01" });
    await persistBusiness({ ...businessSnapshot(), records: [record] }, "设置合成数据", { mode: "fixture" });
    navigate("record-detail", { id: record.id });
    return record.id;
  });
  const timeline = page => page.locator("#collectionTimeline");
  const dialog = page => page.locator("dialog.inv-modal");
  const submit = page => dialog(page).getByRole("button", { name: "确认保存" }).click();
  await timeline(page).getByRole("button", { name: "登记买家退款" }).click();
  await dialog(page).locator('[name="amount"]').fill("600");
  await dialog(page).locator('[name="date"]').fill("2026-04-01");
  await dialog(page).locator('[name="closeSale"]').check();
  await submit(page);
  await expect(dialog(page)).toHaveCount(0);
  assert.equal((await stored(page))[0].status, "已卖出");
  await timeline(page).getByRole("button", { name: "确认已收回藏品" }).click();
  await dialog(page).locator('[name="date"]').fill("2026-04-06");
  await submit(page);
  await expect(dialog(page)).toHaveCount(0);
  await expect(timeline(page)).toContainText("藏品已收回");
  const archive = await downloadBackup(page);
  const archived = JSON.parse(archive).records[0];
  assert.equal(archived.status, "已入库");
  assert.equal(archived.preorderSales, undefined);
  const copy = await pageFor(t, null, 390, false);
  await importArchiveFile(copy, archive);
  const totals = page => page.evaluate(() => {
    const { profit, buyerRefund, payment } = collectionLedger.totals(allLifeExpenses());
    return { profit, buyerRefund, payment };
  });
  assert.deepEqual(await totals(copy), { profit: 0, buyerRefund: 60000, payment: 50000 });
  const open = () => copy.evaluate(id => navigate("record-detail", { id }), id);
  await open();
  await timeline(copy).getByRole("button", { name: "更正买家退款" }).click();
  await dialog(copy).locator('[name="amount"]').fill("60");
  await submit(copy);
  await expect(dialog(copy).getByRole("alert")).toContainText("恢复出售状态");
  await dialog(copy).locator('[name="reopen"]').check();
  await submit(copy);
  await expect(dialog(copy)).toHaveCount(0);
  assert.equal((await stored(copy))[0].status, "已卖出");
  await timeline(copy).getByRole("button", { name: "撤回误记退款" }).click();
  await submit(copy);
  await expect(dialog(copy)).toHaveCount(0);
  await importArchiveFile(copy, archive);
  assert.deepEqual(await totals(copy), { profit: 10000, buyerRefund: 0, payment: 50000 });
  await open();
  await timeline(copy).getByRole("button", { name: "撤回误记到账" }).click();
  await submit(copy);
  await expect(dialog(copy)).toHaveCount(0);
  assert.deepEqual(await totals(copy), { profit: 0, buyerRefund: 0, payment: 50000 });
});

test("collection ledger fills the missing V5 receipt facts without replacing the V6 date", async t => {
  let base = auditInvestment.prepareRecord({ id: "v5-v6-sale", name: "同一笔旧售出", category: "其他", status: "预定中", price: 100, paid: 100,
    date: "2026-02-01", preorderChannel: "淘宝" }, null, baseDate);
  base = auditInvestment.beginPreorderSale(base, { id: "buyer", date: "2026-03-01", platform: "闲鱼", expectedAmount: 125 }, baseDate);
  const record = auditInvestment.finishPreorderSale(base, { saleId: "buyer", date: "2026-03-02", actualDate: "2026-03-05", amount: 125 }, baseDate);
  const old = structuredClone(record);
  delete old.preorderSales[0].actualDate;
  delete old.preorderSales[0].dateSource;
  const page = await pageFor(t, { [key]: JSON.stringify([record]) }, 390, false);
  await importArchiveFile(page, { version: 5, records: [old] });
  assert.equal((await stored(page))[0].preorderSales[0].actualDate, "2026-03-05");
});

test("collection ledger rechecks a linked manual expense after changing its amount", async t => {
  const page = await pageFor(t, null, 390, false);
  await page.evaluate(async () => {
    const record = MiniInvestment.prepareRecord({ id: "linked-cash", name: "已关联藏品", category: "其他", status: "已入库", price: 100, paid: 100, date: "2026-02-01" });
    const expense = { id: "manual-cash", name: "手工账", category: "收藏", amount: 100, date: "2026-02-01", collectionPaymentRef: collectionLedger.paymentRows(record)[0].id };
    await persistBusiness({ ...businessSnapshot(), records: [record], lifeRecords: [expense] }, "设置合成数据", { mode: "fixture" });
    navigate("life-add", { editingId: expense.id });
  });
  await page.locator('#lifeExpenseForm [name="amount"]').fill("120");
  await page.locator("#formSaveButton").click();
  await expect(page.locator("#toast")).toContainText("金额与关联付款不同");
  assert.equal(await page.evaluate(() => state.lifeRecords[0].amount), 100);
  await expect(page.locator("#editLinkedCollectionPayment")).toBeVisible();
  await page.locator('#lifeExpenseForm [name="collectionPaymentRef"]').selectOption("");
  await page.locator("#formSaveButton").click();
  await expect(page.locator("#pageTitle")).toHaveText("生活记账");
  assert.equal(await page.evaluate(() => collectionLedger.totals(allLifeExpenses()).payment), 22000);
});

test("collection ledger round-trips the supplied V3 sample in an isolated browser", { skip: !process.env.WANWU_LEDGER_TEST_BACKUP }, async t => {
  const buffer = await readFile(process.env.WANWU_LEDGER_TEST_BACKUP);
  const source = JSON.parse(buffer);
  assert.equal(source.version, 3);
  const year = baseDate.slice(0, 4);
  const cents = value => Math.round(Number(value || 0) * 100);
  const asMoney = value => `¥${(Math.abs(value) / 100).toLocaleString("zh-CN", { maximumFractionDigits: 2 })}`;
  const payments = source.records.map(record => ({
    date: record.purchaseDate || record.date,
    amount: record.paid ?? (record.status === "预定中" ? 0 : record.price ?? record.totalPrice),
  })).concat(source.lifeRecords.filter(record => record.category === "收藏"));
  const historical = source.records.filter(record => record.status === "已卖出" && record.soldPrice != null);
  const expected = {
    paid: payments.reduce((sum, payment) => sum + cents(payment.amount), 0),
    paidInYear: payments.filter(payment => payment.date?.startsWith(year)).reduce((sum, payment) => sum + cents(payment.amount), 0),
    history: historical.length,
    historicalProfit: historical.reduce((sum, sale) => sum + cents(sale.soldPrice) - cents(sale.paid ?? sale.price ?? sale.totalPrice), 0),
    life: source.lifeRecords.length,
  };
  const page = await pageFor(t, null, 390, false);
  await beginImport(page, buffer);
  await expect(page.locator("#importPage h2")).toHaveText("导入完成");
  await expect(page.locator("#importLegacyReceipts summary")).toHaveText(`已补录 ${expected.history} 笔历史售出`);
  const totals = page => page.evaluate(year => {
    const rows = allLifeExpenses();
    const history = rows.filter(row => row.defaultedReceipt);
    return { paid: collectionLedger.totals(rows).payment, paidInYear: collectionLedger.totals(rows, year).payment,
      history: history.length, historicalProfit: history.reduce((sum, row) => sum + row.profitCents, 0), life: state.lifeRecords.length };
  }, year);
  assert.deepEqual(await totals(page), expected);
  await page.locator('#tabbar [data-route="life"]').click();
  await page.locator('#lifeYearSelect').selectOption(year);
  await page.locator('[data-life-category="收藏"]').click();
  await expect(page.locator(".life-investment .big-money")).toHaveText(asMoney(expected.paidInYear - expected.historicalProfit));
  const sign = expected.historicalProfit < 0 ? "-" : expected.historicalProfit > 0 ? "+" : "";
  await expect(page.locator(".investment-split")).toContainText(sign + asMoney(expected.historicalProfit));
  await openCollectionLedger(page);
  await page.locator('[data-ledger-filter="history"]').click();
  await expect(page.locator("[data-ledger-review]")).toHaveCount(expected.history);
  const backup = await downloadBackup(page);
  assert.equal(JSON.parse(backup).backups.length, Math.min(10, new Set(source.backups.map(entry => entry.payload)).size));
  const copy = await pageFor(t, null, 390, false, { instant: "2027-01-02T04:00:00Z" });
  await beginImport(copy, backup);
  await expect(copy.locator("#importPage h2")).toHaveText("导入完成");
  await expect(copy.locator("#importLegacyReceipts")).toHaveCount(0);
  await importArchiveFile(copy, backup);
  await importArchiveFile(copy, buffer);
  assert.deepEqual(await totals(copy), expected);
  assert.equal(await copy.evaluate(() => collectionLedger.totals(allLifeExpenses(), "2027").profit), 0);
});

const auditPreorder = (id, price = 1000, paid = 100, date = "2026-12-01") => auditInvestment.prepareRecord({
  id, name: id, series: "测试样品", category: "其他", status: "预定中", price, paid, date, preorderChannel: "淘宝",
  createdAt: "2026-12-01T01:00:00Z", updatedAt: "2026-12-01T01:00:00Z",
}, null, baseDate);
const auditEdit = (next, previous, hour) => globalThis.MiniProgramData.trackCollectionEdit({
  ...next, updatedAt: `2026-12-03T0${hour}:00:00Z`,
}, previous);
const auditArchive = (...records) => ({ records, operationLogs: [] });

test("merchant cancellation conflicts offer a complete cancellation and refund choice", async t => {
  const base = auditPreorder("核对商家取消", 1000, 100, "2026-11-25");
  const local = auditEdit(auditInvestment.cancelPreorder(base, { date: baseDate, refundStatus: "pending" }, baseDate), base, 3);
  const source = auditEdit(auditInvestment.cancelPreorder(base, {
    date: "2026-11-28", refundDate: "2026-12-02", refundStatus: "received", id: "refund-source", amount: 30,
  }, baseDate), base, 2);
  const page = await pageFor(t, { [key]: JSON.stringify([local]) }, 390, false);
  await beginImport(page, auditArchive(source));
  await openConflictEditor(page, base.name);
  await expect(page.locator("#importConflictForm")).toContainText("退款记录 2026-12-02 · ¥30");
  await page.getByRole("combobox", { name: "商家取消与退款资料来源" }).selectOption("incoming");
  await saveImportConflict(page);
  const [record] = await stored(page);
  assert.deepEqual([record.preorderCancellation.date, auditInvestment.refundCents(record)], ["2026-11-28", 3000]);
});

test("refund corrections keep the payment ID, move the cash to its actual month and preserve journal history", async t => {
  const base = auditPreorder("更正错记退款", 1000, 100, "2026-11-20");
  const source = auditInvestment.cancelPreorder(base, {
    date: "2026-11-25", refundDate: "2026-11-30", refundStatus: "received", id: "edit-refund", amount: 80,
  }, baseDate);
  const page = await pageFor(t, { [key]: JSON.stringify([source]) }, 390, false);
  await page.locator('#tabbar [data-route="collection"]').click();
  await page.getByRole("button", { name: "编辑 更正错记退款", exact: true }).click();
  await page.getByRole("button", { name: /更正退款.*80/ }).click();
  const dialog = page.locator("dialog.inv-modal");
  await expect(dialog.locator('[name="amount"]')).toHaveValue("80");
  await dialog.locator('[name="amount"]').fill("8");
  await dialog.locator('[name="date"]').fill("2026-12-02");
  await dialog.getByRole("button", { name: "确认保存" }).click();
  await expect(dialog).toHaveCount(0);
  const backup = await downloadBackup(page);
  const archived = JSON.parse(backup.toString());
  const edited = archived.records[0].payments.find(payment => payment.id === "edit-refund");
  assert.deepEqual([edited.amount, edited.date], [8, "2026-12-02"]);
  assert.equal(auditInvestment.paidInPeriodCents(archived.records, "2026-11"), 10000);
  assert.equal(auditInvestment.paidInPeriodCents(archived.records, "2026-12"), -800);
  const log = archived.operationLogs.find(event => event.title === "更正商家退款");
  assert.deepEqual([log.amountCents, log.businessDate], [-7200, "2026-12-02"]);
  const copy = await pageFor(t, { [key]: JSON.stringify([source]) }, 390, false);
  await beginImport(copy, backup);
  await openConflictEditor(copy, base.name);
  await copy.locator("#importConflictForm tr").filter({ hasText: "商家退款" }).getByRole("button", { name: "用备份" }).click();
  await saveImportConflict(copy);
  assert.equal(auditInvestment.refundCents((await stored(copy))[0]), 800);
  assert.equal(await copy.evaluate(async id => (await operationStore.archive()).operationLogs.some(event => event.id === id), log.id), true);
});

test("dashboard task count includes pending buyers and refunds alongside merchant payments", async t => {
  const sale = auditInvestment.beginPreorderSale(auditPreorder("买家待确认"), {
    id: "buyer", platform: "闲鱼", date: "2026-12-02", expectedAmount: 1200,
  }, baseDate);
  const refund = auditInvestment.cancelPreorder(auditPreorder("等待下一笔退款"), {
    date: "2026-12-02", refundStatus: "received", amount: 30, id: "partial", awaitingMoreRefund: true,
  }, baseDate);
  const page = await pageFor(t, { [key]: JSON.stringify([sale, refund]) }, 390, false);
  await page.locator('#tabbar [data-route="dashboard"]').click();
  await expect(page.locator(".annual-meta")).toContainText("当前 3 项待办");
  await expect(page.locator(".inv-recent .inv-panel-head p")).toHaveText("1 待补款 · 0 待到货 · 1 待买家确认 · 1 待退款");
});

test("historic income remains available while an unsettled receipt is excluded from realized profit", async t => {
  const historical = auditInvestment.normalizeRecord({ ...auditPreorder("旧版先入账"),
    preorderSales: [{ id: "legacy-sale", status: "confirmed", platform: "闲鱼", date: "2026-12-01",
      confirmedDate: "2026-12-02", expectedAmount: 1200, actualAmount: 1200 }],
  });
  const page = await pageFor(t, { [key]: JSON.stringify([historical]) }, 390, false);
  await page.locator('#tabbar [data-route="collection"]').click();
  await page.locator('[data-status="已卖出"]').click();
  await expect(page.locator(".collection-investment-split")).toContainText("售出净回款¥1,200");
  await expect(page.locator(".sale-headline")).toHaveText("¥0");
  await expect(page.locator(".sold-investment-split")).not.toContainText("售出盈亏");
  await page.getByRole("button", { name: "编辑 旧版先入账", exact: true }).click();
  await expect(page.locator(".inv-detail")).toContainText("售出盈亏商家付款待核对");
  await expect(page.getByRole("button", { name: "登记补款", exact: true })).toBeVisible();
});

test("money cards keep six-digit amounts and cents on one line at phone widths", async t => {
  const limit = 999999.99;
  const base = { category: "其他", quantity: 1, date: baseDate, imageUrl: testImage };
  const preorder = auditInvestment.prepareRecord({ ...base, id: "wide-pending", name: "待入账高金额", status: "预定中",
    price: limit, paid: 0, dueDate: baseDate, preorderChannel: "淘宝" }, null, baseDate);
  const records = [
    { ...base, id: "wide-cost", name: "成本高金额", status: "已卖出", price: limit, paid: limit, soldPrice: limit },
    { ...base, id: "wide-profit", name: "盈利高金额", status: "已卖出", price: 0, paid: 0, soldPrice: limit },
    { ...base, id: "wide-stock", name: "库存高金额", status: "已入库", price: limit, paid: limit },
  ].map(record => auditInvestment.prepareRecord(record, null, baseDate));
  records.push(auditInvestment.beginPreorderSale(preorder, { id: "wide-buyer", date: baseDate, platform: "闲鱼", expectedAmount: limit }, baseDate));
  const page = await pageFor(t, { [key]: JSON.stringify(records), [savingsKey]: JSON.stringify({ currentBalance: limit }) }, 320, false);
  const tab = route => page.locator(`#tabbar [data-route="${route}"]`).click();
  const fits = async (selector, values) => {
    const amounts = page.locator(selector);
    await expect(amounts).toHaveText(values);
    const violations = await amounts.evaluateAll(nodes => nodes.flatMap(node => {
      const range = document.createRange();
      range.selectNodeContents(node);
      const lines = Array.from(range.getClientRects()).filter(rect => rect.width > 0);
      let container = node.parentElement;
      while (container && getComputedStyle(container).containerType === "normal") container = container.parentElement;
      const available = container.getBoundingClientRect().right - parseFloat(getComputedStyle(container).paddingRight);
      const onOneLine = Math.max(...lines.map(rect => rect.top)) < Math.min(...lines.map(rect => rect.bottom));
      return onOneLine && range.getBoundingClientRect().right <= available + 1 ? [] : [node.textContent];
    }));
    assert.deepEqual(violations, [], `${selector} at ${page.viewportSize().width}px`);
  };
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await tab("collection");
    await page.locator('[data-status="全部"]').click();
    await fits(".collection-investment-split .fitted-money", ["¥999,999.99", "+¥999,999.99"]);
    await page.locator('[data-status="已卖出"]').click();
    await fits(".sale-headline .fitted-money", ["+¥999,999.99"]);
    await fits(".sold-investment-split .fitted-money", ["¥999,999.99", "¥1,999,999.98", "¥999,999.99"]);
    await expect(page.locator(".sold-investment-split")).not.toContainText("售出盈亏");

    await tab("dashboard");
    await fits(".annual-amount .fitted-money", ["999,999.99"]);
    await expect(page.locator(".annual-thumb")).toBeVisible();
    await fits(".annual-finance-meta .fitted-money", ["¥1,999,999.98", "+¥999,999.99"]);
    await fits(".trend-totals .fitted-money", ["¥1,999,999.98", "¥999,999.99"]);

    await tab("life");
    await fits(".life-investment .big-money .fitted-money", ["¥1,999,999.98"]);
    await fits(".life-investment .investment-split .fitted-money", ["¥999,999.99", "+¥999,999.99"]);
    await expect(page.locator(".life-investment .investment-split strong.profit")).toHaveCSS("color", "rgb(98, 189, 130)");
    await openCollectionLedger(page);
    await fits(".ledger-statement .fitted-money", ["¥999,999.99", "¥1,999,999.98", "+¥999,999.99"]);

    await tab("savings");
    await fits(".savings-balance-amount .fitted-money", ["¥999,999.99"]);
  }
});

test("collection separates unsettled sales from receipts and gives high-value buyer notes enough room", async t => {
  const page = await pageFor(t, null, 320, false);
  await page.evaluate(async () => {
    const day = "2026-12-03";
    const prepare = (id, name, status, price, fields) => MiniInvestment.prepareRecord({ id, name, status, price, paid: price, category: "其他", date: "2026-12-01", ...fields }, null, day);
    const deal = collectionLedger.syncSale(prepare("deal", "未到账收藏", "已卖出", 100, { soldPrice: 200, soldDate: day }), null);
    const purchase = prepare("pending", "高额预定转售", "预定中", 100, { preorderChannel: "淘宝" });
    const pending = MiniInvestment.beginPreorderSale(purchase, { id: "buyer", date: day, platform: "闲鱼", expectedAmount: 999999.99 }, day);
    const partial = collectionLedger.setReceipt(pending, "buyer", { amount: 800, date: day });
    const finished = collectionLedger.syncSale(prepare("formatted", "带角分成交", "已卖出", 30, { soldPrice: 900, soldDate: day }), null);
    const dated = collectionLedger.setReceipt(finished, collectionLedger.salePaymentState(finished).sale.id, { amount: 900.90, date: day });
    await persistBusiness({ ...businessSnapshot(), records: [deal, partial, dated] }, "显示核对数据", { mode: "fixture" });
  });
  await page.locator('#tabbar [data-route="collection"]').click();
  await page.locator('[data-status="已卖出"]').click();
  await expect(page.locator(".investment-card")).toContainText("2 件已入账 · 1 笔待买家确认 · 1 笔待到账");
  await expect(page.locator(".sold-investment-split .fitted-money")).toHaveText(["¥130", "¥1,700.90", "¥999,399.99"]);
  await expect(page.getByRole("button", { name: "编辑 未到账收藏" })).toContainText("已卖出 · 待到账");
  await page.locator('#tabbar [data-route="investment"]').click();
  const note = page.locator('.inv-note[data-inv-detail="pending"]');
  const currency = note.locator(".inv-receipt-value .fitted-money");
  await expect(currency).toHaveText(["¥800", "¥999,199.99"]);
  await expect(note.getByRole("button", { name: "确认买家收货" })).toBeVisible();
  assert.equal(await currency.evaluateAll(nodes => nodes.every(node => node.getBoundingClientRect().right <= node.parentElement.getBoundingClientRect().right + 1)), true);
  await page.locator('#tabbar [data-route="life"]').click();
  await expect(page.locator(".life-investment .investment-split strong.profit")).toHaveText("+¥1,570.90");
});

test("follow-up audit: an earlier payment updates the order-level settlement difference without changing its history", async t => {
  const base = auditPreorder("整单结算差额");
  const settled = auditEdit(auditInvestment.recordPayment(base, {
    id: "settlement", amount: 850, date: baseDate,
  }, baseDate, { settle: true }), base, 2);
  const earlier = auditEdit(auditInvestment.recordPayment(base, { id: "earlier", amount: 40, date: "2026-12-02" }, baseDate), base, 3);
  const page = await pageFor(t, { [key]: JSON.stringify([settled]) }, 390, false);
  await beginImport(page, auditArchive(earlier));
  await expect(page.locator("#importPage h2")).toHaveText("导入完成");
  await page.locator('#tabbar [data-route="collection"]').click();
  await page.getByRole("button", { name: "编辑 整单结算差额", exact: true }).click();
  await expect(page.locator(".inv-facts dt").getByText("整单结算差额", { exact: true }).locator("..")).toHaveText("整单结算差额-¥10");
  await expect(page.locator(".inv-payment-block").filter({ hasText: "已结清" })).toContainText("登记时结算差额 -¥50");
  const [row] = await stored(page);
  assert.equal(row.paid, 990);
  assert.equal(auditInvestment.settlementEntry(row).expectedDueAmount, 900);
});

test("follow-up audit: confirmed buyer income leaves merchant arrival and cancellation available", async t => {
  const rows = ["补记商家到货", "补记商家取消"].map(id => {
    const base = auditPreorder(id);
    const pending = auditInvestment.beginPreorderSale(base, {
      id: `${id}-buyer`, platform: "闲鱼", date: "2026-12-01", expectedAmount: 1300,
    }, baseDate);
    const paid = auditInvestment.recordPayment(pending, { id: `${id}-settlement`, amount: 900, date: "2026-12-02" }, baseDate, { settle: true });
    return auditInvestment.finishPreorderSale(paid, {
      saleId: `${id}-buyer`, date: baseDate, amount: 1200,
    }, baseDate);
  });
  const page = await pageFor(t, { [key]: JSON.stringify(rows) }, 390, false);
  const tab = name => page.locator(`#tabbar [data-route="${name}"]`);
  await tab("investment").click();
  await expect(page.locator(".inv-note").filter({ hasText: "商家待到货" })).toHaveCount(2);
  await tab("collection").click();
  await page.getByRole("button", { name: "编辑 补记商家到货", exact: true }).click();
  await page.getByRole("button", { name: "确认商家到货", exact: true }).click();
  await page.locator("dialog.inv-modal").getByRole("button", { name: "确认保存" }).click();
  await expect(page.locator("dialog.inv-modal")).toHaveCount(0);
  await tab("collection").click();
  await page.getByRole("button", { name: "编辑 补记商家取消", exact: true }).click();
  await page.getByRole("button", { name: "取消预定", exact: true }).click();
  await page.locator("dialog.inv-modal").getByRole("button", { name: "确认取消预定" }).click();
  await expect(page.locator("dialog.inv-modal")).toHaveCount(0);
  const records = await stored(page);
  assert.deepEqual(records.map(row => [row.status, row.soldPrice, row.arrivalCompletedDate || "", row.preorderCancellation?.refundStatus || ""]),
    [["已卖出", 1200, baseDate, ""], ["已卖出", 1200, "", "pending"]]);
  await tab("investment").click();
  await expect(page.locator(".inv-note").filter({ hasText: "商家待到货" })).toHaveCount(0);
  await expect(page.locator(".inv-note").filter({ hasText: "待商家退款" })).toHaveCount(1);
});

test("follow-up audit: a migrated partial refund can receive later installments and round-trip its logs", async t => {
  const base = auditPreorder("分次退款", 1000, 100, "2026-11-25");
  const old = auditInvestment.cancelPreorder(base, {
    date: "2026-11-27", refundDate: "2026-11-30", refundStatus: "received", id: "old-refund", amount: 30,
  }, baseDate);
  assert.equal(old.preorderCancellation.awaitingMoreRefund, undefined);
  const page = await pageFor(t, { [key]: JSON.stringify([old]) }, 390, false);
  await page.locator('#tabbar [data-route="collection"]').click();
  await page.getByRole("button", { name: "编辑 分次退款", exact: true }).click();
  const dialog = page.locator("dialog.inv-modal");
  const addRefund = page.getByRole("button", { name: "继续登记退款", exact: true });
  await addRefund.click();
  const input = dialog.getByRole("spinbutton", { name: "实际退款金额" });
  await expect(input).toHaveAttribute("max", "70");
  await input.fill("71");
  assert.equal(await input.evaluate(element => element.validity.rangeOverflow), true);
  await input.fill("20");
  await dialog.getByRole("checkbox", { name: "仍在等待后续退款" }).check();
  await dialog.getByRole("button", { name: "确认保存" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator(".inv-detail")).toContainText("已部分退款，等待后续退款");
  await addRefund.click();
  await expect(input).toHaveAttribute("max", "50");
  await input.fill("50");
  await dialog.getByRole("button", { name: "确认保存" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(addRefund).toHaveCount(0);
  const backup = await downloadBackup(page);
  const archive = JSON.parse(backup.toString());
  const copy = await pageFor(t, null, 390, false);
  await importArchiveFile(copy, backup);
  await importArchiveFile(copy, backup);
  const rows = await stored(copy);
  assert.equal(auditInvestment.paidInPeriodCents(rows, "2026-11"), 7000);
  assert.equal(auditInvestment.paidInPeriodCents(rows, "2026-12"), -7000);
  assert.equal(auditInvestment.netPaidCents(rows[0]), 0);
  assert.equal(rows[0].preorderCancellation.awaitingMoreRefund, undefined);
  const refunds = archive.operationLogs.filter(event => event.title === "登记商家退款");
  assert.deepEqual(refunds.map(event => event.amountCents).sort(), [2000, 5000]);
});

test("audit: settlement and a payment after it wait for review and the selected ledger round-trips", async t => {
  const base = auditPreorder("结清冲突");
  const settled = auditEdit(auditInvestment.recordPayment(base, {
    id: "settlement", amount: 850, date: "2026-12-02",
  }, baseDate, { settle: true }), base, 1);
  const extra = auditEdit(auditInvestment.recordPayment(base, { id: "extra", amount: 40, date: baseDate }, baseDate), base, 2);
  const page = await pageFor(t, { [key]: JSON.stringify([settled]) }, 390, false);
  await beginImport(page, auditArchive(extra));
  await openConflictEditor(page, base.name);
  await expect(page.locator("#importPage")).toContainText("结清日期之后还有付款");
  assert.equal((await stored(page))[0].paid, 950);
  await page.locator("#importConflictForm tr").filter({ hasText: "¥40" }).getByRole("checkbox").uncheck();
  await saveImportConflict(page);
  const otherDevice = await pageFor(t, null, 390, false);
  await importArchiveFile(otherDevice, await downloadBackup(page));
  assert.equal((await stored(otherDevice))[0].paid, 950);
});

test("audit: a later note cannot silently pick between different historic paid totals", async t => {
  const base = auditPreorder("旧版实付汇总");
  for (const hasLedger of [false, true]) {
    const aggregate = paid => {
      const { paymentLedgerVersion, payments, legacyPaid, ...record } = base;
      return { ...record, paid, ...(hasLedger ? { paymentLedgerVersion: 1, payments: [], legacyPaid: paid } : {}) };
    };
    const local = { ...aggregate(100), note: "较新的备注", updatedAt: "2026-12-03T03:00:00Z" };
    const page = await pageFor(t, { [key]: JSON.stringify([local]) }, 390, false);
    await beginImport(page, auditArchive(aggregate(180)));
    await openConflictEditor(page, base.name);
    await expect(page.locator("#importPage")).toContainText("历史已付汇总不同");
    assert.equal((await stored(page))[0].paid, 100);
    await page.locator('[name="legacyPaid"]').fill("180");
    await saveImportConflict(page);
    assert.deepEqual((await stored(page)).map(row => [row.paid, row.note]), [[180, "较新的备注"]]);
  }
});

test("audit: conflicting buyer orders and terminal results require selecting a complete sale", async t => {
  const base = auditPreorder("买家订单冲突", 1000, 1000);
  const first = auditEdit(auditInvestment.beginPreorderSale(base, {
    id: "first-buyer", platform: "闲鱼", date: "2026-12-01", expectedAmount: 1300,
  }, baseDate), base, 1);
  const confirmed = auditEdit(auditInvestment.finishPreorderSale(first, {
    saleId: "first-buyer", date: "2026-12-02", amount: 1200,
  }, baseDate), first, 2);
  const cancelled = auditEdit(auditInvestment.finishPreorderSale(first, {
    saleId: "first-buyer", date: baseDate, cancel: true,
  }, baseDate), first, 3);
  const second = auditEdit(auditInvestment.beginPreorderSale(base, {
    id: "second-buyer", platform: "其他", date: baseDate, expectedAmount: 1100,
  }, baseDate), base, 3);
  const corrected = auditEdit(auditInvestment.correctPreorderSale(confirmed, {
    saleId: "first-buyer", date: baseDate, amount: 1250,
  }, baseDate), confirmed, 4);
  const derive = (before, after, hour) => globalThis.MiniOperation.derive({ records: [before] }, { records: [after] }, {
    occurredAt: `2026-12-03T0${hour}:00:00Z`,
  });
  const operationLogs = [...derive(first, confirmed, 2), ...derive(confirmed, corrected, 4)];
  for (const local of [cancelled, second]) {
    const page = await pageFor(t, { [key]: JSON.stringify([local]) }, 390, false);
    await beginImport(page, { records: [corrected], operationLogs });
    await openConflictEditor(page, base.name);
    const choice = page.getByRole("combobox", { name: "提前出售记录来源" });
    await expect(choice).toHaveValue("");
    await expect(page.locator("#importConflictForm")).toContainText("已入账 · ¥1,250");
    await choice.selectOption("incoming");
    await saveImportConflict(page);
    const [row] = await stored(page);
    assert.deepEqual([row.status, row.soldPrice, row.preorderSales[0].id, auditInvestment.pendingPreorderSale(row)],
      ["已卖出", 1250, "first-buyer", null]);
    const importedLogIds = await page.evaluate(async () => (await operationStore.archive()).operationLogs.map(event => event.id));
    assert.ok(operationLogs.every(event => importedLogIds.includes(event.id)));
  }
});

test("audit: arrival and cancellation stay exclusive and selecting a cancellation also selects its refund", async t => {
  const base = auditPreorder("商家履约冲突", 100);
  const arrived = auditEdit(auditInvestment.completeArrival(base, "2026-12-02", baseDate), base, 1);
  const cancelled = auditEdit(auditInvestment.cancelPreorder(base, {
    date: baseDate, refundStatus: "received", id: "refund", amount: 80,
  }, baseDate), base, 2);
  for (const [source, expected] of [["incoming", [null, "received", 20]], ["local", ["2026-12-02", null, 100]]]) {
    const page = await pageFor(t, { [key]: JSON.stringify([arrived]) }, 390, false);
    await beginImport(page, auditArchive(cancelled));
    await openConflictEditor(page, base.name);
    await expect(page.locator("#importConflictForm")).toContainText("退款记录 2026-12-03 · ¥80");
    await page.getByRole("combobox", { name: "商家到货与取消资料来源" }).selectOption(source);
    await saveImportConflict(page);
    const [row] = await stored(page);
    assert.deepEqual([row.arrivalCompletedDate ?? null, row.preorderCancellation?.refundStatus ?? null,
      auditInvestment.netPaidCents(row) / 100], expected);
  }
});

test("audit: editing a purchase date rejects an impossible cancellation chronology", async t => {
  const base = auditPreorder("取消日期校验", 100, 0);
  const row = auditInvestment.cancelPreorder(base, { date: "2026-12-02", refundStatus: "none" }, baseDate);
  const page = await pageFor(t, { [key]: JSON.stringify([row]) }, 390, false);
  await page.locator('#tabbar [data-route="collection"]').click();
  await page.getByRole("button", { name: "编辑 取消日期校验", exact: true }).click();
  await page.getByRole("button", { name: "编辑资料", exact: true }).click();
  await page.locator('#collectionForm [name="date"]').evaluate((input, value) => {
    input.value = value;
    input.dispatchEvent(new Event("change"));
  }, baseDate);
  await page.locator("#formSaveButton").click();
  await expect(page.locator("#toast")).toContainText("购买日期不能晚于");
  assert.equal((await stored(page))[0].purchaseDate, base.purchaseDate);
});

test("audit: correcting confirmed income updates the sale and logs a difference", async t => {
  const base = auditPreorder("更正买家入账", 20, 20);
  const pending = auditInvestment.beginPreorderSale(base, {
    id: "buyer", platform: "闲鱼", date: "2026-12-01", expectedAmount: 150,
  }, baseDate);
  const confirmed = auditInvestment.finishPreorderSale(pending, {
    saleId: "buyer", date: "2026-12-02", amount: 130,
  }, baseDate);
  const page = await pageFor(t, { [key]: JSON.stringify([confirmed]) }, 390, false);
  await page.locator('#tabbar [data-route="collection"]').click();
  await page.getByRole("button", { name: "编辑 更正买家入账", exact: true }).click();
  await page.getByRole("button", { name: "更正实际入账", exact: true }).click();
  const dialog = page.locator("dialog.inv-modal");
  await expect(dialog.locator('[name="amount"]')).toHaveValue("130");
  await dialog.locator('[name="amount"]').fill("150");
  await dialog.locator('[name="date"]').fill(baseDate);
  await dialog.getByRole("button", { name: "确认保存" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator(".inv-detail")).toContainText("+¥130");
  const archive = JSON.parse((await downloadBackup(page)).toString());
  assert.deepEqual(archive.records.map(row => [row.soldPrice, row.paid, row.preorderSales[0].confirmedDate]), [[150, 20, baseDate]]);
  assert.deepEqual(archive.operationLogs.filter(event => event.title === "更正实际入账").map(event => event.amountCents), [2000]);
});

test("audit: a reviewed refund keeps its positive operation log and plots as negative net spending", async t => {
  const base = auditPreorder("跨月退款回归", 1000, 100, "2026-11-25");
  const pending = auditEdit(auditInvestment.cancelPreorder(base, { date: "2026-12-02", refundStatus: "pending" }, baseDate), base, 1);
  const refunded = auditEdit(auditInvestment.recordPreorderRefund(pending, {
    refundDate: baseDate, id: "reviewed-refund", amount: 80,
  }, baseDate), pending, 2);
  const operationLogs = globalThis.MiniOperation.derive({ records: [pending] }, { records: [refunded] }, {
    occurredAt: "2026-12-03T02:00:00Z",
  });
  const local = { ...pending, name: "本机名称", fieldUpdatedAt: {
    ...pending.fieldUpdatedAt, name: refunded.fieldUpdatedAt.name, preorderCancellation: refunded.fieldUpdatedAt.preorderCancellation,
  } };
  const page = await pageFor(t, { [key]: JSON.stringify([local]) }, 390, false);
  await beginImport(page, { records: [refunded], operationLogs });
  await openConflictEditor(page, refunded.name);
  await page.getByRole("combobox", { name: "商家取消预定来源" }).selectOption("incoming");
  await saveImportConflict(page);
  const archive = JSON.parse((await downloadBackup(page)).toString());
  assert.deepEqual(archive.operationLogs.filter(event => event.id === operationLogs[0].id).map(event => event.amountCents), [8000]);
  await page.locator('#tabbar [data-route="dashboard"]').click();
  await expect(page.locator(".trend-total").first()).toHaveText("净支出-¥80");
  const december = page.locator('[data-trend-month="12"] .bar-fill.negative');
  await expect(december).toBeVisible();
  const october = page.locator('[data-trend-month="10"] .bar-fill');
  assert.ok((await december.boundingBox()).height > (await october.boundingBox()).height);
});

test("a detailed deposit replaces the same historical deposit and ambiguous overlap waits for review", async t => {
  const aggregate = (id, amount) => ({
    id, name: id === "proven-deposit" ? "同一笔定金" : "待核对定金", category: "其他", status: "预定中",
    date: baseDate, purchaseDate: baseDate, pricePending: true, paid: amount, updatedAt: `${baseDate}T03:09:00Z`,
  });
  const detailed = (id) => ({ ...aggregate(id, 100), updatedAt: `${baseDate}T03:01:00Z`, paymentLedgerVersion: 1, legacyPaid: 0,
    payments: [{ id: `initial-${id}`, type: "deposit", amount: 100, date: baseDate }] });
  const page = await pageFor(t, { [key]: JSON.stringify([aggregate("proven-deposit", 100), aggregate("ambiguous-deposit", 80)]) }, 390, false);
  await beginImport(page, { version: 5, records: [detailed("proven-deposit"), detailed("ambiguous-deposit")] });
  await expect(page.locator("#importPage h2")).toHaveText("无冲突记录已导入");
  const rows = await stored(page);
  assert.equal(rows.find(row => row.id === "proven-deposit").paid, 100);
  assert.equal(rows.find(row => row.id === "proven-deposit").legacyPaid, 0);
  assert.equal(rows.find(row => row.id === "ambiguous-deposit").paid, 80);
  await openImportConflict(page, "待核对定金");
  await expect(page.locator("#importPage")).toContainText("可能重叠");
  await expect(page.getByRole("button", { name: "直接合并" })).toBeDisabled();
});

test("reapplying the same file after restoring a backup replenishes the existing partial batch", async t => {
  const expense = { id: "rollback-expense", name: "回退时待处理", category: "食", date: baseDate, amount: 10 };
  const page = await pageFor(t, { [lifeKey]: JSON.stringify([expense]) }, 390, false);
  const archive = { version: 5, records: [
    { id: "rollback-safe", name: "可以补回的藏品", category: "其他", status: "已入库", price: 15, date: baseDate },
  ], lifeRecords: [{ ...expense, amount: 30 }] };
  await beginImport(page, archive);
  await expect(page.locator("#importPage h2")).toHaveText("无冲突记录已导入");
  const oldResult = page.url();
  await page.locator('#tabbar [data-route="profile"]').click();
  page.once("dialog", dialog => dialog.accept());
  await page.locator("#restorePrevious").click();
  await expect(page.locator("#toast")).toContainText("已恢复上版");
  assert.equal((await stored(page)).length, 0);
  await page.getByRole("button", { name: /上次导入结果.*待重新校验/ }).click();
  await expect(page.locator("#importPage h2")).toHaveText("导入结果待重新校验");
  await expect(page.locator("[data-import-review]")).toHaveCount(0);
  await page.goto(oldResult.replace("#/import-result", "#/import-conflicts"));
  await expect(page.locator("#importPage h2")).toHaveText("导入结果待重新校验");
  await expect(page.locator("#importConflictForm")).toHaveCount(0);
  await beginImport(page, archive);
  await expect(page.locator("#importPage h2")).toHaveText("无冲突记录已导入");
  await expect(page).toHaveURL(oldResult);
  assert.equal((await stored(page))[0].id, "rollback-safe");
  const entries = await page.evaluate(async () => (await operationStore.getState("import-results")).entries);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].pending, 1);
  await openImportConflict(page, "回退时待处理");
});

test("opening the same partial backup in another tab syncs saved records without reloading", async t => {
  const expense = { id: "tab-expense", name: "跨页待核对", category: "食", date: baseDate, amount: 15 };
  const page = await pageFor(t, { [lifeKey]: JSON.stringify([expense]) }, 390, false);
  const other = await page.context().newPage();
  try {
    await other.clock.setFixedTime(new Date(`${baseDate}T04:00:00Z`));
    await other.goto(`${origin}/mini%20program/index.html#/profile`);
    await other.evaluate(() => window.wanwuReady);
    const archive = { version: 5, records: [
      { id: "tab-safe", name: "另一个标签页导入的藏品", category: "其他", status: "已入库", price: 10, date: baseDate },
    ], lifeRecords: [{ ...expense, amount: 35 }] };
    await beginImport(page, archive);
    await expect(page.locator("#importPage h2")).toHaveText("无冲突记录已导入");
    assert.equal(await other.evaluate(() => state.records.length), 0);
    await beginImport(other, archive);
    await expect(other).toHaveURL(page.url());
    await expect(other.locator("#importPage h2")).toHaveText("无冲突记录已导入");
    await other.locator('#tabbar [data-route="collection"]').click();
    await expect(other.getByRole("button", { name: "编辑 另一个标签页导入的藏品" })).toBeVisible();
    assert.equal(await other.evaluate(() => operationStore.revision), await page.evaluate(() => operationStore.revision));
  } finally { await other.close(); }
});

test("moving a savings conflict to a different month previews the actual difference against that month", async t => {
  const savings = {
    months: { "2026-11": { ...confirmedMonth(2000, 200), note: "十一月备注" }, "2026-12": { ...confirmedMonth(8000, 500), note: "十二月备注" } },
    transactions: [{ id: "old-nov", type: "monthly_saving", month: "2026-11", amount: 200 }, { id: "old-dec", type: "monthly_saving", month: "2026-12", amount: 500 }],
  };
  const page = await pageFor(t, { [savingsKey]: JSON.stringify(savings) }, 390, false);
  await beginImport(page, { records: [], savings: { months: { "2026-11": confirmedMonth(1000, 300) } } });
  await openConflictEditor(page, "2026-11");
  await page.getByRole("textbox", { name: "月份", exact: true }).fill("2026-12");
  await expect(page.locator('[data-import-local-value="salary"]')).toHaveText("8000");
  await expect(page.locator('[data-import-local-value="note"]')).toHaveText("十二月备注");
  await page.locator('[data-import-field="salary"][data-source="local"]').click();
  await page.locator('[data-import-field="note"][data-source="local"]').click();
  await expect(page.locator(".import-preview")).toHaveText("本机入账 -¥200 · 更新 2026-12，原实际储蓄 ¥500");
  await saveImportConflict(page);
  const saved = await page.evaluate(() => operationStore.snapshot.savings);
  assert.equal(saved.currentBalance, 500);
  assert.equal(saved.months["2026-11"].actual, 200);
  assert.equal(saved.months["2026-12"].actual, 300);
  assert.equal(saved.months["2026-12"].salary, 8000);
  assert.equal(saved.months["2026-12"].note, "十二月备注");
});

test("a confirmed month with a missing or mismatched ledger waits for explicit review", async t => {
  const page = await pageFor(t, null, 390, false);
  await beginImport(page, { version: 5, records: [], savings: { months: {
    "2026-11": confirmedMonth(2300, 300), "2026-12": confirmedMonth(2300, 150),
  }, transactions: [{ id: "wrong-dec", type: "monthly_saving", month: "2026-12", amount: 100 }] } });
  await expect(page.locator("#importPage")).toContainText("缺少对应流水");
  await expect(page.locator("#importPage")).toContainText("月度金额与备份流水不一致");
  assert.deepEqual(await page.evaluate(() => state.savings.months), {});
  assert.equal(await page.evaluate(() => state.savings.currentBalance), 0);
  await openConflictEditor(page, "2026-11");
  await page.getByRole("button", { name: "保存并合并" }).click();
  await expect(page.locator("#importPage h2")).toHaveText("2026-12");
  assert.equal(await page.evaluate(() => state.savings.currentBalance), 300);
  await page.getByRole("button", { name: "丢弃这条导入" }).click();
  await expect(page.locator("#importPage h2")).toHaveText("导入完成");
  assert.deepEqual(await page.evaluate(() => state.savings.transactions.map(row => row.amount)), [300]);
});

test("import details preserve original category aliases and list covers and labels added during review", async t => {
  const page = await pageFor(t, { [key]: JSON.stringify([{ id: "category-baseline", name: "本机藏品", category: "Gundam", status: "已入库", price: 5, date: baseDate }]) }, 390, false);
  await beginImport(page, { version: 5, records: [
    { id: "alias-row", name: "别名藏品", category: "gundam", status: "已入库", price: 20, date: baseDate },
    { id: "new-cover-review", name: "修正后保存封面", category: "冲突产生的分类", status: "已入库", price: -10, date: baseDate, imageUrl: testImage },
  ], collectionCategories: ["Gundam", "gundam"] });
  const category = page.locator("#import-section-categories");
  await expect(category).toContainText("gundam");
  await expect(category).toContainText("归入 Gundam");
  await openConflictEditor(page, "修正后保存封面");
  await page.getByRole("textbox", { name: /总价/ }).fill("50");
  await saveImportConflict(page);
  await expect(category.getByRole("row", { name: /冲突产生的分类/ })).toContainText("新增");
  await expect(page.locator("#import-section-images").getByRole("row", { name: /修正后保存封面/ })).toContainText("收藏封面");
  const rows = await stored(page);
  assert.equal(rows.find(row => row.id === "alias-row").category, "Gundam");
  assert.equal(rows.find(row => row.id === "new-cover-review").imageUrl, testImage);
});

test("a legacy balance reserves an invalid month until review credits it exactly once", async t => {
  const page = await pageFor(t, null, 390, false);
  await beginImport(page, { version: 3, records: [], savings: { currentBalance: 1200,
    months: { "2026-11": confirmedMonth(-1, 200) } } });
  await expect(page.locator("#importPage")).toContainText("2026-11");
  await openConflictEditor(page, "2026-11");
  assert.equal(await page.evaluate(() => state.savings.currentBalance), 1000);
  await page.getByRole("textbox", { name: "工资", exact: true }).fill("2000");
  await expect(page.locator(".import-preview")).toContainText("+¥200");
  await saveImportConflict(page);
  const saved = await page.evaluate(() => state.savings);
  assert.equal(saved.currentBalance, 1200);
  assert.deepEqual(saved.transactions.map(row => row.amount), [1000, 200]);
});

test("a salary-only estimate does not prevent importing the opening balance or a recorded monthly amount", async t => {
  const page = await pageFor(t, null, 390, false);
  await page.locator('#tabbar [data-route="savings"]').click();
  await page.locator("#savingsSalary").fill("1500");
  await page.locator("#saveSavingsMonth").click();
  await expect(page.locator("#saveSavingsMonth")).toHaveText("编辑本月记录");
  assert.equal(await page.evaluate(() => state.savings.transactions.length), 0);
  await beginImport(page, { version: 5, records: [], operationLogs: [], savings: {
    months: { "2026-11": confirmedMonth(1500, 100), "2026-12": confirmedMonth(1500, 200) },
    transactions: [
      { id: "opening-import", title: "期初存款", type: "opening_balance", amount: 1000 },
      { id: "saved-nov", type: "monthly_saving", month: "2026-11", amount: 100 },
      { id: "saved-dec", type: "monthly_saving", month: "2026-12", amount: 200 },
    ],
  } });
  await expect(page.locator("#importPage h2")).toHaveText("导入完成");
  await expect(page.locator("#import-section-savings")).toContainText("期初存款");
  const saved = await page.evaluate(() => operationStore.snapshot.savings);
  assert.equal(saved.currentBalance, 1300);
  assert.equal(saved.months["2026-12"].actual, 200);
  assert.deepEqual(saved.transactions.map(row => row.amount), [1000, 100, 200]);
});

test("different amounts for the same savings operation hold both versions and the linked month", async t => {
  const page = await pageFor(t, null, 390, false);
  const flow = { id: "same-id", operationId: "same-op", type: "monthly_saving", month: "2026-11", title: "十一月入账" };
  await beginImport(page, { version: 5, records: [], operationLogs: [], savings: {
    months: { "2026-11": confirmedMonth(2000, 300) },
    transactions: [{ id: "independent-opening", type: "opening_balance", amount: 1000 }, { ...flow, amount: 100 }, { ...flow, amount: 300 }],
  } });
  await openImportConflict(page, "2026-11");
  await expect(page.getByText("备份中的冲突流水")).toBeVisible();
  await expect(page.locator("#importPage")).toContainText("十一月入账 · 2026-11 · ¥100");
  await expect(page.locator("#importPage")).toContainText("十一月入账 · 2026-11 · ¥300");
  assert.equal(await page.evaluate(() => state.savings.currentBalance), 1000);
  assert.equal(await page.evaluate(() => Object.hasOwn(state.savings.months, "2026-11")), false);
  await page.getByRole("button", { name: "编辑后合并" }).click();
  await expect(page.locator(".import-preview")).toHaveText("本机入账 +¥300");
  await saveImportConflict(page);
  assert.equal(await page.evaluate(() => state.savings.currentBalance), 1300);
});

test("one source savings operation can be applied to only one of its candidate months", async t => {
  const page = await pageFor(t, null, 390, false);
  const flow = { id: "linked-deposit", operationId: "linked-op", type: "monthly_saving" };
  const backup = { version: 5, records: [], operationLogs: [], savings: {
    months: { "2026-10": confirmedMonth(2000, 200), "2026-11": confirmedMonth(2000, 300) },
    transactions: [
      { id: "linked-opening", type: "opening_balance", amount: 1000 },
      { ...flow, month: "2026-10", amount: 200 },
      { ...flow, month: "2026-11", amount: 300 },
    ],
  } };
  await beginImport(page, backup);
  await openImportConflict(page, "2026-10");
  await expect(page.locator("[data-import-select] option")).toHaveCount(1);
  await page.locator("[data-import-variant]").selectOption("1");
  await page.getByRole("button", { name: "编辑后合并" }).click();
  await expect(page.locator("#importConflictForm [name=month]")).toHaveValue("2026-11");
  await saveImportConflict(page);
  const saved = await page.evaluate(() => operationStore.snapshot.savings);
  assert.equal(saved.currentBalance, 1300);
  assert.deepEqual(Object.keys(saved.months), ["2026-11"]);
  assert.ok(saved.transactions[1].importSourceKeys.includes("op:linked-op"));
  const legacyReceipt = await page.evaluate(flow => {
    const snapshot = structuredClone(operationStore.snapshot);
    delete snapshot.savings.transactions[1].importSourceKeys;
    const pending = { id: "savings:2026-10", section: "savings", key: "2026-10", status: "pending",
      reason: "同一编号的储蓄流水金额、月份或时间不同，请核对后入账",
      flowVariants: [{ ...flow, month: "2026-10", amount: 200 }, { ...flow, month: "2026-11", amount: 300 }] };
    const applied = { id: "savings:2026-11", section: "savings", key: "2026-11", status: "resolved", reason: pending.reason };
    try {
      MiniImportData.resolve({ snapshot, receipt: { conflicts: [pending, applied] } }, pending,
        { month: pending.key, actual: 200, confirmed: true }, false);
      return "";
    } catch (error) { return error.message; }
  }, flow);
  assert.match(legacyReceipt, /另一版本已处理/);

  await beginImport(page, { version: 5, records: [], operationLogs: [], savings: {
    months: { "2026-10": confirmedMonth(2000, 200) },
    transactions: [{ ...flow, month: "2026-10", amount: 200 }],
  } });
  await openConflictEditor(page, "2026-10");
  await page.getByRole("button", { name: "保存并合并" }).click();
  await expect(page.locator("#importConflictForm .import-error")).toContainText("同一笔来源流水已入账");
  assert.equal(await page.evaluate(() => operationStore.snapshot.savings.currentBalance), 1300);
});

test("two independent operations sharing a candidate month remain separately payable", async t => {
  const page = await pageFor(t, null, 390, false);
  const first = { id: "overlap-first", operationId: "overlap-op-first", type: "monthly_saving", amount: 100 };
  const second = { id: "overlap-second", operationId: "overlap-op-second", type: "monthly_saving", amount: 200 };
  await beginImport(page, { version: 5, records: [], operationLogs: [], savings: {
    months: { "2026-09": confirmedMonth(2000, 100), "2026-10": confirmedMonth(2000, 300), "2026-11": confirmedMonth(2000, 200) },
    transactions: [
      { id: "overlap-opening", type: "opening_balance", amount: 1000 },
      { ...first, month: "2026-09" }, { ...first, month: "2026-10" },
      { ...second, month: "2026-10" }, { ...second, month: "2026-11" },
    ],
  } });
  await openImportConflict(page, "2026-09");
  await expect(page.locator("[data-import-select] option")).toHaveCount(2);
  await page.locator("[data-import-variant]").selectOption("1");
  await page.getByRole("button", { name: "编辑后合并" }).click();
  await expect(page.locator(".import-preview")).toHaveText("本机入账 +¥100");
  await page.getByRole("button", { name: "保存并合并" }).click();
  await expect(page.locator("#importPage h2")).toHaveText("2026-11");
  await page.locator("[data-import-variant]").selectOption("1");
  await page.getByRole("button", { name: "编辑后合并" }).click();
  await expect(page.locator(".import-preview")).toHaveText("本机入账 +¥200");
  await saveImportConflict(page);
  const savings = await page.evaluate(() => operationStore.snapshot.savings);
  assert.equal(savings.currentBalance, 1300);
  assert.equal(savings.months["2026-10"].actual, 300);
  assert.deepEqual(savings.transactions.slice(1).map(flow => [flow.operationId, flow.month, flow.amount]),
    [["overlap-op-first", "2026-10", 100], ["overlap-op-second", "2026-10", 200]]);
  assert.ok(savings.transactions.slice(1).every(flow => flow.importSourceKeys.length === 2));
});

test("anonymous savings transactions deduplicate across whitespace and object property order", async t => {
  const page = await pageFor(t, { [savingsKey]: JSON.stringify({ currentBalance: 1000 }) }, 390, false);
  const flow = { title: "无编号待核对", type: "manual_increase", amount: 250, createdAt: `${baseDate}T03:00:00Z` };
  const leading = { records: [], operationLogs: [], version: 5, savings: { months: {}, transactions: [flow] } };
  await beginImport(page, Buffer.from(JSON.stringify(leading)));
  await openConflictEditor(page, flow.title);
  await saveImportConflict(page);
  const reordered = { version: 5, savings: { transactions: [{ amount: flow.amount, createdAt: flow.createdAt, type: flow.type, title: flow.title }], months: {} },
    operationLogs: [], records: [] };
  await beginImport(page, Buffer.from(JSON.stringify(reordered, null, 2)));
  await expect(page.locator("#importPage h2")).toHaveText("导入完成");
  await expect(page.locator("#import-section-savings")).toContainText("本机已有这笔流水");
  assert.equal(await page.evaluate(() => operationStore.snapshot.savings.currentBalance), 1250);
});

test("same backup keeps stable identities for unnumbered collections and expenses", async t => {
  const page = await pageFor(t, null, 390, false);
  const record = { name: "无编号藏品", category: "其他", status: "已入库", quantity: 1, price: 45, paid: 45, date: baseDate };
  const expense = { name: "无编号支出", category: "食", amount: 36, date: baseDate };
  const archive = { version: 5, records: [record, record], lifeRecords: [expense, expense], operationLogs: [] };
  await beginImport(page, archive);
  await expect(page.locator("#importPage h2")).toHaveText("导入完成");
  const savedIds = await page.evaluate(() => [operationStore.snapshot.records.map(row => row.id), operationStore.snapshot.lifeRecords.map(row => row.id)]);
  assert.ok(savedIds.every(ids => new Set(ids).size === 2));
  await beginImport(page, Buffer.from(JSON.stringify(archive, null, 2)));
  await expect(page.locator("#importPage h2")).toHaveText("导入完成");
  const repeated = await page.evaluate(() => ({
    ids: [operationStore.snapshot.records.map(row => row.id), operationStore.snapshot.lifeRecords.map(row => row.id)],
    paid: operationStore.snapshot.records.reduce((sum, row) => sum + MiniInvestment.paidCents(row) / 100, 0),
    spent: operationStore.snapshot.lifeRecords.reduce((sum, row) => sum + row.amount, 0),
  }));
  assert.deepEqual(repeated, { ids: savedIds, paid: 90, spent: 72 });
});

test("legacy imports keep separate collections with different explicit IDs", async t => {
  const page = await pageFor(t, null, 390, false);
  const record = { name: "两次购买同款", category: "其他", status: "已入库", quantity: 1, price: 50, paid: 50, date: baseDate };
  const archive = { version: 4, operationLogs: [], records: [{ ...record, id: "legacy-first" }, { ...record, id: "legacy-second" }] };
  for (const backup of [archive, { ...archive, records: [...archive.records].reverse() }]) {
    await beginImport(page, backup);
    await expect(page.locator("#importPage h2")).toHaveText("导入完成");
  }
  const saved = await stored(page);
  assert.deepEqual(saved.map(row => row.id).sort(), ["legacy-first", "legacy-second"]);
  assert.equal(saved.reduce((sum, row) => sum + row.paid, 0), 100);
});

test("older backups ask before restoring explicitly deleted collections", async t => {
  const record = { id: "deleted-toy", name: "主动删除的藏品", category: "其他", status: "已入库", date: baseDate, price: 0, paid: 0 };
  const page = await pageFor(t, { [key]: JSON.stringify([record]) }, 390, false);
  const archive = await downloadBackup(page);
  await page.locator('#tabbar [data-route="collection"]').click();
  await page.getByRole("button", { name: "编辑 主动删除的藏品", exact: true }).click();
  await page.getByRole("button", { name: "编辑资料" }).click();
  page.once("dialog", dialog => dialog.accept());
  await page.locator("#deleteRecord").click();
  await expect.poll(async () => (await stored(page)).length).toBe(0);
  await page.reload();
  await page.evaluate(() => window.wanwuReady);
  await beginImport(page, archive);
  await openImportConflict(page, record.name);
  assert.equal((await stored(page)).length, 0);
  await page.getByRole("button", { name: "保留删除状态" }).click();
  await expect(page.locator("#importPage h2")).toHaveText("导入完成");
  assert.equal((await stored(page)).length, 0);
  await beginImport(page, archive);
  await openImportConflict(page, record.name);
  await page.getByRole("button", { name: "恢复此记录" }).click();
  await expect(page.locator("#importPage h2")).toHaveText("导入完成");
  assert.equal((await stored(page))[0].id, record.id);
  await importArchiveFile(page, archive);
  assert.equal((await stored(page)).length, 1);
});

test("expense amount and note edits merge independently across devices and from older journals", async t => {
  const expense = { id: "split-expense", name: "跨设备支出", category: "食", amount: 100, date: baseDate, note: "",
    updatedAt: `${baseDate}T03:00:00Z` };
  const seed = { [lifeKey]: JSON.stringify([expense]) };
  const a = await pageFor(t, seed, 390, false);
  const b = await pageFor(t, seed, 390, false, { instant: `${baseDate}T04:10:00Z` });
  for (const [page, field, value] of [[a, "amount", "150"], [b, "note", "设备 B 改过备注"]]) {
    await page.locator('#tabbar [data-route="life"]').click();
    await page.getByRole("button", { name: "查看 跨设备支出" }).click();
    await page.locator(`#lifeExpenseForm [name="${field}"]`).fill(value);
    await page.locator("#formSaveButton").click();
    await expect(page.locator("#toast")).toContainText("支出已更新");
  }
  const backupA = await downloadBackup(a), backupB = await downloadBackup(b);
  const legacy = buffer => {
    const archive = JSON.parse(buffer);
    delete archive.lifeRecords[0].fieldUpdatedAt;
    return archive;
  };
  await importArchiveFile(b, backupA);
  const older = await pageFor(t, null, 390, false);
  await importArchiveFile(older, Buffer.from(JSON.stringify(legacy(backupB))));
  await importArchiveFile(older, Buffer.from(JSON.stringify(legacy(backupA))));
  for (const page of [b, older]) {
    await page.reload();
    await page.evaluate(() => window.wanwuReady);
    const records = await page.evaluate(() => operationStore.snapshot.lifeRecords);
    assert.equal(records.length, 1);
    assert.equal(records[0].amount, 150);
    assert.equal(records[0].note, "设备 B 改过备注");
  }
});

test("independent expense amount edits from the same original require an explicit choice", async t => {
  const expense = { id: "parallel-expense", name: "两端改过金额", category: "食", amount: 100, date: baseDate,
    updatedAt: `${baseDate}T03:00:00Z` };
  const seed = { [lifeKey]: JSON.stringify([expense]) };
  const a = await pageFor(t, seed, 390, false);
  const b = await pageFor(t, seed, 390, false, { instant: `${baseDate}T04:10:00Z` });
  for (const [page, amount] of [[a, 150], [b, 120]]) {
    assert.equal(await page.evaluate(async amount => {
      state.lifeRecords[0].amount = amount;
      return saveLifeRecords();
    }, amount), true);
  }
  const archive = await downloadBackup(a);
  await beginImport(b, archive);
  await openConflictEditor(b, expense.name);
  assert.equal(await b.evaluate(() => operationStore.snapshot.lifeRecords[0].amount), 120);
  const row = b.getByRole("row", { name: /^支出金额/ });
  await expect(row).toContainText("120");
  await expect(row).toContainText("150");
  await row.getByRole("button", { name: "用备份" }).click();
  await saveImportConflict(b);
  assert.equal(await b.evaluate(() => operationStore.snapshot.lifeRecords[0].amount), 150);
  await importArchiveFile(b, archive);
});

test("collection note conflicts with equal or missing edit times show both values before saving", async t => {
  for (const updatedAt of [`${baseDate}T03:00:00Z`, undefined]) {
    const record = { id: "same-time-toy", name: "同时间修改的藏品", category: "其他", status: "已入库", date: baseDate, price: 50, paid: 50,
      updatedAt, note: "本机的备注" };
    const page = await pageFor(t, { [key]: JSON.stringify([record]) }, 390, false);
    const archive = { version: 5, records: [{ ...record, note: "备份的备注" }], operationLogs: [] };
    await beginImport(page, archive);
    await openConflictEditor(page, record.name);
    assert.equal((await stored(page))[0].note, "本机的备注");
    const note = page.getByRole("row", { name: /^备注/ });
    await expect(note).toContainText("本机的备注");
    await expect(note).toContainText("备份的备注");
    await note.getByRole("button", { name: "用备份" }).click();
    await saveImportConflict(page);
    assert.equal((await stored(page))[0].note, "备份的备注");
    await importArchiveFile(page, Buffer.from(JSON.stringify(archive)));
    assert.equal((await stored(page))[0].note, "备份的备注");
  }
});

test("same-ID savings correction keeps the original and credits only the reviewed difference", async t => {
  const page = await pageFor(t, null, 390, false);
  const transfer = { id: "bank-entry", operationId: "bank-operation", title: "储蓄流水金额核对", type: "manual_increase" };
  const original = { version: 5, records: [], operationLogs: [], savings: { months: {}, transactions: [
    { id: "correction-opening", type: "opening_balance", amount: 1000 }, { ...transfer, amount: 150 },
  ] } };
  const corrected = { version: 5, records: [], operationLogs: [], savings: { months: {}, transactions: [{ ...transfer, amount: 200 }] } };
  await beginImport(page, original);
  await expect(page.locator("#importPage h2")).toHaveText("导入完成");
  await beginImport(page, corrected);
  await expect(page.locator("#importPage")).toContainText("本机金额为 ¥150，备份金额为 ¥200");
  await openConflictEditor(page, transfer.title);
  await expect(page.locator(".import-preview")).toHaveText("本机差额 +¥50");
  await saveImportConflict(page);
  await page.reload();
  await expect(page.locator("#importPage h2")).toHaveText("导入完成");
  for (const archive of [corrected, original]) {
    await beginImport(page, archive);
    await expect(page.locator("#importPage h2")).toHaveText("导入完成");
  }
  const ledger = await page.evaluate(() => operationStore.snapshot.savings);
  assert.equal(ledger.currentBalance, 1200);
  assert.equal(ledger.transactions[1].id, transfer.id);
  assert.equal(ledger.transactions[1].amount, 150);
  assert.equal(ledger.transactions[2].correctionFor, transfer.id);
  assert.equal(ledger.transactions[2].amount, 50);
  assert.equal(ledger.transactions.length, 3);
});

test("correcting a monthly flow also updates its confirmed monthly total by the difference", async t => {
  const page = await pageFor(t, null, 390, false);
  const month = "2026-12";
  const flow = { id: "monthly-correction-root", title: "月度流水金额核对", type: "monthly_saving", month };
  const archive = amount => ({ version: 5, records: [], operationLogs: [], savings: {
    months: { [month]: confirmedMonth(2000, amount) }, transactions: [{ ...flow, amount }],
  } });
  await beginImport(page, archive(150));
  await expect(page.locator("#importPage h2")).toHaveText("导入完成");
  await beginImport(page, archive(200));
  await openConflictEditor(page, flow.title);
  await expect(page.locator(".import-preview")).toHaveText("本机差额 +¥50");
  await saveImportConflict(page);
  const savings = await page.evaluate(() => operationStore.snapshot.savings);
  assert.equal(savings.currentBalance, 200);
  assert.equal(savings.months[month].actual, 200);
  assert.deepEqual(savings.transactions.map(item => [item.amount, item.correctionFor]), [[150, undefined], [50, flow.id]]);

  const backup = await downloadBackup(page);
  const other = await pageFor(t, null, 390, false);
  await importArchiveFile(other, Buffer.from(JSON.stringify(archive(150))));
  await beginImport(other, backup);
  await openConflictEditor(other, "修正月度流水金额核对");
  await expect(other.locator(".import-preview")).toHaveText("本机入账 +¥50");
  await saveImportConflict(other);
  await importArchiveFile(other, backup);
  const imported = await other.evaluate(() => operationStore.snapshot.savings);
  assert.equal(imported.currentBalance, 200);
  assert.deepEqual(imported.transactions.map(item => [item.id, item.amount, item.correctionFor]),
    savings.transactions.map(item => [item.id, item.amount, item.correctionFor]));
});

test("parallel corrections of the same savings flow reconcile to one final amount", async t => {
  const entry = { id: "parallel-root", type: "manual_increase", title: "同一笔并行更正", amount: 150 };
  const original = { version: 5, records: [], operationLogs: [], savings: { months: {}, transactions: [
    { id: "parallel-opening", type: "opening_balance", amount: 1000 }, entry,
  ] } };
  const a = await pageFor(t, null, 390, false);
  const b = await pageFor(t, null, 390, false);
  for (const [device, amount] of [[a, 200], [b, 180]]) {
    await importArchiveFile(device, Buffer.from(JSON.stringify(original)));
    await beginImport(device, { ...original, savings: { months: {}, transactions: [{ ...entry, amount }] } });
    await openConflictEditor(device, entry.title);
    await saveImportConflict(device);
  }
  const backupA = await downloadBackup(a);
  await beginImport(b, backupA);
  await openConflictEditor(b, "修正同一笔并行更正");
  await expect(b.locator("#importPage")).toContainText("本机为 ¥180，备份为 ¥200");
  await expect(b.locator(".import-preview")).toHaveText("本机差额 +¥20");
  assert.equal(await b.evaluate(() => state.savings.currentBalance), 1180);
  await saveImportConflict(b);
  await importArchiveFile(b, backupA);
  assert.deepEqual(await b.evaluate(() => [
    state.savings.currentBalance, ...state.savings.transactions.filter(item => item.correctionFor === "parallel-root").map(item => item.amount),
  ]), [1200, 30, 20]);
  await importArchiveFile(a, await downloadBackup(b));
  assert.equal(await a.evaluate(() => state.savings.currentBalance), 1200);
});

test("a correction is held if its original flow failed validation in the same backup", async t => {
  const page = await pageFor(t, null, 390, false);
  await beginImport(page, { version: 5, records: [], operationLogs: [], savings: {
    months: {}, transactions: [
      { id: "wrong-root", title: "类型错误的原流水", type: "manual_increse", amount: 150 },
      { id: "linked-difference", correctionFor: "wrong-root", title: "缺原流水的差额", type: "manual_increase", amount: 50 },
    ],
  } });
  await expect(page.locator("#importPage h2")).toHaveText("有待处理的冲突");
  assert.equal(await page.evaluate(() => operationStore.snapshot.savings.currentBalance), 0);
  await openConflictEditor(page, "缺原流水的差额");
  await page.getByRole("button", { name: "保存并合并" }).click();
  await expect(page.locator("#importConflictForm .import-error")).toContainText("缺少对应的原流水");
  assert.equal(await page.evaluate(() => operationStore.snapshot.savings.currentBalance), 0);
});

test("manual savings with the wrong arithmetic sign waits for a corrected amount", async t => {
  const page = await pageFor(t, null, 390, false);
  await beginImport(page, { version: 5, records: [], operationLogs: [], savings: {
    months: {}, transactions: [
      { id: "sign-opening", type: "opening_balance", amount: 1000 },
      { id: "wrong-debit", title: "归类为手动减少", type: "manual_decrease", amount: 150 },
    ],
  } });
  await openConflictEditor(page, "归类为手动减少");
  assert.equal(await page.evaluate(() => operationStore.snapshot.savings.currentBalance), 1000);
  await page.getByRole("button", { name: "保存并合并" }).click();
  await expect(page.locator("#importConflictForm .import-error")).toContainText("必须为负数");
  await page.locator("#importConflictForm [name=amount]").fill("-150");
  await saveImportConflict(page);
  const savings = await page.evaluate(() => operationStore.snapshot.savings);
  assert.equal(savings.currentBalance, 850);
  assert.equal(savings.transactions[1].type, "manual_decrease");
});

test("monthly flows need a valid month before either can affect the balance", async t => {
  const page = await pageFor(t, null, 390, false);
  await beginImport(page, { version: 5, records: [], operationLogs: [], savings: {
    months: {}, transactions: [
      { id: "wrong-month", title: "月份无效", type: "monthly_saving", month: "2026-13", amount: 200 },
      { id: "missing-month", title: "月份缺失", type: "monthly_adjustment", amount: 250 },
    ],
  } });
  await openConflictEditor(page, "月份无效");
  await expect(page.locator("[data-import-select] option")).toHaveCount(2);
  assert.equal(await page.evaluate(() => operationStore.snapshot.savings.currentBalance), 0);
  await page.getByRole("button", { name: "保存并合并" }).click();
  await expect(page.locator("#importConflictForm .import-error")).toContainText("缺少有效月份");
  await page.locator("#importConflictForm [name=month]").fill("2026-12");
  await page.locator("#importConflictForm [name=salary]").fill("2000");
  await page.getByRole("button", { name: "保存并合并" }).click();
  await expect(page.locator("#importPage h2")).toHaveText("月份缺失");
  const savings = await page.evaluate(() => operationStore.snapshot.savings);
  assert.equal(savings.currentBalance, 200);
  assert.equal(savings.months["2026-12"].actual, 200);
  assert.equal(savings.transactions.length, 1);
});

test("a nonzero backup balance with an empty ledger is held for review", async t => {
  const page = await pageFor(t, null, 390, false);
  await beginImport(page, { version: 5, records: [], operationLogs: [], savings: {
    currentBalance: 850, months: {}, transactions: [],
  } });
  await expect(page.locator("#importPage h2")).toHaveText("有待处理的冲突");
  await expect(page.locator("#importPage")).toContainText("汇总余额 ¥850 与可识别流水合计 ¥0 不一致");
  assert.equal(await page.evaluate(() => operationStore.snapshot.savings.currentBalance), 0);
});

test("a posted but unconfirmed backup month waits for one explicit credit", async t => {
  const page = await pageFor(t, null, 390, false);
  const backup = { version: 5, records: [], operationLogs: [], savings: {
    currentBalance: 300,
    months: { "2026-12": { salary: 2000, actual: 200, confirmed: false } },
    transactions: [
      { id: "separate-opening", type: "opening_balance", amount: 100 },
      { id: "unconfirmed-credit", type: "monthly_saving", month: "2026-12", amount: 200 },
    ],
  } };
  await beginImport(page, backup);
  await expect(page.locator("#importPage h2")).toHaveText("无冲突记录已导入");
  await expect(page.locator("#importPage")).toContainText("月份尚未确认或缺少月度记录，但已有对应流水");
  assert.equal(await page.evaluate(() => operationStore.snapshot.savings.currentBalance), 100);
  await openConflictEditor(page, "2026-12");
  await page.getByRole("button", { name: "保存并合并" }).click();
  await expect(page.locator("#importConflictForm .import-error")).toContainText("将月份设为已确认");
  await page.locator("#importConflictForm select[name=confirmed]").selectOption("已确认");
  await expect(page.locator(".import-preview")).toHaveText("本机入账 +¥200");
  await saveImportConflict(page);
  await beginImport(page, backup);
  await expect(page.locator("#importPage h2")).toHaveText("导入完成");
  const savings = await page.evaluate(() => operationStore.snapshot.savings);
  assert.equal(savings.currentBalance, 300);
  assert.equal(savings.months["2026-12"].confirmed, true);
  assert.deepEqual(savings.transactions.map(flow => flow.amount), [100, 200]);
});

test("confirming an old already-posted month uses only the delta and logs no extra credit", async t => {
  const page = await pageFor(t, { [savingsKey]: JSON.stringify({
    months: { "2026-12": { salary: 2000, actual: null, confirmed: false } },
    transactions: [{ id: "old-already-posted", type: "monthly_saving", month: "2026-12", amount: 200 }],
  }) }, 390, false);
  await page.locator('#tabbar [data-route="savings"]').click();
  await expect(page.locator("#savingsActual")).toHaveValue("200");
  await expect(page.locator("#savingsChangeHint")).toContainText("当前存款不会变化");
  await page.locator("#saveSavingsMonth").click();
  await expect(page.locator("#saveSavingsMonth")).toHaveText("编辑本月记录");
  const archive = await page.evaluate(() => operationStore.archive());
  assert.equal(archive.snapshot.savings.currentBalance, 200);
  assert.equal(archive.snapshot.savings.transactions.length, 1);
  assert.equal(archive.operationLogs.find(log => log.title === "确认月度储蓄").amountCents, null);

  await page.locator("#saveSavingsMonth").click();
  await page.locator("#confirmSavingsEdit").click();
  await page.locator("#savingsActual").fill("250");
  await expect(page.locator("#savingsChangeHint")).toContainText("¥50");
  await page.locator("#saveSavingsMonth").click();
  await expect(page.locator("#saveSavingsMonth")).toHaveText("编辑本月记录");
  assert.deepEqual(await page.evaluate(() => operationStore.snapshot.savings.transactions.map(flow => flow.amount)), [200, 50]);
});

test("an explicit unknown savings flow type is held without credit while clean flows still import", async t => {
  const page = await pageFor(t, null, 390, false);
  const unknown = { id: "unknown-flow", title: "待核对储蓄流水", type: "monthyl_saving", amount: 150 };
  const opening = { id: "known-opening", type: "opening_balance", amount: 200 };
  await beginImport(page, { version: 5, records: [], operationLogs: [], savings: {
    currentBalance: 350, months: {}, transactions: [opening, unknown],
  } });
  await expect(page.locator("#importPage h2")).toHaveText("无冲突记录已导入");
  await openImportConflict(page, unknown.title);
  await expect(page.locator("#importPage")).toContainText("monthyl_saving");
  await expect(page.getByRole("button", { name: "编辑后合并" })).toHaveCount(0);
  assert.equal(await page.evaluate(() => operationStore.snapshot.savings.currentBalance), 200);
  const pending = await page.evaluate(async () => {
    const id = new URLSearchParams(location.hash.split("?")[1]).get("id");
    return (await operationStore.readImportSession(id)).receipt.conflicts[0].incoming;
  });
  assert.deepEqual(pending, unknown);
});

test("an independent backup savings flow can be reviewed without replacing the local ledger", async t => {
  const page = await pageFor(t, { [savingsKey]: JSON.stringify({ currentBalance: 1000 }) }, 390, false);
  const backup = { version: 5, records: [], operationLogs: [], savings: {
    months: {}, transactions: [{ id: "independent-remote", title: "备份单独入账", type: "manual_increase", amount: 250 }],
  } };
  await beginImport(page, backup);
  await expect(page.locator("#importPage h2")).toHaveText("有待处理的冲突");
  assert.equal(await page.evaluate(() => operationStore.snapshot.savings.currentBalance), 1000);
  await openConflictEditor(page, "备份单独入账");
  await saveImportConflict(page);
  assert.equal(await page.evaluate(() => operationStore.snapshot.savings.currentBalance), 1250);
  await beginImport(page, backup);
  await expect(page.locator("#importPage h2")).toHaveText("导入完成");
  await expect(page.locator("#import-section-savings")).toContainText("本机已有这笔流水");
  assert.equal(await page.evaluate(() => operationStore.snapshot.savings.currentBalance), 1250);
});

test("conflict review saves the cover from the selected backup variant", async t => {
  const record = {
    id: "cover-variant", name: "封面版本核对", category: "其他", status: "已入库",
    date: baseDate, purchaseDate: baseDate, price: 20, paid: 20, imageUrl: "", note: "本机",
  };
  const page = await pageFor(t, { [key]: JSON.stringify([record]) }, 390, false);
  await beginImport(page, { version: 5, operationLogs: [], records: [
    { ...record, note: "第一版" }, { ...record, note: "第二版", imageUrl: testImage },
  ] });
  await openImportConflict(page, record.name);
  await page.locator("[data-import-variant]").selectOption("1");
  await expect(page.locator(".import-cover-preview").first()).toHaveAttribute("src", testImage);
  await page.getByRole("button", { name: "编辑后合并" }).click();
  await page.getByLabel("封面来源").selectOption("incoming");
  await saveImportConflict(page);
  assert.equal((await stored(page)).find(row => row.id === record.id).imageUrl, testImage);
});

test("an unreadable category is held while independent records are saved", async t => {
  const page = await pageFor(t, null, 390, false);
  await beginImport(page, { version: 5, records: [
    { id: "independent-record", name: "可正常导入的藏品", category: "其他", status: "已入库", price: 15, date: baseDate },
  ], lifeRecords: { malformed: [] } });
  await expect(page.locator("#importPage h2")).toHaveText("无冲突记录已导入");
  await expect(page.locator("#import-section-collection")).toContainText("可正常导入的藏品");
  await openImportConflict(page, "生活记账");
  await expect(page.locator("#importPage")).toContainText("该分类的备份列表无法读取");
  await page.getByRole("button", { name: "丢弃这条导入" }).click();
  await expect(page.locator("#importPage h2")).toHaveText("导入完成");
  assert.equal(await page.evaluate(() => state.records[0].id), "independent-record");
  await beginImport(page, { collectionCategories: { malformed: [] }, lifeRecords: [
    { id: "independent-expense", name: "正常支出", category: "食", date: baseDate, amount: 22 },
  ] });
  await expect(page.locator("#importPage h2")).toHaveText("无冲突记录已导入");
  await expect(page.locator("#import-section-life")).toContainText("正常支出");
  await openImportConflict(page, "分类标签");
});

test("duplicate records retain each version and conflict edits survive returning and refreshing", async t => {
  const page = await pageFor(t, null, 390, false);
  const row = { id: "duplicate-received", name: "第一版支出", category: "食", date: baseDate, amount: 20 };
  await beginImport(page, { lifeRecords: [row, { ...row, name: "第二版支出", amount: 40 }] });
  await openImportConflict(page, row.name);
  const source = page.getByRole("combobox", { name: "备份记录版本" });
  await expect(source.locator("option")).toHaveCount(2);
  await expect(source).toContainText("第一版支出");
  await expect(source).toContainText("第二版支出");
  await source.selectOption("1");
  await page.getByRole("button", { name: "编辑后合并" }).click();
  await expect(page.getByRole("textbox", { name: "支出金额" })).toHaveValue("40");
  await page.getByRole("textbox", { name: "支出金额" }).fill("25");
  await page.getByRole("button", { name: "返回导入结果" }).click();
  await openImportConflict(page, row.name);
  await expect(source).toHaveValue("1");
  await expect(page.getByRole("textbox", { name: "支出金额" })).toHaveValue("25");
  await page.reload();
  await page.evaluate(() => window.wanwuReady);
  await expect(page.getByRole("textbox", { name: "支出金额" })).toHaveValue("25");
  await saveImportConflict(page);
  const [saved] = await page.evaluate(() => operationStore.snapshot.lifeRecords);
  assert.equal(saved.name, "第二版支出");
  assert.equal(saved.amount, 25);
});

test("reimporting an identical pending file reopens its batch and older completed results survive a refresh", async t => {
  const meal = { id: "older-flow", name: "旧批次待处理", category: "食", amount: 10, date: baseDate };
  const page = await pageFor(t, { [lifeKey]: JSON.stringify([meal]) }, 390, false);
  const incoming = { lifeRecords: [{ ...meal, amount: 30 }] };
  await beginImport(page, incoming);
  await expect(page.locator("#importPage h2")).toHaveText("有待处理的冲突");
  const older = page.url();
  await beginImport(page, incoming);
  await expect(page).toHaveURL(older);
  await expect(page.locator("#toast")).toContainText("已保留原批次");
  assert.equal(await page.evaluate(async () => (await operationStore.getState("import-results")).entries.length), 1);
  await importArchiveFile(page, Buffer.from(JSON.stringify({ records: [
    { id: "latest", name: "新批次", category: "其他", status: "已入库", price: 20, date: baseDate },
  ] })));
  await page.getByRole("button", { name: /backup.json · 1 项待处理/ }).click();
  await openImportConflict(page, meal.name);
  await page.getByRole("button", { name: "丢弃这条导入" }).click();
  await expect(page.locator("#importPage h2")).toHaveText("导入完成");
  await expect(page).toHaveURL(older);
  await page.reload();
  await page.evaluate(() => window.wanwuReady);
  await expect(page.locator("#importPage h2")).toHaveText("导入完成");
  await expect(page.locator("#import-section-life")).toContainText("已丢弃（1）");
});
async function openFilteredNote(page, kind, code) {
  await page.locator('#tabbar [data-route="investment"]').click();
  await page.locator(`[data-inv-more="${kind}"]`).click();
  const form = page.locator(`[data-inv-filter="${kind}"]`);
  await form.locator('[name="search"]').fill(code);
  await form.getByRole("button", { name: "筛选", exact: true }).click();
  await page.locator(".inv-notes-list .inv-note").first().click();
  await expect(page.locator("#pageTitle")).toHaveText("藏品详情");
}

test("an import with conflicting payment dates leaves both local data and its export valid", async t => {
  const local = { id: "merged-chronology", name: "跨设备日期", category: "其他", status: "预定中", date: "2026-12-03", purchaseDate: "2026-12-03", price: 100, paid: 20, paymentLedgerVersion: 1, updatedAt: "2026-12-03T03:02:00Z", payments: [{ id: "initial-merged-chronology", type: "deposit", amount: 20, date: "2026-12-03" }] };
  const incoming = { ...local, date: "2026-12-01", purchaseDate: "2026-12-01", updatedAt: "2026-12-03T03:01:00Z", paid: 30, payments: [{ ...local.payments[0], date: "2026-12-01" }, { id: "earlier-balance", type: "balance", amount: 10, date: "2026-12-02" }] };
  assert.ok(MiniInvestment.validImportedRecord(local, baseDate));
  assert.ok(MiniInvestment.validImportedRecord(incoming, baseDate));
  const page = await pageFor(t, { [key]: JSON.stringify([local]) }, 390, false);
  const before = await page.evaluate(() => operationStore.archive());
  await beginImport(page, { version: 5, records: [incoming], operationLogs: [] });
  await expect(page.locator("#toast")).toContainText("跨设备日期」合并后有付款早于购买日期");
  assert.deepEqual(await page.evaluate(() => operationStore.archive()), before);
  const backup = await downloadBackup(page);
  const copy = await pageFor(t, null, 390, false);
  await importArchiveFile(copy, backup);
  assert.equal((await stored(copy))[0].paid, 20);
});

test("import results show real reading progress, save independent rows, and resume three conflict decisions after reload", async t => {
  const local = { id: "review-toy", name: "冲突沙扎比", category: "其他", series: "样品", status: "预定中", date: baseDate, purchaseDate: baseDate,
    price: 100, paid: 20, paymentLedgerVersion: 1, updatedAt: `${baseDate}T03:02:00Z`, payments: [{ id: "initial-review-toy", type: "deposit", amount: 20, date: baseDate }] };
  const incoming = { ...local, date: "2026-12-01", purchaseDate: "2026-12-01", updatedAt: `${baseDate}T03:01:00Z`,
    paid: 30, payments: [{ ...local.payments[0], date: "2026-12-01" }, { id: "review-payment", type: "balance", amount: 10, date: "2026-12-02" }] };
  const savings = { months: { "2026-11": { salary: 2000, actual: 200, confirmed: true, confirmedAt: `${baseDate}T03:01:00Z` } },
    transactions: [{ id: "opening-qa", amount: 1000 }, { id: "previous-november", amount: 200, month: "2026-11", type: "monthly_saving" }] };
  const page = await pageFor(t, { [key]: JSON.stringify([local]), [savingsKey]: JSON.stringify(savings) }, 390, false);
  await page.evaluate(() => {
    const read = FileReader.prototype.readAsArrayBuffer;
    FileReader.prototype.readAsArrayBuffer = function (...args) { window.releaseImportRead = () => read.apply(this, args); };
  });
  const log = { id: "payment:review-toy:review-payment", module: "collection", type: "payment", entityId: "review-toy", entityName: "冲突沙扎比",
    title: "备份中的补款", amountCents: -1000, businessDate: "2026-12-02", changes: [] };
  await beginImport(page, { version: 5, records: [incoming, {
    id: "safe-toy", name: "已经导入的高达", category: "其他", status: "已入库", date: baseDate, price: 25,
  }], lifeRecords: [
    { id: "safe-life", name: "已导入的早餐", category: "食", date: baseDate, amount: 20 },
    { id: "bad-life", name: "需要丢弃的支出", category: "食", date: baseDate, amount: -10 },
  ], savings: { months: {
    "2026-11": { salary: 2000, actual: 300, confirmed: true, confirmedAt: `${baseDate}T03:10:00Z` },
    "2026-12": { salary: 2000, actual: 100, confirmed: true, confirmedAt: `${baseDate}T03:10:00Z` },
  } }, operationLogs: [log] });
  await expect(page.locator("#importProgress progress")).toHaveAttribute("max", /\d+/);
  await expect(page.locator("#importProgress strong")).toHaveText("正在读取文件");
  await page.waitForFunction(() => typeof window.releaseImportRead === "function");
  await page.evaluate(() => window.releaseImportRead());
  await expect(page.locator("#importPage h2")).toHaveText("无冲突记录已导入");
  await expect(page.locator("#import-section-collection")).toContainText("已经导入的高达");
  await expect(page.locator("#import-section-life")).toContainText("已导入的早餐");
  await expect(page.locator("#import-section-savings")).toContainText("2026-12");
  assert.equal(await page.evaluate(() => state.savings.currentBalance), 1300);
  assert.equal(await page.evaluate(id => operationStore.get(id), log.id), undefined);
  await page.reload();
  await page.evaluate(() => window.wanwuReady);
  await expect(page.locator("#importPage h2")).toHaveText("无冲突记录已导入");
  await page.getByRole("button", { name: "冲突沙扎比", exact: true }).click();
  await expect(page.locator(".import-preview")).toContainText("累计实付 ¥30");
  await expect(page.getByRole("row", { name: /^定金/ }).locator("td").last()).toHaveText("2026-12-01 · ¥20");
  await page.getByRole("button", { name: "直接合并" }).click();
  await expect(page.locator("#importPage h2")).not.toHaveText("冲突沙扎比");
  assert.equal((await page.evaluate(id => operationStore.get(id), log.id)).amountCents, -1000);
  await page.getByRole("combobox", { name: "待处理记录" }).selectOption("savings:2026-11");
  await expect(page.getByRole("button", { name: "直接合并" })).toBeDisabled();
  await page.getByRole("button", { name: "编辑后合并" }).click();
  await page.getByRole("textbox", { name: "实际储蓄", exact: true }).fill("250");
  await expect(page.locator(".import-preview")).toHaveText("本机入账 +¥50");
  await page.getByRole("button", { name: "保存并合并" }).click();
  await expect(page.locator("#importPage h2")).toHaveText("需要丢弃的支出");
  await page.getByRole("button", { name: "丢弃这条导入" }).click();
  await expect(page.locator("#importPage h2")).toHaveText("导入完成");
  await expect(page.locator("#importPage")).toContainText("本机储蓄入账 +¥150.00");
  const final = await page.evaluate(() => operationStore.snapshot);
  assert.equal(final.savings.currentBalance, 1350);
  assert.deepEqual(final.lifeRecords.map(row => row.id), ["safe-life"]);
  assert.equal(final.records.find(row => row.id === "review-toy").purchaseDate, "2026-12-01");
  await page.getByRole("button", { name: "返回资料保险箱" }).click();
  await expect(page.getByRole("button", { name: "上次导入结果", exact: true })).toBeVisible();
});

test("canceling import confirmation or file reading and malformed JSON all preserve the ledger", async t => {
  const page = await pageFor(t, null, 390, false);
  const before = await page.evaluate(() => operationStore.archive());
  await beginImport(page, { records: [] }, "dismiss");
  await expect(page.locator("#backupImportFile")).toBeAttached();
  await page.evaluate(() => { FileReader.prototype.readAsArrayBuffer = function () {}; });
  await beginImport(page, { records: [] });
  await page.getByRole("button", { name: "取消导入" }).click();
  await expect(page.locator("#importPage h2")).toHaveText("已取消导入");
  await page.reload();
  await page.evaluate(() => window.wanwuReady);
  await beginImport(page, Buffer.from("{"));
  await expect(page.locator("#importPage h2")).toHaveText("导入失败");
  await expect(page.locator("#importPage")).toContainText("JSON");
  assert.deepEqual(await page.evaluate(() => operationStore.archive()), before);
});

test("a previous pending import stays accessible and review checks the latest local edit before applying a draft", async t => {
  const meal = { id: "edit-in-other-tab", name: "同一笔支出", category: "食", amount: 10, date: baseDate };
  const page = await pageFor(t, { [lifeKey]: JSON.stringify([meal]) }, 390, false);
  await beginImport(page, { lifeRecords: [{ ...meal, amount: 30 }] });
  await expect(page.locator("#importPage h2")).toHaveText("有待处理的冲突");
  await importArchiveFile(page, Buffer.from(JSON.stringify({ records: [{ id: "after-review-start", name: "下个文件", category: "其他", status: "已入库", price: 10, date: baseDate }] })));
  await page.getByRole("button", { name: /backup.json · 1 项待处理/ }).click();
  await page.getByRole("button", { name: "同一笔支出", exact: true }).click();
  await page.getByRole("button", { name: "编辑后合并" }).click();
  await page.getByRole("textbox", { name: "支出金额" }).fill("25");
  const parallel = await page.context().newPage();
  try {
    await parallel.goto(`${origin}/mini%20program/index.html#/profile`);
    await parallel.evaluate(() => window.wanwuReady);
    assert.ok(await parallel.evaluate(async () => {
      state.lifeRecords[0].amount = 15;
      return saveLifeRecords();
    }));
    await page.getByRole("button", { name: "保存并合并" }).click();
    await expect(page.locator(".import-error")).toContainText("核对新值");
    assert.equal(await parallel.evaluate(() => operationStore.snapshot.lifeRecords[0].amount), 15);
    await page.getByRole("button", { name: "编辑后合并" }).click();
    await page.getByRole("textbox", { name: "支出金额" }).fill("25");
    await page.getByRole("button", { name: "保存并合并" }).click();
    await expect(page.locator("#importPage h2")).toHaveText("导入完成");
    assert.equal(await page.evaluate(() => operationStore.snapshot.lifeRecords[0].amount), 25);
  } finally { await parallel.close(); }
});

test("resumed expense drafts preserve untouched local edits and stop when a touched value changed", async t => {
  const expense = { id: "resume-expense", name: "恢复导入草稿", category: "食", amount: 100, date: baseDate, note: "" };
  for (const changes of [{ note: "本机新备注" }, { amount: 115 }]) {
    const page = await pageFor(t, { [lifeKey]: JSON.stringify([expense]) }, 390, false);
    await beginImport(page, { lifeRecords: [{ ...expense, amount: 120 }] });
    await openConflictEditor(page, expense.name);
    await page.getByRole("textbox", { name: "支出金额" }).fill("125");
    await page.getByRole("button", { name: "返回导入结果" }).click();
    await page.clock.setFixedTime(new Date(`${baseDate}T04:10:00Z`));
    assert.equal(await page.evaluate(async changes => {
      Object.assign(state.lifeRecords[0], changes);
      return saveLifeRecords();
    }, changes), true);
    await openImportConflict(page, expense.name);
    const amount = page.getByRole("textbox", { name: "支出金额" });
    if (changes.note) {
      await expect(amount).toHaveValue("125");
      await expect(page.getByRole("textbox", { name: "备注" })).toHaveValue(changes.note);
      await saveImportConflict(page);
      assert.deepEqual(await page.evaluate(() => [state.lifeRecords[0].amount, state.lifeRecords[0].note]), [125, changes.note]);
    } else {
      await expect(amount).toHaveValue("115");
      await expect(page.locator(".import-error")).toContainText("支出金额的草稿需要重新核对");
      await expect(page.getByRole("button", { name: "保存并合并" })).toBeDisabled();
      await page.getByRole("button", { name: "已核对最新值" }).click();
      await saveImportConflict(page);
      assert.equal(await page.evaluate(() => state.lifeRecords[0].amount), 115);
    }
  }
});

test("preorder plan edits survive a newer note and concurrent due-date changes require review", async t => {
  const record = { id: "plan-merge", name: "预计补款核对", category: "其他", status: "预定中", date: baseDate, price: 100, paid: 20,
    expectedMode: "date", expectedDate: "2026-12-15", dueDate: "2026-12-15", arrivalQuarter: "2027-Q1", updatedAt: `${baseDate}T03:00:00Z` };
  const seed = { [key]: JSON.stringify([record]) };
  const a = await pageFor(t, seed, 390, false);
  const b = await pageFor(t, seed, 390, false, { instant: `${baseDate}T04:10:00Z` });
  const c = await pageFor(t, seed, 390, false, { instant: `${baseDate}T04:20:00Z` });
  for (const [page, changes] of [
    [a, { dueDate: "2026-12-22", expectedDate: "2026-12-22" }],
    [b, { note: "保留新备注" }],
    [c, { dueDate: "2026-12-29", expectedDate: "2026-12-29" }],
  ]) {
    assert.equal(await page.evaluate(async changes => {
      Object.assign(state.records[0], changes, { updatedAt: new Date().toISOString() });
      return saveRecords("修改收藏资料");
    }, changes), true);
  }
  const backup = await downloadBackup(a);
  const legacy = JSON.parse(backup);
  delete legacy.records[0].fieldUpdatedAt.paymentPlan;
  delete legacy.records[0].fieldUpdatedAt.arrivalPlan;
  await importArchiveFile(b, Buffer.from(JSON.stringify(legacy)));
  const [merged] = await stored(b);
  assert.deepEqual([merged.dueDate, merged.expectedDate, merged.arrivalQuarter, merged.note], ["2026-12-22", "2026-12-22", "2027-Q1", "保留新备注"]);
  await beginImport(c, backup);
  await openConflictEditor(c, record.name);
  const row = c.getByRole("row", { name: /^预计补款/ });
  await expect(row).toContainText("2026.12.29");
  await expect(row).toContainText("2026.12.22");
  await row.getByLabel("预计补款来源").selectOption("incoming");
  await saveImportConflict(c);
  assert.equal((await stored(c))[0].dueDate, "2026-12-22");
});

test("a preorder total survives a later note and retains the original payment", async t => {
  const record = { id: "preorder-total", name: "改总价的预定", series: "测试厂牌", category: "其他", status: "预定中", date: baseDate, price: 100, paid: 20,
    paymentLedgerVersion: 1, payments: [{ id: "initial-preorder-total", type: "deposit", date: baseDate, amount: 20 }],
    updatedAt: `${baseDate}T03:00:00Z` };
  const seed = { [key]: JSON.stringify([record]) };
  const a = await pageFor(t, seed, 390, false);
  const b = await pageFor(t, seed, 390, false, { instant: `${baseDate}T04:10:00Z` });
  for (const [page, field, value] of [[a, "price", "120"], [b, "note", "较晚编辑的备注"]]) {
    await page.locator('#tabbar [data-route="collection"]').click();
    await page.getByRole("button", { name: "编辑 改总价的预定", exact: true }).click();
    await page.getByRole("button", { name: "编辑资料" }).click();
    await page.locator(`#collectionForm [name="${field}"]`).fill(value);
    await page.locator("#formSaveButton").click();
    await expect(page.locator("#toast")).toContainText("收藏已更新");
  }
  const archive = JSON.parse(await downloadBackup(a));
  delete archive.records[0].fieldUpdatedAt.preorderPrice;
  await importArchiveFile(b, Buffer.from(JSON.stringify(archive)));
  assert.deepEqual(await b.evaluate(() => {
    const [row] = state.records;
    return [row.price, row.note, row.payments[0].id, MiniInvestment.paidCents(row), MiniInvestment.dueCents(row)];
  }), [120, "较晚编辑的备注", "initial-preorder-total", 2000, 10000]);
});

test("an older pending conflict requires a separate restore decision after a local deletion", async t => {
  const record = { id: "deleted-during-review", name: "待核对时已删除", category: "其他", status: "已入库", date: baseDate, price: 50, paid: 50, note: "本机备注" };
  const page = await pageFor(t, { [key]: JSON.stringify([record]) }, 390, false);
  const archive = { version: 5, operationLogs: [], records: [{ ...record, note: "备份备注" }] };
  await beginImport(page, archive);
  await expect(page.locator("#importPage h2")).toHaveText("有待处理的冲突");
  const result = page.url();
  assert.equal(await page.evaluate(async () => {
    state.records = [];
    return saveRecords("删除收藏");
  }), true);
  await page.goto(result);
  await openImportConflict(page, record.name);
  await expect(page.locator("#importPage")).toContainText("本机已删除这条记录，请确认是否从备份恢复");
  await expect(page.getByRole("button", { name: "直接合并" })).toHaveCount(0);
  assert.equal((await stored(page)).length, 0);
  await page.getByRole("button", { name: "编辑后恢复" }).click();
  await expect(page.getByRole("button", { name: "保存并恢复" })).toBeVisible();
  await page.getByRole("button", { name: "保留删除状态" }).click();
  await expect(page.locator("#importPage h2")).toHaveText("导入完成");
  assert.equal((await stored(page)).length, 0);
});

test("backup deletions wait for confirmation and keep decisions local across repeated imports", async t => {
  const record = { id: "remote-delete", name: "备份删除的藏品", category: "其他", status: "已入库", date: baseDate, price: 50, paid: 50 };
  const expense = { id: "remote-expense-delete", name: "备份删除的支出", category: "食", amount: 15, date: baseDate };
  const seed = { [key]: JSON.stringify([record]), [lifeKey]: JSON.stringify([expense]) };
  const a = await pageFor(t, seed, 390, false);
  assert.equal(await a.evaluate(async () => {
    state.records = [];
    if (!await saveRecords("删除收藏")) return false;
    state.lifeRecords = [];
    return saveLifeRecords("删除生活支出");
  }), true);
  const archive = await downloadBackup(a);
  const b = await pageFor(t, seed, 390, false);
  const counts = () => b.evaluate(() => [state.records.length, state.lifeRecords.length]);
  await beginImport(b, archive);
  await openImportConflict(b, record.name);
  assert.deepEqual(await counts(), [1, 1]);
  await expect(b.locator("#importPage")).toContainText("备份删除时间");
  await expect(b.locator("#importPage")).toContainText("2026/12/3");
  await b.getByRole("button", { name: "保留本机记录" }).click();
  await expect(b.locator("#importPage h2")).toHaveText(expense.name);
  await b.reload();
  await expect(b.locator("#importPage h2")).toHaveText(expense.name);
  await b.getByRole("button", { name: "确认删除本机记录" }).click();
  await expect(b.locator("#importPage h2")).toHaveText("导入完成");
  await expect(b.locator("#import-section-life")).toContainText("已确认按备份删除本机记录");
  assert.deepEqual(await counts(), [1, 0]);
  await importArchiveFile(b, archive);
  assert.deepEqual(await counts(), [1, 0]);
  const [saved, local] = await b.evaluate(async () => {
    const archive = await operationStore.archive({});
    return [archive.importDeletionDecisions, archive.operationLogs];
  });
  assert.deepEqual(saved.map(item => item.choice).sort(), ["delete", "keep"]);
  assert.equal(local.filter(event => event.type === "delete" && event.entityId === expense.id).length, 2);
});

test("restoring recent versions repeatedly preserves older snapshots and lets the user select one", async t => {
  const page = await pageFor(t, null, 390, false);
  await page.locator('#tabbar [data-route="life"]').click();
  for (const name of ["第一笔", "第二笔", "第三笔"]) {
    await page.locator("#floatingAdd").click();
    await page.locator('#lifeExpenseForm [name="name"]').fill(name);
    await page.locator('#lifeExpenseForm [name="amount"]').fill("10");
    await page.locator("#formSaveButton").click();
    await expect(page.locator("#pageTitle")).toHaveText("生活记账");
  }
  await page.locator('#tabbar [data-route="profile"]').click();
  const counts = () => page.evaluate(() => Promise.all(operationStore.backups.map(async entry => (await operationStore.getState(entry.id)).snapshot.lifeRecords.length)));
  assert.deepEqual(await counts(), [2, 1, 0]);
  for (const expected of [2, 3, 2, 3]) {
    page.once("dialog", dialog => dialog.accept());
    await page.locator("#restorePrevious").click();
    await expect.poll(() => page.evaluate(() => operationStore.snapshot.lifeRecords.length)).toBe(expected);
  }
  assert.deepEqual(await counts(), [2, 1, 0]);
  await page.getByRole("button", { name: "查看历史版本" }).click();
  const listing = page.locator("#backupHistoryDialog");
  const requested = await listing.getByRole("option", { name: /1 笔支出/ }).getAttribute("value");
  await listing.locator("select").selectOption(requested);
  page.once("dialog", dialog => dialog.accept());
  await listing.getByRole("button", { name: "恢复所选版本" }).click();
  await expect.poll(() => page.evaluate(() => operationStore.snapshot.lifeRecords.map(row => row.name))).toEqual(["第一笔"]);
  assert.deepEqual(await counts(), [3, 2, 0]);
});

test("an unchanged collection save preserves its timestamp, revision, and another device's edit", async t => {
  const record = { id: "unchanged-save", name: "无修改藏品", category: "其他", series: "测试厂牌", status: "已入库", date: baseDate, price: 20, paid: 20, note: "", updatedAt: "2026-12-03T03:00:00Z" };
  const original = await pageFor(t, { [key]: JSON.stringify([record]) }, 390, false);
  const other = await pageFor(t, { [key]: JSON.stringify([record]) }, 390, false);
  const edit = async page => {
    await page.locator('#tabbar [data-route="collection"]').click();
    await page.getByRole("button", { name: "编辑 无修改藏品", exact: true }).click();
    await page.getByRole("button", { name: "编辑资料" }).click();
  };
  await edit(original);
  await original.locator('#collectionForm [name="note"]').fill("真实修改");
  await original.locator("#formSaveButton").click();
  await expect(original.locator("#toast")).toContainText("收藏已更新");
  await other.clock.setFixedTime(new Date("2026-12-03T04:10:00Z"));
  const before = await other.evaluate(() => operationStore.revision);
  await edit(other);
  await other.locator("#formSaveButton").click();
  await expect(other.locator("#toast")).toContainText("内容没有变化");
  assert.equal(await other.evaluate(() => operationStore.revision), before);
  assert.equal((await stored(other))[0].updatedAt, record.updatedAt);
  await importArchiveFile(original, await downloadBackup(other));
  assert.equal((await stored(original))[0].note, "真实修改");
});

test("legacy unknown savings times display safely and record tabs preserve an active form draft", async t => {
  const page = await pageFor(t, null, 390, false);
  const backup = { version: 4, records: [], savings: { months: {},
    transactions: [{ id: "old-opening", type: "opening_balance", amount: 300, title: "旧存款", createdAt: "未知" }],
    logs: [{ id: "old-savings-log", type: "manual", title: "旧日志", balance: 300, createdAt: "未知" }],
  } };
  await importArchiveFile(page, Buffer.from(JSON.stringify(backup)));
  await page.locator('#tabbar [data-route="savings"]').click();
  await expect(page.locator(".savings-transaction-item")).toContainText("时间未知");
  await page.locator("#savingsSalary").fill("4500");
  await page.locator("#savingsActual").fill("125");
  await page.locator("#savingsNote").fill("待保存备注");
  await page.getByRole("tab", { name: "操作日志" }).click();
  await expect(page.locator(".savings-log-item")).toContainText("时间未知");
  await page.getByRole("tab", { name: "资金流水" }).click();
  await expect(page.locator("#savingsSalary")).toHaveValue("4500");
  await expect(page.locator("#savingsActual")).toHaveValue("125");
  await expect(page.locator("#savingsNote")).toHaveValue("待保存备注");
  await page.locator("#saveSavingsMonth").click();
  await expect(page.locator(".savings-balance-amount")).toHaveText("¥425.00");
});

test("confirming a purchase price correction updates the original cash event, not the operation cash total", async t => {
  const record = { id: "stock-correction", name: "现货藏品", category: "其他", series: "测试厂牌", status: "已入库", date: baseDate, price: 100, paid: 100, paymentLedgerVersion: 1, payments: [{ id: "initial-stock-correction", type: "purchase", amount: 100, date: baseDate }] };
  const page = await pageFor(t, { [key]: JSON.stringify([record]) }, 390, false);
  await page.locator('#tabbar [data-route="collection"]').click();
  await page.getByRole("button", { name: "编辑 现货藏品", exact: true }).click();
  await page.getByRole("button", { name: "编辑资料" }).click();
  await page.locator('#collectionForm [name="price"]').fill("110");
  page.once("dialog", dialog => dialog.dismiss());
  await page.locator("#formSaveButton").click();
  assert.equal((await stored(page))[0].paid, 100);
  page.once("dialog", dialog => dialog.accept());
  await page.locator("#formSaveButton").click();
  await expect(page.locator("#toast")).toContainText("收藏已更新");
  const archive = await page.evaluate(() => operationStore.archive());
  assert.equal(archive.snapshot.records[0].price, 110);
  assert.equal(archive.snapshot.records[0].paid, 110);
  assert.deepEqual(archive.snapshot.records[0].payments, [{ ...record.payments[0], amount: 110 }]);
  const edit = archive.operationLogs.find(entry => entry.type === "edit");
  assert.equal(edit.amountCents, null);
  assert.ok(edit.changes.some(change => change.field === "实际已付" && change.before === 100 && change.after === 110));
});

test("array-format legacy backups migrate the historic payment log", async t => {
  const record = { id: "array-payment", name: "旧数组记录", category: "其他", status: "预定中", date: baseDate, price: 100, paid: 30, paymentLedgerVersion: 1, payments: [{ id: "array-balance", type: "balance", date: baseDate, amount: 30, createdAt: "2026-12-03T02:00:00Z" }] };
  const page = await pageFor(t, null, 390, false);
  await importArchiveFile(page, Buffer.from(JSON.stringify([record])));
  const archive = await page.evaluate(() => operationStore.archive());
  assert.equal(archive.snapshot.records[0].paid, 30);
  assert.ok(archive.operationLogs.some(entry => entry.id === "payment:array-payment:array-balance" && entry.historical && entry.amountCents === -3000));
});

test("merging divergent price corrections and descriptive edits preserves both in either direction", async t => {
  const record = { id: "separate-edits", name: "分别编辑", series: "厂牌", category: "其他", status: "已入库", date: baseDate, price: 100, paid: 100, updatedAt: `${baseDate}T03:00:00Z`, paymentLedgerVersion: 1, payments: [{ id: "initial-separate-edits", type: "purchase", amount: 100, date: baseDate }] };
  const main = await pageFor(t, { [key]: JSON.stringify([record]) }, 390, false);
  const other = await pageFor(t, null, 390, false);
  await importArchiveFile(other, await downloadBackup(main));
  const edit = async page => {
    await page.locator('#tabbar [data-route="collection"]').click();
    await page.getByRole("button", { name: "编辑 分别编辑", exact: true }).click();
    await page.getByRole("button", { name: "编辑资料" }).click();
  };
  await edit(main);
  main.once("dialog", dialog => dialog.accept());
  await main.locator('#collectionForm [name="price"]').fill("120");
  await main.locator("#formSaveButton").click();
  await expect(main.locator("#toast")).toContainText("收藏已更新");
  await other.clock.setFixedTime(new Date(`${baseDate}T04:05:00Z`));
  await edit(other);
  await other.locator('#collectionForm [name="note"]').fill("跨设备备注");
  await other.locator("#formSaveButton").click();
  await expect(other.locator("#toast")).toContainText("收藏已更新");
  const stripOldMetadata = buffer => {
    const archive = JSON.parse(buffer);
    delete archive.records[0].fieldUpdatedAt;
    return Buffer.from(JSON.stringify(archive));
  };
  const oldPriceBackup = stripOldMetadata(await downloadBackup(main));
  const oldNoteBackup = stripOldMetadata(await downloadBackup(other));
  const ambiguousDevice = await pageFor(t, { [key]: JSON.stringify([record]) }, 390, false);
  const ambiguous = JSON.parse(oldPriceBackup);
  ambiguous.operationLogs = [];
  await beginImport(ambiguousDevice, ambiguous);
  await expect(ambiguousDevice.locator("#toast")).toContainText("无法确定哪次更正较新");
  assert.equal((await stored(ambiguousDevice))[0].paid, 100);
  const archive = await downloadBackup(other);
  await importArchiveFile(main, archive);
  await importArchiveFile(other, oldPriceBackup);
  const oldDevice = await pageFor(t, null, 390, false);
  await importArchiveFile(oldDevice, oldPriceBackup);
  await importArchiveFile(oldDevice, oldNoteBackup);
  for (const page of [main, other, oldDevice]) {
    const [saved] = await stored(page);
    assert.deepEqual([saved.note, saved.price, saved.paid, saved.payments[0].amount], ["跨设备备注", 120, 120, 120]);
  }
  const revision = await main.evaluate(() => operationStore.revision);
  await importArchiveFile(main, archive);
  assert.equal(await main.evaluate(() => operationStore.revision), revision);
});

test("savings validates amount limits before committing and ordinary balances round-trip", async t => {
  const page = await pageFor(t, null, 390, false);
  await page.locator('#tabbar [data-route="savings"]').click();
  await page.locator("#savingsSalary").fill("5000");
  await page.locator("#savingsActual").fill("100000000000000");
  await page.locator("#saveSavingsMonth").click();
  await expect(page.locator("#toast")).toContainText("超出可精确记录的范围");
  await expect(page.locator("#savingsActual")).toHaveValue("100000000000000");
  await page.locator("#adjustSavingsBalance").click();
  const balanceForm = page.locator("#savingsBalanceForm");
  await balanceForm.locator('[name="balance"]').fill("100000000000000");
  await balanceForm.getByRole("button", { name: "确认调整" }).click();
  await expect(page.locator("#toast")).toContainText("超出可精确记录的范围");
  await expect(balanceForm).toBeVisible();
  await balanceForm.getByRole("button", { name: "取消" }).click();
  const before = await page.evaluate(() => operationStore.archive());
  assert.equal(before.operationLogs.length, 0);
  await page.locator("#savingsActual").fill("123.45");
  await page.locator("#saveSavingsMonth").click();
  await expect(page.locator(".savings-balance-amount")).toHaveText("¥123.45");
  const copy = await pageFor(t, null, 390, false);
  await importArchiveFile(copy, await downloadBackup(page));
  const bad = { version: 5, records: [], operationLogs: [], savings: { transactions: [{ id: "oversize", amount: 100000000000000 }] } };
  await beginImport(copy, bad);
  await expect(copy.locator("#toast")).toContainText("储蓄金额或累计余额超出");
  assert.equal(await copy.evaluate(() => operationStore.snapshot.savings.currentBalance), 123.45);
});

test("first confirmation credits an old unconfirmed savings month and the log records its full delta", async t => {
  const page = await pageFor(t, null, 390, false);
  const archive = { version: 4, records: [], savings: { months: { "2026-12": { salary: 5000, actual: 40, confirmed: false } }, transactions: [] } };
  await importArchiveFile(page, Buffer.from(JSON.stringify(archive)));
  await page.locator('#tabbar [data-route="savings"]').click();
  await expect(page.locator("#savingsActual")).toHaveValue("40");
  await page.locator("#saveSavingsMonth").click();
  await expect(page.locator(".savings-balance-amount")).toHaveText("¥40.00");
  const saved = await page.evaluate(() => operationStore.archive());
  assert.deepEqual(saved.snapshot.savings.transactions.map(flow => flow.amount), [40]);
  assert.ok(saved.operationLogs.some(event => event.type === "saving" && event.amountCents === 4000));
});

test("invalid life expenses are held for review before changing totals", async t => {
  const row = { id: "expense-good", name: "原有支出", category: "食", date: "2026-12-02", amount: 13 };
  const page = await pageFor(t, { [lifeKey]: JSON.stringify([row]) }, 390, false);
  const before = await page.evaluate(() => operationStore.archive());
  for (const invalid of [{ amount: -25 }, { date: "2026-12-32" }, { amount: 1.001 }]) {
    const archive = { version: 5, records: [], operationLogs: [], lifeRecords: [{ ...row, id: "expense-bad", ...invalid }] };
    await beginImport(page, archive);
    await expect(page.locator("#toast")).toContainText("生活支出须使用有效日期");
    assert.deepEqual(await page.evaluate(() => operationStore.archive()), before);
  }
});

test("a failed savings edit can be saved again with the same amount and note", async t => {
  const page = await pageFor(t, null, 390, false);
  await page.locator('#tabbar [data-route="savings"]').click();
  await page.locator("#savingsSalary").fill("5000");
  await page.locator("#savingsActual").fill("100");
  await page.locator("#saveSavingsMonth").click();
  await expect(page.locator(".savings-balance-amount")).toHaveText("¥100.00");
  await page.locator("#saveSavingsMonth").click();
  await page.locator("#confirmSavingsEdit").click();
  await page.locator("#savingsActual").fill("123");
  await page.locator("#savingsNote").fill("保留待重试草稿");
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === "state") {
        IDBObjectStore.prototype.put = put;
        throw new DOMException("模拟写入失败", "QuotaExceededError");
      }
      return put.apply(this, args);
    };
  });
  await page.locator("#saveSavingsMonth").click();
  await expect(page.locator("#toast")).toContainText("模拟写入失败");
  await expect(page.locator("#savingsActual")).toHaveValue("123");
  await expect(page.locator("#savingsNote")).toHaveValue("保留待重试草稿");
  await page.locator("#saveSavingsMonth").click();
  await expect(page.locator(".savings-balance-amount")).toHaveText("¥123.00");
  const saved = await page.evaluate(() => operationStore.snapshot.savings);
  assert.equal(saved.months["2026-12"].note, "保留待重试草稿");
  assert.deepEqual(saved.transactions.map(flow => flow.amount), [100, 23]);
});

test("imported case and width variants share one collection category and stay filterable", async t => {
  const row = { id: "upper", name: "原设备藏品", series: "样品", category: "Gundam", date: baseDate, status: "已入库", price: 0 };
  const page = await pageFor(t, { [key]: JSON.stringify([row]) }, 390, false);
  const backup = { version: 5, records: [{ ...row, id: "lower", name: "另一设备藏品", category: "ｇｕｎｄａｍ" }], collectionCategories: ["ｇｕｎｄａｍ"], operationLogs: [] };
  await importArchiveFile(page, Buffer.from(JSON.stringify(backup)));
  await page.locator('#tabbar [data-route="collection"]').click();
  await expect(page.locator('button[data-category="ｇｕｎｄａｍ"]')).toHaveCount(0);
  await page.locator("#manageCategories").click();
  await page.getByRole("button", { name: "隐藏分类 高达模型" }).click();
  await page.locator("#finishCategoryManager").click();
  await page.locator('button[data-category="Gundam"]').click();
  await expect(page.getByRole("button", { name: "编辑 另一设备藏品", exact: true })).toBeVisible();
  assert.deepEqual((await stored(page)).map(item => item.category), ["Gundam", "Gundam"]);
});

test("a zero-price purchase correction creates a dated original payment and an edit log", async t => {
  const row = { id: "free-correction", name: "零元误录", series: "样品", category: "其他", date: baseDate, status: "已入库", price: 0, paid: 0, paymentLedgerVersion: 1, payments: [] };
  const page = await pageFor(t, { [key]: JSON.stringify([row]) }, 390, false);
  await page.locator('#tabbar [data-route="collection"]').click();
  await page.getByRole("button", { name: "编辑 零元误录", exact: true }).click();
  await page.getByRole("button", { name: "编辑资料" }).click();
  await page.locator('#collectionForm [name="price"]').fill("50");
  page.once("dialog", dialog => dialog.accept());
  await page.locator("#formSaveButton").click();
  await expect(page.locator("#toast")).toContainText("收藏已更新");
  const saved = await page.evaluate(() => operationStore.archive());
  assert.deepEqual(saved.snapshot.records[0].payments.map(p => [p.id, p.type, p.amount, p.date]), [["initial-free-correction", "purchase", 50, baseDate]]);
  assert.ok(saved.operationLogs.some(event => event.type === "edit" && event.amountCents == null));
  assert.ok(!saved.operationLogs.some(event => event.type === "payment"));
});

test("sale chronology enforces the actual listing date and existing sales can be corrected", async t => {
  const row = { id: "sale-date", name: "上架日期验证", series: "样品", category: "其他", date: "2026-12-01", status: "已入库", price: 100, sale: { status: "listed", listedDate: baseDate } };
  const page = await pageFor(t, { [key]: JSON.stringify([row]) }, 390, false);
  await page.locator('#tabbar [data-route="collection"]').click();
  await page.getByRole("button", { name: "编辑 上架日期验证", exact: true }).click();
  await page.getByRole("button", { name: "管理待卖" }).click();
  const dialog = page.locator("dialog.inv-modal");
  await dialog.locator('[name="status"]').selectOption("sold");
  await dialog.locator('[name="soldPrice"]').fill("120");
  await dialog.locator('[name="soldDate"]').fill("2026-12-02");
  await dialog.getByRole("button", { name: "确认保存" }).click();
  await expect(dialog.locator(".inv-form-error")).toHaveText("售出日期不能早于实际上架日期");
  assert.equal((await stored(page))[0].status, "已入库");
  await dialog.locator('[name="soldDate"]').fill(baseDate);
  await dialog.getByRole("button", { name: "确认保存" }).click();
  await page.getByRole("button", { name: "更正售出资料" }).click();
  await dialog.locator('[name="listedDate"]').fill("2026-12-02");
  await dialog.locator('[name="soldDate"]').fill("2026-12-02");
  await dialog.getByRole("button", { name: "确认保存" }).click();
  await expect(page.locator("#toast")).toContainText("售出资料已更正");
  const [saved] = await stored(page);
  assert.deepEqual([saved.sale.listedDate, saved.soldDate], ["2026-12-02", "2026-12-02"]);
});

test("profile opens the existing wishlist and contribution panels in the browser", async t => {
  const page = await pageFor(t, { news_wish: JSON.stringify(["test-wish"]) }, 390, false);
  await page.context().route(url => url.origin !== origin && ["http:", "https:"].includes(url.protocol), route => route.abort());
  const wish = page.getByRole("link", { name: "查看愿望画板" });
  await expect(wish).toContainText("1 件愿望");
  await wish.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/app\/index\.html\?wish$/);
  await expect(page.locator("#newsPanel")).toBeVisible();
  await expect(page.locator("#newsWishBtn")).toHaveClass(/active/);
  await page.goBack();
  await page.getByRole("link", { name: "进入补完计划" }).click();
  await expect(page).toHaveURL(/\/app\/index\.html\?contributions$/);
  await expect(page.locator("#contributionPanel")).toBeVisible();
});

test("new collections can be backfilled as sold with a known sale date and unknown purchase date", async t => {
  const page = await pageFor(t, null, 390, false);
  await page.locator('#tabbar [data-route="collection"]').click();
  await page.locator("#floatingAdd").click();
  const form = page.locator("#collectionForm");
  await form.locator('[name="name"]').fill("补录卖出的藏品");
  await form.locator('[name="series"]').fill("测试厂牌");
  await form.locator('[name="price"]').fill("90");
  await form.locator('[data-form-status="已卖出"]').click();
  const purchasePicker = form.locator('[data-input-name="date"]');
  await purchasePicker.hover();
  await purchasePicker.locator(".ant-picker-clear").click();
  await form.locator('[name="soldDate"]').fill("2026-12-02");
  await form.locator('[name="soldPrice"]').fill("150");
  await page.locator("#formSaveButton").click();
  await expect(page.locator("#toast")).toContainText("收藏已保存");
  const copy = await pageFor(t, null, 390, false);
  await importArchiveFile(copy, await downloadBackup(page));
  const [record] = (await stored(copy));
  assert.deepEqual([record.status, record.purchaseDate, record.soldDate, record.paid, record.soldPrice], ["已卖出", "", "2026-12-02", 90, 150]);
  assert.equal(record.arrivalCompletedDate, undefined);
  const journal = await copy.evaluate(() => operationStore.all());
  assert.ok(journal.operationLogs.some(event => event.type === "sale" && event.amountCents === 15000));
});

test("a preorder may be sold before payment and buyer confirmation waits for the genuine settlement date", async t => {
  const row = { id: "independent-steps", name: "按实际补录", series: "样品", category: "其他", date: "2026-12-01", status: "预定中", price: 100, paid: 20, paymentLedgerVersion: 1, payments: [{ type: "deposit", id: "initial-independent-steps", amount: 20, date: "2026-12-01" }] };
  const page = await pageFor(t, { [key]: JSON.stringify([row]) }, 390, false);
  await page.locator('#tabbar [data-route="collection"]').click();
  await page.getByRole("button", { name: "编辑 按实际补录", exact: true }).click();
  await page.getByRole("button", { name: "登记售出", exact: true }).click();
  const dialog = page.locator("dialog.inv-modal");
  await dialog.locator('[name="date"]').fill("2026-12-02");
  await dialog.locator('[name="expectedAmount"]').fill("150");
  await dialog.getByRole("button", { name: "确认保存" }).click();
  const [sold] = await stored(page);
  assert.deepEqual([sold.status, sold.paid, sold.arrivalCompletedDate, sold.preorderSales[0].status], ["预定中", 20, undefined, "pending"]);
  const confirmBuyer = page.getByRole("button", { name: "确认买家收货并入账", exact: true });
  await expect(confirmBuyer).toBeDisabled();
  await expect(page.locator("#preorderBuyerIssue")).toHaveText("请先结清商家尾款");
  await page.getByRole("button", { name: "登记补款", exact: true }).click();
  await dialog.locator('[name="amount"]').fill("80");
  await dialog.getByRole("button", { name: "保存并结清" }).click();
  await expect(dialog).toHaveCount(0);
  await confirmBuyer.click();
  await expect(dialog.locator('[name="amount"]')).toHaveValue("");
  await dialog.locator('[name="amount"]').fill("140");
  await dialog.locator('[name="date"]').fill("2026-12-02");
  await dialog.getByRole("button", { name: "确认入账" }).click();
  await expect(dialog.locator(".inv-form-error")).toHaveText("买家确认日期不能早于商家实际付清日期");
  await dialog.locator('[name="date"]').fill(baseDate);
  await dialog.getByRole("button", { name: "确认入账" }).click();
  await expect(dialog).toHaveCount(0);
  const [completed] = await stored(page);
  assert.deepEqual([completed.status, completed.paid, completed.soldDate, completed.soldPrice, completed.preorderSales[0].confirmedDate], ["已卖出", 100, "2026-12-02", 140, baseDate]);
  assert.equal(completed.arrivalCompletedDate, undefined);
});

test("an upfront payment permits buyer receipt without a balance or a merchant arrival entry", async t => {
  const base = auditInvestment.prepareRecord({
    id: "paid-upfront", name: "下单当天付全款", series: "测试", category: "其他", status: "预定中",
    price: 1000, date: "2026-12-01", preorderChannel: "淘宝",
  }, null, baseDate, { initialPayment: { method: "full", date: "2026-12-02" } });
  const pending = auditInvestment.beginPreorderSale(base, {
    id: "buyer", platform: "闲鱼", date: "2026-12-01", expectedAmount: 1200,
  }, baseDate);
  const page = await pageFor(t, { [key]: JSON.stringify([pending]) }, 390, false);
  await page.locator('#tabbar [data-route="collection"]').click();
  await page.getByRole("button", { name: "编辑 下单当天付全款", exact: true }).click();
  await expect(page.getByRole("button", { name: "登记补款", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "确认买家收货并入账", exact: true }).click();
  const dialog = page.locator("dialog.inv-modal");
  await dialog.locator('[name="amount"]').fill("1200");
  await dialog.locator('[name="date"]').fill("2026-12-01");
  await dialog.getByRole("button", { name: "确认入账" }).click();
  await expect(dialog.locator(".inv-form-error")).toHaveText("买家确认日期不能早于商家实际付清日期");
  await dialog.locator('[name="date"]').fill("2026-12-02");
  await dialog.getByRole("button", { name: "确认入账" }).click();
  await expect(dialog).toHaveCount(0);
  const [record] = await stored(page);
  assert.equal(record.soldPrice, 1200);
  assert.equal(record.arrivalCompletedDate, undefined);
  assert.deepEqual(record.payments.map(payment => payment.type), ["purchase"]);
  await expect(page.locator(".inv-detail")).toContainText("+¥200");
});

test("preorder cancellation, buyer cancellation, and confirmed income keep both ledgers independent", async t => {
  const rows = [
    ["resale", "定金转卖", 100], ["full-sale", "全款转卖", 1000], ["cancel-order", "取消定金单", 100], ["no-deposit", "未付预定", 0],
  ].map(([id, name, paid]) => globalThis.MiniInvestment.prepareRecord({
    id, name, paid, category: "其他", status: "预定中", price: 1000, date: "2026-11-30", preorderChannel: "淘宝",
  }, null, baseDate));
  const page = await pageFor(t, { [key]: JSON.stringify(rows) }, 390, false);
  const dialog = page.locator("dialog.inv-modal");
  const tab = name => page.locator(`#tabbar [data-route="${name}"]`);
  const submit = label => dialog.getByRole("button", { name: label, exact: true }).click();
  async function detail(name) {
    await tab("collection").click();
    await page.locator('[data-status="全部"]').click();
    await page.getByRole("button", { name: `编辑 ${name}`, exact: true }).click();
  }
  async function sell(expected) {
    await page.getByRole("button", { name: "登记售出", exact: true }).click();
    await dialog.locator('[name="expectedAmount"]').fill(expected);
    await submit("确认保存");
    await expect(dialog).toHaveCount(0);
  }
  async function soldSummary(expected) {
    await tab("collection").click();
    await page.locator('[data-status="全部"]').click();
    await expect(page.locator("[data-pending-revenue]")).toHaveCount(0);
    await page.locator('[data-status="已卖出"]').click();
    await expect(page.locator("[data-pending-revenue] strong")).toHaveText(expected);
  }

  await detail("定金转卖");
  await sell("1200");
  await soldSummary("¥1,200");
  await detail("定金转卖");
  await page.getByRole("button", { name: "登记补款", exact: true }).click();
  await dialog.locator('[name="amount"]').fill("908");
  await submit("保存并结清");
  await expect(dialog).toHaveCount(0);
  await page.getByRole("button", { name: "确认买家收货并入账", exact: true }).click();
  await expect(dialog.locator('[name="amount"]')).toHaveValue("");
  await dialog.locator('[name="amount"]').fill("1180");
  await submit("确认入账");
  await expect(dialog).toHaveCount(0);
  await expect(page.locator(".inv-detail")).toContainText("+¥172");
  await soldSummary("¥0");

  await detail("全款转卖");
  await sell("1200");
  await expect(page.getByRole("button", { name: "登记补款", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "取消售出", exact: true }).click();
  await submit("确认取消售出");
  await expect(dialog).toHaveCount(0);
  await expect(page.locator(".inv-detail-title")).toContainText("待到货");
  await sell("1300");
  await soldSummary("¥1,300");

  await detail("取消定金单");
  await page.getByRole("button", { name: "取消预定", exact: true }).click();
  await submit("确认取消预定");
  await expect(dialog).toHaveCount(0);
  await expect(page.locator(".inv-detail")).toContainText("待商家退款");
  await page.getByRole("button", { name: "登记退款", exact: true }).click();
  await dialog.locator('[name="amount"]').fill("80");
  await submit("确认保存");
  await expect(dialog).toHaveCount(0);
  await expect(page.locator(".inv-detail")).toContainText("实际支出");
  await detail("未付预定");
  await sell("900");
  await page.getByRole("button", { name: "取消售出", exact: true }).click();
  await submit("确认取消售出");
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("button", { name: "登记补款", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "取消预定", exact: true }).click();
  await submit("确认取消预定");
  await expect(dialog).toHaveCount(0);

  const archived = await downloadBackup(page);
  const copy = await pageFor(t, null, 390, false);
  await importArchiveFile(copy, archived);
  await importArchiveFile(copy, archived);
  const records = await stored(copy);
  const investment = globalThis.MiniInvestment;
  const find = id => records.find(record => record.id === id);
  assert.equal(investment.paidCents(find("resale")), 100800);
  assert.equal(find("resale").soldPrice, 1180);
  assert.equal(investment.netPaidCents(find("cancel-order")), 2000);
  assert.equal(investment.paidInPeriodCents([find("cancel-order")], "2026-12"), -8000);
  assert.equal(investment.dueCents(find("no-deposit")), 0);
  assert.equal(investment.pendingPreorderSale(find("full-sale")).expectedAmount, 1300);
});

test("archived sale, purchase date and the initial payment date survive a different device's newer note", async t => {
  const row = { id: "separate-state", name: "合并时保留售出", series: "样品", category: "其他", date: "2026-12-01", purchaseDate: "2026-12-01", status: "已入库", price: 100, paid: 100, paymentLedgerVersion: 1, updatedAt: `${baseDate}T03:00:00Z`, payments: [{ type: "purchase", id: "initial-separate-state", amount: 100, date: "2026-12-01" }] };
  const main = await pageFor(t, { [key]: JSON.stringify([row]) }, 390, false);
  const other = await pageFor(t, null, 390, false);
  await importArchiveFile(other, await downloadBackup(main));
  const edit = async page => {
    await page.locator('#tabbar [data-route="collection"]').click();
    await page.getByRole("button", { name: "编辑 合并时保留售出", exact: true }).click();
    await page.getByRole("button", { name: "编辑资料" }).click();
  };
  await edit(main);
  await main.locator('[data-input-name="date"] input').click();
  await main.locator('.ant-picker-cell-in-view[title="2026-12-02"]').click();
  await main.locator('[data-form-status="已卖出"]').click();
  await main.locator('[name="soldPrice"]').fill("150");
  await main.locator("#formSaveButton").click();
  await expect(main.locator("#toast")).toContainText("收藏已更新");
  await other.clock.setFixedTime(new Date(`${baseDate}T04:10:00Z`));
  await edit(other);
  await other.locator('[name="note"]').fill("另一设备只写备注");
  await other.locator("#formSaveButton").click();
  await expect(other.locator("#toast")).toContainText("收藏已更新");
  const withoutRecentFields = async page => {
    const archive = JSON.parse(await downloadBackup(page));
    for (const field of ["purchaseDate", "status", "arrival"]) delete archive.records[0].fieldUpdatedAt[field];
    return Buffer.from(JSON.stringify(archive));
  };
  const oldSales = await withoutRecentFields(main), oldNote = await withoutRecentFields(other);
  const remote = await downloadBackup(other);
  await importArchiveFile(main, remote);
  await importArchiveFile(other, oldSales);
  const old = await pageFor(t, null, 390, false);
  await importArchiveFile(old, oldSales);
  await importArchiveFile(old, oldNote);
  for (const page of [main, other, old]) {
    const [record] = await stored(page);
    assert.deepEqual([record.status, record.soldPrice, record.purchaseDate, record.payments[0].date, record.note], ["已卖出", 150, "2026-12-02", "2026-12-02", "另一设备只写备注"]);
  }
});

test("the sum of valid payments from multiple backups must remain within the supported range", async t => {
  const source = { id: "limit-merge", name: "累计上限", category: "其他", status: "预定中", date: baseDate, purchaseDate: baseDate, pricePending: true, paymentLedgerVersion: 1, paid: 6000000000 };
  const archive = id => ({ ...source, payments: [{ id, type: "balance", date: baseDate, amount: 6000000000 }] });
  const page = await pageFor(t, { [key]: JSON.stringify([archive("local-payment")]) }, 390, false);
  const before = await page.evaluate(() => operationStore.archive());
  const incoming = { version: 5, records: [archive("other-payment")], operationLogs: [] };
  await beginImport(page, incoming);
  await expect(page.locator("#toast")).toContainText("累计实付超过可记录范围");
  assert.deepEqual(await page.evaluate(() => operationStore.archive()), before);
  const copy = await pageFor(t, null, 390, false);
  await importArchiveFile(copy, await downloadBackup(page));
  assert.equal((await stored(copy))[0].paid, 6000000000);
});

test("savings month drafts are independent and a negative balance dialog can be canceled", async t => {
  const page = await pageFor(t, null, 390, false);
  await page.locator('#tabbar [data-route="savings"]').click();
  await page.locator("#savingsSalary").fill("5200");
  await page.locator("#savingsActual").fill("-50");
  await page.locator("#savingsNote").fill("十二月草稿");
  await page.locator("#savingsNextMonth").click();
  await page.locator("#savingsSalary").fill("4800");
  await page.locator("#savingsPrevMonth").click();
  await expect(page.locator("#savingsSalary")).toHaveValue("5200");
  await expect(page.locator("#savingsActual")).toHaveValue("-50");
  await expect(page.locator("#savingsNote")).toHaveValue("十二月草稿");
  await page.locator("#saveSavingsMonth").click();
  await expect(page.locator(".savings-balance-amount")).toHaveText("-¥50.00");
  await page.locator("#adjustSavingsBalance").click();
  const dialog = page.locator("#savingsBalanceDialog");
  await dialog.getByRole("button", { name: "取消" }).click();
  await expect(dialog).not.toBeVisible();
  await page.locator("#savingsNextMonth").click();
  await expect(page.locator("#savingsSalary")).toHaveValue("4800");
});

test("after importing a monthly saving, the source balance is labeled separately from the local ledger", async t => {
  const page = await pageFor(t, { [savingsKey]: JSON.stringify({ currentBalance: 1000 }) }, 390, false);
  const backup = { version: 5, records: [], operationLogs: [], savings: {
    months: { "2026-12": { salary: 3000, actual: 100, confirmed: true, confirmedAt: `${baseDate}T03:00:00Z` } },
    transactions: [{ id: "other-opening", amount: 500 }, { id: "other-month", type: "monthly_saving", month: "2026-12", amount: 100 }],
    logs: [{ id: "other-log", type: "month", month: "2026-12", title: "来源月份已确认", balance: 600, actual: 100 }],
  } };
  await importArchiveFile(page, Buffer.from(JSON.stringify(backup)));
  await page.locator('#tabbar [data-route="savings"]').click();
  await expect(page.locator(".savings-balance-amount")).toHaveText("¥1,100.00");
  await page.getByRole("tab", { name: "操作日志" }).click();
  await expect(page.locator(".savings-log-item")).toContainText("来源备份余额¥600.00");
  const exported = JSON.parse(await downloadBackup(page));
  assert.equal(exported.savings.logs[0].balanceSource, "backup");
});

test("Chinese business dates agree across life and savings when the device local date is a different year", async t => {
  const page = await pageFor(t, null, 390, false, { timezoneId: "America/Los_Angeles", instant: "2026-12-31T16:30:00Z" });
  await page.locator('#tabbar [data-route="savings"]').click();
  await expect(page.locator("#savingsMonthInput")).toHaveValue("2027-01");
  await page.locator('#tabbar [data-route="life"]').click();
  await page.locator('[data-life-period="month"]').click();
  await expect(page.locator(".life-card-title")).toHaveText("2027 年 01 月生活支出");
  await page.locator("#floatingAdd").click();
  const form = page.locator("#lifeExpenseForm");
  await expect(form.locator('[name="date"]')).toHaveValue("2027-01-01");
  await form.locator('[name="name"]').fill("跨时区支出");
  await form.locator('[name="amount"]').fill("30");
  await page.locator("#formSaveButton").click();
  await expect(page.locator(".life-investment .big-money")).toHaveText("¥30");
});

test("legacy backups are counted and late profile hydration preserves the backup chooser", async t => {
  const record = { id: "legacy-history", name: "旧版快照", series: "样品", category: "其他", date: baseDate, status: "已入库", price: 100 };
  const backupKey = "hangar07-backups-v1:本地镜像";
  const page = await pageFor(t, { [backupKey]: JSON.stringify([{ createdAt: `${baseDate}T03:00:00Z`, payload: JSON.stringify([record]) }]) }, 390, false);
  let release;
  const delayed = new Promise(resolve => { release = resolve; });
  await page.route("**/api-snapshots/app-session.json", async route => {
    await delayed;
    await route.fulfill({ json: { authenticated: true, user: { username: "已加载的账号" } } });
  });
  try {
    await page.reload();
    await page.evaluate(() => window.wanwuReady);
    await expect(page.locator(".data-backup-status")).toContainText("已自动保存 1 个版本");
    await page.locator("#backupHistory").click();
    const dialog = page.locator("#backupHistoryDialog");
    await expect(dialog).toBeVisible();
    release();
    await expect(page.locator("#profileUsername")).toHaveText("已加载的账号");
    await expect(dialog.locator("option")).toContainText("仅收藏 · 1 条");
    await expect(dialog).toBeVisible();
  } finally { release(); }
});

test("editing a legacy collection note preserves monthly expenses and the savings estimate", async t => {
  const legacy = { id: "legacy-expense", name: "旧版藏品", category: "其他", series: "测试厂牌", status: "已入库", price: 100, paid: 100, date: baseDate };
  const page = await pageFor(t, { [key]: JSON.stringify([legacy]) }, 390, false);
  const estimate = async () => {
    await page.locator('#tabbar [data-route="savings"]').click();
    await page.locator("#savingsSalary").fill("1000");
    await expect(page.locator("#savingsEstimate")).toHaveText("¥900.00");
  };
  await estimate();
  await page.locator('#tabbar [data-route="collection"]').click();
  await page.getByRole("button", { name: "编辑 旧版藏品", exact: true }).click();
  await page.getByRole("button", { name: "编辑资料" }).click();
  await page.locator('#collectionForm [name="note"]').fill("仅修改备注");
  await page.locator("#formSaveButton").click();
  await expect(page.locator("#toast")).toContainText("收藏已更新");
  await page.locator('#tabbar [data-route="life"]').click();
  await page.locator('[data-life-period="month"]').click();
  await expect(page.locator(".life-investment .big-money")).toHaveText("¥100");
  await expect(page.locator(".expense-card")).toContainText("按购买日期归账");
  await estimate();
});

test("identical backup imports leave another tab writable and stale imports explain the actual conflict", async t => {
  const record = { id: "revision-item", name: "备份样本", category: "其他", series: "测试厂牌", status: "已入库", date: baseDate, price: 20, paid: 20 };
  const page = await pageFor(t, { [key]: JSON.stringify([record]) }, 390, false);
  const archive = await downloadBackup(page);
  const other = await page.context().newPage();
  await other.goto(page.url());
  await other.evaluate(() => window.wanwuReady);
  const revision = await page.evaluate(() => operationStore.revision);
  await importArchiveFile(page, archive);
  assert.equal(await page.evaluate(() => operationStore.revision), revision);
  await other.locator('#tabbar [data-route="life"]').click();
  await other.locator("#floatingAdd").click();
  await other.locator('#lifeExpenseForm [name="name"]').fill("另一页的新支出");
  await other.locator('#lifeExpenseForm [name="amount"]').fill("10");
  await other.locator("#formSaveButton").click();
  await expect(other.locator("#toast")).toContainText("支出已保存");
  page.once("dialog", dialog => dialog.accept());
  await page.locator("#backupImportFile").setInputFiles({ name: "backup.json", mimeType: "application/json", buffer: archive });
  await expect(page.locator("#toast")).toContainText("其他页面已更新资料，请刷新后再保存");
});

test("life expenses enforce their amount limit and existing over-limit backups can be restored", async t => {
  const page = await pageFor(t, null, 390, false);
  await page.locator('#tabbar [data-route="life"]').click();
  await page.locator("#floatingAdd").click();
  await page.locator('#lifeExpenseForm [name="name"]').fill("历史金额样本");
  const input = page.locator('#lifeExpenseForm [name="amount"]');
  const previousAmount = 10000000001;
  await input.fill(String(previousAmount));
  await page.locator("#formSaveButton").click();
  assert.equal(await input.evaluate(node => node.validity.rangeOverflow), true);
  assert.equal(await page.evaluate(() => operationStore.snapshot.lifeRecords.length), 0);
  await input.fill("20");
  await page.locator("#formSaveButton").click();
  await expect(page.locator("#toast")).toContainText("支出已保存");
  const backup = JSON.parse(await downloadBackup(page));
  backup.lifeRecords[0].amount = previousAmount;
  backup.operationLogs.find(entry => entry.module === "life").amountCents = -previousAmount * 100;
  const copy = await pageFor(t, null, 390, false);
  await importArchiveFile(copy, Buffer.from(JSON.stringify(backup)));
  assert.equal(await copy.evaluate(() => operationStore.snapshot.lifeRecords[0].amount), previousAmount);
});

test("a future expense remains selectable after switching the life ledger to another year", async t => {
  const page = await pageFor(t, null, 390, false);
  await page.locator('#tabbar [data-route="life"]').click();
  await page.locator("#floatingAdd").click();
  await page.locator('#lifeExpenseForm [name="name"]').fill("跨年支出");
  await page.locator('#lifeExpenseForm [name="amount"]').fill("20");
  await page.locator('[data-input-name="date"] input').click();
  await page.locator(".ant-picker-header-next-btn").click();
  await page.locator('.ant-picker-cell-in-view[title="2027-01-02"]').click();
  await page.locator("#formSaveButton").click();
  await expect(page.locator("#toast")).toContainText("支出已保存");
  const years = page.locator("#lifeYearSelect");
  await expect(years).toHaveValue("2027");
  await years.selectOption("2026");
  await expect(page.getByRole("button", { name: "查看 跨年支出" })).toHaveCount(0);
  await years.selectOption("2027");
  await expect(page.getByRole("button", { name: "查看 跨年支出" })).toHaveCount(1);
});

test("saving the displayed cents-only balance leaves the savings ledger unchanged", async t => {
  const page = await pageFor(t, null, 390, false);
  await page.locator('#tabbar [data-route="savings"]').click();
  for (const amount of ["0.10", "0.20"]) {
    await page.locator("#savingsSalary").fill("100");
    await page.locator("#savingsActual").fill(amount);
    await page.locator("#saveSavingsMonth").click();
    await expect(page.locator("#saveSavingsMonth")).toHaveText("编辑本月记录");
    if (amount === "0.10") await page.locator("#savingsNextMonth").click();
  }
  await expect(page.locator(".savings-balance-amount")).toHaveText("¥0.30");
  await page.locator("#adjustSavingsBalance").click();
  const dialog = page.locator("#savingsBalanceDialog");
  await expect(dialog.locator('[name="balance"]')).toHaveValue("0.3");
  await dialog.locator('[name="balance"]').fill("0.30");
  await dialog.getByRole("button", { name: "确认调整" }).click();
  await expect(page.locator("#toast")).toContainText("金额没有变化");
  assert.equal(await page.evaluate(() => operationStore.snapshot.savings.transactions.length), 2);
});

test("replacing a failed cover clears its cached failure without reloading the page", async t => {
  const source = new URL("/assets/brand/missing-cover-fixture.png", origin).href;
  const record = { id: "cover-retry", name: "更换封面样本", category: "其他", series: "测试厂牌", status: "已入库", date: baseDate, price: 20, paid: 20, imageUrl: source };
  const page = await pageFor(t, { [key]: JSON.stringify([record]) }, 390, false);
  const collection = page.locator('#tabbar [data-route="collection"]');
  await collection.click();
  await expect(page.locator(".record-card .image-load-failed")).toBeVisible();
  await page.getByRole("button", { name: "编辑 更换封面样本", exact: true }).click();
  await page.getByRole("button", { name: "编辑资料" }).click();
  await page.locator("#imageFile").setInputFiles({ name: "cover.png", mimeType: "image/png", buffer: Buffer.from(testImage.split(",")[1], "base64") });
  await expect(page.locator("#imagePreview img")).toHaveAttribute("src", /^data:image\/webp/);
  await page.locator("#formSaveButton").click();
  await expect(page.locator("#toast")).toContainText("收藏已更新");
  await collection.click();
  await expect(page.locator(".record-card .record-image img.loaded")).toHaveAttribute("src", /^data:image\/webp/);
});

test("wall generates with a blocked remote cover, reports actual cash and can share again", async t => {
  const source = new URL("/assets/brand/wanwu_mark.png", origin);
  source.hostname = "localhost";
  const record = { id: "wall-cash", name: "仅付定金预定", category: "其他", series: "测试厂牌", status: "预定中", date: baseDate, price: 100, paid: 20, imageUrl: source.href };
  const page = await pageFor(t, { [key]: JSON.stringify([record]) }, 390, false);
  await page.locator('#tabbar [data-route="collection"]').click();
  await expect(page.locator(".record-card img.loaded")).toBeVisible();
  await page.locator('#tabbar [data-route="profile"]').click();
  await page.evaluate(() => {
    window.posterText = [];
    const fillText = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (text, ...args) {
      window.posterText.push(text);
      return fillText.call(this, text, ...args);
    };
    navigator.canShare = () => true;
    navigator.share = () => new Promise(resolve => setTimeout(resolve, 75));
  });
  await page.getByRole("button", { name: "生成收藏墙" }).click();
  await page.locator("#generateWall").click();
  await expect(page.locator("#openWallImage img")).toBeVisible();
  const printed = await page.evaluate(() => window.posterText);
  assert.equal(printed[printed.indexOf("这面墙，花了") + 1], "¥20");
  assert.ok(printed.includes("藏品总价值 ¥100"));
  assert.ok(printed.includes("◇"));
  const save = page.locator("#saveWall");
  for (let count = 0; count < 2; count++) {
    await save.click();
    await expect(save).toBeEnabled();
    await expect(save).toContainText("保存到相册");
  }
});

test("a slower wall job cannot replace the preview for a newer category filter", async t => {
  const records = Array.from({ length: 9 }, (_, index) => ({
    id: "wall-" + index, name: "藏品 " + index, series: "测试厂牌", status: "已入库", date: baseDate,
    category: index === 8 ? "兵人/人偶" : "其他", imageUrl: testImage,
  }));
  const page = await pageFor(t, { [key]: JSON.stringify(records) }, 390, false);
  await page.evaluate(() => {
    const load = loadWallImage;
    let first = true;
    loadWallImage = (url, signal) => {
      if (!first) return load(url, signal);
      first = false;
      return new Promise(resolve => { window.releaseSlowCover = () => load(url, signal).then(resolve); });
    };
  });
  await page.getByRole("button", { name: "生成收藏墙" }).click();
  await page.locator("#generateWall").click();
  await page.waitForFunction(() => typeof window.releaseSlowCover === "function");
  await page.locator("#wallCategory").selectOption("兵人/人偶");
  const image = page.locator("#openWallImage img");
  await expect(image).toBeVisible();
  const url = await image.getAttribute("src");
  await page.evaluate(() => window.releaseSlowCover());
  await expect(image).toHaveAttribute("src", url);
  await expect.poll(() => image.evaluate(node => node.naturalHeight)).toBe(486);
  await expect(page.locator("#wallCategory")).toHaveValue("兵人/人偶");
});

test("savings rejects incomplete and sub-cent input without reversing a recorded deposit", async t => {
  const page = await pageFor(t, null, 390, false);
  await page.locator('#tabbar [data-route="savings"]').click();
  const submit = page.locator("#saveSavingsMonth");
  const actual = page.locator("#savingsActual");
  await page.locator("#savingsSalary").fill("1000");
  await actual.fill("100");
  await submit.click();
  await expect(page.locator(".savings-balance-amount")).toHaveText("¥100.00");
  await submit.click();
  await page.locator("#confirmSavingsEdit").click();
  await actual.fill("");
  await actual.press("-");
  assert.equal(await actual.evaluate(input => input.validity.badInput), true);
  await submit.click();
  await expect(page.locator("#toast")).toContainText("请填写有效的实际储蓄金额");
  await actual.fill("0.005");
  await submit.click();
  await expect(page.locator(".savings-balance-amount")).toHaveText("¥100.00");
  assert.equal(await page.evaluate(() => operationStore.snapshot.savings.transactions.length), 1);
  await actual.fill("");
  await submit.click();
  await expect(page.locator(".savings-balance-amount")).toHaveText("¥0.00");
});

test("dashboard counts multiquantity preorders and attributes cross-month payments to their actual month", async t => {
  const order = {
    id: "cross-month-order", name: "跨月预定", category: "其他", series: "测试", date: "2026-11-30",
    status: "预定中", price: 100, quantity: 3, paymentLedgerVersion: 1,
    payments: [
      { id: "initial-cross-month-order", type: "deposit", date: "2026-11-30", amount: 20 },
      { id: "cross-month-paid", type: "balance", date: baseDate, amount: 80 },
    ],
  };
  const page = await pageFor(t, { [key]: JSON.stringify([order]) }, 390, false);
  await page.locator('#tabbar [data-route="dashboard"]').click();
  await expect(page.locator(".stat-card").first()).toContainText("0 已入库 · 3 预定");
  await expect(page.locator(".stat-card").nth(2).locator("strong")).toHaveText("3");
  await page.locator('[data-dashboard-period="month"]').click();
  await expect(page.locator(".annual-amount strong")).toHaveText("80");
  await expect(page.locator(".trend-total").first()).toHaveText("已支付¥80");
  await page.locator('#tabbar [data-route="life"]').click();
  await page.locator('[data-life-period="month"]').click();
  await expect(page.locator(".life-investment .big-money")).toHaveText("¥80");
});

test("collection form rejects an oversized quantity and old backups retain exact quantities", async t => {
  const page = await pageFor(t, null, 390, false);
  await page.locator('#tabbar [data-route="collection"]').click();
  await page.locator("#floatingAdd").click();
  const form = page.locator("#collectionForm");
  await form.locator('[name="name"]').fill("合法数量");
  await form.locator('[name="series"]').fill("测试");
  const quantity = form.locator('[name="quantity"]');
  const limit = await page.evaluate(() => MiniInvestment.MAX_QUANTITY);
  await quantity.fill(String(limit + 1));
  await page.locator("#formSaveButton").click();
  assert.equal(await quantity.evaluate(input => input.validity.rangeOverflow), true);
  assert.equal((await stored(page)).length, 0);
  await quantity.fill("1");
  await page.locator("#formSaveButton").click();
  await expect(page.locator("#toast")).toContainText("收藏已保存");
  const current = JSON.parse(await downloadBackup(page));
  const legacy = { ...current.records[0], id: "legacy-large-qty", name: "此前保存的大数量", quantity: limit + 1, payments: [], paid: 0 };
  const copy = await pageFor(t, null, 390, false);
  await importArchiveFile(copy, Buffer.from(JSON.stringify({ ...current, records: [...current.records, legacy] })));
  const records = await stored(copy);
  assert.deepEqual(records.map(record => record.quantity), [1, limit + 1]);
});

test("a pending upload stays with its form and cannot attach to another draft", async t => {
  const page = await pageFor(t, null, 390, false);
  await page.evaluate(() => {
    window.uploadResolvers = [];
    const compress = compressImage;
    compressImage = file => new Promise((resolve, reject) => window.uploadResolvers.push(() => compress(file).then(resolve, reject)));
  });
  const tab = page.locator('#tabbar [data-route="collection"]');
  await tab.click();
  await page.locator("#floatingAdd").click();
  const form = page.locator("#collectionForm");
  await form.locator('[name="name"]').fill("草稿 A");
  await form.locator('[name="series"]').fill("测试");
  const file = { name: "cover.png", mimeType: "image/png", buffer: Buffer.from(testImage.split(",")[1], "base64") };
  await page.locator("#imageFile").setInputFiles(file);
  await expect(page.locator("#uploadNote")).toContainText("正在压缩");
  await page.locator("#formSaveButton").click();
  await expect(page.locator("#toast")).toContainText("图片还在压缩");
  await tab.click();
  await page.locator("#floatingAdd").click();
  await form.locator('[name="name"]').fill("草稿 B");
  await form.locator('[name="series"]').fill("测试");
  await page.evaluate(() => window.uploadResolvers.shift()());
  await page.locator("#imageFile").setInputFiles(file);
  await expect(page.locator("#uploadNote")).toContainText("正在压缩");
  await page.locator("#clearImage").click();
  await page.evaluate(() => window.uploadResolvers.shift()());
  await expect(page.locator("#imagePreview img")).toHaveCount(0);
  await page.locator("#formSaveButton").click();
  await expect(page.locator("#toast")).toContainText("收藏已保存");
  assert.deepEqual((await stored(page)).map(({ name, imageUrl }) => [name, imageUrl]), [["草稿 B", ""]]);
});

test("confirming an unknown preorder price preserves the payment plan separately from arrival", async t => {
  const order = {
    id: "price-confirm", name: "确认总价预定", category: "其他", series: "测试", date: baseDate,
    status: "预定中", price: null, pricePending: true, dueDate: "2026-12-18", expectedDate: "2026-12-18",
    expectedMode: "date", paymentLedgerVersion: 1,
    payments: [{ id: "initial-price-confirm", type: "deposit", amount: 30, date: baseDate }],
  };
  const page = await pageFor(t, { [key]: JSON.stringify([order]) }, 390, false);
  await page.locator('#tabbar [data-route="collection"]').click();
  await page.getByRole("button", { name: "编辑 确认总价预定", exact: true }).click();
  await page.getByRole("button", { name: "编辑资料" }).click();
  await expect(page.locator('[data-input-name="arrivalDate"] input')).toHaveValue("");
  await expect(page.locator('[data-input-name="dueDate"] input')).toHaveValue("2026/12/18");
  await page.locator("#togglePricePending").click();
  await page.locator('#collectionForm [name="price"]').fill("30");
  await page.locator("#formSaveButton").click();
  await expect(page.locator(".inv-detail-title")).toContainText("待到货");
  const [saved] = await stored(page);
  assert.equal(saved.dueDate, "2026-12-18");
  assert.equal(saved.arrivalDate, "");
});

test("sale may predate arrival and later payments, but not purchase, and a reversed sale leaves the sold list", async t => {
  const record = {
    id: "sale-chronology", name: "检查售出日期", category: "其他", series: "测试", status: "已入库",
    date: "2026-11-29", purchaseDate: "2026-11-29", arrivalCompletedDate: baseDate, price: 100, paymentLedgerVersion: 1,
    payments: [{ id: "initial-sale-chronology", type: "deposit", amount: 20, date: "2026-11-29" },
      { id: "sale-chronology-payment", type: "balance", amount: 80, date: "2026-12-02" }],
  };
  const page = await pageFor(t, { [key]: JSON.stringify([record]) }, 390, false);
  await page.locator('#tabbar [data-route="collection"]').click();
  await page.getByRole("button", { name: "编辑 检查售出日期", exact: true }).click();
  await page.getByRole("button", { name: "加入闲鱼待卖", exact: true }).click();
  const dialog = page.locator("dialog.inv-modal");
  await dialog.locator('[name="status"]').selectOption("sold");
  await dialog.locator('[name="soldPrice"]').fill("120");
  await dialog.locator('[name="soldDate"]').fill("2026-11-28");
  await dialog.getByRole("button", { name: "确认保存" }).click();
  await expect(dialog.locator(".inv-form-error")).toContainText("售出日期不能早于购买日期");
  await dialog.locator('[name="soldDate"]').fill("2026-12-01");
  await dialog.getByRole("button", { name: "确认保存" }).click();
  await expect(page.locator(".inv-detail-title")).toContainText("已卖出");
  await page.getByRole("button", { name: "编辑资料" }).click();
  await page.getByRole("button", { name: "仍在收藏" }).click();
  await page.locator("#formSaveButton").click();
  await expect(page.locator(".inv-detail-title")).toContainText("已入库");
  const [saved] = await stored(page);
  assert.deepEqual([saved.sale, saved.soldDate, saved.soldPrice], [null, "", null]);
  await page.locator('#tabbar [data-route="investment"]').click();
  await page.locator('[data-inv-more="sale"]').click();
  const filter = page.locator('[data-inv-filter="sale"]');
  await filter.locator('[name="status"]').selectOption("sold");
  await filter.getByRole("button", { name: "筛选", exact: true }).click();
  await expect(page.locator(".inv-notes-list")).not.toContainText("检查售出日期");
});

test("operation log searches and type filters find imported batch details across modules", async t => {
  const page = await pageFor(t, null, 390, false);
  const record = { id: "import-search", name: "批量导入的专用名称", category: "其他", status: "已入库", date: baseDate, price: 0 };
  await importArchiveFile(page, Buffer.from(JSON.stringify({ version: 5, records: [record], operationLogs: [] })));
  await page.locator("#openOperationLogs").click();
  const list = page.locator("#operationList");
  await expect(list).toContainText("合并导入");
  await expect(list).not.toContainText(record.name);
  const search = page.locator("#operationSearchForm");
  await search.locator("input").fill(record.name);
  await search.getByRole("button", { name: "搜索", exact: true }).click();
  await expect(list).toContainText(record.name);
  await search.locator("input").fill("");
  await search.getByRole("button", { name: "搜索", exact: true }).click();
  await expect(list).not.toContainText(record.name);
  await page.locator("[data-op-filter]").click();
  const filter = page.locator("#operationFilterDialog");
  await filter.locator('[name="type"]').selectOption("create");
  await filter.getByRole("button", { name: "应用筛选" }).click();
  await expect(list).toContainText(record.name);
});

test("profile restores five backup actions and one clear action with backup and savings preservation", async (t) => {
  const real = { id: "profile-real", name: "原始收藏", category: "其他", series: "用户原有", status: "已入库", price: 25, paid: 25, date: baseDate, purchaseDate: baseDate, imageUrl: testImage };
  const life = [{ id: "profile-life", name: "午餐", amount: 18, category: "食", date: baseDate, imageUrl: testImage }];
  const savings = { currentBalance: 1234, months: {}, transactions: [{ id: "opening", type: "opening_balance", amount: 1234, title: "期初存款" }], logs: [] };
  const page = await pageFor(t, { [key]: JSON.stringify([real]), [lifeKey]: JSON.stringify(life), [savingsKey]: JSON.stringify(savings) }, 390, false);
  assert.deepEqual(await page.locator('.data-actions button').evaluateAll(buttons => buttons.map(button => button.id)), ['exportBackup', 'copyBackup', 'importBackup', 'restorePrevious', 'reloadCollectionImages', 'openOperationLogs']);
  await expect(page.locator('.clear-test-data')).toHaveCount(1); await expect(page.locator('.clear-test-data b')).toHaveText('一键清空测试数据');
  await expect(page.locator('#writeInvestmentTestData, .inv-test-tools')).toHaveCount(0);
  const before = await stored(page);
  const savingsBefore = await page.evaluate(() => structuredClone(state.savings));
  page.once('dialog', dialog => dialog.dismiss()); await page.locator('#clearTestData').click(); assert.deepEqual(await stored(page), before);
  page.once('dialog', dialog => dialog.accept()); await page.locator('#clearTestData').click();
  assert.deepEqual(await stored(page), []); assert.deepEqual(await page.evaluate(key => JSON.parse(localStorage.getItem(key)), lifeKey), []);
  assert.deepEqual(await page.evaluate(key => JSON.parse(localStorage.getItem(key)), savingsKey), savingsBefore);
  await page.reload(); await expect(page.locator('.data-actions button')).toHaveCount(6); assert.deepEqual(await stored(page), []);
  page.once('dialog', dialog => dialog.accept()); await page.locator('#restorePrevious').click();
  await expect.poll(() => stored(page)).toMatchObject(before);
  const restored = await page.evaluate(async () => (await operationStore.archive()).snapshot);
  expect(restored.lifeRecords).toMatchObject(life);
  expect(restored.records).toMatchObject([real]);
  const download = page.waitForEvent('download'); await page.locator('#exportBackup').click(); assert.match((await download).suggestedFilename(), /backup.*\.json/);
  await page.locator('.data-vault').scrollIntoViewIfNeeded(); await page.screenshot({ path: `${output}/profile-restored-390.png` });
});

test('editing a purchase date updates its initial payment and the exported file can be imported', async t => {
  const page = await pageFor(t, null, 390, false);
  await page.locator('#tabbar [data-route="collection"]').click();
  await page.locator('#floatingAdd').click();
  await page.locator('#collectionForm [name="name"]').fill('跨日修改藏品');
  await page.locator('#collectionForm [name="series"]').fill('测试厂牌');
  await page.locator('#collectionForm [name="price"]').fill('100');
  await page.locator('[data-input-name="date"] input').click();
  await page.locator('.ant-picker-cell-in-view[title="2026-12-02"]').click();
  await page.locator('#formSaveButton').click();
  await expect(page.locator('#toast')).toContainText('收藏已保存');
  await page.getByRole('button', { name: '编辑 跨日修改藏品', exact: true }).click();
  await page.getByRole('button', { name: '编辑资料' }).click();
  await page.locator('[data-input-name="date"] input').click();
  await page.locator(`.ant-picker-cell-in-view[title="${baseDate}"]`).click();
  await page.locator('#formSaveButton').click();
  await expect(page.locator('#toast')).toContainText('收藏已更新');
  const backup = await downloadBackup(page);
  const copy = await pageFor(t, null, 390, false);
  await importArchiveFile(copy, backup);
  const [record] = await stored(copy);
  assert.equal(record.purchaseDate, baseDate);
  assert.equal(record.payments[0].date, baseDate);
  assert.equal(record.paid, 100);
});

test('backup merge preserves two similar expenses, newer savings, and intentionally cleared notes', async t => {
  const page = await pageFor(t, null, 390, false);
  const tab = route => page.locator(`#tabbar [data-route="${route}"]`).click();
  await tab('life');
  for (let index = 0; index < 2; index++) {
    await page.locator('#floatingAdd').click();
    await page.locator('#lifeExpenseForm [name="name"]').fill('同日早餐');
    await page.locator('#lifeExpenseForm [name="amount"]').fill('12.50');
    await page.locator('#lifeExpenseForm [name="note"]').fill('旧备注');
    await page.locator('#formSaveButton').click();
    await expect(page.locator('#pageTitle')).toHaveText('生活记账');
  }
  const confirmSavings = async amount => {
    await page.locator('#savingsSalary').fill('1000');
    await page.locator('#savingsActual').fill(amount);
    await page.locator('#saveSavingsMonth').click();
    await expect(page.locator('#saveSavingsMonth')).toHaveText('编辑本月记录');
  };
  await tab('savings');
  await confirmSavings('100');
  const old = await downloadBackup(page);
  await page.clock.setFixedTime(new Date(`${baseDate}T04:00:02Z`));
  await tab('savings');
  await page.locator('#savingsNextMonth').click();
  await confirmSavings('200');
  await tab('life');
  await page.getByRole('button', { name: '查看 同日早餐' }).first().click();
  await page.locator('#lifeExpenseForm [name="note"]').fill('');
  await page.locator('#formSaveButton').click();
  await expect(page.locator('#toast')).toContainText('支出已更新');
  await importArchiveFile(page, old);
  const local = await page.evaluate(() => operationStore.snapshot);
  assert.equal(local.lifeRecords.filter(record => record.note === '').length, 1);
  assert.equal(local.savings.currentBalance, 300);
  assert.equal(Object.keys(local.savings.months).length, 2);

  const copy = await pageFor(t, null, 390, false);
  await importArchiveFile(copy, old);
  await copy.locator('#tabbar [data-route="life"]').click();
  await expect(copy.getByRole('button', { name: '查看 同日早餐' })).toHaveCount(2);
  await expect(copy.locator('.life-investment .big-money')).toHaveText('¥25');
});

test('life search preserves focus and its collection expense opens the original record', async t => {
  const name = 'RX-78 测试藏品';
  const real = { id: 'actual-record', name, category: '其他', series: '测试系列', status: '已入库', date: baseDate, price: 100, paid: 100, paymentLedgerVersion: 1, payments: [{ id: 'initial-actual-record', type: 'purchase', amount: 100, date: baseDate }] };
  const page = await pageFor(t, { [key]: JSON.stringify([real]) }, 390, false);
  await page.locator('#tabbar [data-route="life"]').click();
  const search = page.locator('#lifeSearch');
  await search.fill('找不到的条目');
  await expect(page.locator('.expense-card')).toHaveCount(0);
  await expect(search).toBeFocused();
  await search.fill('X');
  await expect(page.getByRole('button', { name: `查看 ${name}` })).toBeVisible();
  await expect(search).toBeFocused();
  await page.keyboard.type('-78');
  await expect(search).toHaveValue('X-78');
  await page.getByRole('button', { name: `查看 ${name}` }).click();
  await expect(page.locator('#pageTitle')).toHaveText('藏品详情');
  await page.getByRole('button', { name: '编辑资料' }).click();
  await expect(page.locator('#collectionForm [name="name"]')).toHaveValue(name);
  await page.locator('#collectionForm [name="note"]').fill('通过生活账单进入');
  await page.locator('#formSaveButton').click();
  await expect(page.locator('#toast')).toContainText('收藏已更新');
  assert.deepEqual((await stored(page)).map(record => record.id), [real.id]);
});

test('profile avatar picker saves a valid photo and persists across reload', async t => {
  const page = await pageFor(t, null, 390, false);
  const choosing = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: '更换头像' }).click();
  await (await choosing).setFiles({ name: '头像.png', mimeType: 'image/png', buffer: Buffer.from(testImage.split(',')[1], 'base64') });
  const photo = page.getByAltText('当前头像');
  await expect(photo).toBeVisible();
  const src = await photo.getAttribute('src');
  assert.match(src, /^data:image\/webp;/);
  await page.reload();
  await expect(photo).toHaveAttribute('src', src);
});

test("empty app includes six tabs, three board sections and both empty-calendar paths", async (t) => {
  const page = await pageFor(t);
  assert.equal(await page.locator("#tabbar button").count(), 6);
  await page.locator('[data-route="dashboard"]').click();
  await expect(page.locator(".inv-recent")).toContainText("近期没有待处理事项");
  await page.locator('[data-inv-more="calendar-dashboard"]').click();
  await expect(page.locator("#pageTitle")).toHaveText("投资记录");
  await expect(page.locator("#tabbar")).toBeVisible();
  await page.locator("#headerBack").click();
  await expect(page.locator("#pageTitle")).toHaveText("总览");
  await page.locator('[data-route="investment"]').click();
  assert.deepEqual(await page.locator(".inv-page > .inv-panel > header h2").allTextContents(), ["预定待办", "闲鱼待卖", "投资日历"]);
  await expect(page.locator(".inv-schedule")).toHaveCount(0);
  await page.locator('[data-inv-more="calendar-board"]').click();
  await expect(page.locator(".inv-schedule")).toHaveCount(1);
});

test('operation logs: create and payment -80, safe read-only detail, filters and return preserve the list', async t => {
  const page = await pageFor(t, null, 390, false);
  await page.locator('#openOperationLogs').click(); await expect(page.locator('#operationList')).toContainText('还没有操作日志');
  await page.locator('#tabbar [data-route="collection"]').click(); await page.locator('#floatingAdd').click();
  const form = page.locator('#collectionForm'); await form.locator('[name=name]').fill('操作日志验收收藏'); await form.locator('[name=series]').fill('BANDAI');
  await page.getByRole('button', { name: '预定中', exact: true }).click();
  await form.locator('[name=price]').fill('500');
  await form.locator('[name=preorderChannel]').selectOption('淘宝');
  await form.locator('[name=paymentStatus]').selectOption('paid');
  await form.locator('[name=depositAmount]').fill('120');
  await form.locator('[name=date]').evaluate(input => { input.value = '2026-12-01'; input.dispatchEvent(new Event('change')); });
  await page.locator('#formSaveButton').click(); await expect(form).toHaveCount(0);
  const created = await page.evaluate(() => operationStore.all()); assert.equal(created.operationLogs.length, 1); assert.equal(created.operationLogs[0].amountCents, -12000);
  await page.locator('[data-record-id]').first().click(); await page.getByRole('button', { name: '登记补款', exact: true }).click();
  await page.locator('dialog [name=amount]').fill('80'); await page.locator('dialog [name=explanation]').fill('<img src=x onerror="window.logInjected=1">第二次补款');
  await page.locator('dialog button[type=submit]').click(); await expect(page.locator('dialog')).toHaveCount(0);
  await page.locator('#tabbar [data-route="profile"]').click(); await page.locator('#openOperationLogs').click(); await expect(page.locator('.op-row')).toHaveCount(2);
  await page.locator('.op-row').first().click(); await expect(page.locator('#pageTitle')).toHaveText('日志详情'); await expect(page.locator('.op-detail-money')).toHaveText('−¥80.00');
  await expect(page.locator('#operationDetail')).toContainText('第二次补款'); await expect(page.locator('#operationDetail')).toContainText('剩余待补'); assert.equal(await page.evaluate(() => window.logInjected), undefined);
  await page.screenshot({ path: `${output}/operation-payment-detail-390.png` });
  await page.locator('#headerBack').click(); await expect(page.locator('.op-row')).toHaveCount(2);
  await page.locator('[data-op-filter]').click(); await page.locator('#operationFilterDialog [name=type]').selectOption('payment'); await page.getByRole('button', { name: '应用筛选', exact: true }).click();
  await expect(page.locator('.op-row')).toHaveCount(1); await page.locator('.op-row').click(); await page.locator('#headerBack').click(); await expect(page.locator('.op-row')).toHaveCount(1);
  await page.locator('[data-op-reset]').click(); await expect(page.locator('.op-row')).toHaveCount(2);
  await page.locator('#operationSearch').fill('不存在的内容'); await page.locator('#operationSearchForm button').click(); await expect(page.locator('#operationList')).toContainText('没有匹配');
  assert.equal((await page.evaluate(() => operationStore.all())).operationLogs.length, 2);
  await page.evaluate(async () => { state.records[0].updatedAt = new Date().toISOString(); await saveRecords('无内容变化'); });
  assert.equal((await page.evaluate(() => operationStore.all())).operationLogs.length, 2);
});

test('operation log pagination, image snapshots, deleted entities and narrow layouts remain usable', async t => {
  const page = await pageFor(t, null, 390, false);
  await page.evaluate(async () => {
    for (let index = 0; index < 35; index++) {
      state.lifeRecords.unshift({ id: `log-${index}`, name: `日志分页验收-${index}`, category: '食', amount: index + 1, date: '2026-12-03' });
      if (!await saveLifeRecords('新增生活支出')) throw Error('fixture save failed');
    }
  });
  await page.locator('#openOperationLogs').click(); await expect(page.locator('.op-row')).toHaveCount(30); await page.locator('[data-op-more]').click(); await expect(page.locator('.op-row')).toHaveCount(35);
  await page.locator('.op-row').nth(28).click(); await expect(page.locator('#operationDetail .op-panel')).toHaveCount(2); await page.locator('#headerBack').click(); await expect(page.locator('.op-row')).toHaveCount(35);
  await expect.poll(() => page.locator('#pageContent').evaluate(element => element.scrollTop)).toBeGreaterThan(300);
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 }); assert.equal(await page.locator('#pageContent').evaluate(element => element.scrollWidth <= element.clientWidth), true);
  }
  await page.locator('#pageContent').evaluate(element => element.scrollTop = 0); await page.screenshot({ path: `${output}/operation-list-390.png` });
  const deletion = await page.evaluate(async () => { const removed = state.lifeRecords.pop(); await saveLifeRecords('删除生活支出'); return (await operationStore.all()).operationLogs.find(entry => entry.type === 'delete' && entry.entityId === removed.id); });
  await page.evaluate(id => navigate('operation-detail', { id }), deletion.id); await expect(page.locator('#operationDetail')).toContainText('关联资料已删除');
  await expect(page.locator('[data-op-related]')).toHaveCount(0); await expect(page.locator('#operationDetail')).toContainText('删除前的资料');
});

test('data and logs commit together; failed mirror or IndexedDB writes and stale tabs cannot create phantom logs', async t => {
  const page = await pageFor(t, null, 390, false);
  await page.evaluate(async () => { state.lifeRecords = [{ id: 'atomic', name: '原支出', amount: 18, category: '食', date: '2026-12-03' }]; await saveLifeRecords(); });
  const initial = await page.evaluate(() => operationStore.archive());
  for (const failure of ['mirror', 'indexedDB']) {
    const result = await page.evaluate(async failure => {
      const set = Storage.prototype.setItem, put = IDBObjectStore.prototype.put;
      if (failure === 'mirror') Storage.prototype.setItem = function (key, value) { if (key === LIFE_STORAGE_KEY) throw Error('模拟镜像写入失败'); return set.call(this, key, value); };
      else IDBObjectStore.prototype.put = function (...args) { if (this.name === 'state') throw Error('模拟主存储写入失败'); return put.apply(this, args); };
      try { state.lifeRecords[0].amount = 99; return await saveLifeRecords(); }
      finally { Storage.prototype.setItem = set; IDBObjectStore.prototype.put = put; }
    }, failure);
    assert.equal(result, false); assert.deepEqual(await page.evaluate(() => operationStore.archive()), initial); assert.equal(await page.evaluate(key => JSON.parse(localStorage.getItem(key))[0].amount, lifeKey), 18);
  }
  const second = await page.context().newPage(); await second.goto(page.url()); await second.evaluate(() => window.wanwuReady);
  await page.evaluate(async () => { state.lifeRecords[0].amount = 20; await saveLifeRecords(); });
  const stale = await second.evaluate(async () => { state.lifeRecords[0].amount = 80; return await saveLifeRecords(); }); assert.equal(stale, false);
  await second.reload(); await second.evaluate(() => window.wanwuReady); assert.equal(await second.evaluate(() => state.lifeRecords[0].amount), 20);
  assert.equal((await second.evaluate(() => operationStore.all())).operationLogs.length, 2); await second.close();
});

test('log archives round-trip with image references, deduplicate, reject conflicting history, and survive clear/restore', async t => {
  const page = await pageFor(t, null, 390, false);
  await page.evaluate(async () => { state.lifeRecords = [{ id: 'image-log', name: '有凭证的支出', category: '食', amount: 30, date: '2026-12-03', imageUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l2kAAAAASUVORK5CYII=' }]; await saveLifeRecords(); });
  const archive = await page.evaluate(() => buildDataArchive()); assert.equal(archive.version, 6); assert.equal(archive.operationAssets.length, 1);
  await page.locator('#openOperationLogs').click(); await page.locator('.op-row').click(); await expect(page.locator('.op-image')).toHaveCount(1);
  const copy = await pageFor(t, null, 390, false);
  const importFile = async data => {
    await beginImport(copy, data);
    await expect(copy.locator('#importPage h2')).toHaveText(/导入完成|无冲突记录已导入|有待处理的冲突/);
    await copy.locator('#tabbar [data-route="profile"]').click();
  };
  await importFile(archive); const first = await copy.evaluate(() => operationStore.archive()); assert.equal(first.snapshot.lifeRecords.length, 1); assert.equal(first.operationAssets.length, 1);
  await importFile(archive); assert.equal((await copy.evaluate(() => operationStore.all())).operationLogs.length, first.operationLogs.length);
  const corrupted = structuredClone(archive); corrupted.lifeRecords[0].name = '不应保存的篡改'; corrupted.operationLogs[0].amountCents = -99900;
  await copy.locator('#toast').evaluate(element => element.textContent = ''); await importFile(corrupted);
  assert.deepEqual(await copy.evaluate(() => operationStore.archive()), first);
  copy.once("dialog", dialog => dialog.accept());
  await copy.locator('#clearTestData').click(); await copy.waitForFunction(() => !operationSaving); assert.equal(await copy.evaluate(() => state.lifeRecords.length), 0);
  const cleared = await copy.evaluate(() => operationStore.all()); assert.ok(cleared.operationLogs.some(entry => entry.type === 'clear')); assert.ok(cleared.operationLogs.some(entry => entry.id === archive.operationLogs[0].id));
  copy.once("dialog", dialog => dialog.accept());
  await copy.locator('#restorePrevious').click(); await expect(copy.locator('#toast')).toContainText('已恢复上版'); assert.equal(await copy.evaluate(() => state.lifeRecords.length), 1);
  assert.ok((await copy.evaluate(() => operationStore.all())).operationLogs.some(entry => entry.type === 'restore'));
  await copy.locator('#openOperationLogs').click(); await expect(copy.locator('.op-row')).not.toHaveCount(0); const parent = await copy.evaluate(async () => (await operationStore.all()).operationLogs.find(entry => entry.type === 'restore'));
  await copy.evaluate(id => navigate('operation-detail', { id }), parent.id); await expect(copy.locator('.op-batch .op-row')).not.toHaveCount(0); await copy.screenshot({ path: `${output}/operation-batch-detail-390.png` });
});

test('life, monthly savings, manual balances and category controls log saved changes and skip unchanged UI actions', async t => {
  const page = await pageFor(t, null, 390, false);
  const logs = () => page.evaluate(async () => (await operationStore.all()).operationLogs);
  await page.locator('#tabbar [data-route=life]').click(); await page.locator('#floatingAdd').click();
  await page.locator('#lifeExpenseForm [name=name]').fill('午餐'); await page.locator('#lifeExpenseForm [name=amount]').fill('30'); await page.locator('#formSaveButton').click(); await expect(page.locator('#lifeExpenseForm')).toHaveCount(0);
  assert.equal((await logs()).length, 1);
  await page.locator('[data-expense-id][data-expense-source=life]').click(); await expect(page.locator('#pageTitle')).toHaveText('修改支出');
  await page.locator('#lifeExpenseForm [name=amount]').fill('40'); await page.locator('#formSaveButton').click(); await expect(page.locator('#lifeExpenseForm')).toHaveCount(0);
  assert.equal((await logs()).length, 2); assert.equal((await logs()).find(entry => entry.type === 'edit').amountCents, null);
  await page.locator('#tabbar [data-route=savings]').click(); await page.locator('#savingsSalary').fill('5000'); await page.locator('#savingsActual').fill('1000'); await page.locator('#saveSavingsMonth').click();
  await expect(page.locator('#saveSavingsMonth')).toHaveText('编辑本月记录'); assert.equal((await logs()).length, 3);
  const month = (await logs()).find(entry => entry.module === 'savings'); assert.equal(month.after.预计储蓄, 4960); assert.equal(month.amountCents, 100000);
  await page.locator('#saveSavingsMonth').click(); await page.locator('#confirmSavingsEdit').click(); await page.locator('#savingsActual').fill('1200'); await page.locator('#saveSavingsMonth').click(); await expect(page.locator('#saveSavingsMonth')).toHaveText('编辑本月记录');
  assert.equal((await logs()).length, 4); assert.ok((await logs()).some(entry => entry.amountCents === 20000));
  await page.locator('#saveSavingsMonth').click(); await page.locator('#confirmSavingsEdit').click(); await page.locator('#saveSavingsMonth').click(); await expect(page.locator('#toast')).toContainText('内容没有变化'); assert.equal((await logs()).length, 4);
  await page.locator('#adjustSavingsBalance').click(); await page.locator('#savingsBalanceForm [name=balance]').fill('1500'); await page.locator('#savingsBalanceForm button[value=default]').click(); await expect(page.locator('#savingsBalanceDialog')).not.toBeVisible();
  assert.equal((await logs()).length, 5); assert.ok((await logs()).some(entry => entry.entityId === 'balance' && entry.amountCents === 30000));
  await page.locator('#tabbar [data-route=collection]').click(); await page.locator('#manageCategories').click(); await page.locator('[data-category-move="1"]').first().click();
  await expect.poll(async () => (await logs()).length).toBe(6); await page.locator('#closeCategoryManager').click();
  await page.locator('#tabbar [data-route=profile]').click(); await page.locator('#toggleSavingsPrivacy').click(); await page.locator('#reloadCollectionImages').click(); assert.equal((await logs()).length, 6);
  await page.locator('#openOperationLogs').click(); await expect(page.locator('.op-row')).toHaveCount(6); await page.locator('[data-op-filter]').click();
  await page.locator('#operationFilterDialog [name=module]').selectOption('savings'); await page.locator('#operationFilterDialog [name=from]').fill('2026-12-01'); await page.locator('#operationFilterDialog [name=to]').fill('2026-12-04');
  await page.screenshot({ path: `${output}/operation-filter-390.png` }); await page.getByRole('button', { name: '应用筛选', exact: true }).click(); await expect(page.locator('.op-row')).toHaveCount(3);
  const before = (await logs()).length; const download = page.waitForEvent('download'); await page.locator('[data-op-export]').click(); assert.match((await download).suggestedFilename(), /operation-logs/); assert.equal((await logs()).length, before);
});

test('legacy missing timestamps stay unknown and schema upgrades retain existing log IDs and snapshots', async t => {
  const seed = { [savingsKey]: JSON.stringify({ currentBalance: 200, transactions: [{ id: 'old-opening', amount: 200, type: 'opening_balance' }], logs: [{ id: 'old-log', type: 'manual', title: '旧的存款调整', balanceBefore: 0, balanceAfter: 200 }] }) };
  const page = await pageFor(t, seed, 390, false); const archive = await page.evaluate(() => operationStore.archive());
  assert.equal(archive.operationLogs.length, 1); assert.equal(archive.operationLogs[0].occurredAt, ''); assert.equal(archive.operationLogs[0].entityId, 'balance');
  await page.locator('#openOperationLogs').click(); await expect(page.locator('.op-row')).toHaveCount(1); await page.locator('.op-row').click(); await expect(page.locator('#operationDetail')).toContainText('操作时间未知');
  await page.evaluate(async archive => {
    operationStore.db.close();
    await new Promise((resolve, reject) => { const request = indexedDB.deleteDatabase('wanwu-operation-journal-v1'); request.onsuccess = resolve; request.onerror = reject; });
    const db = await new Promise((resolve, reject) => { const request = indexedDB.open('wanwu-operation-journal-v1', 1); request.onupgradeneeded = () => { const db = request.result; db.createObjectStore('state', { keyPath: 'id' }); db.createObjectStore('assets', { keyPath: 'id' }); const events = db.createObjectStore('events', { keyPath: 'id' }); events.createIndex('chronology', ['sortAt', 'id']); events.createIndex('parent', 'parentId'); }; request.onsuccess = () => resolve(request.result); request.onerror = reject; });
    await new Promise((resolve, reject) => { const tx = db.transaction(['state', 'events'], 'readwrite'); tx.objectStore('state').put({ id: 'current', revision: 1, snapshot: archive.snapshot }); for (const { sequence, ...entry } of archive.operationLogs) tx.objectStore('events').put(entry); tx.oncomplete = resolve; tx.onabort = reject; }); db.close();
  }, archive);
  await page.reload(); await page.evaluate(() => window.wanwuReady); const migrated = await page.evaluate(() => operationStore.archive());
  assert.deepEqual(migrated.snapshot, archive.snapshot); assert.equal(migrated.operationLogs.length, 1); assert.equal(migrated.operationLogs[0].id, archive.operationLogs[0].id); assert.equal(migrated.operationLogs[0].occurredAt, '');
});
test("every registered page level keeps all six navigation items visible and reserves space for form saves", async (t) => {
  const page = await pageFor(t);
  await writeFixtures(page);
  await page.locator("#toast").evaluate((node) => node.classList.remove("show"));
  const base = page.url().split("#")[0];
  const routes = await page.evaluate(() => ROUTES);
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    for (const route of routes) {
      const params = route === "record-detail" ? "?id=wanwu-fixture-p02&kind=preorder" : "";
      await page.goto(`${base}#/${route}${params}`);
      await page.waitForFunction((route) => state.route === route || ["investment-calendar", "monthly-investment"].includes(route) && state.route === "investment-records", route, { timeout: 5000 });
      const tabs = page.locator("#tabbar");
      await expect(tabs).toBeVisible();
      assert.deepEqual(await tabs.locator("button span").allTextContents(), ["生活", "总览", "收藏", "投资看板", "储蓄", "我的"]);
      for (const button of await tabs.locator("button").all()) await expect(button).toBeInViewport();
      const tabBox = await tabs.boundingBox();
      const contentBox = await page.locator("#pageContent").boundingBox();
      assert.ok(contentBox.y + contentBox.height <= tabBox.y + 1, `${width}px ${route}: content overlaps navigation`);
      if (["add", "life-add"].includes(route)) {
        await expect(page.locator("#formSaveButton")).toBeInViewport();
        const saveBox = await page.locator("#formSaveBar").boundingBox();
        assert.ok(saveBox.y + saveBox.height <= tabBox.y + 1, `${width}px ${route}: save overlaps navigation`);
        assert.ok(contentBox.y + contentBox.height <= saveBox.y + 1, `${width}px ${route}: content overlaps save`);
        await page.locator("#pageContent").evaluate((node) => node.scrollTo(0, node.scrollHeight));
        await page.screenshot({ path: `${output}/persistent-navigation-${route}-${width}.png` });
      }
      await expect(tabs.locator("[aria-current=page]")).toHaveCount(1);
      assert.ok(await page.locator(".phone-shell").evaluate((node) => node.scrollWidth <= node.clientWidth + 1), `${width}px ${route}: horizontal overflow`);
    }
  }
});
test("nested pages retain their entry tab highlight and the persistent menu can switch sections", async (t) => {
  const page = await pageFor(t);
  await writeFixtures(page);
  await page.locator('#tabbar [data-route="dashboard"]').click();
  await page.locator('[data-trend-month="12"]').click();
  await page.locator("[data-trend-more]").click();
  await expect(page.locator('#tabbar [data-route="dashboard"]')).toHaveAttribute("aria-current", "page");
  await page.locator(".monthly-list .trend-detail-row").first().click();
  await expect(page.locator('#tabbar [data-route="dashboard"]')).toHaveAttribute("aria-current", "page");
  await page.reload();
  await expect(page.locator('#tabbar [data-route="dashboard"]')).toHaveAttribute("aria-current", "page");
  await page.locator('#tabbar [data-route="investment"]').click();
  await page.locator('[data-inv-more="preorder"]').click();
  await expect(page.locator('#tabbar [data-route="investment"]')).toHaveAttribute("aria-current", "page");
  await page.locator(".inv-notes-list .inv-note").first().click();
  await page.getByRole("button", { name: "编辑资料", exact: true }).click();
  await expect(page.locator('#tabbar [data-route="investment"]')).toHaveAttribute("aria-current", "page");
  await expect(page.locator("#formSaveButton")).toBeVisible();
  await page.locator('#tabbar [data-route="life"]').click();
  await expect(page.locator("#pageTitle")).toHaveText("生活记账");
  await expect(page.locator("#formSaveBar")).not.toBeVisible();
  await expect(page.locator('#tabbar [data-route="life"]')).toHaveAttribute("aria-current", "page");
  await page.locator('#tabbar [data-route="profile"]').click();
  await page.locator('[data-go="collection-wall"]').click();
  await expect(page.locator("#pageTitle")).toHaveText("我的收藏墙");
  await expect(page.locator('#tabbar [data-route="profile"]')).toHaveAttribute("aria-current", "page");
  await page.locator('#tabbar [data-route="savings"]').click();
  await expect(page.locator("#pageTitle")).toHaveText("储蓄");
  await expect(page.locator('#tabbar [data-route="savings"]')).toHaveAttribute("aria-current", "page");
});
test("test writer preserves real/life/savings data, repeats without duplicates and cleans only fixtures", async (t) => {
  const real = { id: "real-one", name: "原始收藏", category: "其他", series: "用户原有", status: "已入库", price: 25, paid: 25, date: "2026-10-01" };
  const seed = { [key]: JSON.stringify([real]), [lifeKey]: JSON.stringify([{ id: "life-real", name: "原有支出", amount: 18, category: "食", date: baseDate }]), [savingsKey]: JSON.stringify({ currentBalance: 1234, months: {}, transactions: [{ id: "opening", type: "opening_balance", amount: 1234, title: "期初存款" }], logs: [] }) };
  const page = await pageFor(t, seed);
  const migrated = await stored(page);
  const migratedSavings = await page.evaluate(key => localStorage.getItem(key), savingsKey);
  page.on("dialog", (dialog) => dialog.accept());
  await writeFixtures(page);
  assert.equal((await stored(page)).length, 44);
  assert.equal(await page.evaluate((key) => localStorage.getItem(key), lifeKey), seed[lifeKey]);
  assert.equal(await page.evaluate((key) => localStorage.getItem(key), savingsKey), migratedSavings);
  await writeFixtures(page);
  assert.equal((await stored(page)).length, 44);
  await page.locator("#clearInvestmentTestData").click();
  assert.deepEqual(await stored(page), migrated);
  assert.ok(await page.evaluate((key) => localStorage.getItem(key), checkpointKey));
  await page.locator("#restoreInvestmentTestData").click();
  await expect(page.locator("#restoreInvestmentTestData")).toBeDisabled();
  assert.deepEqual(await stored(page), migrated);
});
test("three/four previews stay capped, full lists contain overflow, and calendar has two shared entrances", async (t) => {
  const page = await pageFor(t);
  await writeFixtures(page, "four");
  await page.locator('[data-route="investment"]').click();
  assert.equal(await page.locator('.inv-page > .inv-panel').nth(0).locator(".inv-note").count(), 3);
  assert.equal(await page.locator('.inv-page > .inv-panel').nth(1).locator(".inv-note").count(), 3);
  await page.locator('[data-inv-more="preorder"]').click();
  assert.equal(await page.locator(".inv-notes-list .inv-note").count(), 4);
  await page.locator("#headerBack").click();
  await expect(page.locator("#pageTitle")).toHaveText("投资看板");
  await page.locator('[data-inv-month="board"]').fill("2027-01");
  await page.locator('[data-inv-more="calendar-board"]').click();
  await expect(page.locator('[data-monthly-month]')).toHaveValue("2027-01");
  await expect(page.locator("[data-inv-year]")).toHaveValue("2027");
  await page.locator('[data-inv-schedule="arrival"]').click();
  await expect(page.locator(".inv-schedule-total")).toHaveClass(/arrival/);
  await page.locator("#headerBack").click();
  await expect(page.locator('[data-inv-month="board"]')).toHaveValue("2027-01");
  await page.locator('[data-route="dashboard"]').click();
  await page.locator('[data-inv-more="calendar-dashboard"]').click();
  assert.ok(page.url().includes("#/investment-records?"));
  await page.locator("#headerBack").click();
  await expect(page.locator("#pageTitle")).toHaveText("总览");
});
test("monthly trend switches month totals and details, handles empty and future months, and survives back and refresh", async (t) => {
  const page = await pageFor(t);
  await writeFixtures(page);
  await page.locator('[data-route="dashboard"]').click();
  await page.locator("#yearSelect").selectOption("2026");
  const trend = page.locator(".trend-card");
  await expect(trend.locator("#trendMonthLabel")).toHaveText("12 月");
  await expect(trend.locator(".trend-total strong")).toHaveText(["¥370", "¥10,002,338"]);
  await expect(trend.locator("#dashboardTrendDetails")).not.toBeVisible();
  await trend.locator('[data-trend-month="11"]').click();
  await expect(trend.locator("#trendMonthLabel")).toHaveText("11 月");
  await expect(trend.locator('[data-trend-month="11"]')).toHaveAttribute("aria-pressed", "true");
  await expect(trend.locator('[data-trend-month="12"]')).toHaveAttribute("aria-pressed", "false");
  await expect(trend.locator(".trend-total strong")).toHaveText(["¥300", "¥80"]);
  await expect(trend.locator(".trend-detail-row")).toHaveCount(2);
  await expect(trend.locator("#dashboardTrendDetails")).toContainText("2026 年 11 月明细");
  await trend.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${output}/trend-november-390.png` });
  await trend.locator('[data-inv-detail="wanwu-fixture-c03"]').click();
  await expect(page.locator("#pageTitle")).toHaveText("藏品详情");
  await page.locator("#headerBack").click();
  await expect(page.locator("#pageTitle")).toHaveText("总览");
  await expect(trend.locator("#trendMonthLabel")).toHaveText("11 月");
  await expect(trend.locator("#dashboardTrendDetails")).toBeVisible();
  await page.reload();
  await expect(trend.locator("#trendMonthLabel")).toHaveText("11 月");
  await expect(trend.locator(".trend-total strong")).toHaveText(["¥300", "¥80"]);
  await trend.locator('[data-trend-month="1"]').focus();
  await trend.locator('[data-trend-month="1"]').press("Enter");
  await expect(trend.locator("#trendMonthLabel")).toHaveText("01 月");
  await expect(trend.locator(".trend-total strong")).toHaveText(["¥0", "¥0"]);
  await expect(trend.locator(".trend-empty")).toContainText("2026 年 01 月暂无投资记录");
  await page.locator("#yearSelect").selectOption("2027");
  await expect(trend.locator(".trend-total strong")).toHaveText(["¥0", "¥160"]);
  await expect(trend.locator(".trend-detail-row")).toHaveCount(2);
  await expect(trend.locator("#dashboardTrendDetails")).toContainText("2027 年 01 月明细");
  await page.reload();
  await expect(page.locator("#yearSelect")).toHaveValue("2027");
  await expect(trend.locator("#trendMonthLabel")).toHaveText("01 月");
  await expect(trend.locator(".trend-total strong")).toHaveText(["¥0", "¥160"]);
  await trend.locator("[data-trend-toggle]").click();
  await expect(trend.locator("#dashboardTrendDetails")).not.toBeVisible();
  await trend.locator("[data-trend-toggle]").click();
  await expect(trend.locator("#dashboardTrendDetails")).toBeVisible();
  await page.setViewportSize({ width: 320, height: 844 });
  await page.locator("#yearSelect").selectOption("2026");
  await trend.locator('[data-trend-month="12"]').click();
  assert.ok(await trend.evaluate((node) => node.scrollWidth <= node.clientWidth + 1));
  await trend.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${output}/trend-december-320.png` });
});
test("monthly trend caps previews at three and the secondary monthly list paginates with preserved return context", async (t) => {
  const page = await pageFor(t);
  await writeFixtures(page, "stress");
  await page.locator('[data-route="dashboard"]').click();
  const trend = page.locator(".trend-card");
  await trend.locator('[data-trend-month="10"]').click();
  await expect(trend.locator(".trend-detail-row")).toHaveCount(3);
  await expect(trend.locator("[data-trend-load]")).toHaveCount(0);
  await expect(trend.locator(".trend-preview-count")).toContainText("已展示 3 /");
  const originalMonth = await trend.locator("#trendMonthLabel").textContent();
  await trend.locator("[data-trend-more]").click();
  await expect(page.locator("#pageTitle")).toHaveText("投资记录");
  await expect(page.locator("#tabbar")).toBeVisible();
  await expect(page.locator("[data-monthly-month]")).toHaveValue("2026-10");
  await expect(page.locator(".monthly-list .trend-detail-row")).toHaveCount(20);
  await page.locator("[data-monthly-load]").click();
  await expect(page.locator(".monthly-list .trend-detail-row")).toHaveCount(40);
  const detail = page.locator(".monthly-list .trend-detail-row").nth(30);
  await detail.scrollIntoViewIfNeeded();
  const scroll = await page.locator("#pageContent").evaluate((node) => node.scrollTop);
  await detail.click();
  await expect(page.locator("#pageTitle")).toHaveText("藏品详情");
  await page.locator("#headerBack").click();
  await expect(page.locator(".monthly-list .trend-detail-row")).toHaveCount(40);
  assert.ok(Math.abs(await page.locator("#pageContent").evaluate((node) => node.scrollTop) - scroll) < 4);
  await page.locator("[data-monthly-month]").fill("2026-01");
  await expect(page.locator(".monthly-list .trend-detail-row")).toHaveCount(0);
  await expect(page.locator(".monthly-list")).toContainText("这个月暂无投资记录");
  await expect(page.locator("[data-monthly-calendar]")).toBeDisabled();
  await page.locator('[data-monthly-step="1"]').click();
  await expect(page.locator("[data-monthly-month]")).toHaveValue("2026-02");
  await page.locator('[data-monthly-step="-1"]').click();
  await expect(page.locator("[data-monthly-month]")).toHaveValue("2026-01");
  await page.locator("[data-monthly-month]").fill("2026-10");
  await expect(page.locator(".monthly-list .trend-detail-row")).toHaveCount(20);
  await page.locator("#headerBack").click();
  await expect(page.locator("#pageTitle")).toHaveText("总览");
  await expect(trend.locator("#trendMonthLabel")).toHaveText(originalMonth);
  await expect(trend.locator(".trend-detail-row")).toHaveCount(3);
});
test("monthly detail filters and search preserve whole-month totals, refresh, and the related payment-calendar return", async (t) => {
  const page = await pageFor(t);
  await writeFixtures(page);
  await page.locator('[data-route="dashboard"]').click();
  await page.locator('[data-trend-month="12"]').click();
  const trend = page.locator(".trend-card");
  await expect(trend.locator(".trend-detail-row")).toHaveCount(3);
  await expect(trend.locator("[data-trend-more]")).toHaveText("查看全部12条 ›");
  await trend.locator("[data-trend-more]").click();
  await expect(page.locator("[data-monthly-month]")).toHaveValue("2026-12");
  await expect(page.locator(".monthly-summary strong")).toHaveText(["¥370", "¥10,002,338"]);
  await expect(page.locator(".monthly-unknown")).toContainText("2 条记录金额待核对");
  await expect(page.locator(".monthly-list .trend-detail-row")).toHaveCount(12);
  await page.screenshot({ path: `${output}/monthly-detail-390.png` });
  await page.locator('[data-monthly-type="balance"]').click();
  await expect(page.locator(".monthly-list .trend-detail-row")).toHaveCount(3);
  await page.locator('[data-monthly-search] [name="search"]').fill("P12");
  await page.locator("[data-monthly-search]").getByRole("button", { name: "搜索", exact: true }).click();
  await expect(page.locator(".monthly-list .trend-detail-row")).toHaveCount(2);
  await expect(page.locator(".monthly-summary strong")).toHaveText(["¥370", "¥10,002,338"]);
  await page.locator(".monthly-list .trend-detail-row").first().click();
  await expect(page.locator(".inv-detail-title")).toContainText("P12");
  await page.locator("#headerBack").click();
  await expect(page.locator('[data-monthly-search] [name="search"]')).toHaveValue("P12");
  await expect(page.locator('[data-monthly-type="balance"]')).toHaveAttribute("aria-pressed", "true");
  await page.reload();
  await expect(page.locator(".monthly-list .trend-detail-row")).toHaveCount(2);
  await expect(page.locator('[data-monthly-search] [name="search"]')).toHaveValue("P12");
  await page.locator("[data-monthly-calendar]").click();
  await expect(page.locator("#pageTitle")).toHaveText("投资记录");
  await expect(page.locator('[data-monthly-month]')).toHaveValue("2026-12");
  await expect(page.locator("[data-inv-year]")).toHaveValue("2026");
  await expect(page.locator('[data-inv-schedule="payment"]')).toHaveAttribute("aria-selected", "true");
  await expect(page.locator('[data-schedule-month="2026-12"]')).toBeVisible();
  await page.locator("#headerBack").click();
  await expect(page.locator("#pageTitle")).toHaveText("投资记录");
  await expect(page.locator(".monthly-list .trend-detail-row")).toHaveCount(2);
  await expect(page.locator('[data-monthly-search] [name="search"]')).toHaveValue("P12");
  await page.locator("[data-monthly-reset]").click();
  await expect(page.locator(".monthly-list .trend-detail-row")).toHaveCount(12);
  await page.locator('[data-monthly-type="purchase"]').click();
  await expect(page.locator(".monthly-list .trend-detail-row")).toHaveCount(1);
  await page.locator('[data-monthly-search] [name="search"]').fill("没有这件商品");
  await page.locator("[data-monthly-search]").getByRole("button", { name: "搜索", exact: true }).click();
  await expect(page.locator(".monthly-list")).toContainText("没有符合条件的记录");
  await page.setViewportSize({ width: 320, height: 844 });
  assert.ok(await page.locator(".phone-shell").evaluate((node) => node.scrollWidth <= node.clientWidth + 1));
  await page.locator("#headerBack").click();
  await expect(page.locator("#pageTitle")).toHaveText("总览");
  await expect(trend.locator("#trendMonthLabel")).toHaveText("12 月");
  await expect(trend.locator(".trend-detail-row")).toHaveCount(3);
  await trend.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${output}/monthly-preview-320.png` });
});
test("monthly secondary page retains the original trend and row view with synchronized chart navigation", async (t) => {
  const page = await pageFor(t);
  await writeFixtures(page);
  await page.locator('[data-route="dashboard"]').click();
  await page.locator('[data-trend-month="12"]').click();
  const overview = page.locator(".trend-card");
  const bars = await overview.locator(".bar-month").evaluateAll((nodes) => nodes.map((node) => ({ label: node.getAttribute("aria-label"), columns: node.querySelector(".bar-columns").innerHTML })));
  const previewRows = await overview.locator(".trend-detail-row").allTextContents();
  await overview.locator("[data-trend-more]").click();
  const full = page.locator(".monthly-trend-card");
  await expect(full.locator(".trend-title h2")).toHaveText("月度投入趋势");
  await expect(full.locator("[data-monthly-chart-month]")).toHaveCount(12);
  assert.deepEqual(await full.locator(".bar-month").evaluateAll((nodes) => nodes.map((node) => ({ label: node.getAttribute("aria-label"), columns: node.querySelector(".bar-columns").innerHTML }))), bars);
  assert.deepEqual((await full.locator(".trend-detail-row").allTextContents()).slice(0, 3), previewRows);
  await expect(full.locator(".trend-detail-row")).toHaveCount(12);
  await page.locator("#toast").evaluate((node) => node.classList.remove("show"));
  await page.screenshot({ path: `${output}/monthly-original-view-390.png` });
  const november = full.locator('[data-monthly-chart-month="11"]');
  await november.focus();
  await november.press("Enter");
  await expect(november).toBeFocused();
  await expect(november).toHaveAttribute("aria-pressed", "true");
  await expect(full.locator('[data-monthly-chart-month="12"]')).toHaveAttribute("aria-pressed", "false");
  await expect(full.locator("[data-monthly-month]")).toHaveValue("2026-11");
  await expect(full.locator("[data-monthly-month-label]")).toHaveText("11 月");
  await expect(full.locator(".trend-total strong")).toHaveText(["¥300", "¥80"]);
  await expect(full.locator(".trend-detail-row")).toHaveCount(2);
  await expect(full.locator(".monthly-list-heading")).toContainText("2026 年 11 月明细");
  await page.reload();
  await expect(november).toHaveAttribute("aria-pressed", "true");
  await expect(full.locator(".trend-total strong")).toHaveText(["¥300", "¥80"]);
  await full.locator("[data-monthly-month]").fill("2027-01");
  await expect(full.locator('[data-monthly-chart-month="1"]')).toHaveAttribute("aria-pressed", "true");
  await expect(full.locator(".trend-total strong")).toHaveText(["¥0", "¥160"]);
  await expect(full.locator(".trend-detail-row")).toHaveCount(2);
  await full.locator('[data-monthly-chart-month="2"]').click();
  await expect(full.locator(".trend-total strong")).toHaveText(["¥0", "¥0"]);
  await expect(full.locator(".trend-detail-row")).toHaveCount(0);
  await full.locator("[data-monthly-month]").fill("2026-12");
  await page.setViewportSize({ width: 320, height: 844 });
  assert.ok(await full.evaluate((node) => node.scrollWidth <= node.clientWidth + 1));
  await page.screenshot({ path: `${output}/monthly-original-view-320.png` });
  await page.locator("#headerBack").click();
  await expect(page.locator("#pageTitle")).toHaveText("总览");
  await expect(overview.locator("#trendMonthLabel")).toHaveText("12 月");
  await expect(overview.locator(".trend-detail-row")).toHaveCount(3);
});
test("monthly preview shows complete short months and reserves the more entrance for overflow", async (t) => {
  const source = globalThis.MiniInvestmentFixtures.create(baseDate).records.find((record) => record.testData.code === "C01");
  for (const count of [1, 3, 4]) {
    const records = Array.from({ length: count }, (_, index) => ({ ...structuredClone(source), id: `monthly-threshold-${index}`, name: `月度预览 ${index + 1}`, payments: source.payments.map((entry) => ({ ...entry, id: `threshold-${index}-${entry.id}` })) }));
    const page = await pageFor(t, { [key]: JSON.stringify(records) });
    await page.locator('[data-route="dashboard"]').click();
    await page.locator('[data-trend-month="12"]').click();
    const trend = page.locator(".trend-card");
    await expect(trend.locator(".trend-detail-row")).toHaveCount(Math.min(count, 3));
    await expect(trend.locator("[data-trend-more]")).toHaveCount(count > 3 ? 1 : 0);
  }
});
async function openRecords(page, params = {}) {
  await page.goto(`${page.url().split("#")[0]}#/investment-records?${new URLSearchParams({ month: "2026-12", view: "list", scope: "month", type: "all", ...params })}`);
  await expect(page.locator("#pageTitle")).toHaveText("投资记录");
}
test("B shares search category and payment event ids in both views without changing whole-month totals", async (t) => {
  const page = await pageFor(t);
  await writeFixtures(page);
  await openRecords(page);
  const targetCategory = (await stored(page)).find((row) => row.testData.code === "P12").category;
  await page.locator('[data-monthly-type="balance"]').click();
  await page.locator('[data-monthly-search] [name="search"]').fill("P12");
  await page.locator("[data-records-category]").selectOption(targetCategory);
  await page.locator("[data-monthly-search]").getByRole("button", { name: "搜索", exact: true }).click();
  await expect(page.locator(".monthly-list .trend-detail-row")).toHaveCount(2);
  const ids = await page.locator(".monthly-list [data-event-id]").evaluateAll((nodes) => nodes.map((node) => node.dataset.eventId));
  await page.locator('[data-records-view="calendar"]').click();
  await expect(page.locator('[data-monthly-type="balance"]')).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator('[data-monthly-search] [name="search"]')).toHaveValue("P12");
  await expect(page.locator("[data-records-category]")).toHaveValue(targetCategory);
  await page.locator('[data-inv-date="2026-12-03"][data-scope="calendar"]').click();
  assert.deepEqual(await page.locator(".inv-day-events [data-event-id]").evaluateAll((nodes) => nodes.map((node) => node.dataset.eventId)), ids);
  await expect(page.locator(".monthly-summary strong")).toHaveText(["¥370", "¥10,002,338"]);
  await expect(page.locator(".inv-schedule .inv-note")).toHaveCount(1);
  await expect(page.locator(".inv-schedule .inv-note")).toContainText("P12");
  await page.locator('[data-monthly-type="due"]').click();
  await page.locator('[data-inv-date="2026-12-07"][data-scope="calendar"]').click();
  await expect(page.locator(".inv-day-events .inv-event-row")).toHaveCount(1);
  await expect(page.locator(".inv-day-events strong")).toHaveText("¥40");
  await page.locator('[data-records-view="list"]').click();
  await expect(page.locator(".monthly-list .trend-detail-row")).toHaveCount(1);
  await expect(page.locator(".monthly-list strong")).toHaveText("¥40");
  await page.reload();
  await expect(page.locator('[data-monthly-type="due"]')).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator('[data-monthly-search] [name="search"]')).toHaveValue("P12");
  await page.locator("[data-monthly-reset]").click();
  await expect(page.locator(".monthly-list .trend-detail-row")).toHaveCount(12);
  await page.locator("#toast").evaluate((node) => node.classList.remove("show"));
  await page.locator("#pageContent").evaluate((node) => node.scrollTo(0, 0));
  await page.screenshot({ path: `${output}/investment-records-list-390.png` });
  await page.locator('[data-records-view="calendar"]').click();
  await page.locator(".records-calendar-body").scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${output}/investment-records-calendar-390.png` });
  await page.setViewportSize({ width: 320, height: 844 });
  assert.ok(await page.locator(".phone-shell").evaluate((node) => node.scrollWidth <= node.clientWidth + 1));
  await page.screenshot({ path: `${output}/investment-records-calendar-320.png` });
  await openRecords(page, { view: "calendar", type: "balance" });
  await expect(page.locator('[data-monthly-search] [name="search"]')).toHaveValue("");
  await expect(page.locator("[data-records-category]")).toHaveValue("全部分类");
});
test("B calendar selection and list day range remain separate and month changes clear only the date range", async (t) => {
  const page = await pageFor(t);
  await writeFixtures(page);
  await openRecords(page, { view: "calendar", date: "2026-12-03" });
  await expect(page.locator(".inv-day-events .inv-event-row")).toHaveCount(4);
  await page.locator('[data-records-view="list"]').click();
  await expect(page.locator(".monthly-list .trend-detail-row")).toHaveCount(12);
  await expect(page.locator(".records-range")).toHaveCount(0);
  await page.locator('[data-records-view="calendar"]').click();
  await page.locator("[data-records-day-details]").click();
  await expect(page.locator(".monthly-list .trend-detail-row")).toHaveCount(4);
  await expect(page.locator(".records-range")).toContainText("2026.12.03");
  await expect(page.locator(".monthly-summary strong")).toHaveText(["¥370", "¥10,002,338"]);
  await page.locator('[data-records-view="calendar"]').click();
  await page.locator('[data-inv-date="2026-12-01"][data-scope="calendar"]').click();
  await expect(page.locator(".inv-day-events .inv-event-row")).toHaveCount(1);
  await page.locator('[data-records-view="list"]').click();
  await expect(page.locator(".records-range")).toContainText("2026.12.03");
  await expect(page.locator(".monthly-list .trend-detail-row")).toHaveCount(4);
  await page.locator('[data-monthly-type="balance"]').click();
  await expect(page.locator(".monthly-list .trend-detail-row")).toHaveCount(2);
  await page.locator("[data-records-whole-month]").click();
  await expect(page.locator(".monthly-list .trend-detail-row")).toHaveCount(3);
  await page.locator('[data-records-view="calendar"]').click();
  await page.locator('[data-inv-date="2026-12-03"][data-scope="calendar"]').click();
  await page.locator("[data-records-day-details]").click();
  await page.locator("[data-monthly-month]").fill("2026-11");
  await expect(page.locator(".records-range")).toHaveCount(0);
  await expect(page.locator('[data-monthly-type="balance"]')).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".monthly-summary strong")).toHaveText(["¥300", "¥80"]);
  await page.locator("[data-records-chart-toggle]").click();
  await expect(page.locator(".bars")).not.toBeVisible();
  await page.reload();
  await expect(page.locator(".bars")).not.toBeVisible();
  await page.locator("[data-records-chart-toggle]").click();
  await expect(page.locator(".bars")).toBeVisible();
});
test("B preserves independent view scroll and pagination and bounds large daily event lists", async (t) => {
  const page = await pageFor(t);
  await writeFixtures(page, "stress");
  await openRecords(page, { month: "2026-10", date: "2026-10-04" });
  await page.locator("[data-monthly-load]").click();
  await page.locator(".monthly-list .trend-detail-row").nth(30).scrollIntoViewIfNeeded();
  const listScroll = await page.locator("#pageContent").evaluate((node) => node.scrollTop);
  await expect(page.locator('[data-records-view="calendar"]')).toBeInViewport();
  await page.locator('[data-records-view="calendar"]').click();
  await expect(page.locator(".inv-day-events .inv-event-row")).toHaveCount(20);
  await page.locator("[data-records-day-load]").click();
  await expect(page.locator(".inv-day-events .inv-event-row")).toHaveCount(40);
  await page.locator(".inv-day-events .inv-event-row").nth(25).scrollIntoViewIfNeeded();
  const calendarScroll = await page.locator("#pageContent").evaluate((node) => node.scrollTop);
  await expect(page.locator('[data-records-view="list"]')).toBeInViewport();
  await page.locator('[data-records-view="list"]').click();
  await expect(page.locator(".monthly-list .trend-detail-row")).toHaveCount(40);
  assert.ok(Math.abs(await page.locator("#pageContent").evaluate((node) => node.scrollTop) - listScroll) < 4);
  await page.locator('[data-records-view="calendar"]').click();
  await expect(page.locator(".inv-day-events .inv-event-row")).toHaveCount(40);
  assert.ok(Math.abs(await page.locator("#pageContent").evaluate((node) => node.scrollTop) - calendarScroll) < 4);
  await page.locator(".inv-day-events .inv-event-row").nth(25).click();
  await page.locator("#headerBack").click();
  await expect(page.locator('[data-records-view="calendar"]')).toHaveAttribute("aria-selected", "true");
  await expect(page.locator(".inv-day-events .inv-event-row")).toHaveCount(40);
  await page.setViewportSize({ width: 320, height: 844 });
  assert.ok(await page.locator(".phone-shell").evaluate((node) => node.scrollWidth <= node.clientWidth + 1));
});
test("B legacy entry links open the intended view and refresh keeps query context", async (t) => {
  const page = await pageFor(t);
  await writeFixtures(page);
  const base = page.url().split("#")[0];
  await page.goto(`${base}#/monthly-investment?month=2027-01`);
  await expect(page.locator('[data-records-view="list"]')).toHaveAttribute("aria-selected", "true");
  await expect(page.locator(".monthly-summary strong")).toHaveText(["¥0", "¥160"]);
  assert.ok(page.url().includes("#/investment-records?"));
  await page.goto(`${base}#/investment-calendar?month=2026-12&focus=arrival`);
  await expect(page.locator('[data-records-view="calendar"]')).toHaveAttribute("aria-selected", "true");
  await expect(page.locator('[data-inv-schedule="arrival"]')).toHaveAttribute("aria-selected", "true");
  await page.reload();
  await expect(page.locator("[data-monthly-month]")).toHaveValue("2026-12");
  await expect(page.locator('[data-inv-schedule="arrival"]')).toHaveAttribute("aria-selected", "true");
  await openRecords(page, { month: "2026-13", view: "bad", type: "bad", date: "2026-02-30", range: "2026-02-30", scope: "day" });
  await expect(page.locator("[data-monthly-month]")).toHaveValue("2026-12");
  await expect(page.locator('[data-records-view="list"]')).toHaveAttribute("aria-selected", "true");
  await expect(page.locator('[data-monthly-type="all"]')).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".records-range")).toHaveCount(0);
});
test("B cross-month overpayment moves cash to the actual month and arrival never adds another payment", async (t) => {
  const original = globalThis.MiniInvestmentFixtures.create(baseDate, "overpayment").records.find((row) => row.testData.code === "O01");
  original.dueDate = "2026-12-03";
  const page = await pageFor(t, { [key]: JSON.stringify([original]) });
  await openRecords(page, { view: "calendar", date: baseDate });
  await expect(page.locator(".monthly-summary strong")).toHaveText(["¥0", "¥80"]);
  await page.locator(".inv-schedule .inv-note").getByRole("button", { name: "登记补款", exact: true }).click();
  await page.locator('dialog [name="amount"]').fill("480");
  await page.locator('dialog [name="date"]').fill("2026-11-30");
  await page.locator('dialog [name="explanation"]').fill("补付运费和商品差价");
  await page.locator("dialog").getByRole("button", { name: "保存并结清", exact: true }).click();
  await expect(page.locator("#toast")).toContainText("2026年11月补款");
  await expect(page.locator(".monthly-summary strong")).toHaveText(["¥0", "¥0"]);
  await page.locator(".payment-month-link").click();
  await expect(page.locator("[data-monthly-month]")).toHaveValue("2026-11");
  await expect(page.locator(".monthly-summary strong")).toHaveText(["¥480", "¥0"]);
  await expect(page.locator(".monthly-list .trend-detail-row")).toHaveCount(1);
  const eventId = await page.locator(".monthly-list [data-event-id]").getAttribute("data-event-id");
  await page.locator('[data-records-view="calendar"]').click();
  await page.locator('[data-inv-date="2026-11-30"][data-scope="calendar"]').click();
  await expect(page.locator(".inv-day-events [data-event-id]")).toHaveAttribute("data-event-id", eventId);
  await page.locator('[data-inv-schedule="arrival"]').click();
  await page.locator(".inv-schedule .inv-note").getByRole("button", { name: "确认到货", exact: true }).click();
  await page.locator("dialog").getByRole("button", { name: "确认保存", exact: true }).click();
  await expect(page.locator(".inv-schedule .inv-note")).toHaveCount(0);
  await expect(page.locator(".monthly-summary strong")).toHaveText(["¥480", "¥0"]);
  const saved = (await stored(page))[0];
  assert.equal(saved.purchaseDate, original.purchaseDate);
  assert.equal(saved.status, "已入库");
  assert.equal(saved.payments.at(-1).amount, 480);
  assert.equal(saved.payments.at(-1).excessAmount, 400);
  assert.equal(saved.operationLogs.length, 1);
  assert.equal(globalThis.MiniInvestment.calendarEvents([saved]).filter((event) => event.eventType === "balance").length, 1);
});
test("B related payment schedules locate a target month beyond the first twenty yearly rows", async (t) => {
  const original = globalThis.MiniInvestmentFixtures.create(baseDate).records.find((row) => row.testData.code === "P02");
  const records = Array.from({ length: 30 }, (_, index) => ({ ...structuredClone(original), id: `january-${index}`, name: `一月安排${index}`, dueDate: "2026-01-03", payments: original.payments.map((entry) => ({ ...entry, id: `${index}-${entry.id}` })) }));
  records.push(original);
  const page = await pageFor(t, { [key]: JSON.stringify(records) });
  await openRecords(page);
  await page.locator("[data-monthly-calendar]").click();
  await expect(page.locator('[data-schedule-month="2026-12"]')).toBeInViewport();
  await expect(page.locator(`.inv-schedule [data-inv-detail="${original.id}"]`)).toHaveCount(1);
  await page.locator("[data-records-return]").click();
  await expect(page.locator('[data-records-view="list"]')).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("[data-monthly-month]")).toHaveValue("2026-12");
  await page.locator("[data-monthly-calendar]").click();
  await expect(page.locator('[data-schedule-month="2026-12"]')).toBeInViewport();
  await page.reload();
  await expect(page.locator('[data-schedule-month="2026-12"]')).toBeInViewport();
  await page.locator("[data-records-return]").click();
  await expect(page.locator('[data-records-view="list"]')).toHaveAttribute("aria-selected", "true");
});
test("one-cent payment updates detail, calendars, filters, and survives refresh", async (t) => {
  const page = await pageFor(t);
  await writeFixtures(page);
  await openFilteredNote(page, "preorder", "P10");
  await page.getByRole("button", { name: "登记补款", exact: true }).click();
  const dialog = page.locator("dialog");
  await expect(dialog.locator('[name="amount"]')).toHaveValue("");
  await dialog.locator('[name="amount"]').fill("0.01");
  await dialog.getByRole("button", { name: "保存并结清" }).click();
  await expect(page.locator(".inv-detail-title")).toContainText("待到货");
  let record = (await stored(page)).find((record) => record.testData.code === "P10");
  assert.equal(record.paid, 10);
  assert.equal(record.purchaseDate, "2026-10-04");
  assert.equal(record.payments.at(-1).date, baseDate);
  await page.reload();
  await expect(page.locator(".inv-detail-title")).toContainText("P10");
  await page.locator("#headerBack").click();
  await expect(page.locator('[data-inv-filter="preorder"] [name="search"]')).toHaveValue("P10");
});
for (const surface of ["dashboard", "investment"]) test(`P10 stays in the same three-row slot after payment on ${surface} and both shared previews`, async (t) => {
  const records = globalThis.MiniInvestmentFixtures.create(baseDate).records.filter((record) => ["A01", "A03", "P10", "P11", "P07"].includes(record.testData.code));
  const targetId = records.find((record) => record.testData.code === "P10").id;
  const replacementId = records.find((record) => record.testData.code === "P11").id;
  const page = await pageFor(t, { [key]: JSON.stringify(records) });
  const panelFor = (route) => page.locator(route === "dashboard" ? ".inv-recent" : ".inv-page > .inv-panel").first();
  const ids = (panel) => panel.locator(".inv-note").evaluateAll((nodes) => nodes.map((node) => node.dataset.invDetail));
  await page.locator(`[data-route="${surface}"]`).click();
  const panel = panelFor(surface);
  const before = await ids(panel);
  assert.equal(before.length, 3);
  assert.equal(before[2], targetId);
  await panel.locator(`[data-inv-detail="${targetId}"]`).getByRole("button", { name: "登记补款", exact: true }).click();
  await page.locator('dialog [name="amount"]').fill("0.01");
  await page.locator("dialog").getByRole("button", { name: "保存并结清", exact: true }).click();
  await expect(panel.locator(`[data-inv-detail="${targetId}"] .inv-note-bottom strong`)).toHaveText("已付清");
  await expect(panel.locator(`[data-inv-detail="${targetId}"]`).getByRole("button", { name: "确认到货", exact: true })).toBeVisible();
  assert.deepEqual(await ids(panel), before);
  await expect(page.locator("#pageTitle")).toHaveText(surface === "dashboard" ? "总览" : "投资看板");
  const other = surface === "dashboard" ? "investment" : "dashboard";
  await page.locator(`[data-route="${other}"]`).click();
  const shared = panelFor(other);
  await expect(shared.locator(`[data-inv-detail="${targetId}"] .inv-note-bottom strong`)).toHaveText("已付清");
  assert.deepEqual(await ids(shared), before);
  await page.reload();
  await expect(shared.locator(`[data-inv-detail="${targetId}"]`).getByRole("button", { name: "确认到货", exact: true })).toBeVisible();
  assert.deepEqual(await ids(shared), before);
  await shared.scrollIntoViewIfNeeded();
  await page.locator("#toast").evaluate((node) => node.classList.remove("show"));
  await page.screenshot({ path: `${output}/paid-preview-from-${surface}.png` });
  await shared.locator(`[data-inv-detail="${targetId}"]`).getByRole("button", { name: "确认到货", exact: true }).click();
  await page.locator("dialog").getByRole("button", { name: "确认保存", exact: true }).click();
  await expect(shared.locator(`[data-inv-detail="${targetId}"]`)).toHaveCount(0);
  assert.deepEqual(await ids(shared), [...before.slice(0, 2), replacementId]);
  const finished = (await stored(page)).find((record) => record.id === targetId);
  assert.equal(finished.status, "已入库");
  assert.equal(finished.paid, 10);
  assert.equal(finished.paymentCompletedDate, baseDate);
  assert.equal(finished.arrivalCompletedDate, baseDate);
});
test("preorder lifecycle settles balance, waits for arrival, and ends with the completed empty state", async (t) => {
  const original = { id: "lifecycle-ironman", name: "钢铁侠", category: "兵人/人偶", series: "11", status: "预定中", preorderStage: "payment", price: 100, paid: 10, quantity: 1, date: "2026-11-23", purchaseDate: "2026-11-23", dueDate: "2027-03-03", paymentLedgerVersion: 1, legacyPaid: 0, payments: [{ id: "ironman-deposit", type: "deposit", amount: 10, date: "2026-11-23" }] };
  const page = await pageFor(t, { [key]: JSON.stringify([original]) });
  await page.locator('[data-route="investment"]').click();
  let panel = page.locator(".inv-page > .inv-panel").first();
  await expect(panel).toContainText("1 待补款 · 0 待到货");
  await expect(panel.locator(".inv-note-bottom strong")).toHaveText("¥90");
  await page.screenshot({ path: `${output}/lifecycle-1-payment.png` });
  await panel.getByRole("button", { name: "登记补款", exact: true }).click();
  await expect(page.locator('dialog [name="amount"]')).toHaveValue("");
  await expect(page.locator('dialog [name="amount"]')).toBeEditable();
  await page.locator('dialog [name="amount"]').fill("90");
  await page.locator("dialog").getByRole("button", { name: "保存并结清", exact: true }).click();
  panel = page.locator(".inv-page > .inv-panel").first();
  await expect(panel).toContainText("0 待补款 · 1 待到货");
  await expect(panel.locator(".inv-note-bottom strong")).toHaveText("已付清");
  await expect(panel.getByRole("button", { name: "登记补款", exact: true })).toHaveCount(0);
  await expect(panel.getByRole("button", { name: "确认到货", exact: true })).toBeVisible();
  await page.locator("#toast").evaluate((node) => node.classList.remove("show"));
  await page.screenshot({ path: `${output}/lifecycle-2-arrival.png` });
  let records = await stored(page);
  assert.equal(records[0].paid, 100);
  assert.equal(records[0].paymentCompletedDate, baseDate);
  assert.equal(records[0].date, original.date);
  assert.equal(records[0].payments.length, 2);
  assert.equal(globalThis.MiniInvestment.calendarEvents(records).filter((event) => event.eventType === "due").length, 0);
  assert.equal(globalThis.MiniInvestment.monthSummary(records, "2026-12").paidCents, 9000);
  await page.locator('[data-route="dashboard"]').click();
  await expect(page.locator(".inv-recent")).toContainText("已付清");
  await page.locator('[data-inv-more="calendar-dashboard"]').click();
  await expect(page.locator('[data-inv-schedule="arrival"]')).toHaveAttribute("aria-selected", "true");
  await expect(page.locator(".inv-schedule .inv-note-bottom strong")).toHaveText("已付清");
  await page.locator("#headerBack").click();
  await page.locator('[data-route="investment"]').click();
  await page.locator(".inv-page > .inv-panel").first().getByRole("button", { name: "确认到货", exact: true }).click();
  await page.locator("dialog").getByRole("button", { name: "确认保存", exact: true }).click();
  panel = page.locator(".inv-page > .inv-panel").first();
  await expect(panel).toContainText("预定待办已全部处理。");
  await expect(panel.locator(".inv-note")).toHaveCount(0);
  await page.locator("#toast").evaluate((node) => node.classList.remove("show"));
  await page.screenshot({ path: `${output}/lifecycle-3-complete.png` });
  records = await stored(page);
  assert.equal(records.length, 1);
  assert.equal(records[0].status, "已入库");
  assert.equal(records[0].arrivalCompletedDate, baseDate);
  assert.equal(records[0].purchaseDate, original.purchaseDate);
  assert.equal(records[0].paymentCompletedDate, baseDate);
  assert.equal(records[0].payments.length, 2);
  await page.reload();
  await expect(page.locator(".inv-page > .inv-panel").first()).toContainText("预定待办已全部处理。");
  await page.locator('[data-inv-more="preorder"]').click();
  await expect(page.locator(".inv-notes-list")).toContainText("预定待办已全部处理。");
  await page.locator('[data-inv-filter="preorder"] [name="status"]').selectOption("completed");
  await page.locator('[data-inv-filter="preorder"]').getByRole("button", { name: "筛选", exact: true }).click();
  await expect(page.locator(".inv-notes-list .inv-note")).toHaveCount(1);
  await page.locator(".inv-notes-list .inv-note").click();
  await expect(page.locator(".inv-detail-title")).toContainText("已入库");
});
for (const source of ["detail", "quick"]) test(`explained overpayment from ${source} preserves full cash and log data through backup and import`, async (t) => {
  const sample = globalThis.MiniInvestmentFixtures.create(baseDate).records.find((record) => record.testData.code === "P01");
  const page = await pageFor(t, { [key]: JSON.stringify([sample]) });
  await page.locator('[data-route="investment"]').click();
  if (source === "detail") {
    await page.locator(".inv-page > .inv-panel").first().locator(".inv-note").click();
    await page.getByRole("button", { name: "登记补款", exact: true }).click();
  } else await page.getByRole("button", { name: "登记补款", exact: true }).click();
  const dialog = page.locator("dialog");
  await dialog.locator('[name="amount"]').fill("480");
  await expect(dialog.locator(".inv-payment-overage")).toContainText("结算差额 +¥400");
  await expect(dialog.locator(".inv-payment-overage")).toContainText("扣除待补 ¥80");
  await expect(dialog.locator('[name="explanation"]')).not.toHaveAttribute("required", "");
  await dialog.locator('[name="explanation"]').fill("补付运费和商品差价");
  await expect(dialog.locator(".inv-form-error")).toHaveText("");
  if (source === "detail") await page.screenshot({ path: `${output}/overpayment-explanation.png` });
  await dialog.getByRole("button", { name: "保存并结清", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  let record = (await stored(page))[0];
  assert.equal(record.price, 100);
  assert.equal(record.paid, 500);
  assert.equal(record.preorderStage, "arrival");
  assert.equal(record.payments.at(-1).amount, 480);
  assert.equal(record.payments.at(-1).excessAmount, 400);
  assert.equal(record.operationLogs.length, 1);
  assert.equal(record.operationLogs[0].explanation, "补付运费和商品差价");
  const expectedPayment = record.payments.at(-1);
  const expectedLog = record.operationLogs[0];
  if (source === "quick") await page.locator(".inv-page > .inv-panel").first().locator(".inv-note").click();
  await expect(page.locator(".inv-payment-block").last()).toContainText("¥400");
  await expect(page.locator(".inv-payment-block").last()).toContainText("补付运费和商品差价");
  await page.reload();
  await expect(page.locator(".inv-payment-block").last()).toContainText("补付运费和商品差价");
  await page.locator("#headerBack").click();
  await page.locator('[data-route="profile"]').click();
  const downloading = page.waitForEvent("download");
  await page.locator("#exportBackup").click();
  const archive = JSON.parse(await readFile(await (await downloading).path(), "utf8"));
  assert.deepEqual(archive.records[0].operationLogs[0], expectedLog);
  page.on("dialog", (dialog) => dialog.accept());
  await page.locator("#backupImportFile").setInputFiles({ name: "overpayment.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(archive)) });
  await expect(page.locator("#toast")).toContainText("合并完成");
  record = (await stored(page))[0];
  assert.equal(record.payments.length, 2);
  assert.deepEqual(record.payments.at(-1), expectedPayment);
  assert.equal(record.operationLogs.length, 1);
  assert.deepEqual(record.operationLogs[0], expectedLog);
});
test("arrival retains purchase date and sale can be listed then recorded at zero proceeds", async (t) => {
  const page = await pageFor(t);
  await writeFixtures(page);
  await openFilteredNote(page, "preorder", "A02");
  await page.getByRole("button", { name: "确认到货", exact: true }).click();
  await page.locator("dialog").getByRole("button", { name: "确认保存" }).click();
  await expect(page.locator(".inv-detail-title")).toContainText("已入库");
  const arrived = (await stored(page)).find((record) => record.testData.code === "A02");
  assert.equal(arrived.purchaseDate, "2026-10-04");
  assert.equal(arrived.arrivalCompletedDate, baseDate);
  await page.locator('#tabbar [data-route="collection"]').click();
  const card = page.getByRole("button", { name: "编辑 " + arrived.name, exact: true });
  await expect(card.locator("time")).toHaveText("入库于 " + baseDate.replaceAll("-", "."));
  await openFilteredNote(page, "sale", "S01");
  await page.getByRole("button", { name: "管理待卖", exact: true }).click();
  await page.locator('dialog [name="status"]').selectOption("listed");
  await page.locator('dialog [name="listedDate"]').fill(baseDate);
  await page.locator("dialog").getByRole("button", { name: "确认保存" }).click();
  await expect(page.locator(".inv-facts")).toContainText(["已上架"]);
  await page.getByRole("button", { name: "管理待卖", exact: true }).click();
  await page.locator('dialog [name="status"]').selectOption("sold");
  await page.locator("dialog").getByRole("button", { name: "确认保存" }).click();
  await expect(page.locator(".inv-form-error")).toContainText("成交价");
  await page.locator('dialog [name="soldPrice"]').fill("0");
  await page.locator("dialog").getByRole("button", { name: "确认保存" }).click();
  const sold = (await stored(page)).find((record) => record.testData.code === "S01");
  assert.equal(sold.status, "已卖出");
  assert.equal(sold.soldPrice, 0);
});
test("storage failures keep original records and show payment and checkpoint errors", async (t) => {
  const page = await pageFor(t);
  await writeFixtures(page);
  await openFilteredNote(page, "preorder", "P02");
  const before = await stored(page);
  await page.getByRole("button", { name: "登记补款", exact: true }).click();
  await page.locator('dialog [name="amount"]').fill("1330");
  await page.evaluate(() => { window.__originalPut = IDBObjectStore.prototype.put; IDBObjectStore.prototype.put = function (...args) { if (this.name === 'state') throw new DOMException("Test quota full", "QuotaExceededError"); return window.__originalPut.apply(this, args); }; });
  await page.locator("dialog").getByRole("button", { name: "保存并结清" }).click();
  await expect(page.locator(".inv-form-error")).toContainText("保存失败");
  assert.deepEqual(await stored(page), before);
  await page.evaluate(() => { IDBObjectStore.prototype.put = window.__originalPut; });
  await page.locator('[data-dialog-close]').first().click();
  await page.locator("#headerBack").click();
  await page.locator("#headerBack").click();
  await page.locator('[data-route="profile"]').click();
  await page.evaluate((key) => { localStorage.removeItem(key); window.__originalSetItem = Storage.prototype.setItem; Storage.prototype.setItem = function (name, value) { if (name === key) throw new DOMException("Test quota full", "QuotaExceededError"); return window.__originalSetItem.call(this, name, value); }; }, checkpointKey);
  await page.locator("#writeInvestmentTestData").click();
  await page.locator("dialog").getByRole("button", { name: "备份并写入" }).click();
  await expect(page.locator(".inv-form-error")).toContainText("备份保存失败");
  assert.deepEqual(await stored(page), before);
  await page.evaluate(() => { Storage.prototype.setItem = window.__originalSetItem; });
});

test('localStorage quota does not block saving a collection and its picture to IndexedDB', async t => {
  const page = await pageFor(t, null, 390, false);
  await page.addInitScript((key) => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (name, value) {
      if (name === key && value.includes('data:image/')) throw new DOMException('Test mirror quota full', 'QuotaExceededError');
      return original.call(this, name, value);
    };
  }, key);
  await page.reload();
  await page.locator('#tabbar [data-route="collection"]').click();
  await page.locator('#floatingAdd').click();
  await page.locator('#collectionForm [name="name"]').fill('带图藏品');
  await page.locator('#collectionForm [name="series"]').fill('测试厂牌');
  await page.locator('#imageFile').setInputFiles({ name: 'cover.png', mimeType: 'image/png', buffer: Buffer.from(testImage.split(',')[1], 'base64') });
  await expect(page.locator('#imagePreview img')).toBeVisible();
  await page.locator('#formSaveButton').click();
  await expect(page.locator('#toast')).toContainText('收藏已保存');
  await page.reload();
  await expect(page.getByRole('button', { name: '编辑 带图藏品', exact: true })).toBeVisible();
  const snapshot = await page.evaluate(() => operationStore.snapshot);
  assert.match(snapshot.records[0].imageUrl, /^data:image\/webp;/);
  assert.equal((await stored(page))[0].imageUrl, '');
});
test("empty isolation restores exact original data; guide and fixture download are accessible", async (t) => {
  const real = { id: "real", name: "恢复样本", category: "其他", series: "原始", date: baseDate, status: "已入库", price: 1, paid: 1 };
  const original = JSON.stringify([real]);
  const page = await pageFor(t, { [key]: original });
  page.on("dialog", (dialog) => dialog.accept());
  await writeFixtures(page, "empty", "isolated");
  assert.equal((await stored(page)).length, 0);
  await page.locator('[data-route="investment"]').click();
  await expect(page.locator("#pageContent")).toContainText("预定待办已全部处理。");
  await page.locator('[data-route="profile"]').click();
  await page.locator("#restoreInvestmentTestData").click();
  await expect(page.locator("#restoreInvestmentTestData")).toBeDisabled();
  expect(await stored(page)).toMatchObject(JSON.parse(original));
  const download = page.waitForEvent("download");
  await page.locator("#exportInvestmentFixtures").click();
  assert.match((await download).suggestedFilename(), /fixtures/);
  await page.getByRole("button", { name: "查看测试数据方案" }).click();
  await expect(page.locator("#pageContent")).toContainText("43 条完整样本");
  await expect(page.locator("#pageContent")).toContainText("P12");
});
test("repeated JSON import preserves event ids and does not duplicate fixture collections", async (t) => {
  const page = await pageFor(t);
  await writeFixtures(page);
  page.on("dialog", (dialog) => dialog.accept());
  const fixture = globalThis.MiniInvestmentFixtures.create(baseDate);
  for (let index = 0; index < 2; index++) {
    await page.locator('#tabbar [data-route="profile"]').click();
    await page.locator("#backupImportFile").setInputFiles({ name: "fixtures.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ version: 4, records: fixture.records })) });
    await expect(page.locator("#toast")).toContainText("合并完成");
    assert.equal((await stored(page)).length, 43);
  }
});
test("invalid imported amounts are rejected before modifying existing data", async (t) => {
  const page = await pageFor(t);
  await writeFixtures(page);
  const original = await stored(page);
  const invalid = { ...globalThis.MiniInvestmentFixtures.create(baseDate).records[0], price: -1 };
  await beginImport(page, { records: [invalid] });
  await expect(page.locator("#importPage h2")).toHaveText("有待处理的冲突");
  assert.deepEqual(await stored(page), original);
});
test("390px complete board, profile entry, detail edit and calendar are usable", async (t) => {
  const page = await pageFor(t);
  await writeFixtures(page);
  await page.locator("#writeInvestmentTestData").scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${output}/profile-390.png` });
  await page.locator('[data-route="investment"]').click();
  await page.locator("#toast").evaluate((node) => node.classList.remove("show"));
  await page.screenshot({ path: `${output}/board-390.png` });
  await openFilteredNote(page, "preorder", "P02");
  await page.getByRole("button", { name: "编辑资料", exact: true }).click();
  await expect(page.locator("#pageTitle")).toHaveText("修改收藏");
  await page.reload();
  await expect(page.locator("#pageTitle")).toHaveText("修改收藏");
  await page.locator('[name="note"]').fill("编辑备注，保持付款与原始日期");
  await page.locator("#formSaveButton").click();
  await expect(page.locator("#pageTitle")).toHaveText("藏品详情");
  assert.equal((await stored(page)).find((record) => record.testData.code === "P02").paid, 50);
  await page.screenshot({ path: `${output}/detail-390.png` });
  await page.locator("#headerBack").click();
  await page.locator("#headerBack").click();
  await page.locator('[data-inv-more="calendar-board"]').click();
  await page.screenshot({ path: `${output}/calendar-390.png` });
  await page.setViewportSize({ width: 430, height: 932 });
  assert.ok(await page.locator(".phone-shell").evaluate((node) => node.scrollWidth <= node.clientWidth + 1));
});
test("240-row list paginates and restores scroll; narrow layouts and long text do not overflow", async (t) => {
  const page = await pageFor(t, null, 320);
  await writeFixtures(page, "stress");
  await page.locator('[data-route="investment"]').click();
  await page.screenshot({ path: `${output}/board-320.png`, fullPage: true });
  assert.ok(await page.locator(".phone-shell").evaluate((node) => node.scrollWidth <= node.clientWidth + 1));
  await page.locator('[data-inv-more="preorder"]').click();
  assert.equal(await page.locator(".inv-notes-list .inv-note").count(), 20);
  await page.locator('[data-inv-load="notes"]').click();
  assert.equal(await page.locator(".inv-notes-list .inv-note").count(), 40);
  await page.locator(".inv-notes-list .inv-note").nth(30).scrollIntoViewIfNeeded();
  const scroll = await page.locator("#pageContent").evaluate((node) => node.scrollTop);
  await page.locator(".inv-notes-list .inv-note").nth(30).click();
  await page.locator("#headerBack").click();
  assert.equal(await page.locator(".inv-notes-list .inv-note").count(), 40);
  assert.ok(Math.abs(await page.locator("#pageContent").evaluate((node) => node.scrollTop) - scroll) < 4);
  await page.locator("#headerBack").click();
  await page.locator('[data-inv-more="calendar-board"]').click();
  await page.screenshot({ path: `${output}/calendar-320.png`, fullPage: true });
  assert.ok(await page.locator(".phone-shell").evaluate((node) => node.scrollWidth <= node.clientWidth + 1));
  assert.equal(await page.locator('img[src="x"]').count(), 0);
});
