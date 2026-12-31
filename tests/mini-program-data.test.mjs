import assert from "node:assert/strict";
import test from "node:test";

await import("../mini program/data-utils.js");
const { collectionScopeLabel, filterCollectionRecords, mergeCategoryConfigs, mergeRecords, normalizeCategoryConfig, summarizeCollectionRecords } = globalThis.MiniProgramData;

test("collection name and series search accepts both widths without changing the original", () => {
  const item = { name:"ＲＸ－７８", series:"Kit 01", note:"展示柜 A" };
  for (const search of ["rx-78", "ＲＸ－７８", "ＫＩＴ　０１", "展示柜 Ａ"]) {
    assert.deepEqual(filterCollectionRecords([item], { search }), [item]);
  }
  assert.equal(item.name, "ＲＸ－７８");
  assert.deepEqual(filterCollectionRecords([item], { search:"rx-77" }), []);
});

test("ordinary collection search requires all words on the same item and keeps other filters", () => {
  const kit = { id:"378", name:"ＲＸ－７８", series:"模型", category:"高达", note:"限定", preorderShop:"东店", purchaseDate:"2026-12-03" };
  const rows = [kit, { ...kit, series:"玩具", purchaseDate:"2026-12-04" }, { ...kit, name:"RX-77" }];
  for (const search of ["模型　rx-78", " RX-78  模型 限定 东店", "rx-78 2026年12月3日"]) {
    assert.deepEqual(filterCollectionRecords(rows, { search }), [kit]);
    assert.deepEqual(filterCollectionRecords(rows, { search, categories:["机娘"] }), []);
  }
  assert.deepEqual(filterCollectionRecords(rows, { search:"378" }), []);
  assert.deepEqual(filterCollectionRecords(rows, { search:"rx-77 玩具" }), []);
});

test("short dates use exact calendar components in activity, collection and ledger searches", () => {
  const { matchesLedgerRow, matchesRecordTerms, normalizeSearchQuery } = globalThis.MiniProgramData;
  const item = { name: "展示架", date: "2026-12-26", purchaseDate: "2026-12-26" };
  const early = { name: "展示架", date: "2026-12-02", purchaseDate: "2026-12-02" };
  for (const query of ["12/26", "12 / 26", "１２　／　２６", "12月26日", "12 月 26 号", "12.26", "12 - 26", "12月26"]) {
    const search = "展示架 " + query;
    assert.deepEqual(filterCollectionRecords([item, early], { search }), [item], query);
    assert.ok(matchesRecordTerms(item, normalizeSearchQuery(search).split(" "), item.date), query);
    assert.ok(matchesLedgerRow(item, search), query);
    assert.ok(!matchesLedgerRow(item, query + " 收纳盒"));
  }
  for (const term of ["12/2", "1/26", "12/260", "12/26号外", "2025-12-26", "1226", "1月"]) {
    assert.ok(!matchesLedgerRow(item, term), term);
  }
  assert.ok(matchesLedgerRow(early, "12 / 2"));
  assert.ok(matchesLedgerRow(item, "12 月"));
  assert.ok(!matchesLedgerRow({ date: "2026-12" }, "12/1"));
  assert.ok(matchesLedgerRow({ date: "2024-02-29" }, "2/29"));
  assert.ok(!matchesLedgerRow({ date: "2026-04-31" }, "4/31"));
  assert.ok(matchesLedgerRow({ name: "限定 12/26" }, "12/26"));
  assert.ok(matchesLedgerRow({ name: "RX - 78 1 / 64" }, "RX - 78 1 / 64"));
  const order = { sourceType: "buyer", sourceId: "order-4521", date: early.date,
    tracking: "SF20261226", parts: [{ kind: "到账", date: item.date }] };
  assert.ok(matchesLedgerRow(order, "12 / 26 #4521"));
  assert.ok(!matchesLedgerRow(order, "12 / 26 #4522"));
  assert.ok(!matchesLedgerRow(order, "12 / 26 #4521", { includePartDates: false }));
  assert.ok(matchesLedgerRow(order, "运单号:SF20261226", { includePartDates: false }));
});

