import assert from "node:assert/strict";
import { test } from "node:test";
await import("../mini program/investment-data.js");
await import("../mini program/collection-ledger.js");
await import("../mini program/operation-store.js");
await import("../mini program/buyer-backup.js");

const { MiniInvestment: I, MiniCollectionLedger: L, MiniBuyerBackup: B } = globalThis;
const manual = { id: "manual", name: "模型", amount: 320, date: "2026-02-10", category: "收藏" };
const purchase = { name: manual.name, cost: 32000, purchaseDate: manual.date };
const sale = { sold: true, channel: "xianyu", buyer: "买家", dealDate: "2026-03-01", price: 42000,
  shippedDate: "2026-03-02", confirmedDate: "2026-03-06", sellerPostage: 800, sellerPostageDate: "2026-03-04",
  payoutDate: "2026-03-08", payoutAmount: 41500, mailMode: "included" };
const item = L.migrateRecord(I.prepareRecord({ id: "item", name: manual.name, category: "高达模型", quantity: 1, status: "已入库",
  price: 320, paid: 320, date: manual.date }, null, "2026-03-10"));
const snapshot = (lifeRecords = [], records = [], buyerOrders = []) => ({ lifeRecords, records, buyerOrders });
const create = (state, extra = {}) => B.liveOrder({ id: crypto.randomUUID(), ...purchase, ...extra }, [], null, state);
const totals = (state, period) => L.totals(B.ledgerRows(state.buyerOrders,
  L.project(state.records, state.lifeRecords, true, B.paymentRows(state.buyerOrders))), period);
const review = (state, choice) => B.reviewOrder(state.buyerOrders[0], state, {
  choice, links: B.reviewOptions(state.buyerOrders[0], state).map(row => row.id),
});

for (const first of ["buyer", "collection"]) test("a categorized collection payment matches when entered first by " + first, () => {
  const state = snapshot([], [item]);
  const order = create(first === "buyer" ? snapshot() : state);
  const pending = B.reconcile(B.withOrder(state, order));
  assert.equal(B.summary(pending.buyerOrders[0]).needsOverlap, true);
  assert.equal(totals(pending).payment, 32000);
  const linked = review(pending, "link");
  assert.equal(totals(linked).payment, 32000);
  assert.deepEqual(B.reconcile(linked), linked);
  assert.throws(() => B.withOrder(linked, create(linked, { collectionId: item.id })), /已关联/);
});

test("a disputed purchase does not delay freight or cash, and matching does not move either date", () => {
  const state = snapshot([manual]);
  const pending = B.withOrder(state, create(state, sale));
  assert.equal(totals(pending).payment, 32800);
  assert.equal(totals(pending).revenue, 41500);
  assert.equal(totals(pending).profit, 0);
  const linked = review(pending, "link");
  assert.equal(totals(linked, "2026-02").lifeExpense, 32000);
  assert.equal(totals(linked, "2026-03-04").payment, 800);
  assert.equal(totals(linked, "2026-03").profit, 8700);
  const corrected = B.reconcile({ ...linked, lifeRecords: [{ ...manual, category: "衣", name: "外套", amount: 250 }] });
  assert.equal(totals(corrected).manual, 25000);
  assert.equal(B.summary(corrected.buyerOrders[0]).needsOverlap, true);
  assert.equal(totals(review(corrected, "separate")).lifeExpense, 57800);
});

test("an explicitly independent payment remains independent across edits, export and import", async () => {
  const order = create(snapshot());
  const saved = B.reconcile(snapshot([manual], [], [order]), { id: manual.id, orders: [order.id] });
  const before = saved.buyerOrders[0];
  const edited = B.liveOrder({ ...before, ...sale }, [], before, saved);
  assert.equal(B.summary(edited).posted, true);
  const incoming = await B.read(JSON.parse(JSON.stringify({ buyerOrders: [edited] })), []);
  const result = B.reconcile(snapshot([manual], [], incoming.orders));
  assert.equal(totals(result, "2026-02").payment, 64000);
  assert.equal(totals(result).profit, 8700);
  assert.equal(B.preview(incoming, result)[0].same, true);
});

