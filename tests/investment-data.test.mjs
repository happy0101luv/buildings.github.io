import assert from "node:assert/strict";
import test from "node:test";
await import("../mini program/investment-data.js");
await import("../mini program/investment-fixtures.js");
await import("../mini program/data-utils.js");
await import("../mini program/collection-ledger.js");
const I = globalThis.MiniInvestment;
const L = globalThis.MiniCollectionLedger;
const F = globalThis.MiniInvestmentFixtures;

test("quarter phrases with spaces retain the year, channel and record constraints", () => {
  const plan = { name: "限定款", preorderChannel: "淘宝", status: "预定中", price: 320, paid: 20, dueQuarter: "2026-Q4" };
  const matches = search => I.investmentFilter({ search, preorder: true })(plan);
  for (const term of ["2026 - Q4", "２０２６ － Ｑ ４", "2026 年 Q 4", "2026 Q4", "Q 4", "2026 - 第 四 季度", "淘宝 2026 - Q4 限定"]) {
    assert.equal(matches(term), true, term);
  }
  for (const term of ["2027 - Q4", "2026 - Q3", "2026 - Q4 普通", "2026 - Q40", "2026 - Q4A"]) {
    assert.equal(matches(term), false, term);
  }
  assert.deepEqual(I.investmentTerms("RX - 78 2026 - Q4 淘宝"), ["rx", "-", "78", "2026-q4", "淘宝"]);
  assert.equal(I.investmentFilter({ search: "2026 - Q4" })(plan, "", "2026-12-26"), false);
});

test("numeric date tokens support spaced separators without consuming channel, model or scale terms", () => {
  const item = { name: "RX 78", preorderChannel: "淘宝", status: "预定中", price: 320, paid: 20, dueDate: "2026-12-26" };
  const matches = search => I.investmentFilter({ search, preorder: true })(item);
  for (const term of ["12 / 26", "１２　／　２６", "12/ 26", "12 /26", "2026 . 12 . 26", "2026 - 12 - 26", "2026 / 12", "淘宝 12 / 26 RX 78"]) {
    assert.equal(matches(term), true, term);
  }
  for (const term of ["12 / 2", "2 / 26", "2027 / 12 / 26", "2026 / 02 / 29", "12 / 26 RX 79"]) {
    assert.equal(matches(term), false, term);
  }
  assert.deepEqual(I.investmentTerms("RX - 78 1 / 64"), ["rx", "-", "78", "1", "/", "64"]);
  assert.deepEqual(I.investmentTerms("12/26 12 / 26 12 / 26 号"), ["12/26", "12/26号"]);
});

test("spaced dates in cash searches apply to one event and keep the year and month scope", () => {
  const days = ["2026-12-02", "2026-12-26", "2027-12-26", "2026-12", "2028-02-29"];
  const events = days.map(date => ({ recordId: "item", date, eventType: "balance", explanation: "尾款" }));
  const hits = search => I.filterInvestmentEvents([{ id: "item", name: "模型" }], events, { search }).map(e => e.date);
  assert.deepEqual(hits("模型 12 / 26"), [days[1], days[2]]);
  assert.deepEqual(hits("２０２６ ／ １２ ／ ２６ 尾款"), [days[1]]);
  assert.deepEqual(hits("2026 - 12"), [days[0], days[1], days[3]]);
  assert.deepEqual(hits("2028 . 2 . 29"), [days[4]]);
  assert.deepEqual(hits("2026 . 2 . 29"), []);
});

test("spaced Chinese dates keep independent channel and model terms and respect exact dates", () => {
  const row = { name: "RX 78", status: "预定中", price: 320, paid: 20, dueDate: "2026-12-26", preorderChannel: "淘宝" };
  const matches = (search, patch) => I.investmentFilter({ search, preorder: true })({ ...row, ...patch });
  for (const term of ["12 月 26 日", "2026年 12月 26日", "２０２６　年 １２ 月 ２６ 号", "2026 年 12 月", "淘宝 12 月 26 日 RX 78"]) {
    assert.ok(matches(term), term);
  }
  assert.deepEqual(I.investmentTerms("RX 12 月 26 日 78 12月26日"), ["rx", "12月26日", "78"]);
  assert.deepEqual(I.investmentTerms("限定 2026 12 月 78"), ["限定", "2026", "12月", "78"]);
  assert.deepEqual(I.investmentTerms("RX 12 月光 26 日版"), ["rx", "12", "月光", "26", "日版"]);
  assert.equal(matches("淘宝 12 月 26 日 79"), false);
  assert.equal(matches("2027 年 12 月 26 日"), false);
  assert.equal(matches("12 月 2 日"), false);
  assert.ok(matches("2028 年 2 月 29 日", { dueDate: "2028-02-29" }));
  assert.ok(matches("淘宝 2027 年 第 二 季 度", { dueDate: "", dueQuarter: "2027-Q2" }));
  assert.equal(matches("2027 年 第 二 季 度", { dueDate: "", dueQuarter: "2026-Q2" }), false);
});

test("spaced cash searches follow each payment, including month-only events", () => {
  const days = ["2026-12-03", "2026-12-26", "2026-12", "2027-12-26", "2026-02-26"];
  const events = days.map(date => ({ recordId: "a", date, eventType: "balance", explanation: "补款" }));
  const hits = search => I.filterInvestmentEvents([{ id: "a", name: "模型" }], events, { search }).map(e => e.date);
  assert.deepEqual(hits("模型 12 月 26 日"), [days[1], days[3]]);
  assert.deepEqual(hits("补款 2026 年 12 月"), days.slice(0, 3));
  assert.deepEqual(hits("２０２６年 １２月 ３号"), [days[0]]);
  assert.deepEqual(hits("2026 年 02 月 29 日"), []);
});

test("calendar date searches use each event day without inheriting the item's scheduled day", () => {
  const row = { id: "day", name: "模型", category: "其他", status: "预定中", price: 320, paid: 20, dueDate: "2026-12-26" };
  const events = [
    { recordId: "day", eventType: "purchase", date: "2026-12-03", explanation: "订金" },
    { recordId: "day", eventType: "balance", date: "2026-12-12", explanation: "首笔尾款" },
    { recordId: "day", eventType: "refund", date: "2026-12-13", explanation: "部分退回" },
    { recordId: "day", eventType: "due", date: "2026-12-26" }
  ];
  const types = (search, extra = {}) => I.filterInvestmentEvents([row], events, { search, ...extra }).map(e => e.eventType);
  assert.deepEqual(types("12月26日"), ["due"]);
  assert.deepEqual(types("模型 １２／３"), ["purchase"]);
  assert.deepEqual(types("首笔 20261212"), ["balance"]);
  assert.deepEqual(types("12/13"), ["refund"]);
  assert.deepEqual(types("2026.12.26 订金"), []);
  assert.deepEqual(types("12/26", { eventType: "purchase" }), []);
  assert.deepEqual(types("12/26", { category: "手办" }), []);
  assert.deepEqual(types("2026"), []);
});

test("a quarter-only arrangement never creates a dated cash event", () => {
  const row = I.prepareRecord({ id: "quarter", name: "手办", category: "其他", status: "预定中",
    preorderChannel: "淘宝", price: 320, paid: 20, dueQuarter: "2026-Q4", date: "2026-12-03" }, null, "2026-12-14");
  const filter = I.investmentFilter({ search: "第四季度", preorder: true });
  assert.ok(filter(row));
  assert.equal(I.scheduleSummary([row], "payment", 2026).amountCents, 30000);
  assert.equal(I.monthEvents([row], "2026-12", { search: "第四季度" }).length, 0);
  assert.deepEqual(I.monthEvents([row], "2026-12", { search: "12/3" }).map(e => e.eventType), ["purchase"]);
});

test("preorder searches normalize days and quarters without matching adjacent months or digit prefixes", () => {
  const order = { name: "样品", status: "预定中", price: 50, paid: 10, dueDate: "2026-12-26", preorderChannel: "淘宝" };
  const matches = (search, patch) => I.investmentFilter({ search, preorder: true })({ ...order, ...patch });
  for (const s of ["12月26日", "12月26号", "12/26", "１２／２６", "20261226", "2026年12月26日", "2026-12", "淘宝 12.26"]) {
    assert.ok(matches(s), s);
  }
  for (const s of ["12/2", "2月26日", "2026.1", "2026.12.2", "2025-12-26", "2026-02-29", "第四季度"]) {
    assert.equal(matches(s), false, s);
  }
  const quarter = { dueDate: "", dueQuarter: "2026-Q4" };
  for (const s of ["第四季度", "第4季度", "Q4", "２０２６Ｑ４", "2026-Q4", "2026年第4季度", "2026 年第 4 季度"]) {
    assert.ok(matches(s, quarter), s);
  }
  assert.equal(matches("2027年第四季度", quarter), false);
  assert.equal(matches("10/1", quarter), false);
  assert.ok(matches("2/29", { dueDate: "2028-02-29" }));
  assert.ok(matches("20261226 1/3", { name: "模型20261226", dueDate: "2027-01-03" }));
  assert.ok(matches("12/26", { series: "限定 12/26", dueDate: "" }));
  assert.equal(I.investmentFilter({ search: "12/26" })(order), false);
});

test("preorder searches follow the active milestone rather than a previous plan", () => {
  const order = { status: "预定中", price: 20, paid: 20, dueDate: "2026-12-26", arrivalDate: "2027-01-02" };
  const matches = search => I.investmentFilter({ search, preorder: true })(order);
  assert.ok(matches("1月2日"));
  assert.ok(matches("20270102"));
  assert.equal(matches("12/26"), false);
  assert.equal(matches("2026.12.26"), false);
  assert.equal(matches("1月20日"), false);
});

