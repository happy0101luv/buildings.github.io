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