test("an undated purchase remains outside annual totals until a date is supplied", () => {
  const order = create(snapshot(), { ...sale, purchaseDate: "" });
  const state = snapshot([], [], [order]);
  assert.equal(totals(state).payment, 32800);
  assert.equal(totals(state, "2026").payment, 800);
  const next = B.liveOrder({ ...order, purchaseDate: "2025-11-01" }, [], order, state);
  assert.equal(totals(B.withOrder(state, next), "2025").payment, 32000);
});

test("an explicitly chosen inventory source keeps the original cost and opens a review after a cost edit", () => {
  const state = snapshot([], [item]);
  const saved = B.withOrder(state, create(state, { ...sale, collectionId: item.id }));
  assert.equal(totals(saved).payment, 32800);
  const missing = B.reconcile({ ...saved, records: [] });
  assert.equal(B.summary(missing.buyerOrders[0]).needsOverlap, true);
  const separate = review(missing, "separate");
  assert.equal(separate.buyerOrders[0].collectionId, undefined);
  assert.equal(totals(separate).payment, 32800);
});

test("a legacy default receipt is retracted once while a verified receipt remains booked", () => {
  const sold = L.migrateRecord({ ...item, status: "已卖出", soldPrice: 314 }, "2026-03-10");
  const transaction = { ...sold.saleTransactions[0], actualDate: "2026", dateSource: "legacy_default", actualAmountCents: 31400 };
  const migrated = L.migrateRecord({ ...sold, saleTransactions: [transaction] }, "2027-03-10");
  assert.equal(L.totals(L.recordRows(migrated)).profit, 0);
  assert.equal(L.migrateRecord(migrated), migrated);
  assert.equal(L.isHistorical(migrated.saleTransactions[0]), true);
  const verified = L.setReceipt(migrated, transaction.id, { date: "2026-04-05", amount: 314 });
  assert.equal(L.totals(L.recordRows(L.migrateRecord(verified)), "2026").profit, -600);
});

test("business dates for shipping, freight, verification and refunds remain separate from log time", () => {
  const first = create(snapshot(), sale);
  const changes = [
    [{ shippedDate: "2026-03-03" }, "登记买手发货", "2026-03-03"],
    [{ sellerPostageDate: "2026-03-05" }, "修改买手实付运费", "2026-03-05"],
    [{ payoutAmount: 41400, receiptReviewed: true }, "核实买手到账", "2026-03-08"],
    [{ adjustments: [{ id: crypto.randomUUID(), date: "2026-04-08", cents: -500 }] }, "买手售后退款", "2026-04-08"],
  ];
  const occurredAt = "2026-08-01T05:00:00.000Z";
  for (const [change, title, date] of changes) {
    const next = { ...first, ...change };
    const state = order => ({ ...snapshot([], [], [order]), savings: {}, collectionCategories: [] });
    const events = MiniOperation.derive(state(first), state(next), { occurredAt });
    assert.deepEqual(events.map(event => [event.title, event.businessDate, event.occurredAt]), [[title, date, occurredAt]]);
  }
});

test("independent manual payments are tied to a specific dated cash event, not the product name", () => {
  const entries = L.project([item], [manual]);
  const [{ payment }] = B.paymentConflicts(entries);
  assert.equal(B.paymentConflicts(L.project([item], [{ ...manual, name: "另一个模型" }])).length, 0);
  const independent = { ...manual, separatePayments: [B.separateKey(payment)] };
  assert.equal(B.paymentConflicts(L.project([item], JSON.parse(JSON.stringify([independent])))).length, 0);
  assert.equal(totals(snapshot([independent], [item])).payment, 64000);
  assert.equal(totals(snapshot([{ ...manual, collectionPaymentRef: payment.id }], [item])).payment, 32000);
  assert.equal(B.paymentConflicts(L.project([{ ...item, id: "different" }], [independent])).length, 1);
});