test("payment outlook includes overdue through the thirtieth day and separates unscheduled payments", () => {
  const date = "2026-12-14";
  const plan = (id, dueDate, extra = {}) => I.prepareRecord({
    id, name: id, category: "其他", status: "预定中", preorderChannel: "淘宝",
    date: "2026-12-01", dueDate, price: 80, paid: 20, ...extra
  }, null, date);
  const rows = [
    plan("overdue", "2026-12-13", { archived: true }), plan("today", date),
    plan("last", "2027-01-12", { pricePending: true }), plan("later", "2027-01-13"),
    plan("arrival", date, { paid: 80 }), plan("cancelled", date, { preorderCancellation: { date } }),
    plan("quarter", "", { dueQuarter: "2026-Q4" }), plan("unknown", "")
  ];
  const result = I.upcomingPayments(rows, date);
  assert.equal(result.end, "2027-01-12");
  assert.deepEqual(result.rows.map(row => row.id), ["overdue", "today", "last"]);
  assert.deepEqual(result.unscheduled.map(row => row.id), ["quarter", "unknown"]);
  assert.deepEqual([result.count, result.overdue, result.unknownAmounts, result.amountCents], [3, 1, 1, 12000]);
  assert.deepEqual([result.quarter, result.undated], [1, 1]);
  assert.equal(I.scheduleSummary(rows, "payment", 2026).rows.some(row => row.archived), false);
});

test("confirming a pending preorder price never records cash or moves the payment plan to arrival", () => {
  const source = { id: "price", name: "待定", category: "其他", status: "预定中", date: "2026-12-01",
    pricePending: true, paid: 20, expectedDate: "2026-12-25", expectedMode: "date" };
  const snapshot = structuredClone(source);
  for (const invalid of ["", "19.99", "20.001", "-1", "1e2"]) {
    assert.throws(() => I.confirmPreorderPrice(source, invalid));
  }
  const partial = I.confirmPreorderPrice(source, "320.01");
  assert.equal(I.paidCents(partial), 2000);
  assert.equal(I.dueCents(partial), 30001);
  assert.equal(partial.payments.length, 0);
  assert.equal(partial.dueDate, "2026-12-25");
  assert.throws(() => I.confirmPreorderPrice(partial, "330"), /已变化/);
  const paid = I.confirmPreorderPrice(source, "20");
  assert.equal(I.stage(paid), "arrival");
  assert.equal(paid.arrivalDate, "");
  assert.equal(paid.dueDate, "2026-12-25");
  assert.equal(I.paidCents(paid), 2000);
  assert.deepEqual(source, snapshot);
});

test("due summaries distinguish no payments, pending prices and partial totals without changing chart sums", () => {
  const plan = { id: "p", name: "预定", status: "预定中", category: "其他", preorderChannel: "淘宝",
    date: "2026-12-03", dueDate: "2026-12-25", price: null, pricePending: true, paid: 20 };
  const pending = I.prepareRecord(plan, null, "2026-12-14");
  const known = I.prepareRecord({ ...plan, id: "k", price: 320, pricePending: false }, null, "2026-12-14");
  const quarter = I.prepareRecord({ ...plan, id: "q", dueDate: "", dueQuarter: "2026-Q4" }, null, "2026-12-14");
  const undated = I.prepareRecord({ ...plan, id: "u", dueDate: "" }, null, "2026-12-14");
  const due = rows => I.monthSummary(rows, "2026-12").due;
  assert.deepEqual(due([]), { count: 0, amountCents: 0, unknownAmounts: 0, allUnknown: false, partial: false });
  assert.equal(due([pending]).allUnknown, true);
  assert.equal(due([known]).partial, false);
  const rows = [pending, known, undated, quarter];
  const summary = I.monthSummary(rows, "2026-12");
  assert.equal(summary.dueCents, 30000);
  assert.deepEqual(summary.due, { count: 2, amountCents: 30000, unknownAmounts: 1, allUnknown: false, partial: true });
  const year = I.scheduleSummary(rows, "payment", 2026);
  assert.equal(year.unknown.length, 1);
  assert.equal(year.unknownAmounts, 2);
  assert.equal(year.amountCents, 30000);
  assert.ok(year.partial);
  assert.ok(I.scheduleSummary([quarter], "payment", 2026).allUnknown);
  assert.ok(!I.scheduleSummary(rows, "payment", 2027).allUnknown);
});

test("receipts with missing or overlapping dates are reviewed without assuming duplicates", () => {
  const today = "2026-12-10";
  const stock = I.prepareRecord({ id: "coarse-receipt-dates", name: "旧到账日期待核对", category: "其他",
    status: "已入库", price: 100, paid: 100, date: "2026-10-01" }, null, today);
  const sold = I.updateSale(stock, { status: "sold", soldPrice: 1000, soldDate: "2026-11-20" }, today);
  const side = (id, date) => {
    const sale = { ...L.syncSale(sold, stock).saleTransactions[0], id };
    return L.setReceipt({ ...sold, saleTransactions: [sale] }, id, { amount: 400, date, partial: true }, { today });
  };
  const local = side("month-device", "2026-12");
  const incoming = side("day-device", "2026-12-02");
  const match = L.possibleSaleMatch(local, incoming);
  const november = side("different-month", "2026-11-30");
  assert.equal(L.receiptReview(local, november, L.possibleSaleMatch(local, november)).length, 0);
  for (const original of [local, side("undated-device", "")]) {
    const saleMatch = L.possibleSaleMatch(original, incoming);
    const [group] = L.receiptReview(original, incoming, saleMatch);
    assert.equal(group.partialDate, true);
    assert.equal(group.unknownDate, original !== local);
    assert.throws(() => L.mergeSales({ ...original }, original, incoming, { matchSale: saleMatch.key }), { kind: "collection-receipt-overlap" });
    for (const [choice, expected] of [["incoming", 40000], ["both", 80000]]) {
      const merged = L.mergeSales({ ...original }, original, incoming, {
        matchSale: saleMatch.key, receiptChoices: new Map([[group.key, choice]]),
      });
      assert.equal(L.salePaymentState(merged).received, expected);
      assert.equal(L.salePaymentState(L.mergeSales({ ...merged }, merged, original)).received, expected);
      assert.equal(L.salePaymentState(L.mergeSales({ ...incoming }, incoming, merged)).received, expected);
      if (choice === "incoming") assert.deepEqual(L.saleRows(merged).map(row => row.date), ["2026-12-02"]);
    }
  }
});

test("matching sales requires review of identical receipts and refuses totals above the recorded order", () => {
  const today = "2026-12-10";
  const original = I.prepareRecord({ id: "double-deal", name: "重复建单", category: "其他", status: "已入库",
    price: 500, paid: 500, date: "2026-11-01" }, null, today);
  const sold = I.updateSale(original, { status: "sold", soldPrice: 1000, soldDate: "2026-11-20" }, today);
  const side = (id, date) => {
    const sale = { ...L.syncSale(sold, original).saleTransactions[0], id };
    return L.setReceipt({ ...sold, saleTransactions: [sale] }, id, { amount: 800, date, partial: true }, { today });
  };
  const local = side("mobile", "2026-11-25");
  const incoming = side("tablet", "2026-11-25");
  const match = L.possibleSaleMatch(local, incoming);
  assert.throws(() => L.mergeSales({ ...local }, local, incoming), { kind: "collection-sale-match" });
  const [receipt] = L.receiptReview(local, incoming, match);
  const options = { matchSale: match.key, receiptChoices: new Map([[receipt.key, "local"]]) };
  const merged = L.mergeSales({ ...local }, local, incoming, options);
  assert.ok(L.validRecord(merged));
  assert.equal(L.salePaymentState(merged).received, 80000);
  assert.equal(L.salePaymentState(L.mergeSales({ ...incoming }, incoming, merged)).received, 80000);
  const changedDate = side("tablet", "2026-11-26");
  assert.throws(() => L.mergeSales({ ...local }, local, changedDate, { matchSale: match.key }),
    { kind: "collection-linked-sale-review" });
});

test("installment receipts preserve periods, buyer acknowledgement, edits and older backups", () => {
  const today = "2026-12-15";
  const base = I.prepareRecord({ id: "installments", name: "分次收款", category: "其他", status: "预定中", price: 100, paid: 100,
    date: "2026-10-01", preorderChannel: "淘宝" }, null, today);
  const sale = I.beginPreorderSale(base, { id: "buyer", date: "2026-11-20", platform: "闲鱼", expectedAmount: 1000 }, today);
  const first = L.setReceipt(sale, "buyer", { amount: 800, date: "2026-11-30" }, { today });
  const acknowledged = I.finishPreorderSale(first, { saleId: "buyer", date: "2026-12-03", waitForReceipt: true }, today);
  assert.equal(acknowledged.preorderSales[0].buyerConfirmedDate, "2026-12-03");
  assert.equal(L.salePaymentState(acknowledged).remaining, 20000);
  const second = L.setReceipt(acknowledged, "buyer", { amount: 200, date: "2026-12-10" }, { add: true, receiptId: "tail", today });
  const corrected = L.setReceipt(second, "buyer", { amount: 190, date: "2026-12-11" }, { receiptId: "tail", today });
  const closed = I.finishPreorderSale(corrected, { saleId: "buyer", date: "2026-12-03", useRecordedReceipt: true }, today);
  const merged = globalThis.MiniProgramData.mergeRecords([JSON.parse(JSON.stringify(closed))], [first]).records[0];
  assert.ok(L.validRecord(merged));
  assert.deepEqual(L.saleRows(merged).map(row => [row.date, row.cents, row.profitCents]), [
    ["2026-11-30", 80000, 70000], ["2026-12-11", 19000, 19000],
  ]);
  assert.equal(L.salePaymentState(merged).remaining, 0);
  assert.equal(L.salePaymentState(merged).received, 99000);
  const removed = L.setReceipt(first, "buyer", {}, { clear: true, today });
  const restored = globalThis.MiniProgramData.mergeRecords([removed], [first]).records[0];
  assert.equal(L.salePaymentState(restored).received, null);
  assert.equal(L.totals(L.recordRows(restored)).profit, 0);
});

