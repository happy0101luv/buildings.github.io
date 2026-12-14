import assert from "node:assert/strict";
import test from "node:test";
await import("../mini program/investment-data.js");
await import("../mini program/investment-fixtures.js");
await import("../mini program/data-utils.js");
const I = globalThis.MiniInvestment;
const F = globalThis.MiniInvestmentFixtures;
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
  const sold = I.updateSale(arrived, { status: "sold", soldPrice: "650", soldDate: base }, base);
  assert.equal(I.costCents(sold), 50000);
  const summary = globalThis.MiniProgramData.summarizeCollectionRecords([sold]);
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