test("linked sales retain one purchase and flag legacy receipts on a different date without rewriting them", () => {
  const state = snapshot([], [item]);
  const order = create(state, { ...sale, sellerPostage: 0, collectionId: item.id });
  const single = B.withOrder(state, order);
  assert.equal(totals(single).net, 22500);
  assert.equal(totals(B.withOrder(single, structuredClone(order))).revenue, 41500);
  const sold = L.syncSale(I.updateSale(item, { status: "sold", soldDate: sale.dealDate, soldPrice: 420 }), item);
  for (const amount of [415, 420]) {
    const record = L.setReceipt(sold, L.salePaymentState(sold).sale.id, { amount, date: "2026-03-09" });
    const rows = B.ledgerRows([order], L.project([record], []));
    const before = structuredClone(rows);
    const review = B.duplicateReview([order], rows);
    assert.equal(review.receipts.length, 1);
    assert.equal(review.receipts[0].row.cents, amount * 100);
    assert.deepEqual(rows, before);
  }
});

test("partial batch sales require allocated cost and physical returns require a refund", () => {
  const state = snapshot([], [{ ...item, quantity: 3 }]);
  const partial = { ...sale, collectionId: item.id, collectionUnits: 2 };
  assert.throws(() => create(state, partial), /成本/);
  const order = create(state, { ...partial, cost: 20000 });
  assert.equal(totals(B.withOrder(state, order)).payment, 32800);
  assert.throws(() => create(state, { ...partial, cost: 20000, returnedUnits: 1 }), /退款/);
  const returned = create(state, { ...partial, cost: 20000, returnedUnits: 1,
    adjustments: [{ id: crypto.randomUUID(), date: "2026-03-10", cents: -12000 }] });
  assert.equal(returned.returnedUnits, 1);
  assert.equal(returned.collectionUnits, 2);
});

test("two sales share one original payment, validate the final cost, and reject a concurrent oversell", () => {
  const batch = L.migrateRecord(I.prepareRecord({ id: "batch", name: "分批", category: "其他", quantity: 3, status: "已入库",
    price: 600, paid: 600, date: manual.date }, null, manual.date));
  const state = snapshot([], [batch]);
  const first = create(state, { ...sale, sellerPostage: 0, collectionId: batch.id, collectionUnits: 2, cost: 40000 });
  const part = B.withOrder(state, first);
  const stock = value => B.batchStock(batch, B.collectionOwners(value.buyerOrders).get(batch.id));
  assert.deepEqual([stock(part).available, stock(part).availableCost], [1, 20000]);
  const next = { ...sale, sellerPostage: 0, collectionId: batch.id, collectionUnits: 1, cost: 20000, payoutAmount: 23000 };
  assert.throws(() => create(part, { ...next, cost: 15000 }), /成本/);
  assert.throws(() => create(part, { ...next, collectionUnits: 2 }), /件数/);
  const second = create(part, next);
  const stale = create(part, next);
  const both = B.reconcile(B.withOrder(part, second));
  assert.deepEqual([stock(both).available, stock(both).availableCost], [0, 0]);
  assert.equal(totals(both).payment, 60000);
  assert.equal(totals(both).revenue, 64500);
  assert.equal(totals(both).profit, 4500);
  assert.throws(() => B.withOrder(both, stale), /已关联/);
  assert.throws(() => B.reconcile({ ...both, buyerOrders: [...both.buyerOrders, stale] }), /已关联/);
  assert.throws(() => B.liveOrder({ ...first, cost: 40100 }, [], first, both), /成本/);
  assert.equal(B.liveOrder({ ...first, note: "已复核" }, [], first, both).collectionUnits, 2);
  const reserved = B.withOrder(part, create(part, { ...next, sold: false }));
  assert.equal(stock(reserved).reserved, 1);
  assert.equal(stock(reserved).available, 0);
  assert.throws(() => B.withOrder(reserved, second), /已关联/);
});