test("migration recovers suppressed actual receipts without duplicating an automatic historical receipt", () => {
  const today = "2026-12-17";
  const stock = I.prepareRecord({ id: "suppressed-receipt", name: "旧版合并到账", category: "其他",
    status: "已入库", price: 110, paid: 110, date: "2026-11-01" }, null, today);
  const sold = L.syncSale(I.updateSale(stock, { status: "sold", soldPrice: 150, soldDate: "2026-12-01" }, today), stock);
  const id = sold.saleTransactions[0].id;
  const paid = L.setReceipt(sold, id, { amount: 145, date: "2026-12-02" }, { today });
  const hidden = { ...paid.saleTransactions[0], voided: true };
  const defaulted = { id: "legacy-sold:suppressed-receipt", source: "legacy_deal", dealAmountCents: 15000,
    dealDate: "2026-12-01", actualAmountCents: 15000, actualDate: "2026", dateSource: "legacy_default" };
  for (const record of [
    { ...stock, saleTransactions: [hidden] },
    { ...paid, saleTransactions: [hidden] },
    { ...paid, saleTransactions: [hidden, defaulted] },
  ]) {
    const repaired = L.migrateRecord(record, today);
    assert.equal(repaired.status, "已卖出");
    assert.ok(L.validRecord(repaired));
    assert.deepEqual(repaired.saleTransactions.map(sale => [sale.id, sale.voided]), [[id, false]]);
    const totals = L.totals(L.recordRows(repaired), "2026");
    assert.deepEqual([totals.revenue, totals.profit], [14500, 3500]);
    assert.equal(L.migrateRecord(repaired, "2027-01-02"), repaired);
  }
});

test("reviewing a corrected duplicate full refund keeps its physical return and releases cost once", () => {
  const today = "2026-12-17";
  const stock = I.prepareRecord({ id: "returned-refund-review", name: "退回藏品", category: "其他",
    status: "已入库", price: 110, paid: 110, date: "2026-11-01" }, null, today);
  const sold = L.syncSale(I.updateSale(stock, { status: "sold", soldPrice: 150, soldDate: "2026-12-01" }, today), stock);
  const saleId = sold.saleTransactions[0].id;
  const paid = L.setReceipt(sold, saleId, { amount: 150, date: "2026-12-02" }, { today });
  const refund = id => L.recordBuyerRefund(paid, saleId, { id, amount: 150, date: "2026-12-04", returned: true }, today);
  const local = refund("ours"), source = refund("theirs");
  const [overlap] = L.buyerRefundReview(local, source);
  const reviewed = L.mergeSales({ ...local }, local, source, { refundChoices: new Map([[overlap.key, "local"]]) });
  const corrected = L.correctBuyerRefund(source, saleId, "theirs", { amount: 150, date: "2026-12-05" }, today);
  const [change] = L.buyerRefundReview(reviewed, corrected);
  const merged = L.mergeSales({ ...reviewed }, reviewed, corrected, { refundChoices: new Map([[change.key, "incoming"]]) });
  const sale = L.salesOf(merged)[0];
  assert.deepEqual([sale.closed, sale.returned, sale.closureRefundId], [true, true, "theirs"]);
  assert.deepEqual(sale.refunds.map(row => [row.id, row.date, row.returned]), [["theirs", "2026-12-05", true]]);
  assert.equal(L.totals(L.recordRows(merged), "2026").profit, 0);
  assert.ok(L.validRecord(merged));
});

test("sale date validation preserves partial precision and prevents impossible refunds and stock returns", () => {
  const today = "2026-12-15";
  const base = I.prepareRecord({ id: "date-precision", name: "日期精度", category: "其他", status: "预定中",
    price: 500, paid: 500, date: "2026-10-01", preorderChannel: "淘宝" }, null, today);
  let preorder = I.beginPreorderSale(base, { id: "buyer", date: "2026-11-20", platform: "闲鱼", expectedAmount: 600 }, today);
  preorder = L.setReceipt(preorder, "buyer", { amount: 600, date: "2026" }, { today });
  assert.throws(() => L.recordBuyerRefund(preorder, "buyer", { amount: 30, date: "2026-01-05" }, today), /核对实际到账或退款日期/);
  const confirmed = I.finishPreorderSale(preorder, { saleId: "buyer", date: today, useRecordedReceipt: true }, today);
  const corrected = I.correctPreorderSale(confirmed, { saleId: "buyer", date: today, amount: 610 }, today);
  assert.equal(corrected.preorderSales[0].actualDate, "2026");
  assert.equal(L.totals(L.recordRows(corrected), "2026").revenue, 61000);
  const stock = I.completeArrival(base, "2026-12-10", today);
  let ordinary = L.syncSale(I.updateSale(stock, { status: "sold", soldPrice: 600, soldDate: "2026-11-20" }, today), stock);
  const saleId = L.salePaymentState(ordinary).sale.id;
  ordinary = L.setReceipt(ordinary, saleId, { amount: 570, date: "2026-12-11" }, { today });
  ordinary = L.recordBuyerRefund(ordinary, saleId, { amount: 600, date: "2026-12-12", closeSale: true }, today);
  assert.throws(() => L.confirmStockReturn(ordinary, saleId, "2026-12-02", today), /早于藏品实际到货日期/);
  const returned = L.confirmStockReturn(ordinary, saleId, "2026-12-13", today);
  let resold = L.syncSale(I.updateSale(returned, { status: "sold", soldPrice: 650, soldDate: "2026-12-14" }, today), returned);
  resold = L.setReceipt(resold, L.salePaymentState(resold).sale.id, { amount: 650, date: today }, { today });
  const summary = globalThis.MiniProgramData.summarizeCollectionRecords([resold]);
  assert.deepEqual([summary.soldRevenue, summary.soldCost, summary.realizedProfit], [620, 500, 120]);
  const split = globalThis.MiniProgramData.summarizeCollectionRecords([resold], { separateReturns: true });
  assert.deepEqual([split.soldRevenue, split.soldCost, split.realizedProfit], [650, 500, 150]);
  assert.deepEqual(split.returnedSales.map(row => row.profitCents), [-3000]);
  assert.equal(split.realizedProfit + split.returnedSales[0].profitCents / 100, summary.realizedProfit);
});

test("correcting an auto-complete installment reopens the expected balance, while explicit settlement stays closed", () => {
  const today = "2026-12-16";
  const base = I.prepareRecord({ id: "receipt-plan", name: "分期尾款", category: "其他", status: "已入库",
    price: 100, paid: 100, date: "2026-10-01" }, null, today);
  const record = L.syncSale(I.updateSale(base, { status: "sold", soldPrice: 1000, soldDate: "2026-11-20" }, today), base);
  const id = L.salePaymentState(record).sale.id;
  const first = L.setReceipt(record, id, { amount: 800, date: "2026-11-22", partial: true }, { today });
  const completed = L.setReceipt(first, id, { amount: 200, date: "2026-12-05" }, { add: true, receiptId: "tail", today });
  const correct = r => L.setReceipt(r, id, { amount: 150, date: "2026-12-05" }, { receiptId: "tail", today });
  assert.equal(L.salePaymentState(completed).remaining, 0);
  assert.equal(L.salePaymentState(correct(completed)).remaining, 5000);
  const v137 = { ...completed, saleTransactions: completed.saleTransactions.map(({ receiptPlanFinal, ...sale }) => ({ ...sale, receiptPlanOpen: false })) };
  assert.equal(L.salePaymentState(correct(v137)).remaining, 5000);
  const closed = L.setReceipt(first, id, { amount: 200, date: "2026-12-05", final: true }, { add: true, receiptId: "tail", today });
  assert.equal(L.salePaymentState(correct(closed)).remaining, 0);

  const refundInput = { id: "complete-refund", amount: 1000, closeSale: true, returned: true };
  assert.throws(() => L.recordBuyerRefund(completed, id, { ...refundInput, date: "2026-12-04" }, today), /最后一笔实际到账/);
  const returned = L.recordBuyerRefund(completed, id, { ...refundInput, date: "2026-12-05" }, today);
  assert.throws(() => L.correctBuyerRefund(returned, id, refundInput.id, { amount: 1000, date: "2026-12-04" }, today), /最后一笔实际到账/);
  const invalidRefund = structuredClone(returned);
  invalidRefund.saleTransactions[0].refunds[0].date = "2026-12-04";
  assert.equal(L.validRecord(invalidRefund), false);
  const resell = date => I.updateSale(returned, { status: "sold", soldPrice: 1200, soldDate: date }, today);
  assert.throws(() => L.syncSale(resell("2026-12-04"), returned), /上一次实际收回日期/);
  const resold = L.syncSale(resell("2026-12-05"), returned);
  assert.equal(L.validRecord(resold), true);
  resold.saleTransactions.at(-1).dealDate = "2026-12-04";
  assert.equal(L.validRecord(resold), false);
});

test("collection totals follow receipts, pending balances and returned-sale losses in exact cents", () => {
  const today = "2026-12-15";
  const summarize = globalThis.MiniProgramData.summarizeCollectionRecords;
  const prepare = (id, price, status, extra = {}) => I.prepareRecord({ id, name: id, category: "其他", status, date: "2026-12-01", price, paid: price, ...extra }, null, today);
  const sell = (id, price, deal) => L.syncSale(prepare(id, price, "已卖出", { soldPrice: deal, soldDate: "2026-12-02" }), null);
  const receive = (record, amount) => L.setReceipt(record, L.salePaymentState(record).sale.id, { amount, date: "2026-12-03" }, { today });

  const deal = sell("awaiting-receipt", 100, 200);
  const unpaid = summarize([deal]);
  assert.deepEqual([unpaid.currentInvestment, unpaid.soldCount, unpaid.soldRevenue, unpaid.realizedProfit, unpaid.pendingReceiptCount, unpaid.pendingRevenueCents],
    [100, 0, 0, 0, 1, 20000]);
  const received = summarize([receive(deal, 190)]);
  assert.deepEqual([received.soldRevenue, received.realizedProfit, received.soldCount, received.pendingRevenueCents], [190, 90, 1, 0]);
  assert.equal(summarize([receive(deal, 0)]).soldCount, 1);

  const preorder = prepare("partial-receipt", 100, "预定中", { preorderChannel: "淘宝" });
  const pending = I.beginPreorderSale(preorder, { id: "buyer", date: "2026-12-02", platform: "闲鱼", expectedAmount: 1000 }, today);
  const partial = receive(pending, 800);
  const pendingSummary = summarize([partial]);
  assert.deepEqual([pendingSummary.soldRevenue, pendingSummary.realizedProfit, pendingSummary.pendingSaleCount, pendingSummary.pendingRevenueCents],
    [800, 700, 1, 20000]);
  const completed = I.finishPreorderSale(partial, { saleId: "buyer", date: "2026-12-04", amount: 800 }, today);
  assert.equal(summarize([completed]).pendingRevenueCents, 0);

  const full = receive(sell("returned", 500, 600), 570);
  const returned = L.recordBuyerRefund(full, L.salePaymentState(full).sale.id, { amount: 600, date: "2026-12-04", returned: true }, today);
  const returnedSummary = summarize([returned]);
  assert.equal(returned.status, "已入库");
  assert.deepEqual([returnedSummary.currentInvestment, returnedSummary.realizedProfit, returnedSummary.netInvestment], [500, -30, 530]);

  const balanced = summarize([receive(sell("lose-a-dime", 0.20, 0.10), 0.10), receive(sell("gain-a-dime", 0.20, 0.30), 0.30)]);
  assert.equal(balanced.realizedProfit, 0);
  const large = Array.from({ length: 200 }, (_, index) => ({ id: index, status: "已入库", paid: 9999999999.91 }));
  assert.equal(summarize(large).netInvestment, 1999999999982);
});