test("compact calendar days preserve numeric model, order and tracking identifiers", () => {
  const { matchesLedgerRow } = globalThis.MiniProgramData;
  const item = { date: "2026-12-26", purchaseDate: "2026-12-26", name: "展示架" };
  assert.ok(matchesLedgerRow(item, "２０２６１２２６ 展示架"));
  assert.deepEqual(filterCollectionRecords([item], { search: "20261226" }), [item]);
  assert.ok(!matchesLedgerRow(item, "202612"));
  assert.ok(!matchesLedgerRow({ date: "2026-02-29" }, "20260229"));
  assert.ok(matchesLedgerRow({ name: "编号 20261226", date: "2025-12-01" }, "20261226"));
  const order = { ...item, sourceType: "buyer", sourceId: "order-20261225", tracking: "SF20261224" };
  assert.ok(matchesLedgerRow(order, "20261226"));
  assert.ok(matchesLedgerRow(order, "#20261225"));
  assert.ok(!matchesLedgerRow(order, "#20261226"));
  assert.ok(matchesLedgerRow(order, "运单号:20261224"));
  assert.ok(!matchesLedgerRow(order, "运单号:20261226"));
});

test("only profit searches also match a later settlement date", () => {
  const { matchesLedgerRow } = globalThis.MiniProgramData;
  const row = { name: "跨年收藏", date: "2025-12-23", profitDate: "2026-01-02", profitCents: 5000 };
  const options = { includeProfitDate: true };
  for (const term of ["1/2", "2026-01-02", "2026 年 1 月", "1 月 2 日 跨年收藏"]) {
    assert.ok(matchesLedgerRow(row, term, options), term);
    assert.ok(!matchesLedgerRow(row, term), term);
  }
  assert.ok(matchesLedgerRow(row, "12/23", options));
  assert.ok(!matchesLedgerRow(row, "2025-01-02", options));
  assert.ok(!matchesLedgerRow({ ...row, parts: [{ date: row.date }] }, "1/2", options));
});

test("ledger searches match a complete calendar day and keep order and tracking constraints", () => {
  const { matchesLedgerRow } = globalThis.MiniProgramData;
  const row = { name:"午餐", date:"2026-12-03", note:"中山公园" };
  for (const day of ["2026-12-03", "2026.12.03", "2026/12/3", "２０２６年１２月３日"]) {
    assert.ok(matchesLedgerRow(row, day + " 午餐"));
    assert.ok(!matchesLedgerRow(row, day + " 晚饭"));
  }
  for (const term of ["2026", "1203", "2026-12-04", "2026-02-29"]) assert.ok(!matchesLedgerRow(row, term));
  assert.ok(!matchesLedgerRow({ ...row, date:"2026-02-29" }, "2026-02-29"));
  assert.ok(matchesLedgerRow({ ...row, date:"2024-02-29" }, "2024.2.29"));
  const order = { date:row.date, sourceType:"buyer", sourceId:"order-4521", tracking:"SF20261203" };
  assert.ok(matchesLedgerRow(order, "#4521 2026-12-03"));
  assert.ok(!matchesLedgerRow(order, "#4522 2026-12-03"));
  assert.ok(!matchesLedgerRow({ ...order, date:"2026-12-02" }, "2026-12-03"));
  assert.ok(matchesLedgerRow(order, "运单号:SF20261203"));
  const split = { ...order, parts: [{ kind:"购入", date:"2026-12-01" }, { kind:"到账", date:order.date }] };
  assert.ok(matchesLedgerRow(split, "2026.12.1 #4521"));
  assert.ok(matchesLedgerRow(split, "2026.12.3 #4521"));
  assert.ok(!matchesLedgerRow(split, "2026.12.2"));
  assert.ok(!matchesLedgerRow(split, "2026.12.1", { includePartDates:false }));
});

test("explicit calendar months match the same records in activity, collection and ledger searches", () => {
  const { matchesLedgerRow, matchesRecordTerms, normalizeSearchQuery } = globalThis.MiniProgramData;
  const item = { id:"e6cf804d", name:"模型", purchaseDate:"2026-12-03", date:"2026-12-03" };
  for (const month of ["2026-12", "2026.12", "2026 / 12", "２０２６年１２月", "2026 年 12 月"]) {
    const search = month + " 模型";
    assert.deepEqual(filterCollectionRecords([item], { search }), [item]);
    assert.ok(matchesRecordTerms(item, normalizeSearchQuery(search).split(" "), item.date));
    assert.ok(matchesLedgerRow(item, search));
    assert.ok(!matchesLedgerRow(item, month + " 午餐"));
  }
  for (const search of ["80", "804d", "2026-1", "2026-00", "2026-13", "2026-12-3号外", "2025-12", "202612"]) {
    assert.deepEqual(filterCollectionRecords([item], { search }), []);
    assert.ok(!matchesRecordTerms(item, [search], item.date));
    assert.ok(!matchesLedgerRow(item, search));
  }
  const order = { sourceType:"buyer", sourceId:"order-4521", date:"2026-01-31",
    tracking:"SF202612", parts:[{ kind:"到账", date:"2026-12-03" }] };
  assert.ok(matchesLedgerRow(order, "2026-1 #4521"));
  assert.ok(matchesLedgerRow(order, "2026-12 #4521"));
  assert.ok(!matchesLedgerRow(order, "2026-12 #4522"));
  assert.ok(!matchesLedgerRow(order, "2026-12", { includePartDates:false }));
  assert.ok(matchesLedgerRow(order, "运单号:SF202612", { includePartDates:false }));
});