test("a refund releases no units until physical return and the returned cost is booked only once", () => {
  const start = snapshot([], [{ ...item, quantity: 3 }]);
  const order = create(start, { ...sale, collectionId: item.id, collectionUnits: 3, sellerPostage: 0,
    adjustments: [{ id: crypto.randomUUID(), date: "2026-04-10", cents: -12000 }] });
  const refunded = B.withOrder(start, order);
  assert.equal(B.batchStock(start.records[0], [order]).available, 0);
  const back = B.liveOrder({ ...order, returnedUnits: 1 }, [], order, refunded);
  const restored = B.withOrder(refunded, back);
  const stock = B.batchStock(start.records[0], [back]);
  assert.deepEqual([stock.available, stock.availableCost, stock.returned], [1, 10667, 1]);
  assert.equal(totals(restored, "2026-03").profit, 9500);
  assert.equal(totals(restored, "2026-04").profit, -1333);
  const again = create(restored, { ...sale, sellerPostage: 0, collectionId: item.id, collectionUnits: 1,
    cost: 10667, payoutAmount: 13000, payoutDate: "2026-05-01" });
  const final = B.withOrder(restored, again);
  assert.equal(totals(final).profit, 41500 - 12000 + 13000 - 32000);
  assert.equal(totals(final).payment, 32000);
  assert.throws(() => B.withOrder(final, { ...back, returnedUnits: undefined }), /已关联/);
});

test("single-unit reservations stay pinned and cannot convert to a sale after a collection sale", () => {
  const state = snapshot([], [item]);
  const reserved = create(state, { collectionId: item.id });
  assert.equal(reserved.collectionUnits, 1);
  const sold = L.syncSale(I.updateSale(item, { status: "sold", soldDate: "2026-03-01", soldPrice: 415 }), item);
  const conflict = snapshot([], [sold], [reserved]);
  assert.throws(() => B.liveOrder({ ...reserved, ...sale }, [], reserved, conflict), /已变化/);
  assert.throws(() => create(snapshot([], [{ ...item, quantity: 3 }]), { collectionId: item.id }), /件数/);
  const stock = B.batchStock({ ...item, quantity: 3 }, [{ ...reserved, sold: true }]);
  assert.deepEqual([stock.sold, stock.available], [1, 2]);
});

test("later refunds do not redate returns, including earlier backups and split cent rounding", () => {
  const start = snapshot([], [{ ...item, quantity: 3 }]);
  const refund = (date, cents) => ({ id: crypto.randomUUID(), date, cents });
  const first = create(start, { ...sale, collectionId: item.id, collectionUnits: 3, returnedUnits: 1,
    adjustments: [refund("2026-04-02", -12000)] });
  const { stockReturns, ...legacy } = first;
  assert.deepEqual(stockReturns, [{ date: "2026-04-02", units: 1 }]);
  for (const before of [first, legacy]) {
    const extra = B.liveOrder({ ...before, adjustments: [...before.adjustments, refund("2026-05-01", -1000)] },
      [], before, B.withOrder(start, before));
    const state = B.withOrder(start, extra);
    assert.equal(totals(state, "2026-04").profit, -1333);
    assert.equal(totals(state, "2026-05").profit, -1000);
    const later = B.liveOrder({ ...extra, returnedUnits: 2, adjustments: [...extra.adjustments, refund("2026-06-02", -10000)] }, [], extra, state);
    assert.deepEqual(B.summary(later).restorations, [{ date: "2026-04-02", cents: 10667, units: 1 }, { date: "2026-06-02", cents: 10666, units: 1 }]);
    const last = B.liveOrder({ ...later, returnedUnits: 3, adjustments: [...later.adjustments, refund("2026-07-02", -10000)] },
      [], later, B.withOrder(start, later));
    assert.equal(B.summary(last).restorations.reduce((n, row) => n + row.cents, 0), 32000);
    assert.throws(() => B.liveOrder({ ...extra, stockReturns: [{ date: "2026-04-02", units: 3 }] }, [], extra, state), /件数/);
  }
});