test("confirmed history replaces the matching initial deposit, keeping the unrelated remainder and links", () => {
  const old = I.normalizeRecord({ id: "verified-deposit", name: "旧预定", category: "其他", status: "预定中", price: 500, paid: 150, date: "2026-01-10" });
  const reviewed = L.setLegacyPayments(old, [{ type: "deposit", amount: 100, date: "2026-02-05" }]);
  const initial = { id: "initial-verified-deposit", type: "deposit", amount: 100, date: "2026-02-05", actualDateRecorded: true };
  const detail = { ...old, paymentLedgerVersion: 1, legacyPaid: 50, paid: 150, payments: [initial] };
  const merged = globalThis.MiniProgramData.mergeRecords([reviewed], [detail]).records[0];
  assert.equal(I.paidCents(merged), 15000);
  assert.deepEqual(merged.legacyPayment.parts, []);
  assert.equal(merged.payments.length, 1);
  const originalId = L.paymentRows(reviewed).find(row => row.label === "历史购入").id;
  const manual = { id: "old-link", category: "收藏", amount: 150, date: old.date, collectionPaymentRef: originalId };
  assert.equal(L.project([merged], [manual]).some(row => row.id === manual.id), false);
  assert.equal(I.paidCents(globalThis.MiniProgramData.mergeRecords([merged], [reviewed]).records[0]), 15000);
});

test("reviewed historical payments keep their precision in the investment calendar and monthly totals", () => {
  const old = I.normalizeRecord({ id: "calendar-history", name: "旧付款", category: "其他", status: "已入库", price: 500, paid: 500, date: "2025-12-20" });
  const record = L.setLegacyPayments(old, [{ type: "purchase", amount: 300, date: "2026-03-10" }, { type: "balance", amount: 200, date: "2026-03" }]);
  assert.equal(L.totals(L.recordRows(record), "2026-03").payment, 50000);
  assert.equal(I.monthSummary([record], "2026-03").paidCents, 50000);
  assert.deepEqual(I.monthEvents([record], "2026-03").map(row => [row.date, row.cents]), [["2026-03", 20000], ["2026-03-10", 30000]]);
  assert.equal(I.monthEvents([record], "2025-12").length, 0);
});

test("the month of realized profit stays unknown when the receipt year contains the cost date", () => {
  const today = "2026-12-03";
  let record = I.prepareRecord({ id: "precision", name: "预定", category: "其他", status: "预定中", price: 300, paid: 100,
    date: "2025-12-20", preorderChannel: "淘宝" }, null, today);
  record = I.beginPreorderSale(record, { id: "precision-sale", date: "2026-01-05", platform: "闲鱼", expectedAmount: 400 }, today);
  record = L.setReceipt(record, "precision-sale", { amount: 400, date: "2026" }, { today });
  record = I.recordPayment(record, { id: "tail", amount: 200, date: "2026-03-12" }, today, { settle: true });
  assert.equal(L.totals(L.recordRows(record), "2026").profit, 10000);
  assert.equal(L.totals(L.recordRows(record), "2026-03").profit, 0);
  const dated = L.setReceipt(record, "precision-sale", { amount: 400, date: "2026-02" }, { today });
  assert.equal(L.totals(L.recordRows(dated), "2026-03").profit, 10000);
});

test("an undelivered merchant cancellation can refund and close the buyer order without adding stock", () => {
  const today = "2026-12-03";
  let record = I.prepareRecord({ id: "cancelled", name: "取消", category: "其他", status: "预定中", price: 300, paid: 100,
    date: "2026-01-01", preorderChannel: "淘宝" }, null, today);
  record = I.beginPreorderSale(record, { id: "cancelled-sale", date: "2026-01-05", platform: "闲鱼", expectedAmount: 400 }, today);
  record = L.setReceipt(record, "cancelled-sale", { amount: 400, date: "2026-01-05" }, { today });
  record = I.cancelPreorder(record, { id: "merchant-refund", date: "2026-01-06", refundStatus: "received", refundDate: "2026-01-06", amount: 100 }, today);
  record = L.recordBuyerRefund(record, "cancelled-sale", { amount: 400, date: "2026-01-07" }, today);
  assert.equal(record.status, "预定中");
  assert.equal(record.arrivalCompletedDate, undefined);
  assert.equal(I.pendingPreorderSale(record), null);
  assert.equal(I.activePreorders([record]).length, 0);
  assert.equal(L.salesOf(record)[0].closed, true);
  assert.equal(L.totals(L.recordRows(record)).cashOut, 0);
  assert.equal(L.validRecord(record), true);
});

test("a full buyer refund can exceed net proceeds when the platform kept fees", () => {
  let record = I.prepareRecord({ id: "refund-fee", name: "手续费", category: "其他", status: "已卖出", price: 500, paid: 500,
    soldPrice: 600, soldDate: "2026-06-12", date: "2026-01-10" }, null, "2026-12-03");
  record = L.syncSale(record, null);
  const id = L.salesOf(record)[0].id;
  record = L.setReceipt(record, id, { amount: 570, date: "" });
  record = L.recordBuyerRefund(record, id, { amount: 600, date: "2026-06-20", closeSale: true, returned: true });
  const totals = L.totals(L.recordRows(record));
  assert.equal(record.status, "已入库");
  assert.equal(totals.buyerRefund, 60000);
  assert.equal(totals.profit, -3000);
  assert.equal(totals.cashOut, 53000);
  assert.equal(L.validRecord(record), true);
  assert.equal(L.recordRows(record).find(row => row.type === "sale").needsReceiptReview, true);
  record = L.setReceipt(record, id, { amount: 570, date: "2026-06-12" });
  assert.equal(L.recordRows(record).find(row => row.type === "sale").needsReceiptReview, false);
  assert.equal(L.totals(L.recordRows(record), "2026-06").profit, -3000);
});

test("the life ledger assigns early buyer cash and later realized profit to different periods", () => {
  const date = "2026-12-03";
  let record = I.prepareRecord({ id: "cross-year", name: "模型", category: "其他", status: "预定中", price: 3000,
    paid: 500, date: "2025-12-20", preorderChannel: "淘宝" }, null, date);
  record = I.beginPreorderSale(record, { id: "resale", date: "2026-01-12", platform: "闲鱼", expectedAmount: 4000 }, date);
  record = L.setReceipt(record, "resale", { amount: "4000", date: "2026-01-12" }, { today: date });
  let rows = L.recordRows(record);
  assert.equal(L.totals(rows, "2026-01").revenue, 400000);
  assert.equal(L.totals(rows, "2026-01").profit, 0);
  record = I.recordPayment(record, { id: "tail", date: "2026-03-12", amount: 2500 }, date, { settle: true });
  const other = I.prepareRecord({ id: "other", name: "其他收藏", category: "其他", status: "已入库", price: 7500, paid: 7500, date: "2026-04-10" }, null, date);
  rows = L.project([record, other], []);
  assert.equal(L.totals(rows, "2025").paidNet, 50000);
  assert.equal(L.totals(rows, "2026-01").profit, 0);
  assert.equal(L.totals(rows, "2026-03").profit, 100000);
  assert.equal(L.totals(rows, "2026").net, 900000);
  assert.equal(L.totals(rows, "2026").cashOut, 600000);
  assert.equal(rows.filter(row => row.type === "sale").length, 1);
  record = I.finishPreorderSale(record, { saleId: "resale", amount: 4000, date: "2026-06-18" }, date);
  assert.equal(L.recordRows(record).find(row => row.type === "sale").date, "2026-01-12");
  assert.equal(L.validRecord(record), true);
});

test("a refund before cost settlement travels with the first recognized profit but keeps its cash date", () => {
  const today = "2026-12-03";
  let record = I.prepareRecord({ id: "cross-year-refund", name: "预定件", category: "其他", status: "预定中", price: 500,
    paid: 100, date: "2025-11-20", preorderChannel: "淘宝" }, null, today);
  record = I.beginPreorderSale(record, { id: "order", date: "2025-12-13", platform: "闲鱼", expectedAmount: 600 }, today);
  record = L.setReceipt(record, "order", { amount: 600, date: "2025-12-16" }, { today });
  record = L.recordBuyerRefund(record, "order", { id: "early-refund", amount: 30, date: "2025-12-18" }, today);
  assert.equal(L.saleCost(record), null);
  assert.equal(L.recordRows(record).find(row => row.type === "sale").costCents, null);
  record = I.recordPayment(record, { id: "balance", amount: 400, date: "2026-01-01" }, today, { settle: true });
  const rows = L.recordRows(record);
  assert.equal(L.totals(rows, "2025").profit, 0);
  assert.equal(L.totals(rows, "2025").buyerRefund, 3000);
  assert.equal(L.totals(rows, "2026").profit, 7000);
});

test("closing a buyer preorder before merchant payment records the platform fee in the closing period", () => {
  const today = "2026-12-03";
  let record = I.prepareRecord({ id: "closed-before-payment", name: "未到货预定件", category: "其他", status: "预定中",
    price: 500, paid: 100, date: "2025-11-20", preorderChannel: "淘宝" }, null, today);
  record = I.beginPreorderSale(record, { id: "order", date: "2025-12-13", platform: "闲鱼", expectedAmount: 600 }, today);
  record = L.setReceipt(record, "order", { amount: 570, date: "2025-12-16" }, { today });
  record = L.recordBuyerRefund(record, "order", { id: "full-refund", amount: 600, orderAmount: 600, date: "2026-01-01", closeSale: true }, today);
  assert.equal(record.status, "预定中");
  assert.equal(L.totals(L.recordRows(record), "2025").revenue, 57000);
  assert.equal(L.totals(L.recordRows(record), "2025").profit, 0);
  assert.equal(L.totals(L.recordRows(record), "2026").buyerRefund, 60000);
  assert.equal(L.totals(L.recordRows(record), "2026").profit, -3000);
  record = I.recordPayment(record, { id: "balance", amount: 400, date: "2026-02-01" }, today, { settle: true });
  assert.equal(L.totals(L.recordRows(record), "2026").profit, -3000);
  assert.equal(L.totals(L.recordRows(record), "2026").payment, 40000);
});