test("receipt searches normalize buyer names, respect explicit suffixes and retain distinct matching orders", () => {
  const rows = [{ order:{ id:"one-56a9ab", buyer:"小 Ａ" } }, { order:{ id:"two-56a9ab", buyer:"小乙" } },
    { order:{ id:"another-61a2dd", buyer:"甲" } }, { id:"direct" }];
  const find = text => globalThis.MiniProgramData.filterReceiptLines(collection(), rows, text);
  assert.deepEqual(find("小   a"), [rows[0]]);
  assert.deepEqual(find("＃ 56A9AB"), rows.slice(0, 2));
  assert.deepEqual(find("a9ab"), rows.slice(0, 2));
  assert.deepEqual(find("TWO-56A9AB"), [rows[1]]);
  assert.deepEqual(find("#"), []);
  assert.deepEqual(find("Ｂａｎｄａｉ"), rows);
  assert.deepEqual(find("不存在"), []);
  assert.deepEqual(find(""), rows);
});

test("combined receipt terms must match one order within its batch and month", () => {
  const rows = [
    { order:{ id:"first-ab1234", buyer:"小林", dealDate:"2026-02-14" } },
    { order:{ id:"second-ab5678", buyer:"小王", dealDate:"2026-03-14" } },
    { id:"direct" },
  ];
  const find = (query, month) => globalThis.MiniProgramData.filterReceiptLines(collection({ name:"RX-78" }), rows, query, month);
  assert.deepEqual(find("小林　＃ ＡＢ１２３４ RX-78"), [rows[0]]);
  assert.deepEqual(find("AB1234 小林", "2026-02"), [rows[0]]);
  assert.deepEqual(find("小林 #ab5678"), []);
  assert.deepEqual(find("小林 #ab1234", "2026-03"), []);
  assert.deepEqual(find("RX-78 #"), []);
  assert.deepEqual(find("RX-78"), rows);
});

test("order suffixes extend collisions only, including deeper and case-insensitive ones", () => {
  const ids = ["first-ab123456", "second-AB123456", "other-123456", "plain-987654"];
  const labels = globalThis.MiniProgramData.orderSuffixes(ids.map(id => ({ id })));
  assert.equal(labels.size, 3);
  assert.equal(new Set(ids.map(id => labels.get(id)?.toLowerCase())).size, 4);
  assert.ok(ids.slice(0, 3).every(id => id.endsWith(labels.get(id))));
});

test("changing month keeps a buyer match scoped and an order can use a different product name", () => {
  const record = collection({ name:"小林的 RX-78" });
  const rows = [
    { order:{ buyer:"小林", name:"新年限定版", id:"first", dealDate:"2026-02-01", sold:true } },
    { order:{ buyer:"小王", name:"小林的 RX-78", id:"second", dealDate:"2026-03-02", sold:true } },
  ];
  const { filterReceiptLines, soldOrderMatches } = globalThis.MiniProgramData;
  assert.deepEqual(filterReceiptLines(record, rows, "小林", "2026-03"), []);
  assert.deepEqual(filterReceiptLines(record, rows, "小林 #second", "2026-03"), []);
  assert.deepEqual(filterReceiptLines(record, rows, "小林 新年限定版 RX-78"), [rows[0]]);
  assert.deepEqual(soldOrderMatches(record, rows.map(row => row.order), "限定版"), [rows[0].order]);
  assert.equal(soldOrderMatches(record, rows.map(row => row.order), "RX-78"), null);
});

test("only a standalone receipt month becomes a filter and other terms retain their text", () => {
  const { splitReceiptQuery } = globalThis.MiniProgramData;
  assert.deepEqual(splitReceiptQuery(" 小林 ２０２６年２月　＃ed4391 "), { month:"2026-02", search:"小林 ＃ed4391" });
  assert.deepEqual(splitReceiptQuery("2026/2 RX-78 2026.02"), { month:"2026-02", search:"RX-78" });
  for (const query of ["RX-2026-02", "#2026-02", "＃ 2026-02", "2026-13", "2026-02 2026-03"]) {
    assert.deepEqual(splitReceiptQuery(query), { month:"", search:query });
  }
});

