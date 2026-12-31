import assert from "node:assert/strict";
import { openSection } from "./workspace-test-navigation.mjs";
import { after, before, test } from "node:test";
import { createServer } from "node:http";
import { readFile, mkdir } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
await import("../mini program/investment-data.js");
await import("../mini program/collection-ledger.js");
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
  const dialog = page.locator("dialog.inv-modal");
  async function create(name, channel, method) {
    await openSection(page, "collection");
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
    await openSection(page, "investment");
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
    await openSection(page, "dashboard");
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
  await openSection(page, "profile");
  const downloaded = page.waitForEvent('download');
  await page.locator('#exportBackup').click();
  return readFile(await (await downloaded).path());
}
async function importArchiveFile(page, buffer) {
  await beginImport(page, buffer);
  await expect(page.locator('#importPage h2')).toHaveText('导入完成');
  await openSection(page, "profile");
}
async function answerConfirmation(page, accept = true) {
  const dialog = page.locator(".workspace-dialog[open]");
  await dialog.locator(accept ? "[data-workspace-confirm]" : "[data-workspace-cancel]").click();
  await expect(dialog).toHaveCount(0);
}
async function beginImport(page, archive, confirmation = "accept") {
  await openSection(page, "profile");
  const buffer = Buffer.isBuffer(archive) ? archive : Buffer.from(JSON.stringify(archive));
  await page.locator("#backupImportFile").setInputFiles({ name: "backup.json", mimeType: "application/json", buffer });
  if (confirmation !== "accept") {
    const dialog = page.getByRole("dialog", { name: "合并导入备份" });
    await expect(dialog).toContainText("backup.json");
    await expect(dialog.getByRole("button", { name: "取消" })).toBeFocused();
  }
  await answerConfirmation(page, confirmation === "accept");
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
  await openSection(page, "dashboard");
  await expect(page.locator(".inv-recent .inv-panel-head p")).toContainText("1 待到账");
  await page.evaluate(() => navigate("record-detail", { id: "split-receipt" }));
  await timeline.getByRole("button", { name: "登记下一笔到账" }).click();
  await dialog.locator('[name="amount"]').fill("200");
  await dialog.locator('[name="date"]').fill("2026-12-02");
  await dialog.getByRole("button", { name: "确认保存", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator(".inv-detail-title")).toContainText("已收货 · 待结清");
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

test("receipt conflict review retains independent installments and remembers each confirmed duplicate", async t => {
  const page = await pageFor(t, null, 390, false);
  const { local, incoming } = await page.evaluate(async () => {
    const base = MiniInvestment.prepareRecord({ id: "receipt-merge", name: "到账核对", category: "其他", status: "已入库", price: 100, paid: 100, date: "2026-10-01" });
    const sold = collectionLedger.syncSale(MiniInvestment.updateSale(base, { status: "sold", soldPrice: 1600, soldDate: "2026-11-20" }), base);
    const id = collectionLedger.salePaymentState(sold).sale.id;
    const first = collectionLedger.setReceipt(sold, id, { amount: 800, date: "2026-11-22", partial: true });
    const add = (record, receiptId, amount, date) => collectionLedger.setReceipt(record, id, { amount, date }, { add: true, receiptId });
    const local = add(add(first, "ours", 200, "2026-12-01"), "local-extra", 100, "2026-12-02");
    const incoming = add(add(first, "theirs", 200, "2026-12-01"), "backup-extra", 300, "2026-12-03");
    await persistBusiness({ ...businessSnapshot(), records: [local] }, "合成数据", { mode: "fixture" });
    return { local, incoming };
  });
  await beginImport(page, { version: 6, records: [incoming], operationLogs: [] });
  await openConflictEditor(page, "到账核对");
  await page.getByRole("combobox", { name: "核对到账 2026-12-01 200" }).selectOption("local");
  await saveImportConflict(page);
  const total = page => page.evaluate(() => collectionLedger.totals(allLifeExpenses()).revenue);
  assert.equal(await total(page), 140000);
  await importArchiveFile(page, { version: 6, records: [incoming], operationLogs: [], retries: 1 });
  assert.equal(await total(page), 140000);

  const copy = await pageFor(t, null, 390, false);
  await importArchiveFile(copy, await downloadBackup(page));
  await importArchiveFile(copy, { version: 6, records: [local], operationLogs: [] });
  assert.equal(await total(copy), 140000);
});

test("a conflicting receipt with the same ID is reviewed without replacing other receipts", async t => {
  const page = await pageFor(t, null, 390, false);
  const sources = await page.evaluate(async () => {
    const I = MiniInvestment, L = MiniCollectionLedger;
    const stock = I.prepareRecord({ id: "same-receipt-id", name: "逐笔核对同编号到账", category: "其他", status: "已入库",
      price: 500, paid: 500, date: "2026-11-01" });
    const sold = L.syncSale(I.updateSale(stock, { status: "sold", soldPrice: 1600, soldDate: "2026-11-10" }), stock);
    const id = L.salePaymentState(sold).sale.id;
    const first = L.setReceipt(sold, id, { amount: 600, date: "2026-11-20", partial: true });
    const onDevice = (amount, extra, receiptId) => {
      const split = L.setReceipt(first, id, { amount: extra, date: "2026-11-21" }, { add: true, receiptId });
      const corrected = L.setReceipt(split, id, { amount, date: "2026-11-20" }, { receiptId: "initial" });
      return { ...corrected, saleTransactions: corrected.saleTransactions.map(sale => ({
        ...sale, receipts: sale.receipts.map(entry => {
          if (entry.id !== "initial") return entry;
          const { editedAt, ...legacy } = entry;
          return legacy;
        }),
      })) };
    };
    const local = onDevice(700, 100, "ours"), incoming = onDevice(750, 300, "theirs");
    await persistBusiness({ ...businessSnapshot(), records: [local] }, "合成测试", { mode: "fixture" });
    return { local, incoming };
  });
  await beginImport(page, { version: 6, records: [sources.incoming], operationLogs: [] });
  await openConflictEditor(page, sources.incoming.name);
  const row = page.getByRole("row", { name: /^同编号到账有冲突/ });
  await expect(row).toContainText("¥700");
  await expect(row).toContainText("¥750");
  await expect(page.getByRole("combobox", { name: "售出到账与退款来源" })).toHaveCount(0);
  const review = row.getByRole("combobox", { name: "核对同编号到账" });
  await expect(review.locator("option")).toHaveCount(3);
  await review.selectOption("incoming");
  const independent = page.getByRole("row", { name: /^同一天的到账金额不同/ });
  await expect(independent).toContainText("¥100");
  await expect(independent).toContainText("¥300");
  await independent.getByRole("combobox").selectOption("both");
  await saveImportConflict(page);
  const verify = async target => assert.deepEqual(await target.evaluate(() =>
    collectionLedger.salesOf(state.records[0])[0].receipts.map(receipt => [receipt.id, receipt.amountCents]).sort()),
    [["initial", 75000], ["ours", 10000], ["theirs", 30000]]);
  await verify(page);
  const copy = await pageFor(t, null, 390, false);
  await importArchiveFile(copy, await downloadBackup(page));
  for (const [record, attempt] of [[sources.local, "older-local"], [sources.incoming, "older-backup"]]) {
    await importArchiveFile(copy, { version: 6, records: [record], operationLogs: [], attempt });
  }
  await verify(copy);
});

test("a correction to a reviewed duplicate receipt leaves both independent installments in the ledger", async t => {
  for (const choice of ["local", "incoming"]) {
    const page = await pageFor(t, null, 390, false);
    const backups = await page.evaluate(async () => {
      const L = MiniCollectionLedger, I = MiniInvestment;
      const stock = I.prepareRecord({ id: "corrected-receipt-copy", name: "复核分次到账", category: "其他",
        status: "已入库", price: 500, paid: 500, date: "2026-11-01" });
      const sold = L.syncSale(I.updateSale(stock, { status: "sold", soldPrice: 1600, soldDate: "2026-11-20" }), stock);
      const id = L.salePaymentState(sold).sale.id;
      const first = L.setReceipt(sold, id, { amount: 800, date: "2026-11-25", partial: true });
      const add = (record, receiptId, amount, date) => L.setReceipt(record, id, { amount, date }, { add: true, receiptId });
      const local = add(add(first, "local-copy", 200, "2026-11-26"), "local-independent", 100, "2026-11-27");
      const recorded = add(add(first, "backup-copy", 200, "2026-11-26"), "backup-independent", 300, "2026-11-28");
      const imported = { ...recorded, saleTransactions: recorded.saleTransactions.map(sale => ({
        ...sale, receipts: sale.receipts.map(entry => {
          if (entry.id !== "backup-copy") return entry;
          const { editedAt, ...legacy } = entry;
          return legacy;
        }),
      })) };
      const [group] = L.receiptReview(local, imported);
      const merged = L.mergeSales({ ...local }, local, imported, { receiptChoices: new Map([[group.key, "local"]]) });
      const corrected = L.setReceipt(imported, id, { amount: 180, date: "2026-11-29" }, { receiptId: "backup-copy" });
      await persistBusiness({ ...businessSnapshot(), records: [merged] }, "合成测试", { mode: "fixture" });
      return { imported, corrected };
    });
    await beginImport(page, { version: 6, records: [backups.corrected], operationLogs: [] });
    await openConflictEditor(page, backups.corrected.name);
    const review = page.getByRole("row", { name: /^已核对的到账有更新/ });
    await expect(review).toContainText("2026-11-26 · ¥200");
    await expect(review).toContainText("2026-11-29 · ¥180");
    const select = review.getByRole("combobox", { name: "核对更正后的到账" });
    await expect(select.locator("option")).toHaveCount(3);
    await select.selectOption(choice);
    await saveImportConflict(page);
    const target = choice === "incoming" ? await pageFor(t, null, 390, false) : page;
    if (target !== page) await importArchiveFile(target, await downloadBackup(page));
    for (const [archive, attempt] of [[backups.imported, "old"], [backups.corrected, "repeat"]]) {
      await importArchiveFile(target, { version: 6, records: [archive], operationLogs: [], attempt });
    }
    const result = await target.evaluate(() => {
      const sale = collectionLedger.salesOf(state.records[0])[0];
      return { amount: sale.actualAmountCents, ids: sale.receipts.map(entry => entry.id).sort() };
    });
    assert.equal(result.amount, choice === "local" ? 140000 : 138000);
    assert.deepEqual(result.ids, [choice === "local" ? "local-copy" : "backup-copy", "backup-independent", "initial", "local-independent"].sort());
  }
});

test("ordinary sale cancellation conflicts preserve actual receipts whichever device received them", async t => {
  const a = await pageFor(t, null, 390, false);
  const sources = await a.evaluate(async () => {
    const I = MiniInvestment, L = MiniCollectionLedger, D = MiniProgramData;
    const base = I.prepareRecord({ id: "void-cross-ordinary", name: "撤销与到账的普通售出", category: "其他", status: "已入库",
      price: 100, paid: 100, date: "2026-11-01" });
    const sold = { ...L.syncSale(I.updateSale(base, { status: "sold", soldPrice: 150, soldDate: "2026-12-01" }), base), updatedAt: "2026-12-01T04:00:00Z" };
    const id = L.salePaymentState(sold).sale.id;
    const paid = D.trackCollectionEdit({ ...L.setReceipt(sold, id, { amount: 150, date: "2026-12-02" }),
      updatedAt: "2026-12-02T04:00:00Z" }, sold);
    const withdrawn = D.trackCollectionEdit(L.syncSale({ ...sold, status: "已入库", sale: null, soldDate: "", soldPrice: null,
      updatedAt: "2026-12-03T04:00:00Z" }, sold), sold);
    await persistBusiness({ ...businessSnapshot(), records: [paid] }, "合成测试", { mode: "fixture" });
    return { paid, withdrawn };
  });
  const b = await pageFor(t, null, 390, false);
  await importArchiveFile(b, { version: 6, records: [sources.withdrawn], operationLogs: [] });
  for (const [page, backup] of [[a, sources.withdrawn], [b, sources.paid]]) {
    await beginImport(page, { version: 6, records: [backup], operationLogs: [] });
    await openConflictEditor(page, backup.name);
    const choice = page.getByRole("combobox", { name: "撤销售出与实际到账来源" });
    await expect(choice.locator("option")).toHaveText(["选择来源", "保留已到账记录"]);
    await choice.selectOption("local");
    await saveImportConflict(page);
    assert.equal(await page.evaluate(() => collectionLedger.totals(allLifeExpenses()).revenue), 15000);
    assert.equal((await stored(page))[0].status, "已卖出");
    await importArchiveFile(page, { version: 6, records: [sources.withdrawn], operationLogs: [], check: "repeat-cancellation" });
    assert.equal(await page.evaluate(() => collectionLedger.totals(allLifeExpenses()).revenue), 15000);
  }
});

test("import holds a canceled order with receipts and preserves an independent archive decision", async t => {
  const page = await pageFor(t, null, 390, false);
  const archive = await page.evaluate(async () => {
    const I = MiniInvestment, D = MiniProgramData;
    const base = I.prepareRecord({ id: "paid-order", name: "跨设备取消", category: "其他", status: "预定中", price: 100, paid: 100, date: "2026-10-01", preorderChannel: "淘宝" });
    const pending = { ...I.beginPreorderSale(base, { id: "buyer", platform: "闲鱼", expectedAmount: 1000, date: "2026-11-20" }), updatedAt: "2026-11-20T04:00:00Z" };
    const paid = D.trackCollectionEdit({ ...collectionLedger.setReceipt(pending, "buyer", { amount: 800, date: "2026-12-01" }), updatedAt: "2026-12-01T04:00:00Z" }, pending);
    const cancelled = D.trackCollectionEdit({ ...I.finishPreorderSale(pending, { saleId: "buyer", date: "2026-12-02", cancel: true }), updatedAt: "2026-12-02T04:00:00Z" }, pending);
    const original = { ...I.prepareRecord({ ...base, id: "archived", name: "归档后改备注", status: "已入库" }),
      archived: false, createdAt: "2026-10-01T04:00:00Z", updatedAt: "2026-11-20T04:00:00Z" };
    const archived = D.trackCollectionEdit({ ...original, archived: true, updatedAt: "2026-12-01T04:00:00Z" }, original);
    const note = D.trackCollectionEdit({ ...original, note: "独立备注", updatedAt: "2026-12-02T04:00:00Z" }, original);
    await persistBusiness({ ...businessSnapshot(), records: [paid, archived] }, "合成数据", { mode: "fixture" });
    return { version: 6, records: [cancelled, note], operationLogs: [] };
  });
  await beginImport(page, archive);
  await openConflictEditor(page, "跨设备取消");
  const choice = page.getByRole("combobox", { name: "提前出售记录来源" });
  await expect(choice.locator("option")).toHaveText(["选择来源", "保留已到账记录"]);
  await choice.selectOption("local");
  await saveImportConflict(page);
  const records = await stored(page);
  const order = records.find(row => row.id === "paid-order").preorderSales[0];
  assert.deepEqual([order.status, order.actualAmount], ["pending", 800]);
  assert.deepEqual(records.filter(row => row.id === "archived").map(row => [row.archived, row.note]), [[true, "独立备注"]]);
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
  await page.locator("#deleteRecord").click();
  await answerConfirmation(page);
  await expect(page.locator("#toast")).toContainText("账单已保留");
  await openCollectionLedger(page);
  await page.locator("#ledgerYearSelect").selectOption("all");
  await expect(page.locator("#ledgerRows .ledger-undated")).toHaveText("日期待补");
  await expect(page.locator("#ledgerRows")).toContainText("原始购买");
  await expect(page.locator("#ledgerRows")).toContainText("+¥600");
  assert.equal(await page.evaluate(() => collectionLedger.totals(allLifeExpenses()).payment), 60000);
});

async function openCollectionLedger(page) {
  await openSection(page, "profile");
  await page.getByRole("button", { name: "收藏账单", exact: true }).click();
  await expect(page.locator("#pageTitle")).toHaveText("收藏账单");
}

test("the dashboard bell opens preorder tasks and shows its dot only with pending work", async t => {
  const page = await pageFor(t, null, 390, false);
  await openSection(page, "dashboard");
  const bell = page.getByRole("button", { name: "通知", exact: true });
  await expect(bell.locator(".notice-dot")).toHaveCount(0);
  await bell.click();
  await expect(page.locator("#pageTitle")).toHaveText("预定待办");
  await expect(page.locator(".inv-notes-list")).toContainText("预定待办已全部处理");
  await page.evaluate(async () => {
    const base = MiniInvestment.prepareRecord({ id: "dashboard-notice-task", name: "验证通知的预定", series: "测试厂牌",
      category: "其他", status: "预定中", price: 200, paid: 100, date: "2026-11-01", preorderChannel: "淘宝" });
    const record = MiniInvestment.beginPreorderSale(base, { id: "notice-sale", platform: "闲鱼", expectedAmount: 300, date: "2026-12-01" });
    await persistBusiness({ ...businessSnapshot(), records: [record] }, "合成预定待办", { mode: "fixture" });
    navigate("dashboard");
  });
  await expect(bell.locator(".notice-dot")).toBeVisible();
  await expect(bell).toHaveAttribute("title", "2 个待办 · 涉及 1 件藏品");
  await bell.click();
  await expect(page.locator(".inv-intro h2 small")).toHaveText("2 个待办 · 涉及 1 件藏品");
  await expect(page.locator(".inv-notes-list")).toContainText("验证通知的预定");
  await expect(page.getByRole("button", { name: "登记补款", exact: true })).toBeVisible();
  await page.locator("#headerBack").click();
  await page.locator(".inv-recent").getByRole("button", { name: /查看全部/ }).click();
  await expect(page.locator("#pageTitle")).toHaveText("预定待办");
  await expect(page.locator(".inv-notes-list")).toContainText("待买家确认");
});

test("monthly life, collection and dashboard totals show the actual year selected", async t => {
  const page = await pageFor(t, null, 390, false);
  await importArchiveFile(page, { version: 6, records: [], operationLogs: [], lifeRecords: [
    { id: "dec-last-year", name: "去年十二月", category: "收藏", amount: 40, date: "2025-12-01" },
    { id: "dec-this-year", name: "今年十二月", category: "收藏", amount: 60, date: "2026-12-01" },
  ] });
  await openSection(page, "life");
  for (const screen of [
    { year: "#lifeYearSelect", month: "#lifeMonthSelect", toggle: '[data-life-period="month"]', total: ".life-investment .big-money" },
    { year: "#ledgerYearSelect", month: "#ledgerMonthSelect", toggle: '[data-ledger-period="month"]', total: ".ledger-statement-head strong" },
  ]) {
    if (screen.year === "#ledgerYearSelect") await openCollectionLedger(page);
    const year = page.locator(screen.year);
    const total = page.locator(screen.total);
    await year.selectOption("all");
    await expect(total).toHaveText("¥100");
    await page.locator(screen.toggle).click();
    await expect(year).toHaveValue("2026");
    await expect(year.locator('option[value="all"]')).toHaveCount(0);
    await page.locator(screen.month).selectOption("12");
    await expect(total).toHaveText("¥60");
    await year.selectOption("2025");
    await expect(total).toHaveText("¥40");
  }
  await openSection(page, "dashboard");
  const dashboardYear = page.locator("#yearSelect");
  const investment = page.locator(".annual-amount strong");
  await dashboardYear.selectOption("all");
  await expect(investment).toHaveText("100");
  await page.locator('[data-dashboard-period="month"]').click();
  await expect(dashboardYear).toHaveValue("2026");
  await expect(dashboardYear.locator('option[value="all"]')).toHaveCount(0);
  await expect(investment).toHaveText("60");
  await dashboardYear.selectOption("2025");
  await expect(investment).toHaveText("40");
  await expect(page.locator("[data-dashboard-period=month]")).not.toHaveText("本月");
  await expect(page.locator(".stat-card").first()).not.toContainText("本月新增");
});

test("the investment calendar shows provisional legacy amounts and moves them to the verified month", async t => {
  const page = await pageFor(t, null, 390, false);
  await importArchiveFile(page, { version: 3, records: [{ id: "legacy-calendar-provisional", name: "旧付款藏品",
    category: "其他", status: "已入库", price: 100, paid: 100, date: "2026-12-01" }] });
  await openSection(page, "investment");
  const board = page.locator('[data-calendar="board"]');
  await expect(board.locator(".inv-month-summary > div").first()).toHaveText("本月实付¥0");
  await expect(board).toContainText("按购买日期暂记 ¥100，实际付款日期待核对");
  await board.locator('[data-inv-date="2026-12-01"]').click();
  const entry = board.getByRole("button", { name: /旧付款藏品/ });
  await expect(entry).toContainText("¥100");
  await expect(entry).toContainText("付款日待核对");
  await entry.click();
  await page.getByRole("button", { name: "核对历史付款", exact: true }).click();
  const dialog = page.locator("dialog.inv-modal");
  await dialog.locator('[name="amount"]').fill("100");
  await dialog.locator('[name="date"]').fill("2026-11-30");
  await dialog.getByRole("button", { name: "确认保存" }).click();
  await expect(dialog).toHaveCount(0);
  const result = await page.evaluate(() => ["2026-11", "2026-12"].map(month => {
    const calendar = MiniInvestment.monthSummary(state.records, month);
    return [calendar.paidCents, calendar.legacyPendingCents, collectionLedger.totals(allLifeExpenses(), month).payment];
  }));
  assert.deepEqual(result, [[10000, 0, 10000], [0, 0, 0]]);
});

test("a note conflict keeps a separate incoming receipt and a savings ID collision cannot credit a month", async t => {
  const page = await pageFor(t, null, 390, false);
  const incoming = await page.evaluate(async () => {
    const I = MiniInvestment, L = MiniCollectionLedger, D = MiniProgramData;
    const base = I.prepareRecord({ id: "merge-note-receipt", name: "备注与收款", category: "其他", status: "已入库",
      price: 100, paid: 100, date: "2026-11-01" });
    const sold = L.syncSale(I.updateSale(base, { status: "sold", soldPrice: 1000, soldDate: "2026-12-01" }), base);
    const id = L.salePaymentState(sold).sale.id;
    const first = L.setReceipt(sold, id, { amount: 800, date: "2026-12-01", partial: true });
    const second = L.setReceipt(first, id, { amount: 200, date: "2026-12-02" }, { add: true, receiptId: "unique" });
    const time = "2026-12-03T03:00:00Z";
    const local = D.trackCollectionEdit({ ...first, note: "本机备注", updatedAt: time }, first);
    const backup = D.trackCollectionEdit({ ...second, note: "备份备注", updatedAt: time }, first);
    const flow = { id: "same-flow", operationId: "same-flow", type: "manual_increase", month: "2026-12", title: "手动存款", amount: 100, createdAt: time };
    const snapshot = businessSnapshot();
    await persistBusiness({ ...snapshot, records: [local], savings: D.normalizeSavingsData({ transactions: [flow] }) }, "合成测试", { mode: "fixture" });
    return { version: 6, records: [backup], operationLogs: [], savings: { currentBalance: 100,
      transactions: [{ ...flow, type: "monthly_saving", title: "月度实际储蓄" }],
      months: { "2026-12": { salary: 500, actual: 100, confirmed: true, confirmedAt: time } } } };
  });
  await beginImport(page, incoming);
  await openConflictEditor(page, "备注与收款");
  await page.locator('[name="note"]').fill("保留的备注");
  await page.getByRole("button", { name: "保存并合并" }).click();
  await expect.poll(() => page.evaluate(() => collectionLedger.totals(allLifeExpenses()).revenue)).toBe(100000);
  assert.deepEqual(await page.evaluate(() => [state.savings.currentBalance, state.savings.transactions.length]), [100, 1]);
  await expect(page.locator("#importPage")).toContainText("同编号流水的类型");
});

test("life restores the draft after navigation and shows a prior-month expense after saving", async t => {
  const page = await pageFor(t, null, 390, false);
  await openSection(page, "life");
  await page.locator('[data-life-period="month"]').click();
  await page.locator("#floatingAdd").click();
  const form = page.locator("#lifeExpenseForm");
  await form.locator('[name="name"]').fill("补记上月");
  await form.locator('[name="amount"]').fill("10000000000");
  await openSection(page, "profile");
  await page.goBack();
  await expect(form.locator('[name="name"]')).toHaveValue("补记上月");
  await expect(form.locator('[name="amount"]')).toHaveValue("10000000000");
  await form.locator('[name="date"]').evaluate(input => { input.value = "2026-11-11"; });
  await page.locator("#formSaveButton").click();
  await expect(page.locator("#lifeMonthSelect")).toHaveValue("11");
  await expect(page.locator(".life-investment .big-money")).toHaveText("¥10,000,000,000");
  await expect(page.locator("#lifeExpenseResults")).toContainText("补记上月");
});

test("investment calendar keeps month-precision historic payments and removes archived forecasts", async t => {
  const page = await pageFor(t, null, 390, false);
  await page.evaluate(async () => {
    const old = collectionLedger.setLegacyPayments({ id: "month-only-calendar", name: "只有月份的付款", category: "其他",
      date: "2026-11-02", price: 350, paid: 350, status: "已入库" }, [{ type: "purchase", amount: 350, date: "2026-12" }]);
    const pending = MiniInvestment.prepareRecord({ id: "archived-due", name: "归档待补", category: "其他", status: "预定中", price: 1000, paid: 100,
      date: "2026-11-01", preorderChannel: "淘宝", dueDate: "2026-12-18" });
    await persistBusiness({ ...businessSnapshot(), records: [old, { ...pending, archived: true }] }, "合成测试", { mode: "fixture" });
    navigate("investment-records", { month: "2026-12", view: "calendar" });
  });
  await expect(page.locator('.inv-calendar [data-inv-detail="month-only-calendar"]')).toContainText("¥350");
  assert.equal(await page.evaluate(() => MiniInvestment.monthSummary(state.records, "2026-12").dueCents), 0);
  await openSection(page, "profile");
  await expect(page.locator(".portrait-stats strong").first()).toHaveText("1");
});

test("ordinary cached covers travel in a backup without creating a cover conflict", async t => {
  const page = await pageFor(t, null, 390, false);
  const source = "https://cover.invalid/normal.png";
  await page.evaluate(async ({ source, testImage }) => {
    const record = MiniInvestment.prepareRecord({ id: "packed-ordinary-cover", name: "普通缓存图片", category: "其他",
      status: "已入库", price: 50, paid: 50, date: "2026-12-01", imageUrl: source });
    const cache = await caches.open("wanwu-mini-covers-v1");
    await cache.put(source, new Response(Uint8Array.from(atob(testImage.split(",")[1]), char => char.charCodeAt(0)), { headers: { "Content-Type": "image/png" } }));
    await persistBusiness({ ...businessSnapshot(), records: [record] }, "合成数据", { mode: "fixture" });
  }, { source, testImage });
  const backup = await downloadBackup(page);
  const [record] = JSON.parse(backup).records;
  assert.deepEqual([record.imageUrl, record.embeddedCover.source, record.embeddedCover.data], [source, source, testImage]);
  await importArchiveFile(page, backup);
  const copy = await pageFor(t, null, 390, false);
  await importArchiveFile(copy, backup);
  await openSection(copy, "collection");
  await expect(copy.locator('[data-record-id="packed-ordinary-cover"] img')).toHaveAttribute("src", testImage);
});

test("collection ledger stages a V3 sale, lets it be verified, and round-trips the same sale", async t => {
  const sold = { id: "legacy-sold-example", name: "历史藏品", category: "其他", series: "旧档", status: "已卖出", quantity: 1, price: 520, paid: 520, soldPrice: 514, date: "2026-02-10" };
  const other = { ...sold, id: "legacy-buy-example", name: "普通收藏", status: "已入库", price: 9480, paid: 9480, soldPrice: null };
  const original = { version: 3, records: [sold, other], lifeRecords: [{ id: "manual-only", name: "餐费", category: "食", amount: 20, date: "2026-11-01" }] };
  const page = await pageFor(t, { [key]: JSON.stringify(original.records), [lifeKey]: JSON.stringify(original.lifeRecords) }, 390, false);
  await openSection(page, "life");
  await page.locator('[data-life-category="收藏"]').click();
  await expect(page.locator(".life-investment .big-money")).toHaveText("¥10,000");
  await expect(page.getByText("查看金额明细", { exact: true })).toHaveCount(0);
  await expect(page.getByText("历史到账已默认补录", { exact: true })).toHaveCount(0);
  await openSection(page, "dashboard");
  await expect(page.getByRole("button", { name: /查看收藏账单/ })).toBeVisible();
  await openCollectionLedger(page);
  const net = page => page.locator(".ledger-statement-head strong");
  await expect(net(page)).toHaveText("¥10,000");
  await expect(page.locator(".ledger-amounts")).toContainText("收藏现金净流出");
  await page.locator('[data-ledger-period="month"]').click();
  await expect(net(page)).toHaveText("¥0");
  await page.locator('[data-ledger-period="year"]').click();
  await page.locator('[data-ledger-filter="history"]').click();
  await expect(page.locator("#ledgerRows")).toContainText("按成交价估算，未计入收支");
  await page.locator("[data-ledger-review]").check();
  await page.locator("#ledgerHistoryBatch").click();
  const dialog = page.locator("dialog.inv-modal");
  await expect(dialog.locator('[name="amount-0"]')).toHaveValue("514");
  await expect(dialog.locator('[name="date-0"]')).toHaveValue("");
  await dialog.locator('[name="date-0"]').fill("");
  await dialog.getByRole("button", { name: "确认保存" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(net(page)).toHaveText("¥10,000");
  await expect(page.locator("#ledgerRows")).toContainText("到账日期待补");
  await page.locator("[data-ledger-review]").check();
  await page.locator("#ledgerHistoryBatch").click();
  await expect(dialog.locator('[name="amount-0"]')).toHaveValue("514");
  await dialog.locator('[name="date-0"]').fill("2026-10-01");
  await expect(dialog.locator("[data-receipt-preview]")).toContainText("2026");
  await dialog.getByRole("button", { name: "确认保存" }).click();
  await expect(net(page)).toHaveText("¥10,006");
  await page.locator('[data-ledger-filter="profit"]').click();
  const saleCard = page.locator("#ledgerRows .expense-card").filter({ hasText: "售出盈亏" });
  await expect(saleCard.locator(".expense-amount strong.loss")).toHaveText("-¥6");
  await expect(saleCard).toContainText("实际到账 2026.10.01 · +¥514");
  await saleCard.click();
  await expect(page.locator(".ledger-focused")).toContainText("售出到账");
  await expect(page.locator(".ledger-focused")).toBeFocused();
  await expect(page.locator(".ledger-focused")).toBeInViewport();
  await expect(page.locator("#collectionTimeline")).toContainText("历史购入");
  await page.locator("#headerBack").click();
  await expect(page.locator("#pageTitle")).toHaveText("收藏账单");
  await expect(page.locator('[data-ledger-filter="profit"]')).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator('#tabbar [data-route="collection"]')).toHaveAttribute("aria-current", "page");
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
  await expect(report.locator("summary")).toHaveText("1 笔历史售出待核对");
  await report.locator("summary").click();
  await expect(report.locator("dd")).toContainText("¥514");
  await expect(report.locator("dd")).toContainText("成交参考 · 未计入实收");
  await importArchiveFile(copy, backup);
  await importArchiveFile(copy, backup);
  await beginImport(copy, original);
  await expect(copy.locator("#importPage h2")).toHaveText("导入完成");
  await expect(report).toHaveCount(0);
  await openSection(copy, "life");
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

test("two independently recorded full refunds require a decision and return the cost only once", async t => {
  const page = await pageFor(t, null, 390, false);
  const { local, incoming, oldMerge, localLogs, incomingLogs } = await page.evaluate(() => {
    const I = MiniInvestment, L = MiniCollectionLedger;
    const base = I.prepareRecord({ id: "review-full-refunds", name: "两端登记整单退款", status: "已入库", category: "其他",
      price: 500, paid: 500, date: "2026-11-01" });
    const sold = L.syncSale(I.updateSale(base, { status: "sold", soldPrice: 1000, soldDate: "2026-12-01" }), base);
    const id = L.salesOf(sold)[0].id;
    const receipt = L.setReceipt(sold, id, { amount: 400, date: "2026-12-01" });
    const done = (idPart, amount, date) => {
      const record = L.recordBuyerRefund(receipt, id, { id: idPart, amount, date, returned: true });
      record.saleTransactions[0].saleStateChangedAt = `${date}T03:00:00Z`;
      return record;
    };
    const local = done("local-close", 400, "2026-12-02"), incoming = done("incoming-close", 450, "2026-12-03");
    const oldMerge = structuredClone(incoming);
    oldMerge.saleTransactions[0].refunds.push(local.saleTransactions[0].refunds[0]);
    const snapshot = record => ({ ...businessSnapshot(), records: [record] });
    const log = (record, actionId) => MiniOperation.derive(snapshot(receipt), snapshot(record), { actionId });
    return { local, incoming, oldMerge, localLogs: log(local, "local-close-log"), incomingLogs: log(incoming, "backup-close-log") };
  });
  const archive = (record, label = "") => ({ version: 6, records: [record], operationLogs: record === local ? localLogs : record === incoming ? incomingLogs : [], label });
  const totals = browserPage => browserPage.evaluate(() => {
    const { profit, buyerRefund } = collectionLedger.totals(allLifeExpenses(), "2026");
    return [profit, buyerRefund, collectionLedger.returnDate(state.records[0].saleTransactions[0])];
  });
  await importArchiveFile(page, archive(local));
  await beginImport(page, archive(incoming));
  await openConflictEditor(page, incoming.name);
  await expect(page.locator("[data-import-preview]")).toContainText("两端都记录了整单退款");
  await page.getByRole("combobox", { name: "核对两端的整单退款" }).selectOption("both");
  await expect(page.locator("[data-import-preview]")).toContainText("合并后已退买家 ¥850");
  await saveImportConflict(page);
  const restored = await pageFor(t, null, 390, false);
  await importArchiveFile(restored, await downloadBackup(page));
  await importArchiveFile(restored, archive(local, "older-local"));
  await importArchiveFile(restored, archive(incoming, "older-incoming"));
  assert.deepEqual(await totals(restored), [-45000, 85000, "2026-12-03"]);
  const old = await pageFor(t, null, 390, false);
  await importArchiveFile(old, archive(oldMerge));
  assert.deepEqual(await totals(old), [-45000, 85000, "2026-12-03"]);

  const keepLocal = await pageFor(t, null, 390, false);
  await importArchiveFile(keepLocal, archive(local));
  await beginImport(keepLocal, archive(incoming));
  await openConflictEditor(keepLocal, incoming.name);
  await keepLocal.getByRole("combobox", { name: "核对两端的整单退款" }).selectOption("local");
  await saveImportConflict(keepLocal);
  await importArchiveFile(keepLocal, archive(incoming, "excluded-incoming"));
  assert.deepEqual(await totals(keepLocal), [0, 40000, "2026-12-02"]);
  const logCopy = await pageFor(t, null, 390, false);
  const checkedArchive = await downloadBackup(keepLocal);
  await importArchiveFile(logCopy, checkedArchive);
  await importArchiveFile(logCopy, { ...JSON.parse(checkedArchive), label: "repeat-checked" });
  const logs = await logCopy.evaluate(async () => (await operationStore.all()).operationLogs.filter(event => event.entityId === "review-full-refunds"));
  assert.deepEqual(logs.filter(event => event.title === "登记买家退款").map(event => event.amountCents).sort((a, b) => a - b), [-45000, -40000]);
  const decisions = logs.filter(event => event.title === "核对买家退款");
  assert.equal(decisions.length, 1);
  assert.deepEqual([decisions[0].amountCents, decisions[0].businessDate, decisions[0].after.最终退款金额], [null, "2026-12-02", 400]);
  await logCopy.evaluate(id => navigate("operation-detail", { id }), decisions[0].id);
  await expect(logCopy.locator("#operationDetail")).toContainText("采用本机退款资料，最终退款 ¥400.00");
});

test("a same-ID buyer refund conflict preserves independent refunds through re-import", async t => {
  const page = await pageFor(t, null, 390, false);
  const sources = await page.evaluate(async () => {
    const I = MiniInvestment, L = MiniCollectionLedger;
    const record = I.prepareRecord({ id: "audit-refund-versions", name: "买家退款同编号", category: "其他", status: "已入库",
      price: 500, paid: 500, date: "2026-11-01" });
    const sold = L.syncSale(I.updateSale(record, { status: "sold", soldPrice: 2000, soldDate: "2026-11-15" }), record);
    const id = L.salePaymentState(sold).sale.id;
    const paid = L.setReceipt(sold, id, { amount: 1500, date: "2026-11-16" });
    const initial = L.recordBuyerRefund(paid, id, { id: "same-refund", amount: 200, date: "2026-11-20" });
    const branch = (amount, extra, receiptId, date) => {
      const corrected = L.correctBuyerRefund(initial, id, "same-refund", { amount, date: "2026-11-20" });
      const amended = L.recordBuyerRefund(corrected, id, { id: receiptId, amount: extra, date });
      return { ...amended, saleTransactions: amended.saleTransactions.map(sale => ({
        ...sale, refunds: sale.refunds.map(refund => {
          if (refund.id !== "same-refund") return refund;
          const { editedAt, ...legacy } = refund;
          return legacy;
        }),
      })) };
    };
    const local = branch(180, 100, "local-extra", "2026-11-21");
    const incoming = branch(190, 300, "incoming-extra", "2026-11-22");
    await persistBusiness({ ...businessSnapshot(), records: [local] }, "合成测试", { mode: "fixture" });
    return { local, incoming };
  });
  await beginImport(page, { version: 6, records: [sources.incoming], operationLogs: [] });
  await openConflictEditor(page, sources.incoming.name);
  const row = page.getByRole("row", { name: /^同编号退款有冲突/ });
  await expect(row).toContainText("¥180");
  await expect(row).toContainText("¥190");
  await expect(page.getByRole("combobox", { name: "售出到账与退款来源" })).toHaveCount(0);
  await row.getByRole("combobox", { name: "核对同编号退款" }).selectOption("incoming");
  await saveImportConflict(page);
  const copy = await pageFor(t, null, 390, false);
  await importArchiveFile(copy, await downloadBackup(page));
  for (const [record, attempt] of [[sources.local, "repeat-local"], [sources.incoming, "repeat-source"]]) {
    await importArchiveFile(copy, { version: 6, records: [record], operationLogs: [], attempt });
  }
  assert.deepEqual(await copy.evaluate(() => ({
    refunds: collectionLedger.salesOf(state.records[0])[0].refunds.map(refund => [refund.id, refund.amountCents]).sort(),
    total: collectionLedger.totals(allLifeExpenses()).buyerRefund,
  })), { refunds: [["incoming-extra", 30000], ["local-extra", 10000], ["same-refund", 19000]], total: 59000 });
});

test("confirming different buyer dates preserves both receipts and the choices across backup import", async t => {
  const page = await pageFor(t, null, 390, false);
  const [local, incoming] = await page.evaluate(async () => {
    const I = MiniInvestment, L = MiniCollectionLedger;
    const base = I.prepareRecord({ id: "review-buyer-dates", name: "提前出售核对买家日期", category: "其他", status: "预定中",
      price: 500, paid: 500, date: "2026-10-01", preorderChannel: "淘宝" });
    const side = (id, buyerDate, closeDate, receipt, amount) => {
      const order = I.beginPreorderSale(base, { id, platform: "闲鱼", expectedAmount: 1000, date: "2026-11-20" });
      const acknowledged = I.finishPreorderSale(order, { saleId: id, waitForReceipt: true, date: buyerDate });
      const paid = L.setReceipt(acknowledged, id, { amount, date: receipt });
      return I.finishPreorderSale(paid, { saleId: id, useRecordedReceipt: true, date: closeDate });
    };
    const local = side("dates-local", "2026-11-23", "2026-11-29", "2026-11-25", 800);
    const incoming = side("dates-incoming", "2026-11-24", "2026-12-03", "2026-12-02", 200);
    await persistBusiness({ ...businessSnapshot(), records: [local] }, "合成收货与结清记录", { mode: "fixture" });
    return [local, incoming];
  });
  const archive = (record, attempt = "") => ({ version: 6, operationLogs: [], records: [record], attempt });
  await beginImport(page, archive(incoming));
  await openConflictEditor(page, incoming.name);
  await page.getByRole("checkbox", { name: "确认是同一笔成交，合并到账与退款" }).check();
  await page.getByRole("combobox", { name: "核对买家收货日期" }).selectOption("incoming");
  await page.getByRole("combobox", { name: "核对结清日期" }).selectOption("local");
  await expect(page.locator("[data-import-preview]")).toContainText("合并后到账 ¥1,000");
  await saveImportConflict(page);
  const read = async page => {
    const [record] = await stored(page);
    const sale = record.preorderSales[0];
    return [sale.buyerConfirmedDate, sale.confirmedDate, sale.actualAmount, sale.receipts.length, record.status];
  };
  assert.deepEqual(await read(page), ["2026-11-24", "2026-11-29", 1000, 2, "已卖出"]);
  const backup = await downloadBackup(page);
  const other = await pageFor(t, null, 390, false);
  await importArchiveFile(other, archive(incoming));
  await importArchiveFile(other, backup);
  await importArchiveFile(other, archive(local, "original-local"));
  assert.deepEqual(await read(other), await read(page));
});

test("matching advance sales keeps both sides' cash and merchant fulfillment after export and repeat import", async t => {
  const page = await pageFor(t, null, 390, false);
  const { local, incoming } = await page.evaluate(async () => {
    const I = MiniInvestment, L = MiniCollectionLedger;
    const base = I.prepareRecord({ id: "double-preorder-sale", name: "双端同一笔提前出售", category: "其他", status: "预定中",
      price: 500, paid: 100, date: "2026-10-01", preorderChannel: "淘宝" });
    const branch = (id, amount, receiptDate, refund, refundDate, merchantCompleted) => {
      let record = I.beginPreorderSale(base, { id, platform: "闲鱼", expectedAmount: 1000, date: "2026-11-20" });
      if (merchantCompleted) {
        record = I.recordPayment(record, { id: "merchant-tail", amount: 400, date: "2026-11-24" }, I.today(), { settle: true });
        record = I.completeArrival(record, "2026-11-26");
      }
      record = I.finishPreorderSale(record, { saleId: id, waitForReceipt: true, date: "2026-11-29" });
      record = L.setReceipt(record, id, { amount, date: receiptDate });
      record = L.recordBuyerRefund(record, id, { id: `refund-${id}`, amount: refund, date: refundDate });
      if (merchantCompleted) record.updatedAt = "2026-12-03T04:00:02Z";
      return record;
    };
    const local = branch("preorder-mobile", 800, "2026-11-29", 50, "2026-12-01", false);
    const incoming = branch("preorder-tablet", 200, "2026-12-02", 30, "2026-12-03", true);
    await persistBusiness({ ...businessSnapshot(), records: [local] }, "合成提前出售", { mode: "fixture" });
    return { local, incoming };
  });
  const archive = (record, attempt = "") => ({ version: 6, records: [record], operationLogs: [], attempt });
  await beginImport(page, archive(incoming));
  await openConflictEditor(page, incoming.name);
  const row = page.getByRole("row", { name: /^核对成交与到账/ });
  await expect(row).toContainText("买家已收货 2026-11-29");
  await expect(row).toContainText("到账 2026-11-29 · ¥800");
  await expect(row).toContainText("到账 2026-12-02 · ¥200");
  await expect(page.getByRole("combobox", { name: "提前出售记录来源" })).toHaveCount(0);
  await row.getByRole("checkbox").check();
  await expect(page.locator("[data-import-preview]")).toContainText("合并后到账 ¥1,000 · 合并后已退买家 ¥80");
  await saveImportConflict(page);
  const check = async (page, status) => {
    const [record] = await stored(page);
    const [sale] = record.preorderSales;
    assert.deepEqual([record.arrivalCompletedDate, record.paymentCompletedDate, record.paid, record.payments.length],
      ["2026-11-26", "2026-11-24", 500, 2]);
    assert.deepEqual([sale.id, sale.status, sale.actualAmount, sale.saleAliases, sale.receipts.length, sale.refunds.length],
      ["preorder-mobile", status, 1000, ["preorder-tablet"], 2, 2]);
    assert.deepEqual(await page.evaluate(() => ["2026-11", "2026-12"].map(month => {
      const row = collectionLedger.totals(allLifeExpenses(), month);
      return [row.revenue, row.buyerRefund];
    })), [[80000, 0], [20000, 8000]]);
  };
  await check(page, "pending");
  await page.evaluate(() => navigate("record-detail", { id: "double-preorder-sale" }));
  await page.getByRole("button", { name: "确认全部结清", exact: true }).click();
  const dialog = page.locator("dialog.inv-modal");
  await dialog.getByRole("button", { name: "确认结清", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await check(page, "confirmed");
  const combined = await downloadBackup(page);
  const copy = await pageFor(t, null, 390, false);
  await importArchiveFile(copy, archive(incoming));
  await importArchiveFile(copy, combined);
  await importArchiveFile(copy, archive(local, "original-mobile"));
  await importArchiveFile(copy, archive(incoming, "original-tablet"));
  await check(copy, "confirmed");
  assert.equal((await stored(copy))[0].status, "已卖出");
  await copy.evaluate(() => navigate("record-detail", { id: "double-preorder-sale" }));
  await copy.getByRole("button", { name: "登记买家退款", exact: true }).click();
  const refundDialog = copy.locator("dialog.inv-modal");
  await refundDialog.locator('[name="amount"]').fill("920");
  await refundDialog.locator('[name="date"]').fill(baseDate);
  await refundDialog.locator('[name="returned"]').check();
  await refundDialog.getByRole("button", { name: "确认保存" }).click();
  await expect(refundDialog).toHaveCount(0);
  await importArchiveFile(copy, archive(local, "after-return-mobile"));
  await importArchiveFile(copy, archive(incoming, "after-return-tablet"));
  const [returned] = await stored(copy);
  assert.deepEqual([returned.status, returned.preorderSales.length, returned.saleTransactions[0].returned,
    returned.saleTransactions[0].saleAliases], ["已入库", 0, true, ["preorder-tablet"]]);
  assert.equal(await copy.evaluate(() => collectionLedger.totals(allLifeExpenses(), "2026").buyerRefund), 100000);
});

test("two final receipts require reconciliation and preserve the shared installment through reimport", async t => {
  const page = await pageFor(t, null, 390, false);
  const { local, incoming } = await page.evaluate(() => {
    const I = MiniInvestment, L = MiniCollectionLedger;
    const base = I.prepareRecord({ id: "two-final-receipts", name: "双端末款待核对", category: "其他", status: "已入库",
      price: 500, paid: 500, date: "2026-11-01" });
    const sold = L.syncSale(I.updateSale(base, { status: "sold", soldPrice: 1000, soldDate: "2026-12-01" }), base);
    const saleId = L.salesOf(sold)[0].id;
    const shared = L.setReceipt(sold, saleId, { amount: 200, date: "2026-12-01", partial: true });
    const local = L.setReceipt(shared, saleId, { amount: 350, date: "2026-12-02", final: true }, { add: true, receiptId: "local-final" });
    const incoming = L.setReceipt(shared, saleId, { amount: 300, date: "2026-12-03", final: true }, { add: true, receiptId: "backup-final" });
    delete incoming.saleTransactions[0].receiptPlanFinalId;
    return { local, incoming };
  });
  const archive = (record, attempt = "") => ({ version: 6, records: [record], operationLogs: [], attempt });
  const amounts = client => client.evaluate(() => {
    const sale = collectionLedger.salesOf(state.records[0])[0];
    return [sale.receiptPlanFinal, sale.receiptPlanFinalId, collectionLedger.activeReceipts(sale).map(row => row.amountCents)];
  });
  for (const choice of ["local", "both"]) {
    const client = choice === "local" ? page : await pageFor(t, null, 390, false);
    await importArchiveFile(client, archive(local));
    await beginImport(client, archive(incoming));
    await openConflictEditor(client, incoming.name);
    const row = client.getByRole("row", { name: /^两端均已标记到账结清/ });
    await expect(row).toContainText("2026-12-02 · ¥350");
    await expect(row).toContainText("2026-12-03 · ¥300");
    await row.getByRole("combobox", { name: "核对两端的末次到账" }).selectOption(choice);
    await expect(client.locator("[data-import-preview]")).toContainText(`合并后到账 ¥${choice === "local" ? 550 : 850}`);
    await saveImportConflict(client);
    const restored = await pageFor(t, null, 390, false);
    await importArchiveFile(restored, await downloadBackup(client));
    await importArchiveFile(restored, archive(incoming, "old-backup"));
    await importArchiveFile(restored, archive(local, "old-local"));
    const [closed, finalId, received] = await amounts(restored);
    assert.equal(closed, true);
    assert.deepEqual(received, choice === "local" ? [20000, 35000] : [20000, 35000, 30000]);
    if (choice === "local") assert.equal(finalId, "local-final");
  }
});

test("two unmatched receipts with different amounts on the same day require explicit review", async t => {
  const page = await pageFor(t, null, 390, false);
  const { local, incoming, inputLogs } = await page.evaluate(async () => {
    const I = MiniInvestment, L = MiniCollectionLedger;
    const base = I.prepareRecord({ id: "same-day-receipt-amount", name: "同日到账金额待核对", category: "其他",
      status: "已入库", price: 500, paid: 500, date: "2026-11-01" });
    const side = amount => {
      const sold = L.syncSale(I.updateSale(base, { status: "sold", soldPrice: 1000, soldDate: "2026-12-01" }), base);
      return [sold, L.setReceipt(sold, L.salePaymentState(sold).sale.id, { amount, date: "2026-12-02", partial: true })];
    };
    const [localDeal, local] = side(400), [incomingDeal, incoming] = side(450);
    await persistBusiness({ ...businessSnapshot(), records: [localDeal] }, "合成同日到账", { mode: "fixture" });
    await persistBusiness({ ...businessSnapshot(), records: [local] }, "登记售出到账");
    const snapshot = record => ({ ...businessSnapshot(), records: [record] });
    const inputLogs = MiniOperation.derive(snapshot(incomingDeal), snapshot(incoming), { actionId: "same-day-receipt-backup" });
    return { local, incoming, inputLogs };
  });
  const archive = (record, attempt = "") => ({ version: 6, records: [record], operationLogs: record === incoming ? inputLogs : [], attempt });
  await beginImport(page, archive(incoming));
  await openConflictEditor(page, incoming.name);
  await page.getByRole("checkbox", { name: "确认是同一笔成交，合并到账与退款" }).check();
  const row = page.getByRole("row", { name: /^同一天的到账金额不同/ });
  await expect(row).toContainText("2026-12-02 · ¥400");
  await expect(row).toContainText("2026-12-02 · ¥450");
  const choice = row.getByRole("combobox");
  await choice.selectOption("both");
  await expect(page.locator("[data-import-preview]")).toContainText("合并后到账 ¥850");
  await choice.selectOption("incoming");
  await expect(page.locator("[data-import-preview]")).toContainText("合并后到账 ¥450");
  await saveImportConflict(page);
  const copy = await pageFor(t, null, 390, false);
  await importArchiveFile(copy, await downloadBackup(page));
  await importArchiveFile(copy, archive(local, "repeat-local"));
  await importArchiveFile(copy, archive(incoming, "repeat-incoming"));
  assert.deepEqual(await copy.evaluate(() => collectionLedger.saleRows(state.records[0]).map(row => [row.date, row.cents])), [["2026-12-02", 45000]]);
  const logs = await copy.evaluate(async () => (await operationStore.all()).operationLogs.filter(row => row.entityId === "same-day-receipt-amount"));
  assert.deepEqual(logs.filter(row => row.title === "登记售出到账").map(row => row.amountCents).sort(), [40000, 45000]);
  const reconciled = logs.filter(row => row.title === "核对售出到账");
  assert.equal(reconciled.length, 1);
  assert.deepEqual([reconciled[0].after.最终入账金额, reconciled[0].amountCents], [450, null]);
  await copy.evaluate(id => navigate("operation-detail", { id }), reconciled[0].id);
  const details = copy.locator("#operationDetail");
  await expect(details).toContainText("同一笔到账，采用备份资料");
  await expect(details).toContainText("¥450.00");
});

test("a legacy receipt withdrawal affects only its matching installment after backup merge", async t => {
  const page = await pageFor(t, null, 390, false);
  const { cleared, incoming } = await page.evaluate(() => {
    const I = MiniInvestment, L = MiniCollectionLedger;
    const base = I.prepareRecord({ id: "legacy-receipt-withdrawal", name: "旧撤回和分笔到账", category: "其他", status: "已入库",
      price: 200, paid: 200, date: "2026-11-01" });
    const sold = L.syncSale(I.updateSale(base, { status: "sold", soldPrice: 700, soldDate: "2026-12-01" }), base);
    const id = L.salesOf(sold)[0].id;
    const receipt = L.setReceipt(sold, id, { amount: 300, date: "2026-12-01", partial: true });
    const incoming = L.setReceipt(receipt, id, { amount: 100, date: "2026-12-02" }, { add: true, receiptId: "second" });
    const cleared = L.setReceipt(receipt, id, {}, { clear: true });
    delete cleared.saleTransactions[0].receipts;
    cleared.saleTransactions[0].receiptReviewedAt = "2026-12-03T02:00:00Z";
    incoming.saleTransactions[0].receipts.forEach(entry => { entry.editedAt = "2026-12-02T02:00:00Z"; });
    return { cleared, incoming };
  });
  const backup = (record, attempt = "") => ({ version: 6, records: [record], operationLogs: [], attempt });
  const totals = page => page.evaluate(() => collectionLedger.saleRows(state.records[0]).map(row => [row.date, row.cents]));
  await importArchiveFile(page, backup(cleared));
  await importArchiveFile(page, backup(incoming));
  assert.deepEqual(await totals(page), [["2026-12-02", 10000]]);

  const unknown = structuredClone(incoming);
  unknown.saleTransactions[0].receipts.find(entry => entry.id === "initial").id = "unmatched-bank-id";
  const copy = await pageFor(t, null, 390, false);
  await importArchiveFile(copy, backup(unknown));
  await beginImport(copy, backup(cleared));
  await openConflictEditor(copy, cleared.name);
  const row = amount => copy.getByRole("row", { name: /历史撤回与到账明细/ }).filter({ hasText: `¥${amount}` }).getByRole("combobox");
  await row(300).selectOption("incoming");
  await row(100).selectOption("incoming");
  await expect(copy.locator("[data-import-preview]")).toContainText("一条历史撤回只能对应一笔到账");
  await row(100).selectOption("local");
  await saveImportConflict(copy);
  const restored = await pageFor(t, null, 390, false);
  await importArchiveFile(restored, await downloadBackup(copy));
  await importArchiveFile(restored, backup(cleared, "old-clear"));
  await importArchiveFile(restored, backup(unknown, "old-detail"));
  assert.deepEqual(await totals(restored), [["2026-12-02", 10000]]);

  const refunded = await page.evaluate(incoming => {
    const sale = incoming.saleTransactions[0];
    sale.receipts = sale.receipts.filter(entry => entry.id === "initial");
    sale.actualAmountCents = sale.receipts[0].amountCents;
    return MiniCollectionLedger.recordBuyerRefund(incoming, sale.id, { amount: 80, date: "2026-12-02" });
  }, incoming);
  const refundPage = await pageFor(t, null, 390, false);
  await importArchiveFile(refundPage, backup(refunded));
  await beginImport(refundPage, backup(cleared));
  await openConflictEditor(refundPage, cleared.name);
  const linkedChoice = refundPage.getByRole("combobox", { name: "核对历史到账撤回" });
  await linkedChoice.selectOption("incoming");
  await expect(refundPage.locator("[data-import-preview]")).toContainText("这笔出售已有买家退款");
  await linkedChoice.selectOption("local");
  await saveImportConflict(refundPage);
  assert.deepEqual(await totals(refundPage), [["2026-12-01", 30000], ["2026-12-02", -8000]]);
});

test("confirming a real refund after withdrawing its last receipt allocates it to the debit period", async t => {
  const page = await pageFor(t, null, 390, false);
  const { cleared, refunded } = await page.evaluate(() => {
    const I = MiniInvestment, L = MiniCollectionLedger;
    const base = I.prepareRecord({ id: "withdrawn-receipt-refund", name: "撤回到账保留实际退款", status: "已入库", category: "其他",
      price: 0, paid: 0, date: "2026-11-01" });
    const sold = L.syncSale(I.updateSale(base, { status: "sold", soldPrice: 600, soldDate: "2026-12-01" }), base);
    const id = L.salesOf(sold)[0].id;
    const receipt = L.setReceipt(sold, id, { amount: 600, date: "2026-12-01" });
    receipt.saleTransactions[0].receiptReviewedAt = "2026-12-01T02:00:00Z";
    const cleared = L.setReceipt(receipt, id, {}, { clear: true });
    cleared.saleTransactions[0].receipts[0].editedAt = "2026-12-03T02:00:00Z";
    return { cleared, refunded: L.recordBuyerRefund(receipt, id, { id: "actual-refund", amount: 200, date: "2026-12-02" }) };
  });
  const archive = (record, label = "") => ({ version: 6, records: [record], operationLogs: [], label });
  await importArchiveFile(page, archive(cleared));
  await beginImport(page, archive(refunded));
  await openConflictEditor(page, refunded.name);
  const choice = page.getByRole("combobox", { name: "核对撤回到账及买家退款" });
  await expect(page.getByRole("row", { name: /撤回到账后仍有退款/ })).toContainText("2026-12-02 · ¥200");
  await choice.selectOption("incoming");
  await expect(page.locator("[data-import-preview]")).toContainText("合并后到账 ¥600");
  await choice.selectOption("local");
  await expect(page.locator("[data-import-preview]")).toContainText("合并后到账 ¥0 · 合并后已退买家 ¥200");
  await saveImportConflict(page);
  const copy = await pageFor(t, null, 390, false);
  await importArchiveFile(copy, await downloadBackup(page));
  await importArchiveFile(copy, archive(refunded, "old-receipt-backup"));
  await importArchiveFile(copy, archive(cleared, "older-withdrawal"));
  await openSection(copy, "life");
  await expect(copy.locator(".life-investment .investment-split strong").last()).toHaveText("-¥200");
  await copy.locator("#lifeYearSelect").selectOption("all");
  await expect(copy.locator(".life-investment .investment-split strong").last()).toHaveText("-¥200");
  assert.deepEqual(await copy.evaluate(() => collectionLedger.saleRows(state.records[0]).map(row => [row.type, row.profitDate, row.profitCents])),
    [["buyer-refund", "2026-12-02", -20000]]);
  assert.equal(await copy.evaluate(() => saleProfit(state.records[0])), -200);
  const afterRestoring = await copy.evaluate(async () => {
    const record = { ...state.records[0], status: "已入库", sale: null, soldDate: "", soldPrice: null };
    await persistBusiness({ ...businessSnapshot(), records: [record] }, "恢复藏品状态");
    const restored = state.records[0];
    return [restored.saleTransactions[0].voided, collectionLedger.shouldArchive(restored), collectionLedger.totals(allLifeExpenses(), "2026").profit];
  });
  assert.deepEqual(afterRestoring, [true, true, -20000]);
});

test("reviewing a historical receipt alone preserves the other device's refunds", async t => {
  for (const preorder of [false, true]) {
    const page = await pageFor(t, null, 390, false);
    const { local, incoming, effectiveDates } = await page.evaluate(async preorder => {
      const I = MiniInvestment, L = MiniCollectionLedger;
      const base = I.prepareRecord({ id: "merge-historical-receipt", name: "一端改到账另一端退款", category: "其他",
        status: preorder ? "预定中" : "已入库", price: 300, paid: 300, date: "2026-11-01", preorderChannel: preorder ? "淘宝" : "" });
      const dealDate = "2026-12-01";
      const sold = preorder ? I.finishPreorderSale(I.beginPreorderSale(base, { id: "buyer", platform: "闲鱼", date: dealDate, expectedAmount: 400 }),
        { saleId: "buyer", date: dealDate, actualDate: dealDate, amount: 400 })
        : L.syncSale(I.updateSale(base, { status: "sold", soldPrice: 400, soldDate: dealDate }), base);
      const id = L.salesOf(sold)[0].id;
      const original = preorder ? sold : L.setReceipt(sold, id, { amount: 400, date: dealDate });
      const refundDate = "2026-12-02";
      const local = L.recordBuyerRefund(original, id, { id: "other-side-refund", amount: 80, date: refundDate });
      const incoming = L.setReceipt(original, id, { amount: 400, date: refundDate });
      await persistBusiness({ ...businessSnapshot(), records: [local] }, "合成历史到账和退款", { mode: "fixture" });
      return { local, incoming, effectiveDates: [dealDate, refundDate] };
    }, preorder);
    const backup = (record, attempt = "") => ({ version: 6, records: [record], operationLogs: [], attempt });
    await beginImport(page, backup(incoming));
    await openConflictEditor(page, incoming.name);
    const row = page.getByRole("row", { name: /^历史到账资料有差异/ });
    await expect(row).toContainText(effectiveDates[0]);
    await expect(row).toContainText(effectiveDates[1]);
    await row.getByRole("combobox", { name: "核对历史到账" }).selectOption("incoming");
    await saveImportConflict(page);
    const copy = await pageFor(t, null, 390, false);
    await importArchiveFile(copy, await downloadBackup(page));
    await importArchiveFile(copy, backup(local, "repeat-local"));
    const ledger = await copy.evaluate(() => collectionLedger.saleRows(state.records[0]).filter(row => row.cents !== 0).map(row => [row.date, row.cents]));
    assert.deepEqual(ledger, [[effectiveDates[1], 40000], [effectiveDates[1], -8000]]);

    const stale = structuredClone(incoming);
    const sale = (stale.preorderSales || stale.saleTransactions)[0];
    sale.actualDate = baseDate;
    delete sale.receiptReviewedAt;
    await beginImport(copy, backup(stale, "invalid-date"));
    await openConflictEditor(copy, incoming.name);
    await copy.getByRole("combobox", { name: "核对同编号到账" }).selectOption("incoming");
    await expect(copy.locator("[data-import-preview]")).toContainText("买家退款日期早于首笔实际到账");
  }
});

test("matching separately registered sales keeps both receipts and refunds through re-import on either device", async t => {
  const page = await pageFor(t, null, 390, false);
  const { local, incoming, edited } = await page.evaluate(async () => {
    const I = MiniInvestment, L = MiniCollectionLedger;
    const base = I.prepareRecord({ id: "double-registered-sale", name: "双端同一笔成交", category: "其他", status: "已入库",
      price: 500, paid: 500, date: "2026-10-01" });
    const sold = I.updateSale(base, { status: "sold", soldPrice: 1000, soldDate: "2026-11-25" });
    const branch = (id, amount, date, refund, refundDate) => {
      const sale = { ...L.syncSale(sold, base).saleTransactions[0], id };
      const receipt = L.setReceipt({ ...sold, saleTransactions: [sale] }, id, { amount, date, partial: true });
      return L.recordBuyerRefund(receipt, id, { id: `refund-${id}`, amount: refund, date: refundDate });
    };
    const local = branch("mobile-deal", 800, "2026-11-30", 50, "2026-12-01");
    const incoming = branch("tablet-deal", 200, "2026-12-02", 60, "2026-12-03");
    const edited = L.setReceipt(incoming, "tablet-deal", { amount: 180, date: "2026-12-03" });
    await persistBusiness({ ...businessSnapshot(), records: [local] }, "合成成交", { mode: "fixture" });
    return { local, incoming, edited };
  });
  const archive = (record, attempt = "") => ({ version: 6, operationLogs: [], records: [record], attempt });
  const totals = page => page.evaluate(() => {
    const rows = allLifeExpenses();
    const read = month => {
      const summary = collectionLedger.totals(rows, month);
      return [summary.revenue, summary.buyerRefund, summary.profit];
    };
    return [read("2026-11"), read("2026-12"), read("2026")];
  });
  await beginImport(page, archive(incoming));
  await openConflictEditor(page, incoming.name);
  const row = page.getByRole("row", { name: /^核对成交与到账/ });
  await expect(row).toContainText("到账 2026-11-30 · ¥800");
  await expect(row).toContainText("到账 2026-12-02 · ¥200");
  await expect(page.getByRole("combobox", { name: "售出到账与退款来源" })).toHaveCount(0);
  await row.getByRole("checkbox", { name: "确认是同一笔成交，合并到账与退款" }).check();
  await expect(page.locator("[data-import-preview]")).toContainText("合并后到账 ¥1,000 · 合并后已退买家 ¥110");
  await saveImportConflict(page);
  const expected = [[80000, 0, 30000], [20000, 11000, 9000], [100000, 11000, 39000]];
  assert.deepEqual(await totals(page), expected);
  const combined = await downloadBackup(page);
  const copy = await pageFor(t, null, 390, false);
  await importArchiveFile(copy, archive(incoming));
  await importArchiveFile(copy, combined);
  await importArchiveFile(copy, archive(local, "original-mobile"));
  await importArchiveFile(copy, archive(incoming, "original-tablet"));
  assert.deepEqual(await totals(copy), expected);
  await importArchiveFile(copy, archive(edited));
  assert.deepEqual(await totals(copy), [[80000, 0, 30000], [18000, 11000, 7000], [98000, 11000, 37000]]);
  const [sale] = (await stored(copy))[0].saleTransactions;
  assert.deepEqual([sale.id, sale.saleAliases, sale.receipts.length, sale.refunds.length], ["mobile-deal", ["tablet-deal"], 2, 2]);
});

test("reviewing a shared refund voucher keeps both devices' independent refunds after export and repeat import", async t => {
  const page = await pageFor(t, null, 390, false);
  const [local, incoming] = await page.evaluate(async () => {
    const I = MiniInvestment, L = MiniCollectionLedger;
    const base = I.prepareRecord({ id: "shared-refund-voucher", name: "两机退款凭证", category: "其他", status: "已入库",
      price: 500, paid: 500, date: "2026-10-01" });
    const sold = L.syncSale(I.updateSale(base, { status: "sold", soldPrice: 1500, soldDate: "2026-11-15" }), base);
    const id = L.salePaymentState(sold).sale.id;
    const paid = L.setReceipt(sold, id, { amount: 1500, date: "2026-11-16" });
    const refund = (record, entryId, amount, date, reference) => L.recordBuyerRefund(record, id, { id: entryId, amount, date, reference });
    const local = refund(refund(paid, "mobile-copy", 180, "2026-11-20", "凭证-1"), "mobile-extra", 100, "2026-11-21");
    const incoming = refund(refund(paid, "tablet-copy", 190, "2026-11-20", "凭证-1"), "tablet-extra", 300, "2026-11-22");
    await persistBusiness({ ...businessSnapshot(), records: [local] }, "合成退款", { mode: "fixture" });
    return [local, incoming];
  });
  const archive = (record, attempt = "") => ({ version: 6, records: [record], operationLogs: [], attempt });
  await beginImport(page, archive(incoming));
  await openConflictEditor(page, incoming.name);
  const row = page.getByRole("row", { name: /^同凭证退款有冲突/ });
  await expect(row).toContainText("¥180 · 凭证-1");
  await expect(row).toContainText("¥190 · 凭证-1");
  await expect(page.getByRole("combobox", { name: "售出到账与退款来源" })).toHaveCount(0);
  await row.getByRole("combobox", { name: "核对同凭证退款" }).selectOption("incoming");
  await saveImportConflict(page);
  const copy = await pageFor(t, null, 390, false);
  await importArchiveFile(copy, await downloadBackup(page));
  await importArchiveFile(copy, archive(local, "re-import-local"));
  await importArchiveFile(copy, archive(incoming, "re-import-incoming"));
  const totals = await copy.evaluate(() => {
    const rows = allLifeExpenses();
    const annual = collectionLedger.totals(rows, "2026");
    const monthly = collectionLedger.totals(rows, "2026-11");
    return [annual.revenue, annual.profit, annual.net, monthly.buyerRefund];
  });
  assert.deepEqual(totals, [150000, 41000, 9000, 59000]);
  assert.deepEqual((await stored(copy))[0].saleTransactions[0].refunds.map(row => row.id).sort(),
    ["mobile-extra", "tablet-copy", "tablet-extra"]);
});

test("a corrected duplicate buyer refund can be reviewed without replacing independent refunds", async t => {
  for (const choice of ["local", "incoming"]) {
    const page = await pageFor(t, null, 390, false);
    const data = await page.evaluate(async () => {
      const L = MiniCollectionLedger, I = MiniInvestment;
      const stock = I.prepareRecord({ id: "refund-correction-review", name: "核对买家退款更正", category: "其他", status: "已入库",
        price: 500, paid: 500, date: "2026-11-01" });
      const sold = L.syncSale(I.updateSale(stock, { status: "sold", soldPrice: 1600, soldDate: "2026-11-20" }), stock);
      const saleId = L.salePaymentState(sold).sale.id;
      const paid = L.setReceipt(sold, saleId, { amount: 1400, date: "2026-11-25" });
      const refund = (record, id, amount, date) => L.recordBuyerRefund(record, saleId, { id, amount, date });
      const local = refund(refund(paid, "local-copy", 200, "2026-11-26"), "local-extra", 100, "2026-11-27");
      const old = refund(refund(paid, "backup-copy", 200, "2026-11-26"), "backup-extra", 300, "2026-11-28");
      const [group] = L.buyerRefundReview(local, old);
      const merged = L.mergeSales({ ...local }, local, old, { refundChoices: new Map([[group.key, "local"]]) });
      const amended = L.correctBuyerRefund(old, saleId, "backup-copy", { amount: 180, date: "2026-11-29" });
      await persistBusiness({ ...businessSnapshot(), records: [merged] }, "合成测试", { mode: "fixture" });
      return { old, amended };
    });
    await beginImport(page, { version: 6, records: [data.amended], operationLogs: [] });
    await openConflictEditor(page, data.amended.name);
    const review = page.getByRole("row", { name: /^已核对的退款有更新/ });
    await expect(review).toContainText("2026-11-26 · ¥200");
    await expect(review).toContainText("2026-11-29 · ¥180");
    await expect(page.getByRole("combobox", { name: "售出到账与退款来源" })).toHaveCount(0);
    await review.getByRole("combobox", { name: "核对更正后的退款" }).selectOption(choice);
    await saveImportConflict(page);
    for (const [record, attempt] of [[data.old, 1], [data.amended, 2]]) {
      await importArchiveFile(page, { version: 6, records: [record], operationLogs: [], attempt });
    }
    assert.equal(await page.evaluate(() => collectionLedger.totals(allLifeExpenses()).buyerRefund), choice === "local" ? 60000 : 58000);
    const ids = await page.evaluate(() => collectionLedger.salesOf(state.records[0])[0].refunds.map(r => r.id).sort());
    assert.deepEqual(ids, [choice === "local" ? "local-copy" : "backup-copy", "backup-extra", "local-extra"].sort());
  }
});

test("a collection-only price correction surfaces the mismatch in its existing voucher", async t => {
  const page = await pageFor(t, null, 390, false);
  const incoming = await page.evaluate(async () => {
    const I = MiniInvestment, D = MiniProgramData, L = MiniCollectionLedger;
    const base = D.trackCollectionEdit(I.prepareRecord({ id: "voucher-cost-reviewed", name: "关联凭证的付款",
      category: "其他", status: "已入库", date: "2026-12-01", price: 100, paid: 100, updatedAt: "2026-12-01T04:00:00Z" }));
    const voucher = { id: "moved-cost-voucher", name: "原金额凭证", category: "收藏", date: base.date,
      amount: 100, collectionPaymentRef: L.paymentRows(base)[0].id };
    await persistBusiness({ ...businessSnapshot(), records: [base], lifeRecords: [voucher] }, "合成已有凭证", { mode: "fixture" });
    const corrected = I.prepareRecord({ ...base, price: 120 }, base, I.today(), { correctPurchasePrice: true });
    return D.trackCollectionEdit({ ...corrected, updatedAt: "2026-12-02T04:00:00Z" }, base);
  });
  await beginImport(page, { version: 6, records: [incoming], operationLogs: [] });
  await expect(page.locator("#importPage h2")).toHaveText("导入完成");
  const notice = page.locator("#importVoucherMismatches");
  await expect(notice).toContainText("凭证金额 ¥100 · 收藏付款金额 ¥120");
  await notice.getByRole("button", { name: "核对 原金额凭证" }).click();
  await expect(page.locator("#manualLinkStatus")).toContainText("关联付款与支出金额不同");
  await page.locator('#lifeExpenseForm [name="amount"]').fill("120");
  await page.locator("#formSaveButton").click();
  await expect(page.locator("#importPage h2")).toHaveText("导入完成");
  await expect(notice).toHaveCount(0);
  assert.equal(await page.evaluate(() => collectionLedger.totals(allLifeExpenses(), "2026").payment), 12000);
});

test("collection-only imports flag local vouchers moved into a different period", async t => {
  for (const requiresReview of [false, true]) {
    const page = await pageFor(t, null, 390, false);
    const incoming = await page.evaluate(async requiresReview => {
      const I = MiniInvestment, L = MiniCollectionLedger;
      const legacy = L.migrateRecord(I.normalizeRecord({ id: "only-collection-date", name: "核对付款日期",
        category: "其他", status: "已入库", price: 100, paid: 100, date: "2025-12-01" }));
      const verify = date => L.setLegacyPayments(legacy, [{ amount: 100, type: "purchase", date }]);
      const record = requiresReview ? verify("2025-12-01") : legacy;
      const payment = L.paymentRows(record)[0];
      const voucher = { id: "only-collection-existing-voucher", name: "本机已有凭证", category: "收藏", amount: 100,
        date: "2025-12-01", collectionPaymentRef: payment.legacyRoot || payment.id };
      await persistBusiness({ ...businessSnapshot(), records: [record], lifeRecords: [voucher] }, "合成已有凭证", { mode: "fixture" });
      return verify("2026-01-02");
    }, requiresReview);
    await beginImport(page, { version: 6, operationLogs: [], records: [incoming] });
    if (requiresReview) {
      await openConflictEditor(page, incoming.name);
      await page.getByRole("combobox", { name: "历史付款核对来源" }).selectOption("incoming");
      await saveImportConflict(page);
    } else {
      await expect(page.locator("#importPage h2")).toHaveText("导入完成");
    }
    const notice = page.locator("#importCrossPeriodVouchers");
    await expect(notice).toContainText("凭证日期 2025.12.01 · 收藏付款日期 2026.01.02");
    await notice.getByRole("button", { name: "核对 本机已有凭证" }).click();
    await expect(page.locator("#manualLinkStatus")).toContainText("收藏付款日期 2026.01.02");
    assert.deepEqual(await page.evaluate(() => ["2025", "2026"].map(year => collectionLedger.totals(allLifeExpenses(), year).payment)), [0, 10000]);
  }
});

test("import results flag an existing cross-year voucher and open the saved link for review", async t => {
  const page = await pageFor(t, null, 390, false);
  const archive = await page.evaluate(() => {
    const record = MiniInvestment.prepareRecord({ id: "import-prior-year-payment", name: "旧收藏付款", category: "其他",
      series: "测试厂牌", status: "已入库", price: 100, paid: 100, date: "2025-12-12" });
    return { version: 6, operationLogs: [], records: [record], lifeRecords: [{ id: "import-cross-year-voucher",
      name: "旧备份凭证", category: "收藏", amount: 100, date: "2026-12-01",
      collectionPaymentRef: MiniCollectionLedger.paymentRows(record)[0].id }] };
  });
  await beginImport(page, archive);
  await expect(page.locator("#importPage h2")).toHaveText("导入完成");
  const notice = page.locator("#importCrossPeriodVouchers");
  await expect(notice).toContainText("凭证日期 2026.12.01 · 收藏付款日期 2025.12.12");
  await notice.getByRole("button", { name: "核对 旧备份凭证" }).click();
  await expect(page.locator("#lifeExpenseForm [name=name]")).toHaveValue("旧备份凭证");
  await expect(page.locator("#manualLinkStatus")).toContainText("关联后按收藏付款日期记账");
  await page.goBack();
  await expect(notice).toBeVisible();
  await page.reload();
  await expect(notice).toContainText("1 笔关联凭证跨期入账");
});

test("a cross-year voucher shows the payment's posting date and waits for confirmation before linking", async t => {
  const page = await pageFor(t, null, 390, false);
  await page.evaluate(async () => {
    const record = MiniInvestment.prepareRecord({ id: "prior-year-collection-payment", name: "上年收藏付款", category: "其他",
      series: "测试厂牌", status: "已入库", price: 100, paid: 100, date: "2025-12-12" });
    await persistBusiness({ ...businessSnapshot(), records: [record] }, "合成上年付款", { mode: "fixture" });
  });
  await openSection(page, "life");
  await page.locator("#floatingAdd").click();
  const form = page.locator("#lifeExpenseForm");
  await form.locator('[data-life-pick="收藏"]').click();
  await form.locator('[name="name"]').fill("今年的手工凭证");
  await form.locator('[name="amount"]').fill("100");
  await form.locator('[name="collectionPaymentRef"]').selectOption({ label: "上年收藏付款 · 2025.12.12 · ¥100" });
  const warning = page.locator("#manualLinkStatus");
  await expect(warning).toContainText("2025.12.12");
  const setDate = date => form.locator('[name="date"]').evaluate((input, date) => {
    input.value = date;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }, date);
  await setDate("2025-12-12");
  await expect(warning).toBeHidden();
  await setDate(baseDate);
  await page.locator("#formSaveButton").click();
  await answerConfirmation(page, false);
  await expect(form).toBeVisible();
  assert.equal(await page.evaluate(() => state.lifeRecords.length), 0);
  await page.locator("#formSaveButton").click();
  await answerConfirmation(page);
  await expect(form).toHaveCount(0);
  assert.deepEqual(await page.evaluate(() => {
    const rows = allLifeExpenses();
    return [state.lifeRecords[0].date, ...["2025", "2026"].map(year => collectionLedger.totals(rows, year).payment)];
  }), [baseDate, 10000, 0]);
});

test("a corrected collection payment keeps its existing manual voucher when switching backup IDs", async t => {
  const page = await pageFor(t, null, 390, false);
  const data = await page.evaluate(async () => {
    const I = MiniInvestment, L = MiniCollectionLedger;
    const base = I.prepareRecord({ id: "reviewed-due-date", name: "修正补款日期", category: "其他", status: "预定中",
      price: 500, paid: 0, date: "2026-11-01", preorderChannel: "淘宝" });
    const prior = I.recordPayment(base, { id: "local-tail", amount: 100, date: "2026-11-29" });
    const old = I.recordPayment(base, { id: "backup-tail", amount: 100, date: "2026-11-29" });
    const corrected = I.recordPayment(base, { id: "backup-tail", amount: 100, date: "2026-11-30" });
    const record = { ...prior, payments: L.rememberPaymentChoices(prior.payments, prior.payments, old.payments) };
    const expense = { id: "existing-tail-voucher", name: "补款票据", category: "收藏", date: "2026-11-29", amount: 100,
      collectionPaymentRef: "collection:reviewed-due-date:payment:local-tail" };
    await persistBusiness({ ...businessSnapshot(), records: [record], lifeRecords: [expense] }, "合成测试", { mode: "fixture" });
    return { prior, corrected, expense };
  });
  const backup = { version: 6, records: [data.corrected], operationLogs: [] };
  await beginImport(page, backup);
  await openConflictEditor(page, data.corrected.name);
  const ours = page.getByRole("row", { name: /^补款/ }).filter({ has: page.locator('[data-import-payment][data-source="local"]') });
  const incoming = page.getByRole("row", { name: /^补款/ }).filter({ has: page.locator('[data-import-payment][data-source="incoming"]') });
  await expect(ours).toContainText("原凭证会跟随这笔付款");
  await incoming.getByRole("checkbox", { name: "保留" }).check();
  await ours.getByRole("checkbox", { name: "保留" }).uncheck();
  await saveImportConflict(page);
  await importArchiveFile(page, { ...backup, attempt: "repeat" });
  await importArchiveFile(page, { version: 6, records: [data.prior], operationLogs: [] });
  const check = page => page.evaluate(() => {
    const payment = state.records[0].payments[0];
    const entry = state.lifeRecords[0];
    return { id: payment.id, date: payment.date, linked: entry.collectionPaymentRef, rows: allLifeExpenses().map(row => row.type) };
  });
  const expected = { id: "backup-tail", date: "2026-11-30", linked: data.expense.collectionPaymentRef, rows: ["payment"] };
  assert.deepEqual(await check(page), expected);
  const copy = await pageFor(t, null, 390, false);
  await importArchiveFile(copy, await downloadBackup(page));
  assert.deepEqual(await check(copy), expected);
  await copy.evaluate(() => navigate("record-detail", { id: state.records[0].id }));
  await expect(copy.locator(".ledger-voucher summary")).toHaveText("补款票据 · ¥100");
  await copy.locator(".ledger-voucher summary").click();
  await copy.getByRole("button", { name: "编辑凭证" }).click();
  await copy.getByRole("button", { name: "查看关联的收藏付款" }).click();
  await expect(copy.locator(".ledger-focused")).toContainText("2026.11.30");
  await expect(copy.locator(".ledger-focused")).toContainText("补款");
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
  const operation = await page.evaluate(async id => (await operationStore.all()).operationLogs
    .find(event => event.entityId === id && event.title === "确认已收回藏品"), id);
  assert.equal(operation?.businessDate, "2026-04-06");
  assert.equal(operation?.amountCents, null);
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

test("the stock return action follows the eligible refund rather than a previous advance sale", async t => {
  const page = await pageFor(t, null, 390, false);
  const id = await page.evaluate(async () => {
    const I = MiniInvestment, L = MiniCollectionLedger;
    const base = I.prepareRecord({ id: "latest-stock-return", name: "旧预售退款后再次出售", category: "其他",
      status: "预定中", price: 500, paid: 500, date: "2026-11-01", preorderChannel: "淘宝" });
    const first = I.beginPreorderSale(base, { id: "old-advance", date: "2026-11-25", platform: "闲鱼", expectedAmount: 600 });
    const paid = L.setReceipt(first, "old-advance", { amount: 600, date: "2026-11-26" });
    const closed = L.recordBuyerRefund(paid, "old-advance", { amount: 600, date: "2026-11-27", closeSale: true });
    const arrived = I.completeArrival(closed, "2026-11-28");
    const resold = L.syncSale(I.updateSale(arrived, { status: "sold", soldPrice: 700, soldDate: "2026-12-01" }), arrived);
    const record = L.setReceipt(resold, L.salesOf(resold).at(-1).id, { amount: 700, date: "2026-12-01" });
    await persistBusiness({ ...businessSnapshot(), records: [record] }, "合成预售和再次出售", { mode: "fixture" });
    navigate("record-detail", { id: record.id });
    return record.id;
  });
  const timeline = page.locator("#collectionTimeline");
  const returnButton = timeline.getByRole("button", { name: "确认已收回藏品", exact: true });
  await expect(returnButton).toHaveCount(0);
  await timeline.getByRole("button", { name: "登记买家退款", exact: true }).click();
  const dialog = page.locator("dialog.inv-modal");
  await dialog.locator('[name="amount"]').fill("700");
  await dialog.locator('[name="date"]').fill("2026-12-02");
  await dialog.locator('[name="closeSale"]').check();
  await dialog.getByRole("button", { name: "确认保存" }).click();
  await expect(returnButton).toHaveCount(1);
  const newRefund = timeline.locator(".ledger-timeline-row").filter({ hasText: "¥700" }).filter({ hasText: "买家退款" });
  await newRefund.getByRole("button", { name: "确认已收回藏品", exact: true }).click();
  await dialog.getByRole("button", { name: "确认保存" }).click();
  await expect(dialog).toHaveCount(0);
  const [restored] = await stored(page);
  assert.deepEqual([restored.id, restored.status, restored.saleTransactions.map(sale => Boolean(sale.returned))], [id, "已入库", [false, true]]);
});

test("correcting a physical return date moves the cost between years once without changing the refund", async t => {
  const page = await pageFor(t, null, 390, false);
  const record = await page.evaluate(() => {
    const I = MiniInvestment, L = MiniCollectionLedger;
    const base = I.prepareRecord({ id: "return-date-correction", name: "跨年收回日期更正", category: "其他", status: "已入库",
      price: 500, paid: 500, date: "2025-10-01" });
    const first = L.syncSale(I.updateSale(base, { status: "sold", soldPrice: 600, soldDate: "2025-11-01" }), base);
    const id = L.salesOf(first)[0].id;
    const paid = L.setReceipt(first, id, { amount: 600, date: "2025-11-03" });
    const returned = L.recordBuyerRefund(paid, id, { amount: 600, date: "2026-01-02", returned: true });
    return L.syncSale(I.updateSale(returned, { status: "sold", soldPrice: 700, soldDate: "2026-01-10" }), returned);
  });
  const original = { version: 6, records: [record], operationLogs: [] };
  await importArchiveFile(page, original);
  const profit = page => page.evaluate(() => ["2025", "2026"].map(year => {
    const totals = collectionLedger.totals(allLifeExpenses(), year);
    return [totals.profit, totals.buyerRefund];
  }));
  assert.deepEqual(await profit(page), [[10000, 0], [-10000, 60000]]);
  await page.evaluate(id => navigate("record-detail", { id }), record.id);
  const timeline = page.locator("#collectionTimeline");
  await timeline.getByRole("button", { name: "更正收回日期" }).click();
  const dialog = page.locator("dialog.inv-modal");
  const date = dialog.locator('[name="date"]');
  const submit = () => dialog.getByRole("button", { name: "确认保存" }).click();
  await expect(date).toHaveValue("2026-01-02");
  await date.fill("2026-01-11");
  await submit();
  await expect(dialog.getByRole("alert")).toContainText("不能晚于藏品的后续出售日期");
  await date.fill("2025-12-31");
  await submit();
  await expect(dialog).toHaveCount(0);
  await expect(timeline.locator(".ledger-timeline-row").filter({ hasText: "藏品已收回" })).toContainText("2025.12.31");
  const copy = await pageFor(t, null, 390, false);
  await importArchiveFile(copy, await downloadBackup(page));
  await importArchiveFile(copy, original);
  assert.deepEqual(await profit(copy), [[60000, 0], [-60000, 60000]]);
  const logged = await copy.evaluate(async () => (await operationStore.all()).operationLogs.find(event => event.title === "更正收回日期"));
  assert.deepEqual([logged.businessDate, logged.amountCents], ["2025-12-31", null]);
});

test("a same-day resale blocks reopening the earlier sale and permits correcting its own refund", async t => {
  const page = await pageFor(t, null, 390, false);
  const id = await page.evaluate(async () => {
    const I = MiniInvestment, L = MiniCollectionLedger;
    const base = I.prepareRecord({ id: "same-day-resale", name: "同日退回和再次售出", category: "其他", status: "已入库",
      price: 500, paid: 500, date: "2026-11-01" });
    const sell = (record, amount) => {
      const sold = L.syncSale(I.updateSale(record, { status: "sold", soldPrice: amount, soldDate: "2026-12-01" }), record);
      const id = L.salePaymentState(sold).sale.id;
      return L.setReceipt(sold, id, { amount, date: "2026-12-01" });
    };
    const first = sell(base, 600);
    const returned = L.recordBuyerRefund(first, first.saleTransactions[0].id, { amount: 600, date: "2026-12-01", returned: true });
    const second = sell(returned, 700);
    const closed = L.recordBuyerRefund(second, second.saleTransactions.at(-1).id, { amount: 700, date: "2026-12-02", closeSale: true });
    await persistBusiness({ ...businessSnapshot(), records: [closed] }, "合成同日售出", { mode: "fixture" });
    return closed.id;
  });
  const copy = await pageFor(t, null, 390, false);
  await importArchiveFile(copy, await downloadBackup(page));
  await copy.evaluate(id => navigate("record-detail", { id }), id);
  const dialog = copy.locator("dialog.inv-modal");
  for (const original of [600, 700]) {
    await copy.locator("#collectionTimeline .ledger-timeline-row").filter({ hasText: `¥${original}` }).getByRole("button", { name: "更正买家退款" }).click();
    await dialog.locator('[name="amount"]').fill("100");
    await dialog.locator('[name="reopen"]').check();
    await dialog.getByRole("button", { name: "确认保存" }).click();
    if (original === 600) {
      await expect(dialog.getByRole("alert")).toContainText("藏品已有后续出售");
      await copy.keyboard.press("Escape");
    }
    await expect(dialog).toHaveCount(0);
  }
  const [record] = await stored(copy);
  assert.equal(record.saleTransactions[0].returned, true);
  assert.equal(record.saleTransactions[1].closed, false);
  assert.equal(await copy.evaluate(() => collectionLedger.totals(allLifeExpenses()).buyerRefund), 70000);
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

test("an amount mismatch allows correcting voucher metadata while keeping it under review", async t => {
  const page = await pageFor(t, null, 390, false);
  const link = await page.evaluate(async () => {
    const record = MiniInvestment.prepareRecord({ id: "vault-voucher-amount", name: "更正后的收藏付款", category: "其他",
      status: "已入库", price: 120, paid: 120, date: "2026-11-15" });
    const collectionPaymentRef = collectionLedger.paymentRows(record)[0].id;
    const expense = { id: "vault-voucher", name: "仍待核对的凭证", category: "收藏", amount: 100, date: "2026-11-15",
      note: "原备注", collectionPaymentRef };
    await persistBusiness({ ...businessSnapshot(), records: [record], lifeRecords: [expense] }, "合成测试", { mode: "fixture" });
    navigate("life-add", { editingId: expense.id });
    return collectionPaymentRef;
  });
  await expect(page.locator("#manualLinkStatus")).toContainText("关联付款与支出金额不同");
  await page.locator('#lifeExpenseForm [name="note"]').fill("更新凭证备注");
  await page.locator("#formSaveButton").click();
  const voucher = page.getByRole("button", { name: "查看 仍待核对的凭证" });
  await expect(voucher).toContainText("与关联付款金额不同，暂未计入支出");
  assert.deepEqual(await page.evaluate(() => {
    const saved = state.lifeRecords[0];
    return [saved.amount, saved.collectionPaymentRef, saved.note, collectionLedger.totals(allLifeExpenses()).payment];
  }), [100, link, "更新凭证备注", 12000]);
  await voucher.click();
  await page.locator('#lifeExpenseForm [name="amount"]').fill("110");
  await page.locator("#formSaveButton").click();
  await expect(page.locator("#toast")).toContainText("金额与关联付款不同");
  await page.locator('#lifeExpenseForm [name="amount"]').fill("120");
  await page.locator("#formSaveButton").click();
  await expect(voucher).toHaveCount(0);
  assert.equal(await page.evaluate(() => state.lifeRecords[0].collectionPaymentRef), link);
});

test("a missing payment link keeps the expense under review until an explicit relink", async t => {
  const page = await pageFor(t, null, 390, false);
  const ref = await page.evaluate(async () => {
    const record = MiniInvestment.prepareRecord({ id: "replacement-payment", name: "当前付款", category: "其他",
      status: "已入库", price: 100, paid: 100, date: "2026-12-01" });
    const orphan = { id: "missing-link", name: "旧编号支出", category: "收藏", amount: 100,
      date: "2026-12-01", collectionPaymentRef: "old-payment-id" };
    await persistBusiness({ ...businessSnapshot(), records: [record], lifeRecords: [orphan] }, "合成测试", { mode: "fixture" });
    return collectionLedger.paymentRows(record)[0].id;
  });
  await openSection(page, "life");
  await page.locator('[data-life-category="收藏"]').click();
  await expect(page.locator(".life-investment .big-money")).toHaveText("¥100");
  const pending = page.getByRole("button", { name: "查看 旧编号支出" });
  await expect(pending).toContainText("原收藏付款无法找到，暂未计入支出");
  await pending.click();
  const link = page.locator('[name="collectionPaymentRef"]');
  await expect(link).toHaveValue("old-payment-id");
  await page.locator('#lifeExpenseForm [name="note"]').fill("保留旧凭证");
  await page.locator("#formSaveButton").click();
  await expect(pending).toBeVisible();
  assert.equal(await page.evaluate(() => state.lifeRecords[0].collectionPaymentRef), "old-payment-id");
  await pending.click();
  await link.selectOption(ref);
  await page.locator("#formSaveButton").click();
  await expect(page.locator(".life-investment .big-money")).toHaveText("¥100");
  await expect(pending).toHaveCount(0);
  assert.equal(await page.evaluate(() => state.lifeRecords[0].collectionPaymentRef), ref);
});

test("collection timeline opens linked vouchers and can explicitly unlink them", async t => {
  const page = await pageFor(t, null, 390, false);
  await page.evaluate(async () => {
    const record = MiniInvestment.prepareRecord({ id: "voucher-owner", name: "凭证关联藏品", category: "其他",
      status: "已入库", price: 100, paid: 100, date: "2026-12-01" });
    const payment = collectionLedger.paymentRows(record)[0];
    const expense = { id: "linked-voucher", name: "手工凭证", category: "收藏", date: "2026-12-01", amount: 100,
      note: "原凭证说明", collectionPaymentRef: payment.id };
    await persistBusiness({ ...businessSnapshot(), records: [record], lifeRecords: [expense] }, "合成测试", { mode: "fixture" });
    navigate("record-detail", { id: record.id });
  });
  const voucher = page.locator(".ledger-voucher");
  await voucher.locator("summary").click();
  await expect(voucher).toContainText("原凭证说明");
  await voucher.getByRole("button", { name: "编辑凭证" }).click();
  await page.locator('#lifeExpenseForm [name="note"]').fill("已更正凭证说明");
  await page.locator("#formSaveButton").click();
  await expect(page.locator(".ledger-voucher summary")).toHaveText("手工凭证 · ¥100");
  await voucher.locator("summary").click();
  await expect(voucher).toContainText("已更正凭证说明");
  await voucher.getByRole("button", { name: "解除关联" }).click();
  await page.locator("dialog.inv-modal").getByRole("button", { name: "确认保存" }).click();
  await expect(voucher).toHaveCount(0);
  assert.deepEqual(await page.evaluate(() => [state.lifeRecords[0].collectionPaymentRef, collectionLedger.totals(allLifeExpenses()).payment]), ["", 20000]);
});

test("an expense draft cannot recreate a deleted original without explicitly saving a copy", async t => {
  const expense = { id: "deleted-draft", name: "已删除的草稿来源", category: "行", amount: 42, date: "2026-11-30" };
  const a = await pageFor(t, { [lifeKey]: JSON.stringify([expense]) }, 390, false);
  await openSection(a, "life");
  await a.getByRole("button", { name: "查看 已删除的草稿来源" }).click();
  await a.locator('#lifeExpenseForm [name="note"]').fill("保留尚未写入的备注");
  const b = await a.context().newPage();
  t.after(() => b.close());
  await b.clock.setFixedTime(new Date(`${baseDate}T04:00:00Z`));
  await b.goto(`${origin}/mini%20program/index.html#/life`);
  await b.evaluate(() => window.wanwuReady);
  await b.getByRole("button", { name: "查看 已删除的草稿来源" }).click();
  await b.locator("#deleteExpense").click();
  await answerConfirmation(b);
  await expect(b.locator("#toast")).toContainText("支出已删除");
  await a.reload();
  await a.evaluate(() => window.wanwuReady);
  const form = a.locator("#lifeExpenseForm");
  await expect(form).toContainText("原支出已删除");
  await expect(a.locator("#formSaveButton")).toBeDisabled();
  await expect(form.locator('[name="note"]')).toHaveValue("保留尚未写入的备注");
  assert.equal(await a.evaluate(() => state.lifeRecords.length), 0);
  await form.getByRole("button", { name: "另存为新支出" }).click();
  await answerConfirmation(a);
  await expect(form.locator('[name="amount"]')).toHaveValue("42");
  await a.locator("#formSaveButton").click();
  await expect(a.locator("#toast")).toContainText("支出已保存");
  const copy = await a.evaluate(() => state.lifeRecords[0]);
  assert.notEqual(copy.id, expense.id);
  assert.deepEqual([copy.name, copy.category, copy.amount, copy.date, copy.note], [expense.name, "行", 42, "2026-11-30", "保留尚未写入的备注"]);
});

test("a resumed local expense draft requires a choice for edited fields and keeps unrelated changes", async t => {
  for (const choice of ["current", "draft"]) {
    const record = { id: "editable-draft", name: "跨标签页更正", category: "食", amount: 50, date: baseDate };
    const a = await pageFor(t, { [lifeKey]: JSON.stringify([record]) }, 390, false);
    await openSection(a, "life");
    await a.getByRole("button", { name: "查看 跨标签页更正" }).click();
    const form = a.locator("#lifeExpenseForm");
    await form.locator('[name="amount"]').fill("60");
    const b = await a.context().newPage();
    try {
      await b.clock.setFixedTime(new Date(`${baseDate}T04:05:00Z`));
      await b.goto(`${origin}/mini%20program/index.html#/life`);
      await b.evaluate(() => window.wanwuReady);
      await b.getByRole("button", { name: "查看 跨标签页更正" }).click();
      await b.locator('#lifeExpenseForm [name="amount"]').fill("80");
      await b.locator('#lifeExpenseForm [name="note"]').fill("另一标签页已补充备注");
      await b.locator("#formSaveButton").click();
      await expect(b.locator("#toast")).toContainText("支出已更新");
      await a.locator("#formSaveButton").click();
      await expect(form.locator("[data-draft-choice=amount]")).toBeVisible();
      await expect(form.locator(".draft-comparison strong")).toHaveText(["¥80.00", "¥60.00"]);
      await expect(a.locator("#formSaveButton")).toBeDisabled();
      await expect(form.locator("#deleteExpense")).toBeDisabled();
      await expect(a.locator(".toast.show")).toHaveCount(0);
      for (let refresh = 0; refresh < 2; refresh += 1) {
        await a.reload();
        await a.evaluate(() => window.wanwuReady);
        await expect(a.locator("#formSaveButton")).toBeDisabled();
        await expect(form.locator('[name="amount"]')).toHaveValue("80");
        await expect(form.locator('[name="note"]')).toHaveValue("另一标签页已补充备注");
        await expect(form.locator("[data-draft-choice=amount] option")).toHaveText(["选择要保留的内容", "已保存 · 80", "草稿 · 60"]);
      }
      await form.locator("[data-draft-choice=amount]").selectOption(choice);
      await form.getByRole("button", { name: "确认核对" }).click();
      await form.locator('[name="name"]').fill("已核对更正");
      await a.locator("#formSaveButton").click();
      await expect(a.locator("#toast")).toContainText("支出已更新");
      assert.deepEqual(await a.evaluate(() => [state.lifeRecords[0].amount, state.lifeRecords[0].note]),
        [choice === "current" ? 80 : 60, "另一标签页已补充备注"]);
    } finally { await b.close(); }
  }
});

test("a deleted collection keeps the complete draft and requires consent before saving a new item", async t => {
  const page = await pageFor(t, null, 390, false);
  await page.evaluate(async () => {
    const record = MiniInvestment.prepareRecord({ id: "free-collection", name: "绿皮火车", series: "交通系列", category: "其他",
      status: "已入库", price: 0, paid: 0, date: "2026-11-01" });
    await persistBusiness({ ...businessSnapshot(), records: [record] }, "合成测试", { mode: "fixture" });
    navigate("add", { editingId: record.id });
  });
  const form = page.locator("#collectionForm");
  await form.locator('[name="note"]').fill("需要补拍照片");
  const other = await page.context().newPage();
  try {
    await other.goto(page.url());
    await other.evaluate(() => window.wanwuReady);
    await other.locator("#deleteRecord").click();
    await answerConfirmation(other);
    await expect(other.locator("#toast")).toContainText("收藏已删除");
    await page.locator("#formSaveButton").click();
    await expect(form).toContainText("原藏品已删除");
    await page.reload();
    await page.evaluate(() => window.wanwuReady);
    await expect(form.locator('[name="name"]')).toHaveValue("绿皮火车");
    await form.locator("#copyDeletedCollection").click();
    await answerConfirmation(page, false);
    await expect(page.locator("#formSaveButton")).toBeDisabled();
    await form.locator("#copyDeletedCollection").click();
    await answerConfirmation(page);
    await expect(page.locator("#formSaveButton")).toHaveText("保存收藏");
    assert.equal(await page.evaluate(() => operationStore.snapshot.records.length), 0);
    await page.locator("#formSaveButton").click();
    await expect(page.locator("#toast")).toContainText("收藏已保存");
    const copy = await page.evaluate(() => operationStore.snapshot.records[0]);
    assert.notEqual(copy.id, "free-collection");
    assert.deepEqual([copy.name, copy.series, copy.note, copy.price], ["绿皮火车", "交通系列", "需要补拍照片", 0]);
  } finally { await other.close(); }
});

test("a reopened collection draft reviews changed fields and keeps the latest values for other fields", async t => {
  const page = await pageFor(t, null, 390, false);
  await page.evaluate(async () => {
    const record = MiniInvestment.prepareRecord({ id: "collection-draft-merge", name: "藏品草稿核对", series: "原系列", category: "其他",
      status: "已入库", price: 100, paid: 100, date: "2026-11-01", note: "原备注" });
    await persistBusiness({ ...businessSnapshot(), records: [record] }, "合成测试", { mode: "fixture" });
    navigate("add", { editingId: record.id });
  });
  const form = page.locator("#collectionForm");
  await form.locator('[name="note"]').fill("旧草稿备注");
  const other = await page.context().newPage();
  try {
    await other.clock.setFixedTime(new Date(`${baseDate}T04:05:00Z`));
    await other.goto(`${origin}/mini%20program/index.html#/add?edit=collection-draft-merge`);
    await other.evaluate(() => window.wanwuReady);
    await other.locator('#collectionForm [name="note"]').fill("新保存的备注");
    await other.locator('#collectionForm [name="series"]').fill("新系列");
    await other.locator("#formSaveButton").click();
    await expect(other.locator("#toast")).toContainText("已更新");
    await page.locator("#formSaveButton").click();
    await expect(form.locator("[data-draft-choice=note]")).toBeVisible();
    await expect(form.locator("#deleteRecord")).toBeDisabled();
    assert.equal(await page.evaluate(() => state.records[0].series), "新系列");
    for (let refresh = 0; refresh < 2; refresh += 1) {
      await page.reload();
      await page.evaluate(() => window.wanwuReady);
      await expect(page.locator("#formSaveButton")).toBeDisabled();
      await expect(form.locator('[name="series"]')).toHaveValue("新系列");
      await expect(form.locator('[data-draft-choice="note"] option')).toHaveText(["选择要保留的内容", "已保存 · 新保存的备注", "草稿 · 旧草稿备注"]);
    }
    await form.locator('[data-draft-choice="note"]').selectOption("draft");
    await form.getByRole("button", { name: "确认核对" }).click();
    await page.locator("#formSaveButton").click();
    await expect(page.locator("#toast")).toContainText("已更新");
    assert.deepEqual(await page.evaluate(() => [state.records[0].note, state.records[0].series]), ["旧草稿备注", "新系列"]);
  } finally { await other.close(); }
});

test("older journals group undated timestamps by business date before paginating", async t => {
  const page = await pageFor(t, null, 390, false);
  await page.evaluate(async () => {
    const snapshot = businessSnapshot();
    operationStore.db.close();
    await new Promise((resolve, reject) => {
      const deletion = indexedDB.deleteDatabase("wanwu-operation-journal-v1");
      deletion.onsuccess = resolve;
      deletion.onerror = () => reject(deletion.error);
    });
    const old = await new Promise((resolve, reject) => {
      const request = indexedDB.open("wanwu-operation-journal-v1", 2);
      request.onupgradeneeded = () => {
        const db = request.result;
        db.createObjectStore("state", { keyPath: "id" });
        db.createObjectStore("assets", { keyPath: "id" });
        const events = db.createObjectStore("events", { keyPath: "id" });
        events.createIndex("chronology", ["sortAt", "sequence", "id"]);
        events.createIndex("parent", "parentId");
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const event = (id, name, occurredAt, businessDate) => ({
      id, version: 1, entityId: id, entityName: name, module: "life", type: "create", title: "新增生活支出",
      source: "legacy", historical: true, occurredAt, sortAt: occurredAt, businessDate, changes: [], parentId: "", sequence: 0
    });
    await new Promise((resolve, reject) => {
      const tx = old.transaction(["state", "events"], "readwrite");
      tx.objectStore("state").put({ id: "current", revision: 1, snapshot });
      const events = tx.objectStore("events");
      events.put(event("timed-day", "同日有时刻", "2026-11-28T09:00:00Z", "2026-11-27"));
      events.put(event("known-business-day", "同日时刻未知", "", "2026-11-28"));
      events.put(event("older-day", "前一日", "2026-11-27T11:00:00Z", "2026-11-27"));
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
    old.close();
    location.hash = "#/operation-logs";
  });
  await page.reload();
  await page.evaluate(() => window.wanwuReady);
  await expect(page.locator(".op-day")).toHaveText(["2026/11/28", "2026/11/27"]);
  await expect(page.locator(".op-row-name")).toHaveText(["同日有时刻", "同日时刻未知", "前一日"]);
  const result = await page.evaluate(async () => {
    const { rows, more } = await operationStore.list({ limit: 2, from: "2026-11-27", to: "2026-11-28" });
    const operationLogs = (await operationStore.all()).operationLogs;
    return { ids: rows.map(row => row.id), more, storedTime: operationLogs.find(row => row.id === "known-business-day").occurredAt, dbVersion: operationStore.db.version,
      indexedFieldExported: operationLogs.some(row => Object.hasOwn(row, "timelineDay")) };
  });
  assert.deepEqual(result, { ids: ["timed-day", "known-business-day"], more: true, storedTime: "", dbVersion: 2, indexedFieldExported: false });
});

test("date-only operation filters find older batch children and open their parent", async t => {
  const page = await pageFor(t, null, 390, false);
  await page.evaluate(async () => {
    const snapshot = businessSnapshot();
    const expense = { id: "dated-batch-child", name: "旧档批量支出", category: "食", amount: 25, date: "2026-11-25" };
    const events = MiniOperation.derive(snapshot, { ...snapshot, lifeRecords: [expense] },
      { mode: "import", occurredAt: "2026-11-25T04:00:00Z", actionId: "dated-batch" });
    events.find(event => !event.parentId).occurredAt = "2026-12-03T04:00:00Z";
    await persistBusiness(snapshot, "合成测试", { mode: "import", importedEvents: events });
    navigate("operation-logs");
  });
  await expect(page.getByText("旧档批量支出", { exact: true })).toHaveCount(0);
  await page.locator("[data-op-filter]").click();
  const filter = page.locator("#operationFilterForm");
  await filter.locator('[name="from"]').fill("2026-11-25");
  await filter.locator('[name="to"]').fill("2026-11-25");
  await filter.getByRole("button", { name: "应用筛选" }).click();
  await page.getByText("旧档批量支出", { exact: true }).click();
  await page.getByRole("button", { name: "查看所属批量操作" }).click();
  await expect(page.locator(".op-batch")).toContainText("旧档批量支出");
});

test("savings history and operation history display the same Beijing midnight abroad", async t => {
  const page = await pageFor(t, null, 390, false, { timezoneId: "America/Los_Angeles", instant: "2026-12-16T16:30:00Z" });
  await openSection(page, "savings");
  await page.locator("#adjustSavingsBalance").click();
  await page.locator('#savingsBalanceForm [name="balance"]').fill("1500");
  await page.locator('#savingsBalanceForm button[value="default"]').click();
  await expect(page.locator(".savings-transaction-item time")).toHaveText("2026/12/17 00:30");
  await page.getByRole("tab", { name: "操作日志" }).click();
  await expect(page.locator(".savings-log-item time")).toHaveText("2026/12/17 00:30");
  await openSection(page, "profile");
  await page.locator("#openOperationLogs").click();
  await page.locator(".op-row").click();
  await expect(page.locator("#operationDetail")).toContainText("2026/12/17 00:30:00");
});

test("operation log grouping, filtering and detail use the same Shanghai date", async t => {
  const page = await pageFor(t, null, 390, false, { timezoneId: "America/Los_Angeles", instant: "2026-12-16T16:30:00Z" });
  const days = await page.evaluate(async () => {
    const expense = { id: "shanghai-operation", name: "跨设备午夜支出", category: "食", amount: 25, date: todayValue() };
    await persistBusiness({ ...businessSnapshot(), lifeRecords: [expense] }, "新增生活支出");
    const count = async date => (await operationStore.list({ from: date, to: date, query: expense.name })).rows.length;
    return [expense.date, await count("2026-12-17"), await count("2026-12-16")];
  });
  assert.deepEqual(days, ["2026-12-17", 1, 0]);
  await page.locator("#openOperationLogs").click();
  await expect(page.locator(".op-day")).toHaveText("2026/12/17");
  await expect(page.locator(".op-row")).toContainText("00:30:00");
  await page.locator(".op-row").click();
  await expect(page.locator("#operationDetail")).toContainText("2026/12/17 00:30:00");
});

test("collection, life and the collection ledger show the same accumulated net investment", async t => {
  const page = await pageFor(t, null, 390, false);
  await page.evaluate(async () => {
    const base = MiniInvestment.prepareRecord({ id: "profit-comparison", name: "投入对账", category: "其他",
      status: "已入库", price: 100, paid: 100, date: "2026-12-01" });
    const sold = collectionLedger.syncSale(MiniInvestment.updateSale(base, { status: "sold", soldPrice: 150, soldDate: "2026-12-01" }), base);
    const received = collectionLedger.setReceipt(sold, collectionLedger.salePaymentState(sold).sale.id, { amount: 150, date: "2026-12-02" });
    await persistBusiness({ ...businessSnapshot(), records: [received] }, "合成测试", { mode: "fixture" });
  });
  await openSection(page, "life");
  await page.locator("#lifeYearSelect").selectOption("all");
  await page.locator('[data-life-category="收藏"]').click();
  await expect(page.locator(".life-investment .big-money")).toHaveText("¥50");
  await openSection(page, "collection");
  await expect(page.locator(".investment-card .big-money")).toHaveText("¥50");
  await expect(page.locator(".collection-investment-split")).toContainText("实付净额¥100");
  await openCollectionLedger(page);
  await page.locator("#ledgerYearSelect").selectOption("all");
  await expect(page.locator(".ledger-statement-head strong")).toHaveText("¥50");
});

test("archived resale listings leave active sale filters and are labeled in history", async t => {
  const page = await pageFor(t, null, 390, false);
  await page.evaluate(async () => {
    const I = MiniInvestment;
    const listing = (id, name) => I.updateSale(I.prepareRecord({ id, name, category: "其他",
      status: "已入库", price: 100, paid: 100, date: "2026-11-01" }), { status: "listed", listedDate: "2026-11-19", targetPrice: 180 });
    const listed = listing("open-for-sale", "仍在上架");
    const archived = { ...listing("archived-listed", "归档的上架历史"), archived: true };
    await persistBusiness({ ...businessSnapshot(), records: [listed, archived] }, "合成测试", { mode: "fixture" });
    navigate("investment");
  });
  const salePanel = page.locator(".inv-panel").filter({ has: page.getByRole("heading", { name: "闲鱼待卖", exact: true }) });
  await expect(salePanel).toContainText("0 待上架 · 1 已上架");
  await salePanel.locator('[data-inv-more="sale"]').click();
  const cards = page.locator(".inv-notes-list .inv-note");
  await expect(cards).toHaveCount(1);
  await expect(cards).toContainText("仍在上架");
  const select = page.getByLabel("便签状态");
  await select.selectOption("listed");
  await page.getByRole("button", { name: "筛选", exact: true }).click();
  await expect(cards).toHaveCount(1);
  await select.selectOption("all");
  await page.getByRole("button", { name: "筛选", exact: true }).click();
  const archived = cards.filter({ hasText: "归档的上架历史" });
  await expect(archived).toContainText("已归档");
  await expect(archived.getByRole("button", { name: "管理待卖" })).toHaveCount(0);
});

test("reselling a returned collectible posts entered money to the new sale", async t => {
  for (const date of ["", "2026-11-28"]) {
    const page = await pageFor(t, null, 390, false);
    const firstId = await page.evaluate(async () => {
      const I = MiniInvestment, L = MiniCollectionLedger;
      const stock = I.prepareRecord({ id: "return-and-resell", name: "退回后再次售出", series: "测试系列", category: "其他",
        price: 100, paid: 100, status: "已入库", date: "2026-11-01" });
      const sold = L.syncSale(I.updateSale(stock, { status: "sold", soldPrice: 150, soldDate: "2026-11-10" }), stock);
      const id = L.salePaymentState(sold).sale.id;
      const paid = L.setReceipt(sold, id, { amount: 150, date: "2026-11-11" });
      const returned = L.recordBuyerRefund(paid, id, { id: "full-return", amount: 150, date: "2026-11-15", returned: true });
      await persistBusiness({ ...businessSnapshot(), records: [returned] }, "合成测试", { mode: "fixture" });
      navigate("add", { editingId: returned.id });
      return id;
    });
    const form = page.locator("#collectionForm");
    await form.locator('[data-form-status="已卖出"]').click();
    await form.locator('[name="soldPrice"]').fill("120");
    await form.locator('[name="soldDate"]').fill("2026-11-25");
    await form.locator('[name="actualSaleAmount"]').fill("120");
    await form.locator('[name="actualSaleDate"]').fill(date);
    await page.locator("#formSaveButton").click();
    await expect(page.locator("#toast")).toContainText("收藏已更新");
    const result = await page.evaluate(() => {
      const record = state.records[0], sales = collectionLedger.salesOf(record);
      return {
        first: [sales[0].id, sales[0].actualAmountCents, sales[0].actualDate, sales[0].returned, sales[0].refunds[0].amountCents],
        second: [sales[1].actualAmountCents, sales[1].actualDate, collectionLedger.salePaymentState(record).waitingForReceipt],
        revenue: collectionLedger.totals(allLifeExpenses()).revenue,
      };
    });
    assert.deepEqual(result, { first: [firstId, 15000, "2026-11-11", true, 15000], second: [12000, date, false], revenue: 27000 });
  }
});

test("sold collection totals open their pending receipt filter including partial receipts", async t => {
  const page = await pageFor(t, null, 390, false);
  await page.evaluate(async () => {
    const I = MiniInvestment, L = MiniCollectionLedger;
    const sale = (id, name) => {
      const stock = I.prepareRecord({ id, name, category: "其他", status: "已入库", price: 100, paid: 100, date: "2026-11-01" });
      return L.syncSale(I.updateSale(stock, { status: "sold", soldPrice: 150, soldDate: "2026-11-20" }), stock);
    };
    const receipt = (record, amount, partial = false) =>
      L.setReceipt(record, L.salePaymentState(record).sale.id, { amount, date: "2026-11-21", partial });
    const records = [
      sale("ordinary-waiting-receipt", "等整笔回款"), receipt(sale("partial-waiting-receipt", "等下一笔回款"), 80, true),
      receipt(sale("finished-receipt", "回款已结束"), 150),
    ];
    await persistBusiness({ ...businessSnapshot(), records }, "合成测试", { mode: "fixture" });
    navigate("collection");
  });
  await page.locator('#statusSegment [data-status="已卖出"]').click();
  const shortcut = page.getByRole("button", { name: /预计待到账/ });
  await expect(shortcut).toContainText("¥220");
  await shortcut.click();
  await expect(page.getByRole("button", { name: "待到账", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".record-list [data-record-id]")).toHaveCount(2);
  await expect(page.locator('[data-record-id="finished-receipt"]')).toHaveCount(0);
  await expect(page.locator('[data-record-id="ordinary-waiting-receipt"]')).toBeVisible();
  await expect(page.locator('[data-record-id="partial-waiting-receipt"]')).toBeVisible();
  await page.locator("#collectionSearch").fill("下一笔");
  await page.getByRole("button", { name: "执行搜索" }).click();
  await expect(page.locator(".record-list [data-record-id]")).toHaveCount(1);
  await page.reload();
  await page.evaluate(() => window.wanwuReady);
  await expect(page.locator('#statusSegment [data-status="已卖出"]')).toHaveClass("active");
  await expect(page.getByRole("button", { name: "待到账", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#collectionSearch")).toHaveValue("下一笔");
  await expect(page.locator(".record-list [data-record-id]")).toHaveCount(1);
  await page.locator("#collectionSearch").fill("");
  await page.getByRole("button", { name: "执行搜索" }).click();
  await page.getByRole("button", { name: "全部售出" }).click();
  await expect(page.locator(".record-list [data-record-id]")).toHaveCount(3);
});

test("archived collections require restoration for a new sale and keep existing receipts reachable", async t => {
  const page = await pageFor(t, null, 390, false);
  await page.evaluate(async () => {
    const I = MiniInvestment, L = MiniCollectionLedger;
    const stock = (id, name) => I.prepareRecord({ id, name, category: "其他", series: "测试", status: "已入库",
      price: 80, paid: 80, date: "2026-11-01" });
    const listing = I.updateSale(stock("archived-listing", "归档待卖"), { status: "listed", targetPrice: 150, listedDate: "2026-11-05" });
    const base = I.prepareRecord({ id: "archived-waiting-cash", name: "零成本已出售", category: "其他", series: "测试",
      status: "已入库", price: 0, paid: 0, date: "2026-11-01" });
    const sold = L.syncSale(I.updateSale(base, { status: "sold", soldPrice: 150, soldDate: "2026-11-20" }), base);
    await persistBusiness({ ...businessSnapshot(), records: [{ ...listing, archived: true }, sold] },
      "合成归档数据", { mode: "fixture" });
    navigate("record-detail", { id: listing.id });
  });
  await expect(page.getByRole("button", { name: "管理待卖", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "编辑资料", exact: true }).click();
  await expect(page.locator('[data-form-status="已卖出"]')).toBeDisabled();
  await page.goBack();
  await page.getByRole("button", { name: "恢复到收藏列表" }).click();
  await expect(page.getByRole("button", { name: "管理待卖", exact: true })).toBeVisible();
  await openSection(page, "collection");
  await page.locator('[data-record-id="archived-waiting-cash"]').click();
  await page.getByRole("button", { name: "编辑资料", exact: true }).click();
  await expect(page.locator("#deleteRecord")).toHaveText("归档这条收藏");
  await page.locator("#deleteRecord").click();
  await answerConfirmation(page);
  await expect(page.locator("#pageTitle")).toHaveText("收藏库");
  await page.locator('#statusSegment [data-status="已卖出"]').click();
  await expect(page.locator('[data-record-id="archived-waiting-cash"]')).toHaveCount(0);
  const shortcut = page.getByRole("button", { name: /预计待到账/ });
  await expect(shortcut).toContainText("¥150");
  await shortcut.click();
  const row = page.locator('[data-record-id="archived-waiting-cash"]');
  await expect(row).toContainText("已归档");
  await row.click();
  await page.getByRole("button", { name: "登记实际到账", exact: true }).click();
  const dialog = page.locator("dialog.inv-modal");
  await dialog.locator('[name="amount"]').fill("150");
  await dialog.locator('[name="date"]').fill("2026-11-23");
  await dialog.getByRole("button", { name: "确认保存" }).click();
  await expect(dialog).toHaveCount(0);
  await page.goBack();
  await expect(row).toHaveCount(0);
  const records = await stored(page);
  assert.equal(records.find(record => record.id === "archived-waiting-cash").archived, true);
  assert.equal(await page.evaluate(() => collectionLedger.totals(allLifeExpenses(), "2026-11").revenue), 15000);
});

test("archived merchant orders stay in preorder tasks until payment and arrival are complete", async t => {
  const page = await pageFor(t, null, 390, false);
  await page.evaluate(async () => {
    const I = MiniInvestment;
    const create = (id, name, paid) => I.prepareRecord({ id, name, series: "测试", category: "其他", status: "预定中",
      price: 500, paid, date: "2026-11-01", dueDate: "2026-12-02", arrivalDate: "2026-12-20", preorderChannel: "淘宝" });
    await persistBusiness({ ...businessSnapshot(), records: [
      create("archived-shop-balance", "归档后待补款的预定", 0), create("archived-shop-arrival", "归档后待到货的预定", 500),
    ] }, "合成预定待办", { mode: "fixture" });
  });
  for (const [id, hint] of [
    ["archived-shop-balance", "归档后可在预定待办继续登记"], ["archived-shop-arrival", "归档后可在预定待办确认到货"],
  ]) {
    await page.evaluate(id => navigate("add", { editingId: id }), id);
    await expect(page.locator("#deleteRecord")).toHaveText("归档这条收藏");
    await page.locator("#deleteRecord").click();
    await expect(page.locator(".workspace-dialog[open]")).toContainText(hint);
    await answerConfirmation(page);
    await expect(page.locator("#pageTitle")).toHaveText("收藏库");
  }
  const copy = await pageFor(t, null, 390, false);
  await importArchiveFile(copy, await downloadBackup(page));
  await openSection(copy, "dashboard");
  await expect(copy.locator(".inv-recent header p")).toHaveText("1 待补款 · 1 待到货");
  await expect(copy.locator(".stat-card").filter({ hasText: "当前待补款" })).toContainText("¥500 待支付");
  await copy.locator(".inv-recent").getByRole("button", { name: /查看全部/ }).click();
  const first = copy.locator('.inv-notes-list [data-inv-detail="archived-shop-balance"]');
  const second = copy.locator('.inv-notes-list [data-inv-detail="archived-shop-arrival"]');
  await expect(first).toContainText("已归档");
  await expect(second).toContainText("已归档");
  await first.getByRole("button", { name: "登记补款" }).click();
  const dialog = copy.locator("dialog.inv-modal");
  await dialog.locator('[name="amount"]').fill("500");
  await dialog.getByRole("button", { name: "保存并结清" }).click();
  await expect(first.getByRole("button", { name: "确认到货" })).toBeVisible();
  for (const row of [first, second]) {
    await row.getByRole("button", { name: "确认到货" }).click();
    await dialog.getByRole("button", { name: "确认保存" }).click();
    await expect(dialog).toHaveCount(0);
  }
  await expect(copy.locator(".inv-notes-list")).toContainText("预定待办已全部处理");
  const records = await stored(copy);
  assert.ok(records.every(record => record.archived && record.status === "已入库" && record.paid === 500));
});

test("merchant arrival and buyer confirmation appear as separate tasks for one advance sale", async t => {
  const page = await pageFor(t, null, 320, false);
  await page.evaluate(async () => {
    const I = MiniInvestment;
    const purchase = I.prepareRecord({ id: "merchant-and-buyer", name: "两项待办的预定转售", category: "其他", status: "预定中",
      price: 500, paid: 500, date: "2026-11-01", arrivalDate: "2026-12-20", preorderChannel: "淘宝" });
    const record = I.beginPreorderSale(purchase, { id: "buyer", date: "2026-12-01", platform: "闲鱼", expectedAmount: 700 });
    await persistBusiness({ ...businessSnapshot(), records: [record] }, "合成商家和买家待办", { mode: "fixture" });
  });
  await openSection(page, "dashboard");
  await expect(page.locator(".inv-recent header p")).toHaveText("0 待补款 · 1 待到货 · 1 待买家确认");
  await page.locator(".inv-recent").getByRole("button", { name: /查看全部/ }).click();
  const filter = async status => {
    await page.getByRole("combobox", { name: "便签状态" }).selectOption(status);
    await page.getByRole("button", { name: "筛选", exact: true }).click();
  };
  const row = page.locator('.inv-notes-list [data-inv-detail="merchant-and-buyer"]');
  for (const status of ["buyer", "arrival"]) {
    await filter(status);
    await expect(row.getByRole("button", { name: "确认到货", exact: true })).toBeVisible();
    await expect(row.getByRole("button", { name: "确认买家收货", exact: true })).toBeVisible();
  }
  await row.getByRole("button", { name: "确认到货", exact: true }).click();
  await page.locator("dialog.inv-modal").getByRole("button", { name: "确认保存" }).click();
  await expect(row).toHaveCount(0);
  await filter("buyer");
  await expect(row.getByRole("button", { name: "确认买家收货", exact: true })).toBeVisible();
  const [pending] = await stored(page);
  assert.deepEqual([pending.arrivalCompletedDate, pending.preorderSales[0].status], [baseDate, "pending"]);
});

test("archiving a reservation preserves its refund task until the last refund is recorded", async t => {
  const page = await pageFor(t, null, 390, false);
  await page.evaluate(async () => {
    const I = MiniInvestment;
    const preorder = I.prepareRecord({ id: "archived-refund-task", name: "归档的待退款预定", series: "测试系列", category: "其他",
      status: "预定中", price: 300, paid: 100, date: "2026-11-01", preorderChannel: "淘宝" });
    const canceled = I.cancelPreorder(preorder, { date: "2026-11-20", refundStatus: "pending" });
    await persistBusiness({ ...businessSnapshot(), records: [canceled] }, "合成测试", { mode: "fixture" });
    navigate("add", { editingId: canceled.id });
  });
  await page.locator("#deleteRecord").click();
  await answerConfirmation(page);
  await expect(page.locator("#toast")).toContainText("已归档");
  await openSection(page, "dashboard");
  await expect(page.locator(".annual-meta")).toContainText("当前 1 项待办");
  await openSection(page, "investment");
  const board = page.locator(".inv-panel").filter({ has: page.getByRole("heading", { name: "预定待办", exact: true }) });
  await expect(board).toContainText("1 待退款");
  await expect(board).toContainText("已归档");
  await board.getByRole("button", { name: "更多" }).click();
  await page.getByLabel("便签状态").selectOption("refund");
  await page.getByRole("button", { name: "筛选", exact: true }).click();
  const card = page.locator(".inv-notes-list .inv-note");
  await expect(card).toContainText("归档的待退款预定");
  for (const [amount, more] of [["40", true], ["60", false]]) {
    await card.getByRole("button", { name: "登记退款" }).click();
    const dialog = page.locator("dialog.inv-modal");
    await dialog.locator('[name="amount"]').fill(amount);
    await dialog.locator('[name="awaitingMoreRefund"]').setChecked(more);
    await dialog.getByRole("button", { name: "确认保存" }).click();
    await expect(dialog).toHaveCount(0);
  }
  await expect(card).toHaveCount(0);
  await openSection(page, "investment");
  await expect(board).toContainText("预定待办已全部处理");
  assert.deepEqual(await page.evaluate(() => {
    const record = state.records[0], totals = collectionLedger.totals(allLifeExpenses());
    return [record.archived, MiniInvestment.pendingPreorderRefund(record), totals.payment, totals.merchantRefund];
  }), [true, false, 10000, 10000]);
});

test("life explains a later profit period without duplicating the original receipt", async t => {
  const page = await pageFor(t, null, 390, false);
  await page.evaluate(async () => {
    const I = MiniInvestment, L = MiniCollectionLedger;
    const base = I.prepareRecord({ id: "later-profit-life", name: "跨年结清收藏", category: "其他", status: "预定中",
      price: 100, paid: 20, date: "2025-12-10", preorderChannel: "淘宝" });
    const order = I.beginPreorderSale(base, { id: "early-sale-profit", platform: "闲鱼", date: "2025-12-20", expectedAmount: 150 });
    const paid = L.setReceipt(order, "early-sale-profit", { amount: 150, date: "2025-12-23" });
    const settled = I.recordPayment(paid, { id: "next-year-tail", amount: 80, date: "2026-01-02" }, I.today(), { settle: true });
    await persistBusiness({ ...businessSnapshot(), records: [settled] }, "合成测试", { mode: "fixture" });
    navigate("life");
  });
  await page.locator('#lifeSegment [data-life-category="收藏"]').click();
  const year = page.locator("#lifeYearSelect");
  const results = page.locator("#lifeExpenseResults");
  await year.selectOption("2026");
  await expect(results.locator(".list-meta")).toHaveText("共 1 笔 · 1 条跨期盈亏");
  await expect(results).toContainText("跨期售出盈亏");
  const profit = results.locator(".expense-card").filter({ hasText: "盈亏归 2026.01.02" });
  await expect(profit.locator(".expense-amount strong")).toHaveText("+¥50");
  await expect(profit).toContainText("实际到账 2025.12.23 · +¥150");
  await profit.click();
  await expect(page.locator(".ledger-focused")).toContainText("售出到账");
  await page.locator("#headerBack").click();
  await page.locator('[data-life-period="month"]').click();
  await page.locator("#lifeMonthSelect").selectOption("1");
  for (const term of ["售出盈亏", "1 / 2 售出盈亏", "2026-01-02 售出盈亏", "12/23"]) {
    await page.locator("#lifeSearch").fill(term);
    await expect(results.locator(".expense-card")).toHaveCount(1);
    await expect(profit).toBeVisible();
    await expect(results.locator(".list-meta")).toHaveText("匹配 1 条跨期盈亏 · 不计本期收支");
  }
  await page.locator("#lifeSearch").fill("");
  await page.locator('[data-life-period="year"]').click();
  await year.selectOption("2025");
  await expect(results.getByRole("heading", { name: "跨期售出盈亏" })).toHaveCount(0);
  await expect(results).toContainText("盈亏归 2026.01.02");
  await year.selectOption("all");
  await expect(results.locator(".expense-card").filter({ hasText: "售出到账" })).toHaveCount(1);
  await page.evaluate(() => {
    Object.assign(state.ledger, { filter: "profit", year: 2026, period: "month", month: 1 });
    navigate("collection-ledger");
  });
  for (const term of ["1/2", "2026 年 1 月 2 日", "2025.12.23", "20260102 售出盈亏"]) {
    await page.locator("#ledgerSearch").fill(term);
    await expect(page.locator("#ledgerRows .expense-card")).toHaveCount(1);
    await expect(page.locator(".ledger-match-summary")).toContainText("盈亏 +¥50");
    await expect(page.locator("#ledgerRows .expense-amount strong")).toHaveText("+¥50");
    await expect(page.locator("#ledgerRows")).toContainText("实际到账 2025.12.23 · +¥150");
  }
  assert.equal(await page.evaluate(() => collectionLedger.totals(allLifeExpenses()).revenue), 15000);
});

test("life lists actual receipts without a date in all years and links to date correction", async t => {
  const page = await pageFor(t, null, 390, false);
  await page.evaluate(async () => {
    const I = MiniInvestment, L = MiniCollectionLedger;
    const stock = I.prepareRecord({ id: "life-undated-receipt", name: "回款日期待补", category: "其他", price: 100, paid: 100,
      status: "已入库", date: "2026-11-01" });
    const sold = L.syncSale(I.updateSale(stock, { status: "sold", soldPrice: 150, soldDate: "2026-11-25" }), stock);
    const paid = L.setReceipt(sold, L.salePaymentState(sold).sale.id, { amount: 150, date: "" });
    await persistBusiness({ ...businessSnapshot(), records: [paid] }, "合成测试", { mode: "fixture" });
    navigate("life");
  });
  await page.locator('#lifeSegment [data-life-category="收藏"]').click();
  const row = page.locator("#lifeExpenseResults .expense-card").filter({ hasText: "售出到账" });
  await expect(row).toHaveCount(0);
  await page.locator("#lifeYearSelect").selectOption("all");
  await expect(page.locator(".investment-split")).toContainText("+¥50");
  await expect(row).toContainText("到账日期待补");
  await expect(row).toContainText("+¥150");
  await page.locator("#lifeSearch").fill("售出到账");
  await expect(page.locator("#lifeExpenseResults .expense-card")).toHaveCount(1);
  await row.click();
  await expect(page.locator(".ledger-focused")).toContainText("售出到账");
  await page.locator('#collectionTimeline [data-ledger-action="receipt"]').click();
  const dialog = page.locator("dialog.inv-modal");
  await dialog.locator('[name="date"]').fill("2026-12-01");
  await dialog.getByRole("button", { name: "确认保存" }).click();
  await page.locator("#headerBack").click();
  await page.locator("#lifeYearSelect").selectOption("2026");
  await expect(row).toContainText("2026.12.01");
  await expect(page.locator(".investment-split")).toContainText("+¥50");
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
  await expect(page.locator("#importLegacyReceipts summary")).toHaveText(`${expected.history} 笔历史售出待核对`);
  const totals = page => page.evaluate(year => {
    const rows = allLifeExpenses();
    const history = rows.filter(row => row.type === "historical-sale");
    return { paid: collectionLedger.totals(rows).payment, paidInYear: collectionLedger.totals(rows, year).payment,
      history: history.length, historicalProfit: history.reduce((sum, row) => sum + row.profitCents, 0), life: state.lifeRecords.length };
  }, year);
  assert.deepEqual(await totals(page), expected);
  await openSection(page, "life");
  await page.locator('#lifeYearSelect').selectOption(year);
  await page.locator('[data-life-category="收藏"]').click();
  await expect(page.locator(".life-investment .big-money")).toHaveText(asMoney(expected.paidInYear));
  const sign = expected.historicalProfit < 0 ? "-" : expected.historicalProfit > 0 ? "+" : "";
  await expect(page.locator("[data-statement=history]")).toContainText(sign + asMoney(expected.historicalProfit));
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
  const nextYear = await pageFor(t, null, 390, false, { instant: "2027-01-02T04:00:00Z" });
  await importArchiveFile(nextYear, buffer);
  assert.deepEqual(await totals(nextYear), expected);
  const reviewed = await page.evaluate(async () => {
    const row = allLifeExpenses().find(item => item.type === "historical-sale" && item.profitCents === -600);
    if (!row) return false;
    state.records = state.records.map(record => record.id === row.recordId
      ? collectionLedger.setReceipt(record, row.saleId, { amount: row.cents / 100, date: "2026-12-03" }) : record);
    if (!await saveRecords("核实历史实收")) throw Error("未能保存核实结果");
    return true;
  });
  if (reviewed) {
    const verified = await downloadBackup(page);
    const restored = await pageFor(t, null, 390, false);
    await importArchiveFile(restored, verified);
    await importArchiveFile(restored, buffer);
    const data = await totals(restored);
    assert.equal(data.history, expected.history - 1);
    assert.equal(await restored.evaluate(() => collectionLedger.totals(allLifeExpenses(), "2026").net), expected.paidInYear + 600);
  }
});

const auditPreorder = (id, price = 1000, paid = 100, date = "2026-12-01") => auditInvestment.prepareRecord({
  id, name: id, series: "测试样品", category: "其他", status: "预定中", price, paid, date, preorderChannel: "淘宝",
  createdAt: "2026-12-01T01:00:00Z", updatedAt: "2026-12-01T01:00:00Z",
}, null, baseDate);
const auditEdit = (next, previous, hour) => globalThis.MiniProgramData.trackCollectionEdit({
  ...next, updatedAt: `2026-12-03T0${hour}:00:00Z`,
}, previous);
const auditArchive = (...records) => ({ records, operationLogs: [] });

test("two completed merchant refunds are reviewed separately from earlier payments and refunds", async t => {
  const page = await pageFor(t, null, 390, false);
  const { local, incoming } = await page.evaluate(() => {
    const I = MiniInvestment;
    const order = I.prepareRecord({ id: "review-merchant-refund", name: "商家末笔退款待核对", category: "其他", status: "预定中",
      price: 500, paid: 500, date: "2026-11-01", preorderChannel: "淘宝" });
    const canceled = I.cancelPreorder(order, { date: "2026-11-30", refundStatus: "pending" });
    const partial = I.recordPreorderRefund(canceled, { id: "shared-first-refund", amount: 50, refundDate: "2026-12-01", awaitingMoreRefund: true });
    return {
      local: I.recordPreorderRefund(partial, { id: "local-final-refund", amount: 100, refundDate: "2026-12-02" }),
      incoming: I.recordPreorderRefund(partial, { id: "incoming-final-refund", amount: 120, refundDate: "2026-12-02" }),
    };
  });
  const archive = (record, label = "") => ({ version: 6, records: [record], operationLogs: [], label });
  const review = async (editor, backup = incoming, device = local) => {
    await importArchiveFile(editor, archive(device));
    await beginImport(editor, archive(backup));
    await openConflictEditor(editor, backup.name);
    const row = editor.getByRole("row", { name: /两端均已完成商家退款/ });
    for (const record of [device, backup]) {
      const payment = record.payments.at(-1);
      await expect(row).toContainText(`${payment.date} · ¥${payment.amount}`);
    }
    return row.getByRole("combobox", { name: "核对两端的商家退款" });
  };
  const totals = editor => editor.evaluate(() => {
    const { merchantRefund, paidNet } = collectionLedger.totals(allLifeExpenses(), "2026");
    return [merchantRefund, paidNet];
  });
  const selection = await review(page);
  await selection.selectOption("incoming");
  await expect(page.locator("[data-import-preview]")).toContainText("合并后商家退款 ¥170");
  await saveImportConflict(page);
  const restored = await pageFor(t, null, 390, false);
  await importArchiveFile(restored, await downloadBackup(page));
  await importArchiveFile(restored, archive(local, "repeat-local"));
  assert.deepEqual(await totals(restored), [17000, 33000]);

  const independent = await pageFor(t, null, 390, false);
  const equalAmount = structuredClone(incoming);
  equalAmount.payments.at(-1).amount = 100;
  await (await review(independent, equalAmount)).selectOption("both");
  await saveImportConflict(independent);
  await importArchiveFile(independent, archive(local, "repeat-local"));
  await importArchiveFile(independent, archive(equalAmount, "repeat-backup"));
  assert.deepEqual(await totals(independent), [25000, 25000]);

  const explicit = await page.evaluate(() => {
    const I = MiniInvestment;
    const order = I.prepareRecord({ id: "merchant-explicit-final", name: "商家两端明确标记结清", category: "其他",
      status: "预定中", price: 500, paid: 500, date: "2026-11-01", preorderChannel: "淘宝" });
    const canceled = I.cancelPreorder(order, { date: "2026-11-30", refundStatus: "pending" });
    return [I.recordPreorderRefund(canceled, { id: "explicit-one", amount: 100, date: "2026-12-01", awaitingMoreRefund: false }),
      I.recordPreorderRefund(canceled, { id: "explicit-two", amount: 120, date: "2026-12-02", awaitingMoreRefund: false })];
  });
  const differentDays = await pageFor(t, null, 390, false);
  await (await review(differentDays, explicit[1], explicit[0])).selectOption("both");
  await saveImportConflict(differentDays);
  assert.deepEqual(await totals(differentDays), [22000, 28000]);
});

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
  await openSection(page, "collection");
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
  await openSection(page, "dashboard");
  await expect(page.locator(".annual-meta")).toContainText("当前 3 项待办");
  await expect(page.locator(".inv-recent .inv-panel-head p")).toHaveText("1 待补款 · 0 待到货 · 1 待买家确认 · 1 待退款");
});

test("historic income remains available while an unsettled receipt is excluded from realized profit", async t => {
  const historical = auditInvestment.normalizeRecord({ ...auditPreorder("旧版先入账"),
    preorderSales: [{ id: "legacy-sale", status: "confirmed", platform: "闲鱼", date: "2026-12-01",
      confirmedDate: "2026-12-02", expectedAmount: 1200, actualAmount: 1200 }],
  });
  const page = await pageFor(t, { [key]: JSON.stringify([historical]) }, 390, false);
  await openSection(page, "collection");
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
  // These are verified receipts. A historical deal price on its own cannot create earnings.
  const { MiniCollectionLedger: ledger } = globalThis;
  for (const index of [0, 1]) {
    const sold = ledger.migrateRecord(records[index], baseDate);
    records[index] = ledger.setReceipt(sold, ledger.salePaymentState(sold).sale.id, { amount: limit, date: baseDate });
  }
  records.push(auditInvestment.beginPreorderSale(preorder, { id: "wide-buyer", date: baseDate, platform: "闲鱼", expectedAmount: limit }, baseDate));
  const page = await pageFor(t, { [key]: JSON.stringify(records), [savingsKey]: JSON.stringify({ currentBalance: limit }) }, 320, false);
  const tab = route => openSection(page, route);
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
    await fits(".collection-investment-split .fitted-money", ["¥1,999,999.98", "+¥999,999.99"]);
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
  await openSection(page, "collection");
  await page.locator('[data-status="已卖出"]').click();
  await expect(page.locator(".investment-card")).toContainText("2 件已入账 · 1 笔待买家确认 · 1 笔待到账");
  await expect(page.locator(".sold-investment-split .fitted-money")).toHaveText(["¥130", "¥1,700.90", "¥999,399.99"]);
  await expect(page.getByRole("button", { name: "编辑 未到账收藏" })).toContainText("已卖出 · 待到账");
  await openSection(page, "investment");
  const note = page.locator('.inv-note[data-inv-detail="pending"]');
  const currency = note.locator(".inv-receipt-value .fitted-money");
  await expect(currency).toHaveText(["¥800", "¥999,199.99"]);
  await expect(note.getByRole("button", { name: "确认买家收货" })).toBeVisible();
  assert.equal(await currency.evaluateAll(nodes => nodes.every(node => node.getBoundingClientRect().right <= node.parentElement.getBoundingClientRect().right + 1)), true);
  await openSection(page, "life");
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
  await openSection(page, "collection");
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
  await openSection(page, "investment");
  await expect(page.locator(".inv-note").filter({ hasText: "商家待到货" })).toHaveCount(2);
  await openSection(page, "collection");
  await page.getByRole("button", { name: "编辑 补记商家到货", exact: true }).click();
  await page.getByRole("button", { name: "确认商家到货", exact: true }).click();
  await page.locator("dialog.inv-modal").getByRole("button", { name: "确认保存" }).click();
  await expect(page.locator("dialog.inv-modal")).toHaveCount(0);
  await openSection(page, "collection");
  await page.getByRole("button", { name: "编辑 补记商家取消", exact: true }).click();
  await page.getByRole("button", { name: "取消预定", exact: true }).click();
  await page.locator("dialog.inv-modal").getByRole("button", { name: "确认取消预定" }).click();
  await expect(page.locator("dialog.inv-modal")).toHaveCount(0);
  const records = await stored(page);
  assert.deepEqual(records.map(row => [row.status, row.soldPrice, row.arrivalCompletedDate || "", row.preorderCancellation?.refundStatus || ""]),
    [["已卖出", 1200, baseDate, ""], ["已卖出", 1200, "", "pending"]]);
  await openSection(page, "investment");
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
  await openSection(page, "collection");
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
  await openSection(page, "collection");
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
  await openSection(page, "collection");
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
  await openSection(page, "dashboard");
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
  await openSection(page, "profile");
  await page.locator("#restorePrevious").click();
  await answerConfirmation(page);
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

test("partial imports notify other tabs and reopen the same pending batch without reloading", async t => {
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
    await expect(other.locator(".data-backup-status")).toContainText("1 条收藏");
    await beginImport(other, archive);
    await expect(other).toHaveURL(page.url());
    await expect(other.locator("#importPage h2")).toHaveText("无冲突记录已导入");
    await openSection(other, "collection");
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
  await openSection(page, "savings");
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
  await openSection(page, "collection");
  await page.getByRole("button", { name: "编辑 主动删除的藏品", exact: true }).click();
  await page.getByRole("button", { name: "编辑资料" }).click();
  await page.locator("#deleteRecord").click();
  await answerConfirmation(page);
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
    await openSection(page, "life");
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
  await openSection(page, "savings");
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
  await openSection(page, "investment");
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
  await expect(page.locator(".import-balance dd").first()).toHaveText("¥1,200.00");
  await expect(page.locator(".import-balance dd").last()).toHaveText("¥1,350.00");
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
    await openSection(page, "collection");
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

test("a backup deletion archives both paid collections and zero-cost sales awaiting receipt", async t => {
  const page = await pageFor(t, null, 390, false);
  const archive = await page.evaluate(async () => {
    const record = MiniInvestment.prepareRecord({ id: "paid-delete", name: "保留交易流水的藏品", category: "其他",
      status: "已入库", price: 500, paid: 500, date: "2026-12-01" });
    const I = MiniInvestment, L = MiniCollectionLedger;
    const gift = I.prepareRecord({ id: "pending-deletion-free", name: "保留未到账的赠品", category: "其他",
      status: "已入库", price: 0, paid: 0, date: "2026-11-01" });
    const sale = L.syncSale(I.updateSale(gift, { status: "sold", soldPrice: 150, soldDate: "2026-12-01" }), gift);
    const snapshot = { ...businessSnapshot(), records: [record, sale] };
    await persistBusiness(snapshot, "合成测试", { mode: "fixture" });
    const events = MiniOperation.derive(snapshot, { ...snapshot, records: [] });
    return { version: 6, records: [], operationLogs: events };
  });
  await beginImport(page, archive);
  await openImportConflict(page, "保留交易流水的藏品");
  for (const name of ["保留交易流水的藏品", "保留未到账的赠品"]) {
    await expect(page.locator("#importPage h2")).toHaveText(name);
    await page.getByRole("button", { name: "归档并保留账单" }).click();
  }
  await expect(page.locator("#importPage h2")).toHaveText("导入完成");
  await expect(page.locator("#import-section-collection")).toContainText("已归档藏品，保留关联账单");
  assert.deepEqual(await page.evaluate(() => [state.records[0].archived, collectionLedger.totals(allLifeExpenses()).payment]), [true, 50000]);
  await importArchiveFile(page, archive);
  const saved = await page.evaluate(() => operationStore.archive());
  assert.equal(saved.operationLogs.some(event => event.type === "delete" && event.entityId === "paid-delete"), false);
  const pending = await page.evaluate(() => {
    const gift = state.records.find(record => record.id === "pending-deletion-free");
    return [gift.archived, collectionLedger.salePaymentState(gift).remaining];
  });
  assert.deepEqual(pending, [true, 15000]);
});

test("clearing business data invalidates an existing import batch before it can recreate a record", async t => {
  const page = await pageFor(t, null, 390, false);
  const local = { id: "pending-before-clear", name: "清理前的收藏", category: "其他", status: "已入库", price: 50,
    paid: 50, date: baseDate, note: "本机备注" };
  await page.evaluate(async record => {
    await persistBusiness({ ...businessSnapshot(), records: [record] }, "合成测试", { mode: "fixture" });
  }, local);
  const backup = { version: 6, records: [{ ...local, note: "备份备注" }], operationLogs: [] };
  await beginImport(page, backup);
  await openImportConflict(page, local.name);
  const oldConflictUrl = page.url();
  const previousEpoch = await page.evaluate(() => operationStore.restoreEpoch);
  await openSection(page, "profile");
  await page.locator("#clearBusinessData").click();
  await answerConfirmation(page);
  await expect(page.locator("#toast")).toContainText("收藏与生活记账已清空");
  assert.equal(await page.evaluate(() => operationStore.restoreEpoch), previousEpoch + 1);
  await page.goto(oldConflictUrl);
  await expect(page.locator("#importPage h2")).toHaveText("导入结果待重新校验");
  await expect(page.getByRole("button", { name: "重新选择备份" })).toBeVisible();
  assert.deepEqual(await stored(page), []);
  await importArchiveFile(page, backup);
  assert.equal((await stored(page))[0].name, local.name);
});

test("backup history refreshes across tabs and refuses to restore an outdated selection", async t => {
  const page = await pageFor(t, null, 390, false);
  await openSection(page, "profile");
  const other = await page.context().newPage();
  try {
    await other.clock.setFixedTime(new Date(`${baseDate}T04:05:00Z`));
    await other.goto(`${origin}/mini%20program/index.html#/life`);
    await other.evaluate(() => window.wanwuReady);
    const append = name => other.evaluate(async name => {
      state.lifeRecords.push({ id: name, name, category: "食", amount: 30, date: todayValue() });
      return saveLifeRecords("新增生活支出");
    }, name);
    assert.equal(await append("另页第一笔"), true);
    await page.locator("#backupHistory").click();
    const dialog = page.locator("#backupHistoryDialog");
    await expect(dialog.locator("option")).toHaveCount(1);
    await expect(page.locator(".data-backup-status")).toContainText("已自动保存 1 个版本");
    assert.equal(await append("另页第二笔"), true);
    await dialog.getByRole("button", { name: "恢复所选版本" }).click();
    await expect(page.locator("#toast")).toContainText("本机数据已变化，请重新选择恢复");
    assert.deepEqual(await other.evaluate(async () => (await operationStore.getState()).snapshot.lifeRecords.map(row => row.name)), ["另页第一笔", "另页第二笔"]);
    await page.locator("#backupHistory").click();
    await expect(dialog.locator("option")).toHaveCount(2);
    await dialog.getByRole("button", { name: "恢复所选版本" }).click();
    await answerConfirmation(page);
    await expect(page.locator("#toast")).toContainText("已恢复上版");
    assert.deepEqual(await page.evaluate(() => state.lifeRecords.map(row => row.name)), ["另页第一笔"]);
  } finally { await other.close(); }
});

test("restoring recent versions repeatedly preserves older snapshots and lets the user select one", async t => {
  const page = await pageFor(t, null, 390, false);
  await openSection(page, "life");
  for (const name of ["第一笔", "第二笔", "第三笔"]) {
    await page.locator("#floatingAdd").click();
    await page.locator('#lifeExpenseForm [name="name"]').fill(name);
    await page.locator('#lifeExpenseForm [name="amount"]').fill("10");
    await page.locator("#formSaveButton").click();
    await expect(page.locator("#pageTitle")).toHaveText("生活记账");
  }
  await openSection(page, "profile");
  const counts = () => page.evaluate(() => Promise.all(operationStore.backups.map(async entry => (await operationStore.getState(entry.id)).snapshot.lifeRecords.length)));
  assert.deepEqual(await counts(), [2, 1, 0]);
  for (const expected of [2, 3, 2, 3]) {
    await page.locator("#restorePrevious").click();
    await answerConfirmation(page);
    await expect.poll(() => page.evaluate(() => operationStore.snapshot.lifeRecords.length)).toBe(expected);
  }
  assert.deepEqual(await counts(), [2, 1, 0]);
  await page.getByRole("button", { name: "查看历史版本" }).click();
  const listing = page.locator("#backupHistoryDialog");
  const requested = await listing.getByRole("option", { name: /1 笔支出/ }).getAttribute("value");
  await listing.locator("select").selectOption(requested);
  await expect(listing.locator(".backup-preview")).toContainText("1 笔支出记录合计 ¥10.00");
  await listing.getByRole("button", { name: "恢复所选版本" }).click();
  await expect(page.locator(".workspace-dialog[open]")).toContainText("1 笔支出记录合计 ¥10.00");
  await answerConfirmation(page);
  await expect.poll(() => page.evaluate(() => operationStore.snapshot.lifeRecords.map(row => row.name))).toEqual(["第一笔"]);
  assert.deepEqual(await counts(), [3, 2, 0]);
});

test("an unchanged collection save preserves its timestamp, revision, and another device's edit", async t => {
  const record = { id: "unchanged-save", name: "无修改藏品", category: "其他", series: "测试厂牌", status: "已入库", date: baseDate, price: 20, paid: 20, note: "", updatedAt: "2026-12-03T03:00:00Z" };
  const original = await pageFor(t, { [key]: JSON.stringify([record]) }, 390, false);
  const other = await pageFor(t, { [key]: JSON.stringify([record]) }, 390, false);
  const edit = async page => {
    await openSection(page, "collection");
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

test("savings backfilled from an older backup keep dated balances in time order", async t => {
  const page = await pageFor(t, null, 390, false);
  const opening = { id: "time-order-opening", type: "opening_balance", title: "十一月期初", amount: 300, createdAt: "2025-11-15T04:00:00Z" };
  const december = { id: "time-order-december", type: "manual_increase", title: "十二月增加", amount: 200, createdAt: "2026-12-01T04:00:00Z" };
  const backfill = { id: "time-order-backfill", type: "manual_increase", title: "十一月补导", amount: 100, createdAt: "2026-11-15T04:00:00Z" };
  const archive = transactions => ({ version: 6, records: [], operationLogs: [], savings: { months: {}, transactions } });
  await importArchiveFile(page, archive([opening, december]));
  await beginImport(page, archive([opening, backfill]));
  await openConflictEditor(page, backfill.title);
  await saveImportConflict(page);
  await openSection(page, "savings");
  const rows = page.locator(".savings-transaction-item");
  await expect(rows.locator("strong")).toHaveText([december.title, backfill.title, opening.title]);
  await expect(rows.locator("span")).toHaveText(["余额 ¥600.00", "余额 ¥400.00", "余额 ¥300.00"]);
  await expect(rows.locator("time")).toHaveText([/^2026.*12.*01/, /^2026.*11.*15/, /^2025.*11.*15/]);
  await expect(page.locator(".savings-balance-amount")).toHaveText("¥600.00");
});

test("undated legacy savings stay undated through import review and export", async t => {
  const page = await pageFor(t, null, 390, false);
  const backup = { version: 4, records: [], savings: { months: {},
    transactions: [{ id: "untimed-opening", type: "opening_balance", amount: 300, title: "旧存款" }],
    logs: [{ id: "untimed-legacy-note", type: "manual", title: "旧储蓄日志" },
      { id: "untimed-zero", type: "manual", title: "明确零余额", balance: 0 }],
  } };
  await importArchiveFile(page, backup);
  await openSection(page, "savings");
  await expect(page.locator(".savings-transaction-item time")).toHaveText("时间未知");
  await page.getByRole("tab", { name: "操作日志" }).click();
  await expect(page.locator(".savings-log-item time")).toHaveText(["时间未知", "时间未知"]);
  await expect(page.locator(".savings-log-item").filter({ hasText: "旧储蓄日志" })).toContainText("余额未知");
  await expect(page.locator(".savings-log-item").filter({ hasText: "明确零余额" })).toContainText("¥0.00");
  await beginImport(page, { version: 6, records: [], operationLogs: [], savings: { months: {},
    transactions: [{ id: "untimed-standalone", type: "manual_increase", title: "旧存款修正", amount: 50 }] } });
  await openConflictEditor(page, "旧存款修正");
  await saveImportConflict(page);
  const file = await downloadBackup(page);
  const exported = JSON.parse(file);
  assert.deepEqual(exported.savings.transactions.map(row => row.createdAt), ["", ""]);
  assert.deepEqual(exported.savings.logs.map(row => [row.createdAt, row.balance, row.balanceAfter]), [["", null, null], ["", 0, 0]]);
  const copy = await pageFor(t, null, 390, false);
  await importArchiveFile(copy, file);
  await openSection(copy, "savings");
  await expect(copy.locator(".savings-transaction-item time")).toHaveText(["时间未知", "时间未知"]);
  await expect(copy.locator(".savings-balance-amount")).toHaveText("¥350.00");
  await expect(copy.locator(".savings-transaction-item").filter({ hasText: "旧存款修正" })).toContainText("当时余额未知");
  await copy.getByRole("tab", { name: "操作日志" }).click();
  await expect(copy.locator(".savings-log-item").filter({ hasText: "旧储蓄日志" })).toContainText("余额未知");
});

test("legacy unknown savings times display safely and record tabs preserve an active form draft", async t => {
  const page = await pageFor(t, null, 390, false);
  const backup = { version: 4, records: [], savings: { months: {},
    transactions: [{ id: "old-opening", type: "opening_balance", amount: 300, title: "旧存款", createdAt: "未知" }],
    logs: [{ id: "old-savings-log", type: "manual", title: "旧日志", balance: 300, createdAt: "未知" }],
  } };
  await importArchiveFile(page, Buffer.from(JSON.stringify(backup)));
  await openSection(page, "savings");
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
  await openSection(page, "collection");
  await page.getByRole("button", { name: "编辑 现货藏品", exact: true }).click();
  await page.getByRole("button", { name: "编辑资料" }).click();
  await page.locator('#collectionForm [name="price"]').fill("110");
  await page.locator("#formSaveButton").click();
  await answerConfirmation(page, false);
  assert.equal((await stored(page))[0].paid, 100);
  await page.locator("#formSaveButton").click();
  await answerConfirmation(page);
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
    await openSection(page, "collection");
    await page.getByRole("button", { name: "编辑 分别编辑", exact: true }).click();
    await page.getByRole("button", { name: "编辑资料" }).click();
  };
  await edit(main);
  await main.locator('#collectionForm [name="price"]').fill("120");
  await main.locator("#formSaveButton").click();
  await answerConfirmation(main);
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
  await openSection(page, "savings");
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
  await openSection(page, "savings");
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
  await openSection(page, "savings");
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
  await openSection(page, "collection");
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
  await openSection(page, "collection");
  await page.getByRole("button", { name: "编辑 零元误录", exact: true }).click();
  await page.getByRole("button", { name: "编辑资料" }).click();
  await page.locator('#collectionForm [name="price"]').fill("50");
  await page.locator("#formSaveButton").click();
  await answerConfirmation(page);
  await expect(page.locator("#toast")).toContainText("收藏已更新");
  const saved = await page.evaluate(() => operationStore.archive());
  assert.deepEqual(saved.snapshot.records[0].payments.map(p => [p.id, p.type, p.amount, p.date]), [["initial-free-correction", "purchase", 50, baseDate]]);
  assert.ok(saved.operationLogs.some(event => event.type === "edit" && event.amountCents == null));
  assert.ok(!saved.operationLogs.some(event => event.type === "payment"));
});

test("sale chronology enforces the actual listing date and existing sales can be corrected", async t => {
  const row = { id: "sale-date", name: "上架日期验证", series: "样品", category: "其他", date: "2026-12-01", status: "已入库", price: 100, sale: { status: "listed", listedDate: baseDate } };
  const page = await pageFor(t, { [key]: JSON.stringify([row]) }, 390, false);
  await openSection(page, "collection");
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
  await openSection(page, "collection");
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
  const backfilled = journal.operationLogs.find(event => event.title === "补录售出");
  assert.deepEqual([backfilled.type, backfilled.after.成交价, backfilled.businessDate, backfilled.amountCents],
    ["sale", 150, "2026-12-02", null]);
  assert.equal(journal.operationLogs.some(event => event.title === "登记售出到账"), false);
});

test("creating a sold collection with real cash writes a separate receipt operation", async t => {
  const page = await pageFor(t, null, 390, false);
  await openSection(page, "collection");
  await page.locator("#floatingAdd").click();
  const form = page.locator("#collectionForm");
  await form.locator('[name="name"]').fill("新补录已售出");
  await form.locator('[name="series"]').fill("日志测试");
  await form.locator('[name="price"]').fill("500");
  await form.locator('[data-form-status="已卖出"]').click();
  await form.locator('[name="date"]').evaluate(input => { input.value = "2026-11-01"; input.dispatchEvent(new Event("change")); });
  await form.locator('[name="soldDate"]').fill("2026-12-01");
  await form.locator('[name="soldPrice"]').fill("750");
  await form.locator('[name="actualSaleAmount"]').fill("700");
  await form.locator('[name="actualSaleDate"]').fill("2026-12-02");
  await page.locator("#formSaveButton").click();
  await expect(form).toHaveCount(0);
  const copy = await pageFor(t, null, 390, false);
  const backup = await downloadBackup(page);
  await importArchiveFile(copy, backup);
  await importArchiveFile(copy, backup);
  const logs = (await copy.evaluate(() => operationStore.all())).operationLogs
    .filter(row => row.entityName === "新补录已售出" && row.source === "manual");
  assert.deepEqual(logs.map(row => [row.title, row.businessDate, row.amountCents]).sort(), [
    ["新增收藏", "2026-11-01", -50000], ["登记售出到账", "2026-12-02", 70000], ["补录售出", "2026-12-01", null],
  ].sort());
  assert.equal(await copy.evaluate(() => collectionLedger.totals(allLifeExpenses(), "2026-12").revenue), 70000);
});

test("a preorder may be sold before payment and buyer confirmation waits for the genuine settlement date", async t => {
  const row = { id: "independent-steps", name: "按实际补录", series: "样品", category: "其他", date: "2026-12-01", status: "预定中", price: 100, paid: 20, paymentLedgerVersion: 1, payments: [{ type: "deposit", id: "initial-independent-steps", amount: 20, date: "2026-12-01" }] };
  const page = await pageFor(t, { [key]: JSON.stringify([row]) }, 390, false);
  await openSection(page, "collection");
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
  await openSection(page, "collection");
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
  const submit = label => dialog.getByRole("button", { name: label, exact: true }).click();
  async function detail(name) {
    await openSection(page, "collection");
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
    await openSection(page, "collection");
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
    await openSection(page, "collection");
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

test("restoring a savings month makes its stale draft review the amount and transaction delta before saving", async t => {
  for (const choice of ["current", "draft"]) {
    const page = await pageFor(t, null, 390, false);
    await openSection(page, "savings");
    const actual = page.locator("#savingsActual");
    const save = page.locator("#saveSavingsMonth");
    const edit = async () => { await save.click(); await page.locator("#confirmSavingsEdit").click(); };
    await page.locator("#savingsSalary").fill("900");
    await actual.fill("200");
    await page.locator("#savingsNote").fill("历史备注");
    await save.click();
    await expect(page.locator(".savings-balance-amount")).toHaveText("¥200.00");
    await edit();
    await actual.fill("300");
    await page.locator("#savingsNote").fill("后改的备注");
    await save.click();
    await expect(page.locator(".savings-balance-amount")).toHaveText("¥300.00");
    await edit();
    await actual.fill("400");

    await openSection(page, "profile");
    await page.locator("#restorePrevious").click();
    await answerConfirmation(page);
    await expect(page.locator("#toast")).toContainText("已恢复上版");
    await openSection(page, "savings");
    await expect(actual).toHaveValue("200");
    await expect(page.locator("#savingsNote")).toHaveValue("历史备注");
    await expect(save).toBeDisabled();
    const review = page.locator("#savingsDraftReview");
    await expect(review).toContainText("当前已入账 ¥200.00");
    await expect(review.locator('option[value="draft"]')).toHaveText("草稿 · ¥400.00 · 保存后存款 +¥200");
    await review.getByLabel("实际储蓄").selectOption(choice);
    await review.getByRole("button", { name: "确认核对" }).click();
    await expect(page.locator(".savings-balance-amount")).toHaveText("¥200.00");
    await expect(actual).toHaveValue(choice === "current" ? "200" : "400");
    await save.click();
    const wanted = choice === "current" ? "¥200.00" : "¥400.00";
    await expect(page.locator(".savings-balance-amount")).toHaveText(wanted);
    await expect(page.locator("#toast")).toContainText(choice === "current" ? "内容没有变化" : "修改已保存");
    const flows = await page.evaluate(() => state.savings.transactions.map(row => row.amount));
    assert.deepEqual(flows, choice === "current" ? [200] : [200, 200]);
  }
});

test("collection acquisition totals use the purchase date and cancelled preorders leave the active count", async t => {
  const page = await pageFor(t, null, 390, false);
  await page.evaluate(async () => {
    const I = MiniInvestment;
    const pending = I.prepareRecord({ id: "still-active", name: "去年预定", category: "其他", price: 400, paid: 0,
      status: "预定中", preorderChannel: "淘宝", date: "2025-11-03" });
    const cancelled = I.cancelPreorder(I.prepareRecord({ ...pending, id: "ended-preorder", name: "本年取消",
      date: "2026-11-01", purchaseDate: "2026-11-01" }), { date: "2026-11-10", refundStatus: "none" });
    const unknown = I.prepareRecord({ id: "unknown-acquisition", name: "日期待补的旧藏", category: "其他", status: "已入库",
      price: 100, paid: 100, purchaseDateUnknown: true, createdAt: "2026-12-01T04:00:00Z", date: "" });
    await persistBusiness({ ...businessSnapshot(), records: [pending, cancelled, unknown] }, "合成测试", { mode: "fixture" });
    navigate("profile");
  });
  await expect(page.locator(".portrait-stats strong")).toHaveText(["3", "1", "1"]);
  await page.getByRole("button", { name: "生成收藏墙" }).click();
  await expect(page.locator('#wallYear option[value="2026"]')).toHaveCount(0);
  await expect(page.locator("#wallYear option")).toHaveText(["全部年份", "2025 年"]);
  await openSection(page, "dashboard");
  const card = page.locator(".stat-card").filter({ hasText: "本年新增" });
  await expect(card.locator("strong")).toHaveText("1");
  await expect(card).toContainText("0 预定 · 1 已取消");
  await page.locator("#yearSelect").selectOption("all");
  await expect(page.locator(".stat-card").filter({ hasText: "全部新增" }).locator("strong")).toHaveText("3");
});

test("backup versions use the same Beijing date as the corresponding operation log", async t => {
  const page = await pageFor(t, null, 390, false, { timezoneId: "America/Los_Angeles", instant: "2026-12-16T16:30:00Z" });
  await page.evaluate(async () => {
    const expense = { id: "history-timezone", name: "北京时间流水", category: "食", date: todayValue(), amount: 28 };
    await persistBusiness({ ...businessSnapshot(), lifeRecords: [expense] }, "新增生活支出");
  });
  await page.locator("#backupHistory").click();
  const history = page.locator("#backupHistoryDialog");
  await expect(history.locator("option").first()).toContainText("2026/12/17 00:30:00");
  await history.getByRole("button", { name: "取消" }).click();
  await page.locator("#openOperationLogs").click();
  await expect(page.locator(".op-day")).toHaveText("2026/12/17");
});

test("a vanished collection wall category resets to all and re-enables generating a wall", async t => {
  const page = await pageFor(t, null, 390, false);
  await page.evaluate(async () => {
    const record = MiniInvestment.prepareRecord({ id: "wall-category-removed", name: "收藏墙分类验证", series: "测试系列",
      category: "唯一墙分类", price: 100, paid: 100, status: "已入库", date: "2025-11-01" });
    await persistBusiness({ ...businessSnapshot(), records: [record] }, "合成测试", { mode: "fixture" });
    navigate("collection-wall");
  });
  await page.locator("#wallYear").selectOption("2025");
  await page.locator("#wallCategory").selectOption("唯一墙分类");
  await page.locator("#generateWall").click();
  await page.getByRole("button", { name: "更换图片", exact: true }).click();
  await page.locator('#collectionForm [name="category"]').fill("新的墙分类");
  await page.locator("#formSaveButton").click();
  await expect(page.locator("#wallCategory")).toHaveValue("全部分类");
  await expect(page.locator("#wallYear")).toHaveValue("2025");
  await expect(page.locator(".wall-intro")).toContainText("1 件");
  await expect(page.locator("#generateWall")).toBeEnabled();
  await page.locator("#wallCategory").selectOption("新的墙分类");
  await expect(page.locator(".wall-intro")).toContainText("1 件");
});

test("savings drafts survive reload by month and review a newer amount from another tab", async t => {
  const page = await pageFor(t, null, 390, false);
  await openSection(page, "savings");
  await page.locator("#savingsPrevMonth").click();
  const actual = page.locator("#savingsActual"), salary = page.locator("#savingsSalary"), note = page.locator("#savingsNote");
  const save = page.locator("#saveSavingsMonth");
  const edit = async p => { await p.locator("#saveSavingsMonth").click(); await p.locator("#confirmSavingsEdit").click(); };
  await salary.fill("900");
  await actual.fill("200");
  await save.click();
  await expect(page.locator(".savings-balance-amount")).toHaveText("¥200.00");
  await edit(page);
  await salary.fill("1000");
  await actual.fill("400");
  await note.fill("仍在整理");
  await page.locator("#savingsNextMonth").click();
  await salary.fill("700");
  await page.locator("#savingsPrevMonth").click();
  await page.reload();
  await page.evaluate(() => window.wanwuReady);
  await expect(page.locator("#savingsMonthInput")).toHaveValue("2026-11");
  await expect(actual).toHaveValue("400");
  await expect(salary).toHaveValue("1000");
  await expect(note).toHaveValue("仍在整理");
  await page.locator("#savingsNextMonth").click();
  await expect(salary).toHaveValue("700");
  await page.locator("#savingsPrevMonth").click();

  const other = await page.context().newPage();
  try {
    await other.clock.setFixedTime(new Date(`${baseDate}T04:05:00Z`));
    await other.goto(`${origin}/mini%20program/index.html#/savings`);
    await other.evaluate(() => window.wanwuReady);
    await other.locator("#savingsPrevMonth").click();
    await edit(other);
    await other.locator("#savingsActual").fill("300");
    await other.locator("#saveSavingsMonth").click();
    await expect(other.locator(".savings-balance-amount")).toHaveText("¥300.00");
    await page.reload();
    await page.evaluate(() => window.wanwuReady);
    await expect(save).toBeDisabled();
    await expect(actual).toHaveValue("300");
    await expect(note).toHaveValue("仍在整理");
    const review = page.locator("#savingsDraftReview");
    await expect(review).toContainText("当前已入账 ¥300.00");
    await expect(review.locator('option[value="draft"]')).toHaveText("草稿 · ¥400.00 · 保存后存款 +¥100");
    await review.getByLabel("实际储蓄").selectOption("draft");
    await review.getByRole("button", { name: "确认核对" }).click();
    await expect(page.locator(".savings-balance-amount")).toHaveText("¥300.00");
    await save.click();
    await expect(page.locator(".savings-balance-amount")).toHaveText("¥400.00");
    await edit(page);
    await note.fill("取消这笔草稿");
    await page.locator("#cancelSavingsEdit").click();
    await page.reload();
    await page.evaluate(() => window.wanwuReady);
    await expect(note).toHaveValue("仍在整理");
    await expect(note).toHaveAttribute("readonly", "");
    assert.deepEqual(await page.evaluate(() => state.savings.transactions.map(flow => flow.amount)), [200, 100, 100]);
  } finally { await other.close(); }
});

test("savings month drafts are independent and a negative balance dialog can be canceled", async t => {
  const page = await pageFor(t, null, 390, false);
  await openSection(page, "savings");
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
  await openSection(page, "savings");
  await expect(page.locator(".savings-balance-amount")).toHaveText("¥1,100.00");
  await page.getByRole("tab", { name: "操作日志" }).click();
  await expect(page.locator(".savings-log-item")).toContainText("来源备份余额¥600.00");
  const exported = JSON.parse(await downloadBackup(page));
  assert.equal(exported.savings.logs[0].balanceSource, "backup");
});

test("Chinese business dates agree across life and savings when the device local date is a different year", async t => {
  const page = await pageFor(t, null, 390, false, { timezoneId: "America/Los_Angeles", instant: "2026-12-31T16:30:00Z" });
  await openSection(page, "savings");
  await expect(page.locator("#savingsMonthInput")).toHaveValue("2027-01");
  await openSection(page, "life");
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
    await openSection(page, "savings");
    await page.locator("#savingsSalary").fill("1000");
    await expect(page.locator("#savingsEstimate")).toHaveText("¥900.00");
  };
  await estimate();
  await openSection(page, "collection");
  await page.getByRole("button", { name: "编辑 旧版藏品", exact: true }).click();
  await page.getByRole("button", { name: "编辑资料" }).click();
  await page.locator('#collectionForm [name="note"]').fill("仅修改备注");
  await page.locator("#formSaveButton").click();
  await expect(page.locator("#toast")).toContainText("收藏已更新");
  await openSection(page, "life");
  await page.locator('[data-life-period="month"]').click();
  await expect(page.locator(".life-investment .big-money")).toHaveText("¥100");
  await expect(page.locator(".expense-card")).toContainText("按购买日期归账");
  await estimate();
});

test("identical backup imports keep the revision and preserve expenses saved in another tab", async t => {
  const record = { id: "revision-item", name: "备份样本", category: "其他", series: "测试厂牌", status: "已入库", date: baseDate, price: 20, paid: 20 };
  const page = await pageFor(t, { [key]: JSON.stringify([record]) }, 390, false);
  const archive = await downloadBackup(page);
  const other = await page.context().newPage();
  await other.goto(page.url());
  await other.evaluate(() => window.wanwuReady);
  const revision = await page.evaluate(() => operationStore.revision);
  await importArchiveFile(page, archive);
  assert.equal(await page.evaluate(() => operationStore.revision), revision);
  await openSection(other, "life");
  await other.locator("#floatingAdd").click();
  await other.locator('#lifeExpenseForm [name="name"]').fill("另一页的新支出");
  await other.locator('#lifeExpenseForm [name="amount"]').fill("10");
  await other.locator("#formSaveButton").click();
  await expect(other.locator("#toast")).toContainText("支出已保存");
  await expect(page.locator(".data-backup-status")).toContainText("1 笔支出");
  await page.locator("#backupImportFile").setInputFiles({ name: "backup.json", mimeType: "application/json", buffer: archive });
  await answerConfirmation(page);
  await expect(page.locator("#toast")).toContainText("合并完成");
  assert.deepEqual(await page.evaluate(() => state.lifeRecords.map(row => row.name)), ["另一页的新支出"]);
});

test("life expenses enforce their amount limit and existing over-limit backups can be restored", async t => {
  const page = await pageFor(t, null, 390, false);
  await openSection(page, "life");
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

test("deleting the last expense of a selected year keeps the monthly ledger and selector on that year", async t => {
  const page = await pageFor(t, { [lifeKey]: JSON.stringify([
    { id: "old-year-last-expense", name: "旧年最后一条支出", category: "食", amount: 35, date: "2024-01-15" },
    { id: "current-year-expense", name: "今年午餐", category: "食", amount: 40, date: "2026-01-15" },
  ]) }, 390, false);
  await openSection(page, "life");
  await page.locator("#lifeYearSelect").selectOption("2024");
  await page.getByRole("button", { name: "按月", exact: true }).click();
  await page.locator("#lifeMonthSelect").selectOption("1");
  await page.getByRole("button", { name: "查看 旧年最后一条支出", exact: true }).click();
  await page.getByRole("button", { name: "删除这笔支出", exact: true }).click();
  await answerConfirmation(page);
  await expect(page.locator(".life-card-title")).toHaveText("2024 年 01 月生活支出");
  await expect(page.locator("#lifeYearSelect")).toHaveValue("2024");
  await expect(page.locator("#lifeExpenseResults")).toContainText("这个期间还没有流水");
  await page.locator("#lifeYearSelect").selectOption("2026");
  await expect(page.locator(".life-card-title")).toHaveText("2026 年 01 月生活支出");
  await expect(page.getByRole("button", { name: "查看 今年午餐", exact: true })).toBeVisible();
});

test("a future expense remains selectable after switching the life ledger to another year", async t => {
  const page = await pageFor(t, null, 390, false);
  await openSection(page, "life");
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
  await openSection(page, "savings");
  // Post in the previous and current month. Future months now hold plans only.
  await page.locator("#savingsPrevMonth").click();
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
  await openSection(page, "collection");
  await expect(page.locator(".record-card .image-load-failed")).toBeVisible();
  await page.getByRole("button", { name: "编辑 更换封面样本", exact: true }).click();
  await page.getByRole("button", { name: "编辑资料" }).click();
  await page.locator("#imageFile").setInputFiles({ name: "cover.png", mimeType: "image/png", buffer: Buffer.from(testImage.split(",")[1], "base64") });
  await expect(page.locator("#imagePreview img")).toHaveAttribute("src", /^data:image\/webp/);
  await page.locator("#formSaveButton").click();
  await expect(page.locator("#toast")).toContainText("收藏已更新");
  await openSection(page, "collection");
  await expect(page.locator(".record-card .record-image img.loaded")).toHaveAttribute("src", /^data:image\/webp/);
});

test("wall generates with a blocked remote cover, reports actual cash and can share again", async t => {
  const source = new URL("/assets/brand/wanwu_mark.png", origin);
  source.hostname = "localhost";
  const record = { id: "wall-cash", name: "仅付定金预定", category: "其他", series: "测试厂牌", status: "预定中", date: baseDate, price: 100, paid: 20, imageUrl: source.href };
  const page = await pageFor(t, { [key]: JSON.stringify([record]) }, 390, false);
  await openSection(page, "collection");
  await expect(page.locator(".record-card img.loaded")).toBeVisible();
  await openSection(page, "profile");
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
  await expect(page.locator(".wall-missing-covers")).toContainText("仅付定金预定");
  await expect(page.locator(".wall-missing-covers").getByRole("button", { name: "更换图片" })).toBeVisible();
  const save = page.locator("#saveWall");
  for (let count = 0; count < 2; count++) {
    await save.click();
    await expect(save).toBeEnabled();
    await expect(save).toContainText("保存到相册");
  }
});

test("a large collection wall encodes bounded pages and saves the selected page", async t => {
  const records = Array.from({ length: 3000 }, (_, index) => ({
    id: `wall-large-${index}`, name: `大收藏墙藏品 ${index + 1}`, category: index < 40 ? "小图编码测试" : "其他",
    status: "已入库", date: baseDate, price: 20, paid: 20,
  }));
  const page = await pageFor(t, { [key]: JSON.stringify(records) }, 390, false);
  await page.evaluate(() => {
    navigator.canShare = () => false;
    navigate("collection-wall");
  });
  await page.locator("#generateWall").click();
  await expect(page.locator(".wall-pages [role=status]")).toHaveText("第 1 张 / 共 18 张", { timeout: 35000 });
  const pages = await page.evaluate(async () => {
    const result = [];
    for (const part of state.wallPages) {
      const bitmap = await createImageBitmap(part.blob);
      result.push([bitmap.width, bitmap.height, part.missingCovers.length]);
      bitmap.close();
    }
    return result;
  });
  assert.equal(pages.reduce((total, [, , count]) => total + count, 0), records.length);
  assert.ok(pages.every(([width, height]) => width === 1080 && height <= 4096));
  await expect(page.locator(".wall-missing-covers")).toContainText("大收藏墙藏品 168");
  await page.getByRole("button", { name: "下一张", exact: true }).click();
  await expect(page.locator(".wall-pages [role=status]")).toHaveText("第 2 张 / 共 18 张");
  await expect(page.locator(".wall-missing-covers")).toContainText("大收藏墙藏品 169");
  const requested = page.waitForEvent("download");
  await page.locator("#saveWall").click();
  const download = await requested;
  assert.match(download.suggestedFilename(), /-02\.png$/);
  assert.ok((await readFile(await download.path())).length > 0);

  await page.evaluate(() => {
    const encode = HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob = function (callback, ...args) {
      if (this.height > 1000) return callback(null);
      return encode.call(this, callback, ...args);
    };
  });
  await page.locator("#wallCategory").selectOption("小图编码测试");
  await page.locator("#generateWall").click();
  await expect(page.locator(".wall-pages [role=status]")).toHaveText("第 1 张 / 共 2 张");
  assert.deepEqual(await page.evaluate(() => state.wallPages.map(part => part.missingCovers.length)), [20, 20]);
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
  await openSection(page, "savings");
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
  await openSection(page, "dashboard");
  await expect(page.locator(".stat-card").first()).toContainText("0 已入库 · 3 预定");
  await expect(page.locator(".stat-card").nth(2).locator("strong")).toHaveText("3");
  await page.locator('[data-dashboard-period="month"]').click();
  await expect(page.locator(".annual-amount strong")).toHaveText("80");
  await expect(page.locator(".trend-total").first()).toHaveText("已支付¥80");
  await openSection(page, "life");
  await page.locator('[data-life-period="month"]').click();
  await expect(page.locator(".life-investment .big-money")).toHaveText("¥80");
});

test("collection form rejects an oversized quantity and old backups retain exact quantities", async t => {
  const page = await pageFor(t, null, 390, false);
  await openSection(page, "collection");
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

test("reloading a photo draft keeps the reselect reminder until the expense photo is replaced", async t => {
  const page = await pageFor(t, null, 390, false);
  await openSection(page, "life");
  await page.locator("#floatingAdd").click();
  await page.locator("#lifeExpenseForm [name=name]").fill("交通凭证");
  const file = { name: "ticket.png", mimeType: "image/png", buffer: Buffer.from(testImage.split(",")[1], "base64") };
  const remove = page.locator("#clearLifeImage");
  await expect(remove).toBeDisabled();
  await page.locator("#lifeImageFile").setInputFiles(file);
  await expect(page.locator("#lifeImagePreview img")).toBeVisible();
  for (let i = 0; i < 2; i++) {
    await page.reload();
    await page.evaluate(() => window.wanwuReady);
    await expect(page.locator(".upload-reminder")).toContainText("请重新选择图片");
    await expect(remove).toBeDisabled();
  }
  await page.locator("#lifeImageFile").setInputFiles(file);
  await expect(page.locator("#lifeImagePreview img")).toBeVisible();
  await expect(page.locator(".upload-reminder")).toHaveCount(0);
  await remove.click();
  await expect(remove).toBeDisabled();
});

test("removing a saved expense picture survives reload without a false draft conflict", async t => {
  const expense = { id: "with-photo", name: "交通报销", amount: 10, category: "行", date: baseDate, imageUrl: testImage };
  const page = await pageFor(t, { [lifeKey]: JSON.stringify([expense]) }, 390, false);
  await page.evaluate(() => navigate("life-add", { editingId: "with-photo" }));
  await page.locator("#clearLifeImage").click();
  await page.reload();
  await page.evaluate(() => window.wanwuReady);
  await expect(page.locator("#lifeUploadNote")).toContainText("移除图片");
  await expect(page.locator("[data-draft-review]")).toHaveCount(0);
  await expect(page.locator("#lifeImagePreview img")).toHaveCount(0);
  await page.locator("#formSaveButton").click();
  await expect(page.locator("#toast")).toContainText("支出已更新");
  assert.equal(await page.evaluate(() => Boolean(operationStore.snapshot.lifeRecords[0].imageUrl)), false);
});

test("a pending upload stays with its form and cannot attach to another draft", async t => {
  const page = await pageFor(t, null, 390, false);
  await page.evaluate(() => {
    window.uploadResolvers = [];
    const compress = compressImage;
    compressImage = file => new Promise((resolve, reject) => window.uploadResolvers.push(() => compress(file).then(resolve, reject)));
  });
  await openSection(page, "collection");
  await page.locator("#floatingAdd").click();
  const form = page.locator("#collectionForm");
  await form.locator('[name="name"]').fill("草稿 A");
  await form.locator('[name="series"]').fill("测试");
  const file = { name: "cover.png", mimeType: "image/png", buffer: Buffer.from(testImage.split(",")[1], "base64") };
  await page.locator("#imageFile").setInputFiles(file);
  await expect(page.locator("#uploadNote")).toContainText("正在压缩");
  await page.locator("#formSaveButton").click();
  await expect(page.locator("#toast")).toContainText("图片还在压缩");
  await openSection(page, "collection");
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
  await openSection(page, "collection");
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
  await openSection(page, "collection");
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
  await openSection(page, "investment");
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

test("profile separates tagged test cleanup from clearing collection and living data", async (t) => {
  const real = { id: "profile-real", name: "原始收藏", category: "其他", series: "用户原有", status: "已入库", price: 25, paid: 25, date: baseDate, purchaseDate: baseDate, imageUrl: testImage };
  const life = [{ id: "profile-life", name: "午餐", amount: 18, category: "食", date: baseDate, imageUrl: testImage }];
  const savings = { currentBalance: 1234, months: {}, transactions: [{ id: "opening", type: "opening_balance", amount: 1234, title: "期初存款" }], logs: [] };
  const page = await pageFor(t, { [key]: JSON.stringify([real]), [lifeKey]: JSON.stringify(life), [savingsKey]: JSON.stringify(savings) }, 390, false);
  assert.deepEqual(await page.locator('.data-actions button').evaluateAll(buttons => buttons.map(button => button.id)), ['exportBackup', 'copyBackup', 'importBackup', 'restorePrevious', 'reloadCollectionImages', 'openOperationLogs']);
  await expect(page.locator('#clearTestData')).toContainText('清理投资测试数据');
  await expect(page.locator('#clearBusinessData')).toContainText('清空收藏与生活记账');
  await expect(page.locator('#writeInvestmentTestData, .inv-test-tools')).toHaveCount(0);
  const before = await stored(page);
  const savingsBefore = await page.evaluate(() => structuredClone(state.savings));
  await page.locator('#clearTestData').click();
  assert.deepEqual(await stored(page), before);
  assert.equal(await page.evaluate(() => state.lifeRecords.length), 1);
  await page.locator('#clearBusinessData').click();
  await answerConfirmation(page, false);
  assert.deepEqual(await stored(page), before);
  await page.locator('#clearBusinessData').click();
  await answerConfirmation(page);
  await expect(page.locator('#toast')).toContainText('收藏与生活记账已清空');
  assert.deepEqual(await stored(page), []); assert.deepEqual(await page.evaluate(key => JSON.parse(localStorage.getItem(key)), lifeKey), []);
  assert.deepEqual(await page.evaluate(key => JSON.parse(localStorage.getItem(key)), savingsKey), savingsBefore);
  await page.reload(); await expect(page.locator('.data-actions button')).toHaveCount(6); assert.deepEqual(await stored(page), []);
  await page.locator('#restorePrevious').click();
  await answerConfirmation(page);
  await expect.poll(() => stored(page)).toMatchObject(before);
  const restored = await page.evaluate(async () => (await operationStore.archive()).snapshot);
  expect(restored.lifeRecords).toMatchObject(life);
  expect(restored.records).toMatchObject([real]);
  const download = page.waitForEvent('download'); await page.locator('#exportBackup').click(); assert.match((await download).suggestedFilename(), /backup.*\.json/);
  await page.locator('.data-vault').scrollIntoViewIfNeeded(); await page.screenshot({ path: `${output}/profile-restored-390.png` });
});

test('editing a purchase date updates its initial payment and the exported file can be imported', async t => {
  const page = await pageFor(t, null, 390, false);
  await openSection(page, "collection");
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
  const tab = route => openSection(page, route);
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
  await page.locator('#savingsPrevMonth').click();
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
  await openSection(copy, "life");
  await expect(copy.getByRole('button', { name: '查看 同日早餐' })).toHaveCount(2);
  await expect(copy.locator('.life-investment .big-money')).toHaveText('¥25');
});

test("life filters preserve the category bar, search and summary controls across empty and long results", async t => {
  const page = await pageFor(t, null, 320, false);
  await page.setViewportSize({ width: 320, height: 700 });
  await page.evaluate(date => {
    state.lifeRecords = Array.from({ length: 90 }, (_, i) => ({
      id: "life-" + i, name: "交通记录 " + i, category: "行", amount: 1.01, date
    }));
    navigate("life");
  }, baseDate);
  const search = page.locator("#lifeSearch");
  await search.fill("交通记录");
  await expect(page.locator("#lifeExpenseResults")).toContainText("匹配 90 笔");
  await page.evaluate(() => content.scrollTo({ top: 200, behavior: "instant" }));
  const bar = page.locator("#lifeSegment");
  const position = () => bar.evaluate(el => el.getBoundingClientRect().top);
  const before = await position();
  for (const category of ["行", "住", "收藏", "全部", "行"]) {
    const button = bar.getByRole("button", { name: category, exact: true });
    await button.click();
    await expect(button).toHaveAttribute("aria-pressed", "true");
    await expect(search).toHaveValue("交通记录");
    await expect(page.locator(".life-card-title")).toContainText(category === "收藏" ? "收藏净投入" : "生活支出");
    await expect(page.locator("#lifeExpenseResults [data-expense-id]")).toHaveCount(["行", "全部"].includes(category) ? 40 : 0);
    assert.ok(Math.abs(await position() - before) < 1);
  }
  await page.locator('[data-life-period="month"]').click();
  await expect(page.locator("#lifeMonthSelect")).toBeVisible();
});

test('life search preserves focus and its collection expense opens the original record', async t => {
  const name = 'RX-78 测试藏品';
  const real = { id: 'actual-record', name, category: '其他', series: '测试系列', status: '已入库', date: baseDate, price: 100, paid: 100, paymentLedgerVersion: 1, payments: [{ id: 'initial-actual-record', type: 'purchase', amount: 100, date: baseDate }] };
  const page = await pageFor(t, { [key]: JSON.stringify([real]) }, 390, false);
  await openSection(page, "life");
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

test("empty app includes five business tabs, three board sections, and the empty task and calendar pages", async (t) => {
  const page = await pageFor(t);
  assert.equal(await page.locator("#tabbar button").count(), 5);
  await openSection(page, "dashboard");
  await expect(page.locator(".inv-recent-empty")).toContainText("暂无待办");
  await page.locator('.inv-recent [data-inv-more="preorder"]').click();
  await expect(page.locator("#pageTitle")).toHaveText("预定待办");
  await expect(page.locator("#tabbar")).toBeVisible();
  await page.locator("#headerBack").click();
  await expect(page.locator("#pageTitle")).toHaveText("总览");
  await openSection(page, "investment");
  assert.deepEqual(await page.locator(".inv-page > .inv-panel > header h2").allTextContents(), ["预定待办", "闲鱼待卖", "投资日历"]);
  await expect(page.locator(".inv-schedule")).toHaveCount(0);
  await page.locator('[data-inv-more="calendar-board"]').click();
  await expect(page.locator(".inv-schedule")).toHaveCount(1);
});

test('operation logs: create and payment -80, safe read-only detail, filters and return preserve the list', async t => {
  const page = await pageFor(t, null, 390, false);
  await page.locator('#openOperationLogs').click(); await expect(page.locator('#operationList')).toContainText('还没有操作日志');
  await openSection(page, "collection"); await page.locator('#floatingAdd').click();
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
  await openSection(page, "profile"); await page.locator('#openOperationLogs').click(); await expect(page.locator('.op-row')).toHaveCount(2);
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
  await second.evaluate(() => navigate("life-add", { editingId: "atomic" }));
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
    await openSection(copy, "profile");
  };
  await importFile(archive); const first = await copy.evaluate(() => operationStore.archive()); assert.equal(first.snapshot.lifeRecords.length, 1); assert.equal(first.operationAssets.length, 1);
  await importFile(archive); assert.equal((await copy.evaluate(() => operationStore.all())).operationLogs.length, first.operationLogs.length);
  const corrupted = structuredClone(archive); corrupted.lifeRecords[0].name = '不应保存的篡改'; corrupted.operationLogs[0].amountCents = -99900;
  await copy.locator('#toast').evaluate(element => element.textContent = ''); await importFile(corrupted);
  assert.deepEqual(await copy.evaluate(() => operationStore.archive()), first);
  await copy.locator('#clearBusinessData').click();
  await answerConfirmation(copy);
  await expect(copy.locator('#toast')).toContainText('收藏与生活记账已清空');
  assert.equal(await copy.evaluate(() => state.lifeRecords.length), 0);
  const cleared = await copy.evaluate(() => operationStore.all()); assert.ok(cleared.operationLogs.some(entry => entry.type === 'clear')); assert.ok(cleared.operationLogs.some(entry => entry.id === archive.operationLogs[0].id));
  await copy.locator('#restorePrevious').click();
  await answerConfirmation(copy);
  await expect(copy.locator('#toast')).toContainText('已恢复上版'); assert.equal(await copy.evaluate(() => state.lifeRecords.length), 1);
  assert.ok((await copy.evaluate(() => operationStore.all())).operationLogs.some(entry => entry.type === 'restore'));
  await copy.locator('#openOperationLogs').click(); await expect(copy.locator('.op-row')).not.toHaveCount(0); const parent = await copy.evaluate(async () => (await operationStore.all()).operationLogs.find(entry => entry.type === 'restore'));
  await copy.evaluate(id => navigate('operation-detail', { id }), parent.id); await expect(copy.locator('.op-batch .op-row')).not.toHaveCount(0); await copy.screenshot({ path: `${output}/operation-batch-detail-390.png` });
});

test('life, monthly savings, manual balances and category controls log saved changes and skip unchanged UI actions', async t => {
  const page = await pageFor(t, null, 390, false);
  const logs = () => page.evaluate(async () => (await operationStore.all()).operationLogs);
  await openSection(page, "life"); await page.locator('#floatingAdd').click();
  await page.locator('#lifeExpenseForm [name=name]').fill('午餐'); await page.locator('#lifeExpenseForm [name=amount]').fill('30'); await page.locator('#formSaveButton').click(); await expect(page.locator('#lifeExpenseForm')).toHaveCount(0);
  assert.equal((await logs()).length, 1);
  await page.locator('[data-expense-id][data-expense-source=life]').click(); await expect(page.locator('#pageTitle')).toHaveText('修改支出');
  await page.locator('#lifeExpenseForm [name=amount]').fill('40'); await page.locator('#formSaveButton').click(); await expect(page.locator('#lifeExpenseForm')).toHaveCount(0);
  assert.equal((await logs()).length, 2); assert.equal((await logs()).find(entry => entry.type === 'edit').amountCents, null);
  await openSection(page, "savings"); await page.locator('#savingsSalary').fill('5000'); await page.locator('#savingsActual').fill('1000'); await page.locator('#saveSavingsMonth').click();
  await expect(page.locator('#saveSavingsMonth')).toHaveText('编辑本月记录'); assert.equal((await logs()).length, 3);
  const month = (await logs()).find(entry => entry.module === 'savings'); assert.equal(month.after.预计储蓄, 4960); assert.equal(month.amountCents, 100000);
  await page.locator('#saveSavingsMonth').click(); await page.locator('#confirmSavingsEdit').click(); await page.locator('#savingsActual').fill('1200'); await page.locator('#saveSavingsMonth').click(); await expect(page.locator('#saveSavingsMonth')).toHaveText('编辑本月记录');
  assert.equal((await logs()).length, 4); assert.ok((await logs()).some(entry => entry.amountCents === 20000));
  await page.locator('#saveSavingsMonth').click(); await page.locator('#confirmSavingsEdit').click(); await page.locator('#saveSavingsMonth').click(); await expect(page.locator('#toast')).toContainText('内容没有变化'); assert.equal((await logs()).length, 4);
  await page.locator('#adjustSavingsBalance').click(); await page.locator('#savingsBalanceForm [name=balance]').fill('1500'); await page.locator('#savingsBalanceForm button[value=default]').click(); await expect(page.locator('#savingsBalanceDialog')).not.toBeVisible();
  assert.equal((await logs()).length, 5); assert.ok((await logs()).some(entry => entry.entityId === 'balance' && entry.amountCents === 30000));
  await openSection(page, "collection"); await page.locator('#manageCategories').click(); await page.locator('[data-category-move="1"]').first().click();
  await expect.poll(async () => (await logs()).length).toBe(6); await page.locator('#closeCategoryManager').click();
  await openSection(page, "profile"); await page.locator('#toggleSavingsPrivacy').click(); await page.locator('#reloadCollectionImages').click(); assert.equal((await logs()).length, 6);
  await page.locator('#openOperationLogs').click(); await expect(page.locator('.op-row')).toHaveCount(6); await page.locator('[data-op-filter]').click();
  await page.locator('#operationFilterDialog [name=module]').selectOption('savings'); await page.locator('#operationFilterDialog [name=from]').fill('2026-12-01'); await page.locator('#operationFilterDialog [name=to]').fill('2026-12-04');
  await page.screenshot({ path: `${output}/operation-filter-390.png` }); await page.getByRole('button', { name: '应用筛选', exact: true }).click(); await expect(page.locator('.op-row')).toHaveCount(3);
  const before = (await logs()).length; const download = page.waitForEvent('download'); await page.locator('[data-op-export]').click(); assert.match((await download).suggestedFilename(), /operation-logs/); assert.equal((await logs()).length, before);
});

test("a negative savings balance can be adjusted without restating the month's savings", async t => {
  const page = await pageFor(t, null, 390, false);
  await openSection(page, "savings");
  await page.locator("#savingsSalary").fill("1000");
  await page.locator("#savingsActual").fill("-500");
  await page.locator("#saveSavingsMonth").click();
  await expect(page.locator("#saveSavingsMonth")).toHaveText("编辑本月记录");
  await page.locator("#adjustSavingsBalance").click();
  const balance = page.locator('#savingsBalanceForm [name="balance"]');
  const note = page.locator('#savingsBalanceForm [name="note"]');
  await balance.fill("888.88");
  await note.fill("放弃调整");
  await page.locator('#savingsBalanceForm [value="cancel"]').click();
  await page.locator("#adjustSavingsBalance").click();
  await expect(balance).toHaveValue("-500");
  await expect(note).toHaveValue("");
  await balance.fill("-300");
  await balance.press("Enter");
  await expect(page.locator("#savingsBalanceDialog")).toBeVisible();
  await expect(page.getByRole("button", { name:"确认调整" })).toBeFocused();
  assert.equal(await page.evaluate(() => state.savings.currentBalance), -500);
  await page.getByRole("button", { name: "确认调整" }).click();
  await expect(page.locator("#savingsBalanceDialog")).not.toBeVisible();
  const copy = await pageFor(t, null, 390, false);
  const backup = await downloadBackup(page);
  await beginImport(copy, backup);
  await expect(copy.locator("#importPage h2")).toHaveText("导入完成");
  const resultUrl = copy.url();
  const amounts = copy.locator(".import-balance dd");
  const initial = ["¥0.00", "-¥500.00", "+¥200.00", "-¥300.00"];
  await expect(amounts).toHaveText(initial);
  await expect(copy.locator("#import-section-savings")).toContainText("实际储蓄 -¥500");
  await expect(copy.locator("#import-section-savings")).toContainText("手动增加存款");
  await beginImport(copy, { ...JSON.parse(backup), attempt: "repeat" });
  await expect(copy.locator("#importPage h2")).toHaveText("导入完成");
  await expect(amounts).toHaveText(["-¥300.00", "¥0.00", "¥0.00", "-¥300.00"]);
  const savings = await copy.evaluate(() => state.savings);
  assert.equal(savings.currentBalance, -300);
  assert.equal(savings.months["2026-12"].actual, -500);
  assert.deepEqual(savings.transactions.map(({ type, amount }) => [type, amount]), [["monthly_saving", -500], ["manual_increase", 200]]);
  await openSection(copy, "savings");
  await copy.locator("#adjustSavingsBalance").click();
  await copy.locator('#savingsBalanceForm [name="balance"]').fill("450");
  await copy.getByRole("button", { name: "确认调整" }).click();
  await expect(copy.locator("#savingsBalanceDialog")).not.toBeVisible();
  await copy.goto(resultUrl);
  await expect(amounts).toHaveText(initial);
  assert.equal(await copy.evaluate(() => state.savings.currentBalance), 450);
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
test("management and business pages use their own mobile navigation and reserve space for form saves", async (t) => {
  const page = await pageFor(t);
  await writeFixtures(page);
  await page.locator("#toast").evaluate((node) => node.classList.remove("show"));
  const base = page.url().split("#")[0];
  const routes = await page.evaluate(() => ROUTES);
  const workspaceRoutes = new Set(["workspace-home", "profile", "test-data-guide", "operation-logs", "operation-detail", "import-result", "import-conflicts"]);
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    for (const route of routes) {
      const params = route === "record-detail" ? "?id=wanwu-fixture-p02&kind=preorder" : "";
      await page.goto(`${base}#/${route}${params}`);
      await page.waitForFunction((route) => state.route === route || ["investment-calendar", "monthly-investment"].includes(route) && state.route === "investment-records", route, { timeout: 5000 });
      const onWorkspace = workspaceRoutes.has(route);
      const tabs = page.locator(onWorkspace ? "#workspaceTabs" : "#tabbar");
      await expect(tabs).toBeVisible();
      await expect(page.locator(onWorkspace ? "#tabbar" : "#workspaceTabs")).toBeHidden();
      const homeLink = page.locator("#workspaceHome");
      if (route === "workspace-home" || route === "profile") await expect(homeLink).toBeHidden();
      else await expect(homeLink).toBeInViewport();
      const items = tabs.locator(":is(a, button)");
      const labels = await items.allTextContents();
      assert.deepEqual(labels.map(label => label.trim()), onWorkspace ? ["首页", "我的"] : ["生活", "总览", "收藏", "投资看板", "储蓄"]);
      for (const item of await items.all()) await expect(item).toBeInViewport();
      const tabBox = await tabs.boundingBox();
      if (!onWorkspace) {
        const positions = await items.evaluateAll(nodes => nodes.map(node => {
          const { left, right, width } = node.getBoundingClientRect();
          return { left, right, width };
        }));
        const rightGap = tabBox.x + tabBox.width - positions.at(-1).right;
        const leftGap = positions[0].left - tabBox.x;
        assert.ok(rightGap <= 3 && Math.abs(rightGap - leftGap) <= 1, `${width}px ${route}: uneven navigation edges`);
        assert.ok(positions.every(item => Math.abs(item.width - positions[0].width) <= 1), `${width}px ${route}: unequal tab widths`);
      }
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
test("workspace My uses the bottom Home link while log pages keep their header navigation", async t => {
  const page = await pageFor(t, null, 320, false);
  await expect(page.locator("#workspaceTabMy")).toHaveAttribute("aria-current", "page");
  const home = page.locator("#workspaceHome");
  const homeTab = page.locator("#workspaceTabHome");
  await expect(home).toBeHidden();
  await expect(homeTab).toBeVisible();
  await homeTab.click();
  await expect(homeTab).toHaveAttribute("aria-current", "page");
  await page.locator("#workspaceTabMy").click();
  await page.locator("#openOperationLogs").click();
  await expect(home).toBeInViewport();
  await expect(home).toHaveText("← 首页");
  await expect(home).toHaveAttribute("href", `${origin}/?view=mini`);
  await expect(page.locator("#headerBack")).toBeVisible();
  await home.click();
  await expect(homeTab).toHaveAttribute("aria-current", "page");
});
test("mobile Home and My use the same bottom navigation without moving it", async t => {
  const page = await pageFor(t, null, 320, false);
  await page.goto(`${origin}/mini%20program/workspace.html?workspace=1&view=mini#/profile`);
  await page.evaluate(() => window.wanwuReady);
  const tabs = page.locator("#workspaceTabs");
  const home = page.locator("#workspaceTabHome");
  const my = page.locator("#workspaceTabMy");
  await expect(my).toHaveAttribute("aria-current", "page");
  const original = await tabs.elementHandle();
  const pos = await tabs.boundingBox();

  for (let attempt = 0; attempt < 3; attempt++) {
    await home.click();
    await expect(page.locator("#buyerEntry")).toBeVisible();
    await expect(page.locator("#wanwuEntry")).toBeVisible();
    await expect(home).toHaveAttribute("aria-current", "page");
    await expect(tabs).toBeInViewport();
    assert.ok(await original.evaluate(node => node === document.getElementById("workspaceTabs")));
    assert.deepEqual(await tabs.boundingBox(), pos);
    await my.click();
    await expect(page.locator("#exportBackup")).toBeVisible();
    await expect(my).toHaveAttribute("aria-current", "page");
    assert.deepEqual(await tabs.boundingBox(), pos);
  }
  await page.goBack();
  await expect(home).toHaveAttribute("aria-current", "page");
  assert.ok(await original.evaluate(node => node === document.getElementById("workspaceTabs")));
});
test("nested pages retain their entry tab highlight and the persistent menu can switch sections", async (t) => {
  const page = await pageFor(t);
  await writeFixtures(page);
  await openSection(page, "dashboard");
  await page.locator('[data-trend-month="12"]').click();
  await page.locator("[data-trend-more]").click();
  await expect(page.locator('#tabbar [data-route="dashboard"]')).toHaveAttribute("aria-current", "page");
  await page.locator(".monthly-list .trend-detail-row").first().click();
  await expect(page.locator('#tabbar [data-route="dashboard"]')).toHaveAttribute("aria-current", "page");
  await page.reload();
  await expect(page.locator('#tabbar [data-route="dashboard"]')).toHaveAttribute("aria-current", "page");
  await openSection(page, "investment");
  await page.locator('[data-inv-more="preorder"]').click();
  await expect(page.locator('#tabbar [data-route="investment"]')).toHaveAttribute("aria-current", "page");
  await page.locator(".inv-notes-list .inv-note").first().click();
  await page.getByRole("button", { name: "编辑资料", exact: true }).click();
  await expect(page.locator('#tabbar [data-route="investment"]')).toHaveAttribute("aria-current", "page");
  await expect(page.locator("#formSaveButton")).toBeVisible();
  await openSection(page, "life");
  await expect(page.locator("#pageTitle")).toHaveText("生活记账");
  await expect(page.locator("#formSaveBar")).not.toBeVisible();
  await expect(page.locator('#tabbar [data-route="life"]')).toHaveAttribute("aria-current", "page");
  await openSection(page, "profile");
  await page.locator('[data-go="collection-wall"]').click();
  await expect(page.locator("#pageTitle")).toHaveText("我的收藏墙");
  await expect(page.locator('#tabbar [data-route="collection"]')).toHaveAttribute("aria-current", "page");
  await openSection(page, "savings");
  await expect(page.locator("#pageTitle")).toHaveText("储蓄");
  await expect(page.locator('#tabbar [data-route="savings"]')).toHaveAttribute("aria-current", "page");
});
test("test writer preserves real/life/savings data, repeats without duplicates and cleans only fixtures", async (t) => {
  const real = { id: "real-one", name: "原始收藏", category: "其他", series: "用户原有", status: "已入库", price: 25, paid: 25, date: "2026-10-01" };
  const seed = { [key]: JSON.stringify([real]), [lifeKey]: JSON.stringify([{ id: "life-real", name: "原有支出", amount: 18, category: "食", date: baseDate }]), [savingsKey]: JSON.stringify({ currentBalance: 1234, months: {}, transactions: [{ id: "opening", type: "opening_balance", amount: 1234, title: "期初存款" }], logs: [] }) };
  const page = await pageFor(t, seed);
  const migrated = await stored(page);
  const migratedSavings = await page.evaluate(key => localStorage.getItem(key), savingsKey);
  await writeFixtures(page);
  assert.equal((await stored(page)).length, 44);
  assert.equal(await page.evaluate((key) => localStorage.getItem(key), lifeKey), seed[lifeKey]);
  assert.equal(await page.evaluate((key) => localStorage.getItem(key), savingsKey), migratedSavings);
  await writeFixtures(page);
  assert.equal((await stored(page)).length, 44);
  await page.locator("#clearInvestmentTestData").click();
  await answerConfirmation(page);
  await expect(page.locator("#toast")).toContainText("已清理");
  assert.deepEqual(await stored(page), migrated);
  assert.ok(await page.evaluate((key) => localStorage.getItem(key), checkpointKey));
  await page.locator("#restoreInvestmentTestData").click();
  await answerConfirmation(page);
  await expect(page.locator("#restoreInvestmentTestData")).toBeDisabled();
  assert.deepEqual(await stored(page), migrated);
});
test("three/four previews stay capped, full lists contain overflow, and the calendar retains its board entrance", async (t) => {
  const page = await pageFor(t);
  await writeFixtures(page, "four");
  await openSection(page, "investment");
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
  await openSection(page, "dashboard");
  await page.locator('.inv-recent [data-inv-more="preorder"]').click();
  await expect(page.locator("#pageTitle")).toHaveText("预定待办");
  await page.locator("#headerBack").click();
  await expect(page.locator("#pageTitle")).toHaveText("总览");
});
test("monthly trend switches month totals and details, handles empty and future months, and survives back and refresh", async (t) => {
  const page = await pageFor(t);
  await writeFixtures(page);
  await openSection(page, "dashboard");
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
  await openSection(page, "dashboard");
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
  await openSection(page, "dashboard");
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
  await openSection(page, "dashboard");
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
    await openSection(page, "dashboard");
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
  const secondPayment = page.locator(".inv-day-events [data-event-id]").nth(1);
  await secondPayment.press("Enter");
  await expect(page.locator(".inv-detail")).toBeVisible();
  await page.locator("#headerBack").click();
  await expect(secondPayment).toBeFocused();
  await expect(secondPayment).toHaveAttribute("data-event-id", ids[1]);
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
  await openSection(page, surface);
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
  await openSection(page, other);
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
  await openSection(page, "investment");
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
  await openSection(page, "dashboard");
  await expect(page.locator(".inv-recent")).toContainText("已付清");
  await page.locator('.inv-recent [data-inv-more="preorder"]').click();
  await expect(page.locator(".inv-notes-list .inv-note-bottom strong")).toHaveText("已付清");
  await page.locator("#headerBack").click();
  await openSection(page, "investment");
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
  await openSection(page, "investment");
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
  await openSection(page, "profile");
  const downloading = page.waitForEvent("download");
  await page.locator("#exportBackup").click();
  const archive = JSON.parse(await readFile(await (await downloading).path(), "utf8"));
  assert.deepEqual(archive.records[0].operationLogs[0], expectedLog);
  await page.locator("#backupImportFile").setInputFiles({ name: "overpayment.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(archive)) });
  await answerConfirmation(page);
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
  await openSection(page, "collection");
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
  await openSection(page, "profile");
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
  await openSection(page, "collection");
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
  await writeFixtures(page, "empty", "isolated");
  assert.equal((await stored(page)).length, 0);
  await openSection(page, "investment");
  await expect(page.locator("#pageContent")).toContainText("预定待办已全部处理。");
  await openSection(page, "profile");
  await page.locator("#restoreInvestmentTestData").click();
  await answerConfirmation(page);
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
  const fixture = globalThis.MiniInvestmentFixtures.create(baseDate);
  for (let index = 0; index < 2; index++) {
    await openSection(page, "profile");
    await page.locator("#backupImportFile").setInputFiles({ name: "fixtures.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ version: 4, records: fixture.records })) });
    await answerConfirmation(page);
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
  await openSection(page, "investment");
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
  await openSection(page, "investment");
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