test("an undated receipt correction survives the old archived date in either import order", () => {
  const today = "2026-12-03";
  let record = I.prepareRecord({ id: "receipt-date", name: "普通藏品", category: "其他", status: "已卖出",
    price: 500, paid: 500, date: "2025-01-01", soldPrice: 600, soldDate: "2025-11-01" }, null, today);
  record = L.syncSale(record, null);
  const id = L.salesOf(record)[0].id;
  const older = L.setReceipt(record, id, { amount: 600, date: "2025-11-10" }, { today });
  const corrected = L.setReceipt(older, id, { amount: 600, date: "" }, { today });
  for (const [first, second] of [[older, corrected], [corrected, older]]) {
    const merged = globalThis.MiniProgramData.mergeRecords([first], [second]).records[0];
    assert.equal(L.salesOf(merged)[0].actualDate, "");
    assert.equal(L.totals(L.recordRows(merged), "2025").revenue, 0);
    assert.equal(L.totals(L.recordRows(merged)).revenue, 60000);
  }
});

test("closed preorder refunds merge independent installments from the open snapshot", () => {
  const today = "2026-12-03";
  let record = I.prepareRecord({ id: "preorder-closure", name: "已入库预定件", category: "其他", status: "预定中",
    price: 500, paid: 500, date: "2026-01-01", preorderChannel: "淘宝" }, null, today);
  record = I.beginPreorderSale(record, { id: "resale", date: "2026-03-01", platform: "闲鱼", expectedAmount: 600 }, today);
  record = I.finishPreorderSale(record, { saleId: "resale", date: "2026-03-02", actualDate: "2026-03-02", amount: 570 }, today);
  record = { ...record, arrivalCompletedDate: "2026-02-20" };
  const closed = L.recordBuyerRefund(record, "resale", { id: "closure", date: "2026-03-12", amount: 570, orderAmount: 600, returned: true }, today);
  const stillOpen = L.recordBuyerRefund(record, "resale", { id: "separate", date: "2026-03-09", amount: 30 }, today);
  for (const [first, second] of [[closed, stillOpen], [stillOpen, closed]]) {
    const merged = globalThis.MiniProgramData.mergeRecords([first], [second]).records[0];
    assert.equal(L.salesOf(merged).length, 1);
    assert.equal(merged.status, "已入库");
    assert.deepEqual([L.totals(L.recordRows(merged)).buyerRefund, L.totals(L.recordRows(merged)).profit], [60000, -3000]);
    assert.equal(L.validRecord(merged), true);
  }
});

test("reviewing duplicate installments cannot keep a full return with only a partial refund", () => {
  const today = "2026-12-03";
  let record = I.prepareRecord({ id: "partial-closure", name: "退款合并藏品", category: "其他", status: "已卖出",
    price: 500, paid: 500, date: "2026-02-01", soldPrice: 600, soldDate: "2026-03-01" }, null, today);
  record = L.syncSale(record, null);
  const id = L.salesOf(record)[0].id;
  record = L.setReceipt(record, id, { amount: 600, date: "2026-03-01" }, { today });
  const add = (order, idOfRefund, close = false) => L.recordBuyerRefund(order, id, { id: idOfRefund, amount: 300, date: "2026-03-03", returned: close }, today);
  const local = add(add(record, "local-a"), "local-b", true);
  const incoming = add(record, "incoming");
  const [group] = L.buyerRefundReview(local, incoming);
  assert.throws(() => L.mergeSales({ ...local }, local, incoming, { refundChoices: new Map([[group.key, "incoming"]]) }), /未覆盖实收/);
  const merged = L.mergeSales({ ...local }, local, incoming, { refundChoices: new Map([[group.key, "local"]]) });
  assert.equal(L.totals(L.recordRows(merged)).buyerRefund, 60000);
  assert.equal(merged.status, "已入库");
});

test("opposite cross-device duplicate decisions retain one payment and its historical link", () => {
  const today = "2026-12-03";
  const record = I.prepareRecord({ id: "opposite-payments", name: "两端核对付款", category: "其他", status: "预定中",
    price: 500, paid: 100, date: "2026-02-01", preorderChannel: "淘宝" }, null, today);
  const first = I.recordPayment(record, { id: "a", amount: 100, date: "2026-03-01" }, today);
  const second = I.recordPayment(record, { id: "b", amount: 100, date: "2026-03-01" }, today);
  second.payments[1] = { ...second.payments[1], legacyAliases: ["old-link"] };
  const left = { ...first, payments: L.rememberPaymentChoices(first.payments, first.payments, second.payments) };
  const right = { ...second, payments: L.rememberPaymentChoices(second.payments, second.payments, first.payments) };
  const manual = { id: "old-expense", category: "收藏", amount: 100, date: "2026-03-01", collectionPaymentRef: "collection:opposite-payments:payment:old-link" };
  for (const [local, incoming] of [[left, right], [right, left]]) {
    const result = globalThis.MiniProgramData.mergeRecords([local], [incoming]).records[0];
    assert.deepEqual(result.payments.map(payment => payment.id), [record.payments[0].id, "a"]);
    assert.equal(L.totals(L.project([result], [manual])).payment, 20000);
    assert.equal(L.validRecord(result), true);
  }
});

test("opposite cross-device duplicate decisions retain one buyer refund", () => {
  const today = "2026-12-03";
  let record = I.prepareRecord({ id: "opposite-refunds", name: "两端核对退款", category: "其他", status: "已卖出",
    price: 500, paid: 500, date: "2026-02-01", soldPrice: 600, soldDate: "2026-03-01" }, null, today);
  record = L.syncSale(record, null);
  const id = L.salesOf(record)[0].id;
  record = L.setReceipt(record, id, { amount: 600, date: "2026-03-01" }, { today });
  const refund = idOfRefund => L.recordBuyerRefund(record, id, { id: idOfRefund, amount: 50, date: "2026-03-03" }, today);
  const local = refund("a"), incoming = refund("b");
  const [group] = L.buyerRefundReview(local, incoming);
  const choose = side => L.mergeSales({ ...local }, local, incoming, { refundChoices: new Map([[group.key, side]]) });
  const first = choose("local"), second = choose("incoming");
  for (const [left, right] of [[first, second], [second, first]]) {
    const merged = L.mergeSales({ ...left }, left, right);
    assert.deepEqual(L.activeRefunds(L.salesOf(merged)[0]).map(refund => refund.id), ["a"]);
    assert.equal(L.totals(L.recordRows(merged)).buyerRefund, 5000);
  }
});

test("legacy sales remain unposted across migration years and yield to user corrections", () => {
  const raw = { id: "legacy-default", name: "旧藏品", status: "已卖出", price: 300, paid: 300, soldPrice: 400, date: "2025-01-01" };
  const saleId = "legacy-sold:legacy-default";
  const old = { ...raw, saleTransactions: [{ id: saleId, source: "legacy_deal", dealAmountCents: 40000, dealDate: "2025-12-01" }] };
  const first = L.migrateRecord(old, "2026-12-15");
  const later = L.migrateRecord(raw, "2027-01-02");
  const initialSale = L.salesOf(first)[0];
  assert.deepEqual([initialSale.actualAmountCents, initialSale.actualDate, initialSale.dateSource], [undefined, undefined, undefined]);
  assert.equal(L.totals(L.recordRows(first), "2026").profit, 0);
  const synthetic = L.migrateRecord({ ...first, saleTransactions: [{ ...initialSale, actualAmountCents: 40000, actualDate: "2026", dateSource: "legacy_default" }] });
  assert.equal(L.saleRows(synthetic)[0].type, "historical-sale");
  assert.equal(L.totals(L.recordRows(synthetic)).revenue, 0);
  assert.equal(L.totals(L.recordRows(first), "2026-12").profit, 0);
  assert.equal(L.migrateRecord(first, "2027-01-02"), first);

  const reviewed = L.setReceipt(first, saleId, { amount: 380, date: "2025-12-05" }, { today: "2026-12-15" });
  const cleared = L.setReceipt(first, saleId, {}, { clear: true, today: "2026-12-15" });
  for (const [record, amount, date] of [[reviewed, 38000, "2025-12-05"], [cleared, null, ""], [first, undefined, undefined]]) {
    for (const [local, incoming] of [[record, later], [later, record]]) {
      const merged = L.mergeSales({ ...record }, local, incoming);
      const sale = L.salesOf(L.migrateRecord(merged, "2027-01-02"))[0];
      assert.deepEqual([sale.actualAmountCents, sale.actualDate], [amount, date]);
    }
  }

  const newSale = L.syncSale(I.prepareRecord({ ...raw, soldDate: "2025-12-01" }, null, "2026-12-15"), null);
  assert.equal(L.salesOf(L.migrateRecord(newSale, "2026-12-15"))[0].actualAmountCents, undefined);
});

test("historical payment parts, partial-precision receipts, and buyer returns keep one cost", () => {
  let record = L.migrateRecord({ id: "historical", name: "历史件", status: "已卖出", price: 300, paid: 300, soldPrice: 400, date: "2025-12-20" });
  const saleId = L.salesOf(record)[0].id;
  assert.equal(L.totals(L.recordRows(record)).profit, 0);
  assert.equal(L.saleRows(record)[0].profitCents, 10000);
  record = L.setLegacyPayments(record, [{ type: "deposit", amount: 100, date: "2025-12" }, { type: "balance", amount: 200, date: "2026-01" }]);
  const originalRef = L.paymentRows(L.migrateRecord({ ...record, legacyPayment: null }))[0].id;
  const duplicate = { id: "manual", category: "收藏", amount: 300, date: "2025-12-20", collectionPaymentRef: originalRef };
  record = L.setReceipt(record, saleId, { amount: 400, date: "2026-04" });
  assert.equal(L.totals(L.project([record], [duplicate])).payment, 30000);
  assert.equal(L.totals(L.recordRows(record), "2026-04").profit, 10000);
  record = L.recordBuyerRefund(record, saleId, { id: "refund-1", amount: 25, date: "2026-05-01" });
  record = L.recordBuyerRefund(record, saleId, { id: "refund-2", amount: 375, date: "2026-06-01", returned: true });
  assert.equal(record.status, "已入库");
  assert.equal(L.totals(L.recordRows(record)).profit, 0);
  assert.equal(L.totals(L.recordRows(record)).cashOut, 30000);
  assert.equal(L.validRecord(record), true);
  assert.equal(L.migrateRecord(record), record);
});
const base = "2026-12-03";
const fixture = () => F.create(base).records.map(I.normalizeRecord);
const row = (code) => fixture().find((record) => record.testData.code === code);