test("sold search separates a batch match from a single order and excludes reservations", () => {
  const { soldOrderMatches } = globalThis.MiniProgramData;
  const orders = [
    { id:"a1-ed4391", buyer:"小林", sold:true }, { id:"b2-ed4391", buyer:"小王", sold:true },
    { id:"c3-ed4391", buyer:"小齐", sold:false },
  ];
  const find = query => soldOrderMatches(collection({ name:"RX-78" }), orders, query);
  assert.equal(find("ＲＸ－７８"), null);
  assert.deepEqual(find("a1-ed4391"), orders.slice(0, 1));
  assert.deepEqual(find("#ED4391"), orders.slice(0, 2));
  assert.deepEqual(find("小王 RX-78 ＃ ed4391"), [orders[1]]);
  assert.deepEqual(find("小王 #a1-ed4391"), []);
  assert.deepEqual(find("小齐"), []);
});

test("receipt months use deal dates, keep undated rows apart and intersect buyer searches", () => {
  const { filterReceiptLines, receiptQueryMonth } = globalThis.MiniProgramData;
  const rows = [
    { order:{ buyer:"甲", id:"first", dealDate:"2026-03-31", confirmedDate:"2026-04-02" } },
    { order:{ buyer:"甲", id:"second", dealDate:"2025-03-31" } },
    { dealDate:"2026-03-12" }, { dealDate:"" },
  ];
  const find = (query, month) => filterReceiptLines(collection(), rows, query, month);
  assert.deepEqual(find("甲", "2026-03"), [rows[0]]);
  assert.deepEqual(find("", "2026-03"), [rows[0], rows[2]]);
  assert.deepEqual(find("#first", "2026-04"), []);
  assert.deepEqual(find("", "unknown"), [rows[3]]);
  assert.equal(receiptQueryMonth(" ２０２６-３ "), "2026-03");
  assert.equal(receiptQueryMonth("2026年03月"), "2026-03");
  assert.equal(receiptQueryMonth("2026-13"), "");
  assert.equal(receiptQueryMonth("#2026-03"), "");
});

test("journal search recognizes the buyer, channel cash and real order suffix without indexing private shipping fields", () => {
  const { matchesLedgerRow } = globalThis.MiniProgramData;
  const row = { name:"同款", sourceType:"buyer", sourceId:"ord-A91BC2", buyer:"阿 Ｑ", channel:"both",
    address:"测试地址", parts:[{ kind:"微信收款", revenue:10000 }] };
  const find = q => matchesLedgerRow(row, q);
  assert.ok(find("阿 q"));
  assert.ok(find("同款 ＃A91bc2"));
  assert.ok(find("阿 91bc2"));
  assert.ok(find("微信收款"));
  assert.ok(find("混合收款"));
  assert.ok(find("微信 ＋ 闲鱼"));
  assert.ok(!find("仅微信"));
  assert.ok(!find("#"));
  assert.ok(!find("91bc"));
  assert.ok(!find("测试地址"));
  const refund = { ...row, parts:[{ buyerRefund:2500, revenue:0 }] };
  assert.ok(matchesLedgerRow(refund, "售后退款"));
  assert.ok(!matchesLedgerRow(refund, "微信收款"));
  assert.ok(!matchesLedgerRow(refund, "补收"));
  assert.ok(matchesLedgerRow({ ...row, channel:"wechat", parts:[{kind:"到账",revenue:10}] }, "微信收款"));
  assert.ok(matchesLedgerRow({ name:"午餐", note:"工作日", category:"食" }, "午餐 食"));
});

function collection(overrides = {}) {
  return {
    id: "same-id",
    name: "RX-78 高达",
    category: "高达模型",
    series: "BANDAI / MG",
    status: "已入库",
    quantity: 1,
    price: 300,
    paid: 300,
    date: "2026-08-01",
    updatedAt: "2026-08-01T00:00:00.000Z",
    ...overrides,
  };
}

test("cross-device collection import adds missing rows and skips duplicates", () => {
  const local = [collection()];
  const incoming = [
    collection(),
    collection({ id: "new-id", name: "沙扎比", price: 680, paid: 680 }),
  ];
  const result = mergeRecords(local, incoming, "collection");
  assert.equal(result.records.length, 2);
  assert.deepEqual({ added: result.added, updated: result.updated, duplicates: result.duplicates }, { added: 1, updated: 0, duplicates: 1 });
});