test("actual receipts reject future dates and premature platform payouts, but allow WeChat prepayments", () => {
  assert.equal(B.receiptDateError(sale, sale.payoutDate), null);
  assert.equal(B.receiptDateError(sale, sale.confirmedDate)[0], "payoutDate");
  assert.throws(() => create(snapshot(), { ...sale, payoutDate: "2099-01-01" }), /晚于今天/);
  assert.throws(() => create(snapshot(), { ...sale, payoutDate: "2026-02-28" }), /早于成交/);
  const prepaid = { channel: "wechat", wechatDate: "2026-02-22", wechatState: "received", dealDate: sale.dealDate };
  assert.equal(B.receiptDateError(prepaid, sale.dealDate), null);
  assert.equal(B.receiptDateError(prepaid, "2026-02-21")[0], "wechatDate");
  const mixed = { ...sale, channel: "both", wechatState: "received", wechatAmount: 10000, wechatDate: "2026-03-09" };
  assert.throws(() => create(snapshot(), mixed), /最后到账日期不能早于微信实收/);
  assert.equal(B.receiptDateError({ ...mixed, payoutDate: mixed.wechatDate }, mixed.wechatDate), null);
});

test("buyer receivables subtract prepayments and fees, distinguish missing prices and ignore settled orders", () => {
  const pending = { ...sale, id: "x", payoutDate: "", payoutAmount: null, expectedFee: 500, postageQuote: 1000 };
  assert.equal(B.pendingReceipt(sale), null);
  assert.equal(B.pendingReceipt(pending).remaining, 42500);
  assert.equal(B.pendingReceipt({ ...pending, price:null }).remaining, null);
  assert.equal(B.pendingReceipt({ ...pending, channel: "both", wechatAmount: 12500, wechatDate: sale.dealDate }).remaining, 30000);
  assert.equal(B.pendingReceipt({ ...pending, archived: true }), null);
  assert.equal(B.pendingReceipt({ ...pending, confirmedDate: "" }), null);
});

test("buyer cards distinguish actual advances, estimated balances, and unverified receipts", () => {
  const mixed = { ...purchase, ...sale, id:"adv", channel:"both", wechatDate:sale.dealDate, wechatAmount:10000,
    wechatState:"received", expectedFee:500, payoutDate:"", payoutAmount:null };
  const expected = { id:"adv", received:10000, remaining:31500, fee:500 };
  assert.deepEqual(B.receiptProgress(mixed), expected);
  assert.deepEqual(B.receiptProgress({ ...mixed, confirmedDate:"" }), expected);
  assert.equal(B.receiptProgress({ ...mixed, price:null }).remaining, null);
  assert.equal(B.receiptProgress({ ...mixed, wechatAmount:41500 }).remaining, null);
  assert.equal(B.receiptProgress({ ...mixed, overlapPending:true }), null);
  assert.equal(B.receiptProgress(create(snapshot())), null);
  const paid = { ...mixed, payoutDate:sale.payoutDate, payoutAmount:41500 };
  assert.equal(B.receiptProgress(paid), null);
  assert.equal(B.receiptProgress({ ...paid, payoutBasis:"calculated", receiptPending:true }), null);
  assert.deepEqual(B.receiptProgress({ ...paid, confirmedDate:"" }), { ...expected, received:41500, remaining:0 });
});

test("fully prepaid mixed sales move to review and verification never duplicates cash", () => {
  const mixed = { ...sale, channel:"both", wechatState:"received", wechatAmount:41500, wechatDate:sale.dealDate,
    expectedFee:500, payoutDate:"", payoutAmount:null };
  const order = create(snapshot(), mixed);
  assert.equal(B.summary(order).prepaidReview, true);
  assert.equal(B.pendingReceipt(order), null);
  assert.equal(B.taskCounts([order]).review, 1);
  assert.equal(B.taskCounts([order]).payout, 0);
  assert.equal(totals(snapshot([], [], [order])).revenue, 41500);
  const verified = create(snapshot(), { ...mixed, payoutDate:sale.payoutDate, payoutAmount:41500 });
  assert.equal(B.summary(verified).status, "已结算");
  assert.equal(totals(snapshot([], [], [verified])).revenue, 41500);
});