test("complete fixture has stable ids, independently checked counts and current-month cash total", () => {
  const records = fixture();
  assert.equal(records.length, 43);
  assert.equal(new Set(records.map((record) => record.id)).size, 43);
  assert.equal(records.filter((record) => I.stage(record) === "payment").length, 17);
  assert.equal(records.filter((record) => I.stage(record) === "arrival").length, 6);
  assert.equal(I.activeSales(records).length, 6);
  assert.equal(I.monthSummary(records, "2026-12").paidCents, 37000);
});
test("three/four fixture packages cross both preview thresholds", () => {
  for (const [suite, count] of [["three", 3], ["four", 4]]) {
    const records = F.create(base, suite).records.map(I.normalizeRecord);
    assert.equal(I.activePreorders(records).length, count);
    assert.equal(I.activeSales(records).length, count);
  }
  assert.equal(F.create(base, "stress").records.length, 240);
  const overpayment = F.create(base, "overpayment").records;
  assert.equal(overpayment.length, 3);
  assert.ok(overpayment.every((record) => I.validImportedRecord(record, base)));
  assert.equal(I.excessCents(overpayment[1]), 40000);
  assert.deepEqual(F.create(base, "empty").records, []);
});
test("repeated fixture writes replace only tagged samples and preserve real collections", () => {
  const real = { id: "user-1", name: "User collection", paid: 300, price: 300, status: "已入库", date: base };
  const first = F.apply([real], F.create(base));
  const second = F.apply(first, F.create(base));
  assert.equal(second.length, 44);
  assert.deepEqual(second[0], real);
  assert.equal(F.apply(second, F.create(base, "four")).length, 9);
  assert.equal(F.apply(second, F.create(base, "empty"), true).length, 0);
  assert.deepEqual(second.filter((record) => !F.isFixture(record)), [real]);
});
test("fixture ids colliding with untagged real rows are rejected", () => {
  assert.throws(() => F.apply([{ id: "wanwu-fixture-p01" }], F.create(base)), /冲突/);
});
test("complete samples import successfully; invalid financial rows are rejected as a whole", () => {
  assert.ok(F.create(base).records.every((record) => I.validImportedRecord(record, base)));
  const record = row("P02");
  for (const invalid of [
    { ...record, price: -1 },
    { ...record, quantity: 0 },
    { ...record, date: "2026-02-30" },
    { ...record, payments: [...record.payments, record.payments[0]] },
    { ...record, payments: [{ id: "bad", amount: 1, type: "balance", date: "2027-01-01" }] },
    { ...record, sale: { status: "unknown" } },
    { ...record, sale: { status: "planned", url: "javascript:alert(1)" } },
  ]) assert.equal(I.validImportedRecord(invalid, base), false);
});
test("calendar dates validate leap days and never roll invalid dates into another month", () => {
  assert.equal(I.dateValue("2024-02-29"), "2024-02-29");
  assert.equal(I.dateValue("2026-02-29"), "");
  assert.equal(I.dateValue("2026-02-30"), "");
  assert.equal(I.dateValue("2026-13-01"), "");
  assert.equal(I.shiftDate("2026-12-31", 1), "2027-01-01");
  assert.equal(I.shiftMonth("2026-12", 1), "2027-01");
  const cells = I.calendarCells("2024-02");
  assert.equal(cells.length, 42);
  assert.equal(new Date(`${cells[0]}T12:00:00Z`).getUTCDay(), 1);
  assert.ok(cells.includes("2024-02-29"));
});

test("purchase date corrections move the original deposit and preserve later payment dates", () => {
  const order = I.prepareRecord({ id: "date-check", name: "原始预定", category: "其他", status: "预定中", price: 100, paid: 20, date: "2026-11-29" }, null, base);
  const withPayment = I.recordPayment(order, { id: "payment-check", amount: 10, date: "2026-12-02" }, base);
  const corrected = I.prepareRecord({ ...withPayment, date: "2026-12-01" }, withPayment, base);
  assert.deepEqual(corrected.payments.map(payment => payment.date), ["2026-12-01", "2026-12-02"]);
  assert.equal(I.validImportedRecord(corrected, base), true);
  assert.throws(() => I.prepareRecord({ ...withPayment, date: base }, withPayment, base), /不能晚于/);

  const invalidOldBackup = { ...withPayment, date: base, purchaseDate: base };
  const repaired = I.repairInitialPaymentDate(invalidOldBackup);
  assert.equal(repaired.purchaseDate, order.purchaseDate);
  assert.equal(I.validImportedRecord(repaired, base), true);
  assert.deepEqual(repaired.payments, withPayment.payments);
});

test("a backfilled payment settles on the day cumulative payments actually reach the total", () => {
  const order = I.prepareRecord({ id: "backfill", status: "预定中", price: 100, paid: 20, date: "2026-11-30" }, null, base);
  const partial = I.recordPayment(order, { id: "later-payment", date: base, amount: 30 }, base);
  const paid = I.recordPayment(partial, { id: "backfilled-payment", date: "2026-12-01", amount: 50 }, base);
  assert.equal(paid.paymentCompletedDate, base);
  assert.equal(I.repairPaymentCompletionDate({ ...paid, paymentCompletedDate: "2026-12-01" }).paymentCompletedDate, base);
  assert.equal(paid.payments.at(-1).date, "2026-12-01");
});

test("a stock purchase correction keeps the original payment identity and date", () => {
  const bought = I.prepareRecord({ id: "correction", status: "已入库", price: 100, paid: 100, date: base }, null, base);
  assert.throws(() => I.prepareRecord({ ...bought, price: 110 }, bought, base), /核对已有付款/);
  const corrected = I.prepareRecord({ ...bought, price: 110 }, bought, base, { correctPurchasePrice: true });
  assert.equal(corrected.paid, 110);
  assert.deepEqual(corrected.payments, [{ ...bought.payments[0], amount: 110 }]);
  assert.equal(bought.payments[0].amount, 100);
});

test("normalizing a preorder cannot copy a date for the other stage into the active plan", () => {
  const source = {
    id: "other-stage-plan", date: base, status: "预定中", price: 30, paid: 30,
    preorderStage: "payment", expectedMode: "date", expectedDate: "2026-12-18",
  };
  const normalized = I.normalizeRecord(source);
  assert.equal(I.schedule(normalized, "arrival").date, "");
  assert.equal(I.schedule(I.normalizeRecord(normalized), "arrival").date, "");
  assert.equal(I.schedule(normalized, "payment").date, "2026-12-18");
});
test("quarters and unknown dates stay outside fabricated daily events", () => {
  const records = [row("P06"), row("P07")];
  assert.ok(I.schedule(records[0]).quarter);
  assert.equal(I.schedule(records[1]).year, null);
  assert.equal(I.calendarEvents(records).filter((event) => event.eventType === "due").length, 0);
  assert.equal(I.scheduleSummary(records, "payment", 2026).count, 1);
  assert.equal(I.scheduleSummary(records, "payment", 2026).unknown.length, 1);
});
test("selected-year schedule counts and amounts exclude other years and undated rows", () => {
  const records = [row("B02"), row("B03"), row("P07")];
  assert.equal(I.scheduleSummary(records, "payment", 2026).count, 0);
  const year2027 = I.scheduleSummary(records, "payment", 2027);
  assert.equal(year2027.count, 1);
  assert.equal(year2027.amountCents, 8000);
  assert.equal(year2027.unknown.length, 1);
});
test("one-cent balance settles precisely without float remainder", () => {
  const previous = row("P10");
  assert.equal(I.dueCents(previous), 1);
  const next = I.recordPayment(previous, { id: "cent-payment", amount: "0.01", date: base }, base);
  assert.equal(I.paidCents(next), 1000);
  assert.equal(I.dueCents(next), 0);
  assert.equal(I.stage(next), "arrival");
  assert.equal(previous.payments.length, 1);
});
test("partial payments retain balance and completed payments remove the planned due event", () => {
  const previous = row("P02");
  const partial = I.recordPayment(previous, { id: "partial", amount: "330", date: base }, base);
  assert.equal(I.dueCents(partial), 100000);
  assert.equal(I.stage(partial), "payment");
  const complete = I.recordPayment(partial, { id: "rest", amount: "1000", date: base }, base);
  assert.equal(I.stage(complete), "arrival");
  assert.equal(I.calendarEvents([complete]).filter((event) => event.eventType === "due").length, 0);
  assert.equal(I.calendarEvents([complete]).filter((event) => event.eventType === "balance").length, 2);
  assert.equal(I.monthSummary([complete], "2026-12").paidCents, 133000);
});
test("same operation id never records a second payment", () => {
  const first = I.recordPayment(row("P02"), { id: "same-operation", amount: "330", date: base }, base);
  const second = I.recordPayment(first, { id: "same-operation", amount: "330", date: base }, base);
  assert.equal(I.paidCents(first), I.paidCents(second));
  assert.equal(second.payments.length, first.payments.length);
});