test("same record id keeps the newest device edit without double counting", () => {
  const result = mergeRecords(
    [collection({ note: "本机旧备注" })],
    [collection({ category: "经典高达", note: "A 设备新备注", updatedAt: "2026-09-01T00:00:00.000Z" })],
    "collection",
  );
  assert.equal(result.records.length, 1);
  assert.equal(result.updated, 1);
  assert.equal(result.records[0].category, "经典高达");
  assert.equal(result.records[0].note, "A 设备新备注");
});

test("identical legacy rows with different ids are recognized by content", () => {
  const legacy = collection({ id: "legacy-a", price: undefined, totalPrice: 300 });
  const current = collection({ id: "current-b" });
  const result = mergeRecords([current], [legacy], "collection");
  assert.equal(result.records.length, 1);
  assert.equal(result.duplicates, 1);
});

test("imported and record-derived categories are retained in the manager", () => {
  const config = mergeCategoryConfigs(
    [{ name: "高达模型", hidden: true }, { name: "兵人/人偶", hidden: false }],
    [{ name: "雕像", hidden: false }],
    [collection({ category: "特摄" })],
    ["高达模型", "机娘", "兵人/人偶", "变形金刚", "其他"],
  );
  assert.equal(config[0].name, "高达模型");
  assert.equal(config[0].hidden, true);
  assert.ok(config.some((item) => item.name === "雕像"));
  assert.ok(config.some((item) => item.name === "特摄"));
});

test("saved category order and visibility survive normalization", () => {
  const config = normalizeCategoryConfig(
    [{ name: "变形金刚", hidden: false }, { name: "高达模型", hidden: true }],
    [],
    ["高达模型", "机娘", "兵人/人偶", "变形金刚", "其他"],
  );
  assert.deepEqual(config.slice(0, 2), [
    { name: "变形金刚", hidden: false },
    { name: "高达模型", hidden: true },
  ]);
});

test("one status and one category combine into an intersection", () => {
  const records = [
    collection({ id: "stored-gundam", name: "自由高达", category: "高达模型", price: 500, paid: 500 }),
    collection({ id: "due-gundam", name: "沙扎比", category: "高达模型", status: "预定中", price: 900, paid: 200 }),
    collection({ id: "arrival-figure", name: "蝙蝠侠", category: "兵人/人偶", status: "预定中", price: 600, paid: 600, preorderStage: "arrival" }),
  ];

  const single = filterCollectionRecords(records, { statuses: ["待补款"], categories: [] });
  assert.deepEqual(single.map((item) => item.id), ["due-gundam"]);

  const combined = filterCollectionRecords(records, {
    statuses: ["待补款"],
    categories: ["高达模型"],
  });
  assert.deepEqual(combined.map((item) => item.id), ["due-gundam"]);
});

test("investment values are summarized from the combined row filters", () => {
  const records = [
    collection({ id: "due", status: "预定中", quantity: 2, price: 900, paid: 200 }),
    collection({ id: "arrival", category: "兵人/人偶", status: "预定中", price: 600, paid: 600, preorderStage: "arrival" }),
  ];
  assert.deepEqual(summarizeCollectionRecords(records), {
    totalCount: 3,
    totalPaid: 800,
    paidNet: 800,
    totalDue: 700,
    currentInvestment: 800,
    netInvestment: 800,
    realizedProfit: 0,
    soldCost: 0,
    soldCount: 0,
    soldRevenue: 0,
    pendingRevenueCents: 0,
    pendingSaleCount: 0,
    pendingReceiptCount: 0,
    pendingCostReviewCount: 0,
    paymentPendingCount: 1,
    arrivalPendingCount: 1,
  });
});

test("investment pill follows default, single-row, and combined selections", () => {
  assert.equal(collectionScopeLabel("全部", "全部分类"), "全部收藏净投入");
  assert.equal(collectionScopeLabel("待补款", "全部分类"), "待补款收藏净投入");
  assert.equal(collectionScopeLabel("全部", "高达模型"), "高达模型收藏净投入");
  assert.equal(collectionScopeLabel("待补款", "高达模型"), "待补款 · 高达模型收藏净投入");
});

