import assert from 'node:assert/strict';
import test from 'node:test';
await import('../mini program/investment-data.js');
await import('../mini program/collection-ledger.js');
await import('../mini program/operation-store.js');
const J = globalThis.MiniOperation, I = globalThis.MiniInvestment;
const base = () => ({ records: [], lifeRecords: [], collectionCategories: [{ name: '其他', hidden: false }], savings: { currentBalance: 0, months: {}, transactions: [], logs: [] } });
const record = (extra = {}) => I.prepareRecord({ id: 'c1', name: 'MG 沙扎比', series: 'BANDAI', category: '其他', quantity: 1, status: '预定中', price: 500, paid: 120, date: '2026-12-01', dueDate: '2026-12-10', ...extra });

test('new collection has actual spending; business edits, deletions and unchanged saves never invent cash', () => {
  const a = base(), b = structuredClone(a); b.records = [record()];
  const create = J.derive(a, b)[0]; assert.equal(create.type, 'create'); assert.equal(create.amountCents, -12000);
  const c = structuredClone(b); c.records[0].price = 600; c.records[0].note = '修改说明'; c.records[0].updatedAt = '2026-12-04T00:00:00Z';
  const edit = J.derive(b, c); assert.equal(edit.length, 1); assert.equal(edit[0].amountCents, null); assert.ok(edit[0].changes.some(change => change.field === '总价'));
  const timestampOnly = structuredClone(c); timestampOnly.records[0].updatedAt = '2027-01-01'; assert.deepEqual(J.derive(c, timestampOnly), []);
  const remove = J.derive(b, a)[0]; assert.equal(remove.type, 'delete'); assert.equal(remove.amountCents, null); assert.equal(remove.before.名称, 'MG 沙扎比');
});
test('payment -80 includes before/after and remaining debt, no-op retry is deduplicated, overage keeps its explanation', () => {
  const a = base(); a.records = [record()]; const b = structuredClone(a);
  b.records[0] = I.recordPayment(a.records[0], { id: 'p80', amount: 80, date: '2026-12-04' }, '2026-12-04');
  const event = J.derive(a, b)[0]; assert.equal(event.id, 'payment:c1:p80'); assert.equal(event.amountCents, -8000); assert.equal(event.before.实际已付, 120); assert.equal(event.after.实际已付, 200); assert.equal(event.after.剩余待补, 300);
  const retry = structuredClone(b); retry.records[0] = I.recordPayment(b.records[0], { id: 'p80', amount: 80, date: '2026-12-04' }, '2026-12-04'); assert.deepEqual(J.derive(b, retry), []);
  const over = structuredClone(a); over.records[0] = I.recordPayment(a.records[0], { id: 'over', amount: 400, date: '2026-12-04', explanation: '含运费差额' }, '2026-12-04');
  const extra = J.derive(a, over)[0]; assert.equal(extra.note, '含运费差额'); assert.equal(extra.after.付款记录.at(-1).超额, 20); assert.equal(extra.after.预定阶段, '待到货');
});
test('life corrections and removal are data changes; confirmed zero-income sale is explicit', () => {
  const a = base(), b = base(); b.lifeRecords = [{ id: 'l1', name: '午餐', category: '食', amount: 30, date: '2026-12-04' }]; assert.equal(J.derive(a, b)[0].amountCents, -3000);
  const c = structuredClone(b); c.lifeRecords[0].amount = 40; assert.equal(J.derive(b, c)[0].amountCents, null); assert.equal(J.derive(b, a)[0].amountCents, null);
  a.records = [record({ status: '已入库', paid: 500 })]; b.records = [I.updateSale(a.records[0], { status: 'sold', soldPrice: 0, soldDate: '2026-12-04' }, '2026-12-04')]; b.lifeRecords = [];
  const sale = J.derive(a, b)[0]; assert.equal(sale.type, 'sale'); assert.equal(sale.amountCents, 0);
});
test('buyer refund logs follow the refund date and amount through correction and removal', () => {
  const ledger = globalThis.MiniCollectionLedger;
  const today = '2026-12-14';
  const orderDate = '2026-12-03';
  const ordered = I.beginPreorderSale(record({ paid: 500 }), { id: 'buyer', date: orderDate, platform: '闲鱼', expectedAmount: 600 }, today);
  const sale = I.finishPreorderSale(ordered, { saleId: 'buyer', date: orderDate, amount: 600 }, today);
  const refund = ledger.recordBuyerRefund(sale, 'buyer', { id: 'buyer-1', amount: 100, date: '2026-12-05' }, today);
  const corrected = ledger.correctBuyerRefund(refund, 'buyer', 'buyer-1', { amount: 80, date: '2026-12-06' }, today);
  const voided = ledger.correctBuyerRefund(corrected, 'buyer', 'buyer-1', { voided: true }, today);
  const event = (before, after) => J.derive({ ...base(), records: [before] }, { ...base(), records: [after] })[0];
  for (const [before, after, title, date, amountCents] of [
    [sale, refund, '登记买家退款', '2026-12-05', -10000],
    [refund, corrected, '更正买家退款', '2026-12-06', 2000],
    [corrected, voided, '撤回误记买家退款', '2026-12-06', 8000],
  ]) {
    const log = event(before, after);
    assert.deepEqual([log.type, log.title, log.businessDate, log.amountCents], ['sale', title, date, amountCents]);
  }
});
test('monthly savings records exact delta and notes, and category-only changes are logged', () => {
  const a = base(), b = base(); a.savings.currentBalance = 1000; a.savings.months['2026-12'] = { salary: 5000, actual: 1000, confirmed: true };
  b.savings.currentBalance = 1200; b.savings.months['2026-12'] = { salary: 5000, actual: 1200, confirmed: true };
  assert.equal(J.derive(a, b)[0].amountCents, 20000);
  const c = structuredClone(b); c.savings.months['2026-12'].note = '奖金'; const edit = J.derive(b, c)[0]; assert.equal(edit.amountCents, null); assert.equal(edit.changes[0].field, '备注');
  const d = structuredClone(c); d.collectionCategories[0].hidden = true; const category = J.derive(c, d)[0]; assert.equal(category.module, 'categories');
});
test('import, restore and clear group changes without cash replays, preserving individual snapshots', () => {
  const a = base(), b = base(); b.records = [record()]; b.lifeRecords = [{ id: 'l1', name: '午餐', amount: 30 }];
  for (const mode of ['import', 'restore', 'clear']) {
    const events = J.derive(a, b, { mode, actionId: mode }); const parent = events.find(event => !event.parentId);
    assert.equal(parent.type, mode); assert.equal(parent.childCount, 2); assert.ok(events.every(event => event.amountCents === null)); assert.equal(events.filter(event => event.parentId === parent.id).length, 2);
  }
  assert.deepEqual(J.derive(b, structuredClone(b), { mode: 'import' }), []);
});
test('legacy migration uses payment IDs, retains unknown times, and rejects malformed log imports', () => {
  const a = base(); a.records = [record()]; delete a.records[0].payments[0].createdAt;
  const logs = J.legacy(a); assert.equal(logs[0].occurredAt, ''); assert.equal(logs[0].historical, true);
  assert.deepEqual(J.validateEvents(logs), logs);
  assert.throws(() => J.validateEvents([logs[0], logs[0]]), /重复/);
  assert.throws(() => J.validateEvents([{ ...logs[0], changes: [null] }]), /无效/);
  assert.throws(() => J.validateEvents([{ ...logs[0], childCount: '<img src=x onerror=alert(1)>' }]), /无效/);
});