test("settling a preorder after arrival retires the full balance and preserves actual cost", () => {
  const order = I.prepareRecord({
    id: "discount-after-arrival", name: "到货后结清", category: "其他", status: "预定中",
    price: 1000, preorderChannel: "淘宝", date: "2026-11-26",
  }, null, base, { initialPayment: { method: "deposit", amount: 100, date: "2026-11-30" } });
  const arrived = I.completeArrival(order, base, base);
  assert.equal(I.stage(arrived), "payment");
  assert.equal(I.dueCents(arrived), 90000);
  assert.deepEqual(I.activePreorders([arrived]).map(record => record.id), [order.id]);

  const payment = { id: "discount-settlement", amount: 880, date: base, explanation: "省钱卡" };
  const settled = I.recordPayment(arrived, payment, base, { settle: true });
  assert.equal(settled.status, "已入库");
  assert.equal(I.stage(settled), "");
  assert.equal(I.dueCents(settled), 0);
  assert.equal(I.costCents(settled), 98000);
  assert.equal(I.settlementDifferenceCents(I.settlementEntry(settled)), -2000);
  assert.equal(I.paidInPeriodCents([settled], "2026-11"), 10000);
  assert.equal(I.paidInPeriodCents([settled], "2026-12"), 88000);
  assert.ok(I.validImportedRecord(settled, base));
  assert.equal(I.recordPayment(settled, payment, base, { settle: true }).payments.length, 2);

  const other = I.recordPayment(arrived, { ...payment, id: "another-settlement" }, base, { settle: true });
  assert.throws(() => I.mergeRecordDetails(settled, other), /两笔结清记录/);
});
test("two devices merge distinct refund installments and hold duplicate or excessive amounts", () => {
  const base = I.prepareRecord({
    id: "split-refund", name: "分次退款", category: "其他", status: "预定中", date: "2026-11-25", price: 1000, paid: 100,
  }, null, "2026-12-03");
  const cancelled = I.cancelPreorder(base, { date: "2026-11-28", refundStatus: "pending" }, "2026-12-03");
  const refund = (id, amount, date) => I.recordPreorderRefund(cancelled, { id, amount, date }, "2026-12-03");
  const first = refund("first", 30, "2026-11-30");
  const second = refund("second", 40, "2026-12-03");
  const merged = I.mergeRecordDetails(first, second);
  assert.equal(I.refundCents(merged), 7000);
  assert.equal(I.validImportedRecord(merged, "2026-12-03"), true);
  assert.equal(I.refundCents(I.mergeRecordDetails(merged, first)), 7000);
  assert.throws(() => I.mergeRecordDetails(first, refund("copy", 30, "2026-11-30")), /同日同金额/);
  assert.throws(() => I.mergeRecordDetails(first, refund("too-much", 71, "2026-12-03")), /累计退款超过累计实付/);
  assert.throws(() => I.recordPreorderRefund(first, { id: "too-much", amount: 71, date: "2026-12-03" }, "2026-12-03"), /累计退款金额不能超过/);
});