test("receipt channels keep mixed payments separate, including searches by month and buyer", () => {
  const { filterReceiptLines, splitSalesQuery } = globalThis.MiniProgramData;
  const lines = ["wechat", "both", "xianyu"].map((channel, i) => ({
    order: { id:"batch-" + i, channel, buyer:"甲", dealDate:"2026-03-04" },
  }));
  lines.push({ dealDate:"2026-03-15", platform:"微信" }, { dealDate:"2026-03-16" });
  const find = query => {
    const { search, month, channel } = splitSalesQuery(query, true);
    return filterReceiptLines(collection(), lines, search, month, channel);
  };
  assert.deepEqual(find("微信"), [lines[0], lines[3]]);
  assert.deepEqual(find("甲 2026-3 微信"), [lines[0]]);
  assert.deepEqual(find("2026-3 甲 闲鱼＋微信"), [lines[1]]);
  assert.deepEqual(find("闲鱼"), [lines[2]]);
  lines.push({ dealDate:"2026-03-20", platform:"线下" });
  assert.deepEqual(find("2026年3月 其他/未填"), [lines[4], lines[5]]);
  assert.deepEqual(find("仅微信"), [lines[0], lines[3]]);
  assert.deepEqual(find("甲 2026-02 混合收款"), []);
  assert.deepEqual(splitSalesQuery("微信版 # 闲鱼", true), { month:"", channel:"", search:"微信版 # 闲鱼" });
  assert.deepEqual(splitSalesQuery("2026-03 微信", false), { month:"", channel:"wechat", search:"2026-03" });
});

test("buyer shipments match across sales and ledger rows without confusing a tracking number with an order ID", () => {
  const { matchesLedgerRow, soldOrderMatches, filterReceiptLines, splitSalesQuery } = globalThis.MiniProgramData;
  const order = { id:"ord-123456", buyer:"甲", sold:true, tracking:"SF18001234", channel:"both", dealDate:"2026-02-04" };
  const other = { ...order, id:"ord-789012", tracking:"SF99001234" };
  const row = { sourceType:"buyer", sourceId:order.id, tracking:order.tracking, buyer:order.buyer };
  assert.ok(matchesLedgerRow(row, "甲 ＳＦ１８００１２３４"));
  assert.ok(!matchesLedgerRow(row, "#001234"));
  assert.deepEqual(soldOrderMatches(collection(), [order, other], "sf1800 甲"), [order]);
  for (const term of ["微信 ＋ 闲鱼", "闲鱼 + 微信", "微信+ 闲鱼"]) {
    const parsed = splitSalesQuery(term + " 2026/2 sf1800", true);
    assert.deepEqual(parsed, { channel:"both", month:"2026-02", search:"sf1800" });
    assert.deepEqual(filterReceiptLines(collection(), [{ order }, { order:other }], parsed.search, parsed.month, parsed.channel), [{ order }]);
  }
  assert.equal(splitSalesQuery("模型闲鱼 + 微信版", true).channel, "");
});

test("pasted shipment labels and separators only normalize tracking fields, never order IDs", () => {
  const { filterReceiptLines, matchesLedgerRow, soldOrderMatches } = globalThis.MiniProgramData;
  const order = { id:"test-18001234", buyer:"小林", tracking:"ＳＦ １８００-１２３４", sold:true };
  const another = { ...order, id:"test-other", tracking:"SF99001234", name:"SF18001234" };
  const orders = [order, another];
  const row = { sourceType:"buyer", sourceId:order.id, tracking:order.tracking, buyer:order.buyer };
  for (const term of ["运单号：SF18001234", "顺丰速运 运单号：SF18001234", "物流单号: SF 1800 1234", "小林 快递单号： SF-1800-1234", "sf18001234", "SF—1800—1234"]) {
    assert.deepEqual(soldOrderMatches(collection(), orders, term), [order], term);
    assert.ok(matchesLedgerRow(row, term), term);
  }
  assert.deepEqual(filterReceiptLines(collection(), [{ order:another }], "运单号：SF18001234"), []);
  assert.deepEqual(soldOrderMatches(collection(), orders, "#1800-1234"), []);
  assert.deepEqual(soldOrderMatches(collection(), orders, "订单号：＃001234"), [order]);
  assert.deepEqual(soldOrderMatches(collection(), orders, "订单编号: test-other"), [another]);
  assert.deepEqual(soldOrderMatches(collection({ name:"RX-78" }), orders, "RX78"), []);
  assert.ok(!matchesLedgerRow({ ...row, tracking:"", name:"SF18001234" }, "运单号：SF18001234"));
});

test("short months select all matching years and spaced year-month phrases keep the buyer", () => {
  const { splitReceiptQuery, filterReceiptLines, splitSalesQuery } = globalThis.MiniProgramData;
  for (const term of ["２０２６ 年 ３ 月 小王", "2026年 3月 小王", "2026 - 03 小王", "2026 / 3 小王"]) {
    assert.deepEqual(splitReceiptQuery(term), { month:"2026-03", search:"小王" });
  }
  assert.deepEqual(splitSalesQuery("３ 月 甲 仅微信", true), { month:"03", search:"甲", channel:"wechat" });
  for (const query of ["#3月", "RX-3月", "3月限定", "13月", "03", "3月 4月"]) {
    assert.deepEqual(splitReceiptQuery(query), { month:"", search:query });
  }
  const lines = ["2025-03-31","2026-03-01","2026-01-03",""].map(dealDate => ({ dealDate }));
  assert.deepEqual(filterReceiptLines(collection(), lines, "", "03"), lines.slice(0, 2));
  assert.deepEqual(filterReceiptLines(collection(), lines, "", "2026-03"), [lines[1]]);
});

