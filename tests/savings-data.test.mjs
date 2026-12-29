import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

await import("../mini program/data-utils.js");
const { mergeSavingsData, monthlyExpenseTotal, normalizeSavingsData, savingsActualDelta, savingsLedgerBalance, savingsMonthDelta } = globalThis.MiniProgramData;

test("savings amounts and cumulative balances must survive a cent-by-cent round trip", () => {
  const { isCentAmount, validateSavingsChange, validateSavingsAmounts } = globalThis.MiniProgramData;
  assert.ok(isCentAmount("00012.3400"));
  assert.ok(isCentAmount("-0.01"));
  assert.equal(validateSavingsChange(0.2, -0.17), 0.03);
  for (const value of ["0.001", "90071992547409.91", "1e14", Infinity]) assert.equal(isCentAmount(value), false);
  assert.throws(() => validateSavingsChange(50_000_000_000_000, 50_000_000_000_000), /超出/);
  assert.throws(() => validateSavingsAmounts({
    transactions: [{ id: "a", amount: 50_000_000_000_000 }, { id: "b", amount: 50_000_000_000_000 }],
  }), /超出/);
});

test("selected month expenses are summed for the savings estimate", () => {
  assert.equal(monthlyExpenseTotal([
    { date: "2026-09-02", amount: 120.5 },
    { date: "2026-09-19", amount: 300 },
    { date: "2026-08-31", amount: 999 },
  ], "2026-09"), 420.5);
});

test("editing actual savings applies only the difference", () => {
  assert.equal(savingsActualDelta(null, 10000), 10000);
  assert.equal(savingsActualDelta(10000, 9200), -800);
  assert.equal(savingsActualDelta(9200, 9200), 0);
});

test("monthly confirmation uses net posted savings and excludes manual balance adjustments", () => {
  const month = "2026-12";
  const savings = {
    months: { [month]: { salary: 1000, actual: null, confirmed: true } },
    transactions: [
      { type: "monthly_saving", month, amount: 220 },
      { type: "monthly_adjustment", month, amount: -20 },
      { type: "manual_increase", month, amount: 70 },
    ],
  };
  assert.equal(savingsMonthDelta(savings, month, { actual: 200, confirmed: true }), 0);
  assert.equal(savingsMonthDelta(savings, month, { actual: 250, confirmed: true }), 50);
  assert.equal(savingsMonthDelta(savings, month, { actual: null, confirmed: false }), 0);
});

test("savings records retain confirmation and optional notes", () => {
  const normalized = normalizeSavingsData({
    currentBalance: "128600",
    months: {
      "2026-09": { salary: "18920", actual: "10000", note: "  奖金另存  ", confirmed: true },
      invalid: { salary: 1 },
    },
    logs: [],
  });
  assert.equal(normalized.currentBalance, 128600);
  assert.deepEqual(normalized.months["2026-09"], {
    salary: 18920,
    actual: 10000,
    note: "奖金另存",
    confirmed: true,
    confirmedAt: "",
  });
  assert.equal(normalized.transactions.length, 1);
  assert.equal(normalized.transactions[0].type, "opening_balance");
  assert.equal(normalized.transactions[0].amount, 128600);
  assert.equal(Object.hasOwn(normalized.months, "invalid"), false);
});

test("ledger transactions are the source of truth and duplicate operations are ignored", () => {
  const normalized = normalizeSavingsData({
    currentBalance: 999999,
    months: {},
    logs: [],
    transactions: [
      { id: "opening", operationId: "opening", type: "opening_balance", amount: 100000 },
      { id: "month", operationId: "month", type: "monthly_saving", amount: 10000, month: "2026-09" },
      { id: "edit", operationId: "edit", type: "monthly_adjustment", amount: -200, month: "2026-09" },
      { id: "duplicate", operationId: "edit", type: "monthly_adjustment", amount: -200, month: "2026-09" },
    ],
  });
  assert.equal(normalized.transactions.length, 3);
  assert.equal(normalized.currentBalance, 109800);
  assert.equal(savingsLedgerBalance(normalized.transactions), 109800);
});

test("merging savings keeps the local baseline and applies only newer monthly differences once", () => {
  const local = {
    months: { "2026-11": { actual: 100, confirmed: true, confirmedAt: "2026-12-01T00:00:00Z" } },
    transactions: [{ id: "opening", type: "opening_balance", amount: 1000 }, { id: "manual", type: "manual_increase", amount: 20 }, { id: "saved", type: "monthly_saving", amount: 100, month: "2026-11" }],
  };
  const incoming = {
    months: {
      "2026-11": { actual: 120, confirmed: true, confirmedAt: "2026-12-03T00:00:00Z" },
      "2026-12": { actual: 140, confirmed: true, confirmedAt: "2026-12-04T00:00:00Z" },
    },
    transactions: [{ id: "other-opening", type: "opening_balance", amount: 2000 }, { id: "other-manual", type: "manual_increase", amount: 10 }],
  };
  const result = mergeSavingsData(local, incoming);
  assert.equal(result.changedMonths, 2);
  assert.equal(result.savings.currentBalance, 1280);
  assert.deepEqual(result.savings.transactions.map(entry => entry.amount), [1000, 20, 100, 20, 140]);
  const repeated = mergeSavingsData(result.savings, incoming);
  assert.equal(repeated.changedMonths, 0);
  assert.equal(repeated.savings.currentBalance, result.savings.currentBalance);
  assert.equal(repeated.savings.transactions.length, result.savings.transactions.length);
});

test("savings navigation and locked editing UI are wired into the mini program", async () => {
  const [html, source, css] = await Promise.all([
    readFile(new URL("../mini program/index.html", import.meta.url), "utf8"),
    readFile(new URL("../mini program/app.js", import.meta.url), "utf8"),
    readFile(new URL("../mini program/styles.css", import.meta.url), "utf8"),
  ]);
  assert.match(html, /id="tabbar"[\s\S]*data-route="collection"[\s\S]*data-route="savings"[\s\S]*<\/nav>\s*<nav[^>]*id="workspaceTabs"[\s\S]*id="workspaceTabMy"/);
  assert.match(css, /grid-template-columns:\s*repeat\(5, minmax\(0, 1fr\)\)/);
  assert.match(source, /id="savingsNote"/);
  assert.match(source, /id="savingsEditDialog"/);
  assert.match(source, /\$\{profileSavingsCard\(\)\}[\s\S]*收藏画像/);
  assert.match(source, /log\.note \? `<div class="savings-log-note">/);
  assert.match(source, /data-savings-record-view="ledger"/);
  assert.match(source, /data-savings-record-view="log"/);
  assert.match(source, /state\.savings\.transactions\.push/);
  assert.match(css, /\.savings-record-tabs/);
  assert.match(css, /\.savings-transaction-item/);
});