test("invalid amounts and dates reject without mutating the record", () => {
  const record = row("P02");
  const snapshot = structuredClone(record);
  for (const amount of ["0", "-1", "1.001", "NaN", "Infinity", "1e3", "999999999999999999"]) {
    assert.throws(() => I.recordPayment(record, { id: amount, amount, date: base }, base));
  }
  for (const date of ["2026-12-04", "2020-01-01", "2026-02-30", ""]) assert.throws(() => I.recordPayment(record, { id: date, amount: "1", date }, base));
  assert.deepEqual(record, snapshot);
  assert.throws(() => I.recordPayment(row("P08"), { id: "unknown", amount: "1", date: base }, base), /总价/);
});
test("overpayment requires an explanation and saves the full payment and future operation-log data", () => {
  const previous = row("P01");
  const snapshot = structuredClone(previous);
  for (const explanation of [undefined, "", "   ", "\n\t"]) assert.throws(() => I.recordPayment(previous, { id: "overpay", amount: "480", date: base, explanation }, base), /说明/);
  assert.throws(() => I.recordPayment(previous, { id: "overpay", amount: "480", date: base, explanation: "长".repeat(801) }, base), /800/);
  assert.deepEqual(previous, snapshot);
  const next = I.recordPayment(previous, { id: "overpay", amount: "480", date: base, explanation: "  补付运费和商品差价  ", operator: "测试用户" }, base);
  assert.equal(next.price, 100);
  assert.equal(I.paidCents(next), 50000);
  assert.equal(I.dueCents(next), 0);
  assert.equal(I.excessCents(next), 40000);
  assert.equal(I.stage(next), "arrival");
  assert.equal(I.monthSummary([next], "2026-12").paidCents, 48000);
  assert.deepEqual({ expected: next.payments.at(-1).expectedDueAmount, excess: next.payments.at(-1).excessAmount, explanation: next.payments.at(-1).explanation }, { expected: 80, excess: 400, explanation: "补付运费和商品差价" });
  const log = next.operationLogs[0];
  assert.equal(log.recordId, next.id);
  assert.equal(log.paymentId, "overpay");
  assert.equal(log.amount, 480);
  assert.equal(log.excessAmount, 400);
  assert.equal(log.explanation, "补付运费和商品差价");
  assert.equal(log.operator, "测试用户");
  assert.equal(log.businessDate, base);
  assert.ok(Number.isFinite(Date.parse(log.occurredAt)));
  assert.deepEqual(log.before, { paid: 20, due: 80, stage: "payment" });
  assert.deepEqual(log.after, { paid: 500, due: 0, stage: "arrival" });
  const repeated = I.recordPayment(next, { id: "overpay", amount: "480", date: base, explanation: "重复提交" }, base);
  assert.equal(repeated.payments.length, 2);
  assert.equal(repeated.operationLogs.length, 1);
});
test("explained overpayments survive editing, arrival, JSON imports and actual-cost profit calculation", () => {
  const original = row("P01");
  const paid = I.recordPayment(original, { id: "approved-overpay", amount: "480", date: base, explanation: "运费及差价" }, base);
  assert.equal(I.validImportedRecord(paid, base), true);
  const imported = JSON.parse(JSON.stringify(paid));
  const merged = I.mergeRecordDetails(imported, original);
  const duplicate = I.mergeRecordDetails(merged, imported);
  assert.equal(duplicate.payments.length, 2);
  assert.equal(duplicate.operationLogs.length, 1);
  const edited = I.prepareRecord({ ...duplicate, note: "修改备注" }, duplicate, base);
  assert.equal(I.paidCents(edited), 50000);
  const arrived = I.completeArrival(edited, base, base);
  assert.equal(arrived.purchaseDate, original.purchaseDate);
  assert.equal(arrived.operationLogs.length, 1);
  const sold = L.syncSale(I.updateSale(arrived, { status: "sold", soldPrice: "650", soldDate: base }, base), arrived);
  assert.equal(I.costCents(sold), 50000);
  const summarize = globalThis.MiniProgramData.summarizeCollectionRecords;
  assert.equal(summarize([sold]).realizedProfit, 0);
  const received = L.setReceipt(sold, L.salesOf(sold)[0].id, { amount: 650, date: base }, { today: base });
  const summary = summarize([received]);
  assert.equal(summary.soldCost, 500);
  assert.equal(summary.realizedProfit, 150);
  const unexplained = structuredClone(imported);
  unexplained.payments.at(-1).explanation = "";
  assert.equal(I.validImportedRecord(unexplained, base), false);
  const inconsistent = structuredClone(imported);
  inconsistent.payments.at(-1).excessAmount = 399;
  assert.equal(I.validImportedRecord(inconsistent, base), false);
});
test("one-cent overpayment and ordinary payments both have exact amounts and unique log entries", () => {
  const penny = I.recordPayment(row("P10"), { id: "two-cents", amount: "0.02", date: base, explanation: "实际尾款多付一分" }, base);
  assert.equal(I.paidCents(penny), 1001);
  assert.equal(I.excessCents(penny), 1);
  assert.equal(penny.payments.at(-1).excessAmount, 0.01);
  const normal = I.recordPayment(row("P02"), { id: "normal", amount: "1", date: base }, base);
  assert.equal(normal.operationLogs.length, 1);
  assert.equal(normal.operationLogs[0].excessAmount, 0);
  assert.equal(normal.operationLogs[0].explanation, "");
  assert.equal(I.stage(normal), "payment");
});
test("same-day separate payments remain separate events with a correct monthly sum", () => {
  const record = row("P12");
  const events = I.calendarEvents([record]).filter((event) => event.date === base);
  assert.equal(events.filter((event) => event.eventType === "balance").length, 2);
  assert.equal(I.monthSummary([record], "2026-12").paidCents, 5000);
  assert.equal(I.dueCents(record), 4000);
});
test("zero deposit is a zero purchase event; free fully paid preorder can arrive", () => {
  const event = I.calendarEvents([row("P09")]).find((item) => item.eventType === "purchase");
  assert.equal(event.cents, 0);
  const free = row("A02");
  assert.equal(I.stage(free), "arrival");
  assert.equal(I.completeArrival(free, base, base).status, "已入库");
});
test("arrival preserves original purchase and payment dates", () => {
  const record = row("A01");
  const next = I.completeArrival(record, base, base);
  assert.equal(next.purchaseDate, record.purchaseDate);
  assert.equal(next.date, record.date);
  assert.deepEqual(next.payments, record.payments);
  assert.equal(next.arrivalCompletedDate, base);
  assert.equal(next.wasPreorder, true);
  assert.equal(I.stage(next), "");
  const partial = row("P02");
  const arrivedBeforePayment = I.completeArrival(partial, base, base);
  assert.equal(arrivedBeforePayment.status, "已入库");
  assert.equal(I.dueCents(arrivedBeforePayment), I.dueCents(partial));
  assert.equal(I.recordPayment(arrivedBeforePayment, { id: "after-arrival", amount: 10, date: base }, base).status, "已入库");
  assert.throws(() => I.completeArrival(record, "2026-12-04", base));
});
test("historical missing dates and unknown payment amounts are explicitly retained", () => {
  assert.equal(row("L02").purchaseDate, "");
  assert.equal(I.calendarEvents([row("L02")]).length, 0);
  const legacy = row("L01");
  assert.equal(I.calendarEvents([legacy])[0].cents, null);
  assert.equal(I.paidCents(legacy), 10000);
  assert.equal(I.monthSummary([legacy], legacy.date.slice(0, 7)).paidCents, 0);
  assert.ok(I.calendarEvents([row("L03")]).some((event) => event.eventType === "balance" && event.cents == null));
  assert.equal(I.schedule(row("L04")).date, "");
});
test("remark-only edit never invents a lost original purchase date", () => {
  const previous = row("L02");
  const next = I.prepareRecord({ ...previous, note: "updated note" }, previous, base);
  assert.equal(next.purchaseDate, "");
});
test("legacy baseline plus new payment is counted once", () => {
  const legacy = { ...row("P02"), paymentLedgerVersion: undefined, payments: undefined, paid: 50 };
  const next = I.recordPayment(legacy, { id: "new", amount: "1330", date: base }, base);
  assert.equal(I.paidCents(next), 138000);
  assert.equal(next.legacyPaid, 50);
  assert.equal(I.monthSummary([next], "2026-12").paidCents, 133000);
});
test("sale stages do not modify original costs or paid cash flows", () => {
  const record = row("C01");
  const next = I.updateSale(record, { status: "planned", targetPrice: "650", plannedDate: base }, base);
  assert.equal(next.status, "已入库");
  assert.equal(I.paidCents(next), 32000);
  assert.equal(I.monthSummary([next], "2026-12").paidCents, 32000);
  const listed = I.updateSale(next, { ...next.sale, status: "listed", listedDate: base }, base);
  assert.equal(I.activeSales([listed]).length, 1);
  const olderListing = I.updateSale(row("S01"), { status: "listed", listedDate: base }, base);
  assert.throws(() => I.updateSale(olderListing, { status: "sold", soldDate: "2026-12-02", soldPrice: 300 }, base), /上架日期/);
  assert.equal(I.activeSales([I.updateSale(listed, { ...listed.sale, status: "paused" }, base)]).length, 0);
  const cancelled = I.updateSale(listed, { status: "cancelled" }, base);
  cancelled.updatedAt = "2026-12-03T23:59:59Z";
  listed.updatedAt = "2026-12-03T10:00:00Z";
  const imported = globalThis.MiniProgramData.mergeRecords([cancelled], [listed]);
  assert.equal(imported.records[0].sale, null);
});
test("sale completion supports loss and zero proceeds but rejects invalid data", () => {
  const record = row("S01");
  const sold = I.updateSale(record, { status: "sold", soldPrice: "0", soldDate: base }, base);
  assert.equal(sold.status, "已卖出");
  assert.equal(sold.soldPrice, 0);
  assert.equal(I.activeSales([sold]).length, 0);
  for (const data of [{ status: "sold", soldPrice: "", soldDate: base }, { status: "sold", soldPrice: "1", soldDate: "2026-12-04" }, { status: "listed", listedDate: "2026-12-04" }, { status: "planned", url: "javascript:alert(1)" }]) assert.throws(() => I.updateSale(record, data, base));
  const preorder = row("P02");
  const soldPreorder = I.updateSale(preorder, { status: "sold", soldPrice: 1, soldDate: base }, base);
  assert.equal(soldPreorder.status, "已卖出");
  assert.equal(soldPreorder.arrivalCompletedDate, undefined);
  assert.equal(I.dueCents(soldPreorder), I.dueCents(preorder));
});
test("imports preserve all payment ids and repeated imports do not double count", () => {
  const old = row("P02");
  const newer = I.recordPayment(old, { id: "import-payment", amount: "330", date: base }, base);
  newer.updatedAt = "2026-12-03T23:00:00Z";
  const first = globalThis.MiniProgramData.mergeRecords([old], [newer]);
  const second = globalThis.MiniProgramData.mergeRecords(first.records, [old, newer]);
  assert.equal(second.records.length, 1);
  assert.equal(I.paidCents(second.records[0]), 38000);
  assert.equal(second.records[0].payments.length, 2);
  assert.equal(second.records[0].testData.code, "P02");
  const original = row("P02");
  const deviceA = I.recordPayment(original, { id: "device-a", amount: "1000", date: base }, base);
  const deviceB = I.recordPayment(original, { id: "device-b", amount: "1000", date: base }, base);
  assert.throws(() => I.mergeRecordDetails(deviceA, deviceB), /超过/);
});
test("changing collection status does not silently settle a preorder or record arrival", () => {
  const previous = row("P02");
  const stored = I.prepareRecord({ ...previous, status: "已入库", paid: 1380 }, previous, base);
  assert.equal(stored.status, "已入库");
  assert.equal(stored.arrivalCompletedDate, undefined);
  assert.equal(I.paidCents(stored), I.paidCents(previous));
  assert.throws(() => I.prepareRecord({ ...previous, price: 10 }, previous, base), /低于/);
});
test("equal-date ordering is deterministic and quantity never multiplies a whole-record total", () => {
  const records = [row("P02"), { ...row("P02"), id: "another" }];
  assert.deepEqual(I.activePreorders(records).map((record) => record.id), I.activePreorders([...records].reverse()).map((record) => record.id));
  assert.equal(I.paidCents(row("C02")), 50000);
  const priorities = I.activePreorders([row("P06"), row("P07"), row("P02"), row("P01")]);
  assert.deepEqual(priorities.map((record) => record.testData.code), ["P01", "P02", "P06", "P07"]);
});
test("a paid preorder keeps its preview position while its actual arrival date stays unknown", () => {
  const records = [row("A01"), row("A03"), row("P10"), row("P11"), row("P07")];
  const before = I.previewPreorders(records).map((record) => record.id);
  const target = row("P10");
  const paid = I.recordPayment(target, { id: "preview-penny", amount: "0.01", date: base }, base);
  const after = records.map((record) => record.id === target.id ? paid : record);
  assert.deepEqual(I.previewPreorders(after).map((record) => record.id), before);
  assert.equal(I.stage(paid), "arrival");
  assert.equal(I.schedule(paid, "arrival").date, "");
  assert.equal(I.schedule(paid, "arrival").year, null);
  assert.equal(I.activePreorders(after).findIndex((record) => record.id === target.id) > 2, true);
  assert.deepEqual(I.previewPreorders(JSON.parse(JSON.stringify(after))).slice(0, 3).map((record) => record.id), before.slice(0, 3));
  const historical = { ...paid };
  delete historical.preorderPreviewPriority;
  assert.deepEqual(I.previewPreorders(records.map((record) => record.id === target.id ? historical : record)).slice(0, 3).map((record) => record.id), before.slice(0, 3));
  const arrived = I.completeArrival(paid, base, base);
  const remaining = I.previewPreorders(after.map((record) => record.id === target.id ? arrived : record));
  assert.equal(remaining.some((record) => record.id === target.id), false);
  assert.equal(remaining[2].id, row("P11").id);
});
test("quarter, undated and overpaid records retain their payment-stage preview priority", () => {
  for (const code of ["P06", "P07", "P01"]) {
    const target = row(code);
    const records = [target, row("A05"), row("L03"), row("P11")];
    const before = I.previewPreorders(records).map((record) => record.id);
    const paid = I.recordPayment(target, { id: `preview-${code}`, amount: "480", date: base, explanation: "实际差价" }, base);
    assert.deepEqual(I.previewPreorders(records.map((record) => record.id === target.id ? paid : record)).map((record) => record.id), before);
  }
});
test("investment search folds width and whitespace, requires every word and preserves model separators", () => {
  const item = { id: "a", name: "ＲＸ－７８ 初版", series: "星际系列", category: "ＧＫ  模型",
    status: "已入库", date: "2026-12-01", price: 10, paid: 10 };
  const items = [item, { ...item, id: "b", name: "RX-79 初版" }, { ...item, id: "c", series: "其他" }];
  const original = structuredClone(items);
  const search = (query, category) => I.monthEvents(items, "2026-12", { search: query, category })
    .map(event => event.recordId);
  for (const query of ["rx-78 星际", "  星际　初版  rX-78  ", "Ｒｘ-７８\t星际"]) {
    assert.deepEqual(search(query, "gk 模型"), ["a"]);
    assert.deepEqual(globalThis.MiniProgramData.filterCollectionRecords(items, { search: query })
      .map(row => row.id), ["a"]);
  }
  assert.deepEqual(search("rx78"), []);
  assert.deepEqual(search("初版 不存在"), []);
  assert.deepEqual(search("rx-78 星际", "其他"), []);
  assert.deepEqual(search("　 ", "全部分类"), ["a", "b", "c"]);
  assert.deepEqual(items, original);
});

test("investment payment terms stay scoped to the matching dated event, including the first deposit", () => {
  const item = { id: "split", name: "ＲＸ－７８", series: "星际", price: 90, status: "已入库",
    purchaseDate: "2026-12-01", paymentLedgerVersion: 1, payments: [
      { id: "a", type: "deposit", date: "2026-12-01", amount: 10, explanation: "首笔Ａ" },
      { id: "b", type: "balance", date: "2026-12-03", amount: 20, explanation: "补邮Ｂ" },
      { id: "c", type: "balance", date: "2026-12-03", amount: 30, explanation: "包装Ｃ" },
      { id: "d", type: "balance", date: "2027-01-01", amount: 30, explanation: "跨月Ｄ" }
    ] };
  const search = (search, eventType) => I.monthEvents([item], "2026-12", { search, eventType }).map(e => e.cents);
  assert.deepEqual(search("首笔a RX-78", "purchase"), [1000]);
  assert.deepEqual(search("补邮b 星际", "balance"), [2000]);
  assert.deepEqual(search("包装C rx-78", "balance"), [3000]);
  assert.deepEqual(search("首笔a", "balance"), []);
  assert.deepEqual(search("包装 补邮"), []);
  assert.deepEqual(search("跨月D"), []);
  assert.deepEqual(search("星际"), [1000, 2000, 3000]);
  assert.equal(I.monthSummary([item], "2026-12").paidCents, 6000);
});

test("monthly event query retains separate payments, searches explanations and rejects invalid month keys", () => {
  const records = fixture();
  assert.equal(I.monthEvents(records, "2026-12").length, 12);
  const twoPayments = I.monthEvents(records, "2026-12", { eventType: "balance", search: "p12" });
  assert.equal(twoPayments.length, 2);
  assert.equal(twoPayments.reduce((sum, event) => sum + event.cents, 0), 5000);
  assert.equal(new Set(twoPayments.map((event) => event.id)).size, 2);
  assert.equal(I.monthEvents(records, "2026-13").length, 0);
  const paid = I.recordPayment(row("P01"), { id: "search-shipping", amount: "480", date: base, explanation: "补付特殊运费" }, base);
  const matched = I.monthEvents([paid], "2026-12", { search: "特殊运费" });
  assert.equal(matched.length, 1);
  assert.equal(matched[0].cents, 48000);
});