test("a complete sale date selects the deal day regardless of confirmation or receipt date", () => {
  const { splitReceiptQuery, filterReceiptLines } = globalThis.MiniProgramData;
  for (const text of ["２０２６ 年 ３ 月 ２ 日", "2026-03-02", "2026.3.2", "2026/3/2"]) {
    assert.deepEqual(splitReceiptQuery(text + " 小王"), { month:"2026-03-02", search:"小王" });
  }
  assert.equal(splitReceiptQuery("2024年2月29日").month, "2024-02-29");
  for (const text of ["2026-02-29", "2024-02-30", "RX-2026-03-02", "＃2026-03-02", "2026-03-02 2026-03-03"]) {
    assert.deepEqual(splitReceiptQuery(text), { month:"", search:text });
  }
  const lines = [
    { order:{ buyer:"小王", dealDate:"2026-03-02", confirmedDate:"2026-04-04" } },
    { order:{ buyer:"小王", dealDate:"2026-03-01", confirmedDate:"2026-03-02" } },
    { dealDate:"2026-03-02" }
  ];
  assert.deepEqual(filterReceiptLines(collection(), lines, "小王", "2026-03-02"), [lines[0]]);
  assert.deepEqual(filterReceiptLines(collection(), lines, "", "2026-03-02"), [lines[0], lines[2]]);
  assert.deepEqual(filterReceiptLines(collection(), lines, "", "2026-03"), lines);
});

test("multiple explicit order IDs match once per order and still intersect with buyer, date and channel", () => {
  const { filterReceiptLines, soldOrderMatches, matchesLedgerRow } = globalThis.MiniProgramData;
  const orders = [
    { id:"ffc15884-e96f-49d1-a5cf-052f2fed4391", sold:true, buyer:"小林", channel:"both", dealDate:"2026-02-28" },
    { id:"ac131664-e96f-49d1-a5cf-052fa4ed4391", sold:true, buyer:"小王", channel:"xianyu", dealDate:"2026-03-02" },
    { id:"unrelated", sold:true, buyer:"小王", channel:"xianyu", dealDate:"2026-03-02" }
  ];
  const lines = orders.map(order => ({ order }));
  for (const query of ["#2fed4391 #a4ed4391", "＃2fed4391，＃a4ed4391；#ed4391", orders[0].id + "、" + orders[1].id.toUpperCase(), orders[0].id + " #a4ed4391"]) {
    assert.deepEqual(soldOrderMatches(collection(), orders, query), orders.slice(0, 2));
    assert.deepEqual(filterReceiptLines(collection(), lines, query + " 小王", "2026-03-02", "xianyu"), [lines[1]]);
    assert.deepEqual(filterReceiptLines(collection(), lines, query, "2026-03-02", "both"), []);
    assert.deepEqual(orders.map(order => matchesLedgerRow({ sourceType:"buyer", sourceId:order.id }, query)), [true, true, false]);
  }
  assert.deepEqual(soldOrderMatches(collection(), orders, "#"), []);
});

test("date constraints merge by component, irrespective of order or width", () => {
  const { splitReceiptQuery, splitSalesQuery } = globalThis.MiniProgramData;
  for (const term of ["2026-03-02 2026年3月", "3月 2026.03.02", "２０２６年３月 ３月２号", "3 月 2 日 2026/3"]) {
    assert.deepEqual(splitReceiptQuery(term + " 小王"), { month:"2026-03-02", search:"小王" });
  }
  assert.deepEqual(splitSalesQuery("3月2日 2026年3月 小王 仅微信 #001234", true),
    { month:"2026-03-02", search:"小王 #001234", channel:"wechat" });
});

test("a month and day without a year select that day across years only", () => {
  const { splitReceiptQuery, filterReceiptLines, matchesReceiptMonth } = globalThis.MiniProgramData;
  const lines = [{ order:{ dealDate:"2025-03-02" } }, { dealDate:"2026-03-02" }, { dealDate:"2026-03-03" }, { dealDate:"2026-03" }, {}];
  assert.deepEqual(splitReceiptQuery("3月2日 小王"), { month:"03-02", search:"小王" });
  assert.deepEqual(filterReceiptLines(collection(), lines, "", "03-02"), lines.slice(0, 2));
  assert.ok(matchesReceiptMonth({ dealDate:"2024-02-29" }, splitReceiptQuery("2月29日").month));
  for (const text of ["RX-3月2日", "3月2日限定", "#3月2日", "＃ 2026-02-29", "03-02"]) {
    assert.deepEqual(splitReceiptQuery(text), { month:"", search:text });
  }
});

test("date warnings distinguish invalid dates from incompatible choices and retain non-date terms", () => {
  const { parseReceiptQuery } = globalThis.MiniProgramData;
  for (const text of ["2026-02-29", "2月30日", "4月31号", "2026年2月 2月29日", "2026年0月", "2026年13月1日"]) {
    const parsed = parseReceiptQuery(text + " 小王 #a4ed4391");
    assert.ok(parsed.issue.invalid, text);
    assert.equal(parsed.search, "小王 #a4ed4391");
  }
  assert.deepEqual(parseReceiptQuery("2026年3月 2026-02-28 甲"),
    { month:"", search:"甲", issue:{ invalid:"", choices:["2026-03","2026-02-28"] } });
  assert.deepEqual(parseReceiptQuery("2024年2月 2月29日"), { month:"2024-02-29", search:"" });
});

test("pasted separators after an order, date or channel do not become part of the lookup", () => {
  const { splitSalesQuery, splitReceiptQuery, matchesLedgerRow, soldOrderMatches } = globalThis.MiniProgramData;
  const order = { id:"test-a4ed4391", buyer:"小王", sold:true };
  assert.deepEqual(splitSalesQuery("2026-03-02， 小王", true), { month:"2026-03-02", search:"小王", channel:"" });
  assert.deepEqual(splitReceiptQuery("2026年3月2日；小王"), { month:"2026-03-02", search:"小王" });
  assert.deepEqual(splitSalesQuery("混合、全部月份，#a4ed4391，小王", true),
    { month:"", search:"#a4ed4391 小王", channel:"both", clearMonth:true });
  assert.deepEqual(soldOrderMatches(collection(), [order], "#a4ed4391， 小王"), [order]);
  assert.ok(matchesLedgerRow({ sourceType:"buyer", sourceId:order.id, buyer:"小王" }, "＃a4ed4391,小王"));
  assert.deepEqual(splitSalesQuery("RX,78 1,790 模型，限定", true),
    { month:"", search:"RX,78 1,790 模型，限定", channel:"" });
});

test("only standalone reset commands remove their own sales filter", () => {
  const { splitSalesQuery } = globalThis.MiniProgramData;
  assert.deepEqual(splitSalesQuery("全部月份 全部渠道 小林", true),
    { month:"", search:"小林", channel:"", clearMonth:true, clearChannel:true });
  assert.deepEqual(splitSalesQuery("全部渠道 2026/3/2 小王", true),
    { month:"2026-03-02", search:"小王", channel:"", clearChannel:true });
  assert.deepEqual(splitSalesQuery("全部月份 混合", false),
    { month:"", search:"", channel:"both", clearMonth:true });
  assert.deepEqual(splitSalesQuery("#全部月份 全部渠道版", true),
    { month:"", search:"#全部月份 全部渠道版", channel:"" });
});

test("clearing empty sales results preserves the current scope until all criteria are cleared", () => {
  const { resetCollectionFilters } = globalThis.MiniProgramData;
  const filters = { collectionStatus:"已卖出", collectionReceiptOnly:false, collectionCategory:"兵人", collectionSearch:"甲", collectionSearchDraft:"乙" };
  const cleared = { collectionStatus:"全部", collectionReceiptOnly:false, collectionReceiptMonth:"", collectionChannel:"", collectionCategory:"全部分类", collectionSearch:"", collectionSearchDraft:"" };
  const sold = { ...cleared, collectionStatus:"已卖出" };
  assert.deepEqual(resetCollectionFilters(filters), sold);
  assert.deepEqual(resetCollectionFilters({ ...sold, collectionChannel:"both" }), sold);
  assert.deepEqual(resetCollectionFilters(sold), cleared);
  const receipts = resetCollectionFilters({ ...filters, collectionReceiptOnly:true });
  assert.deepEqual(receipts, { ...cleared, collectionStatus:"已卖出", collectionReceiptOnly:true });
  assert.deepEqual(resetCollectionFilters({ ...receipts, collectionReceiptMonth:"2026-03" }), receipts);
  assert.deepEqual(resetCollectionFilters(receipts), { ...cleared, collectionStatus:"已卖出" });
});
