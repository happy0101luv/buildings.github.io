(function (scope) {
  "use strict";

  const idPattern = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
  const channels = { xianyu: "闲鱼", wechat: "微信", both: "闲鱼＋微信" };
  const modes = { collect: "到付", shared: "半包", included: "包邮" };
  const dates = ["purchaseDate", "dealDate", "shippedDate", "confirmedDate", "wechatDate", "payoutDate", "sellerPostageDate"];
  const amounts = { cost: "购入费用", price: "成交价", postageQuote: "另收邮费", expectedPostage: "预计自付运费", expectedFee: "平台手续费", courierTotal: "快递总价", sellerPostage: "卖家实付运费", buyerPostage: "买家承担运费", wechatAmount: "微信实收", payoutAmount: "实际净到账" };
  const textFields = { name: 90, store: 100, buyer: 80, recipient: 80, phone: 40, address: 500, carrier: 60, tracking: 90, note: 1200 };
  const labels = { ...amounts, sellerPostageDate: "实付运费日期", receiptReviewed: "已核实到账", collectionId: "原藏品编号", collectionUnits: "成交件数", returnedUnits: "实物收回件数", name: "商品名", store: "购入店铺", buyer: "买家", recipient: "收件人", phone: "手机号", address: "收货地址", carrier: "快递公司", tracking: "运单号", note: "备注", purchaseDate: "购入日期", dealDate: "成交日期", shippedDate: "发货日期", confirmedDate: "确认收货日期", wechatDate: "微信收款日期", payoutDate: "到账日期", sold: "已成交", archived: "已归档", afterSale: "售后待处理", photos: "购入小票", channel: "交易渠道", mailMode: "邮寄方式", feeBasis: "手续费来源", payoutBasis: "净到账来源", wechatState: "微信收款状态" };
  const logTypes = { create: "create", edit: "edit", sale: "sale", ship: "edit", confirm: "edit", wechat: "sale", payout: "sale", cancel: "edit", archive: "edit", afterSale: "edit", import: "import", export: "export", restore: "restore", remove: "delete" };
  const clean = (value, limit) => typeof value === "string" ? value.trim().slice(0, limit) : "";
  const date = value => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && scope.MiniCollectionLedger.dateValue(value) === value ? value : "";
  const money = value => Number.isSafeInteger(value) && value >= 0 && value <= 9999999999 ? value : null;
  const option = (value, values) => values.includes(value) ? value : "";
  const isBuyer = archive => archive?.format === "buyer-tracker";
  const hasOrders = archive => isBuyer(archive) || Object.hasOwn(archive ?? {}, "buyerOrders");
  const isReceipt = asset => asset?.kind === "buyer-receipt";
  const photoPattern = /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/i;
  const maxPhotoLength = Math.ceil(5 * 1024 * 1024 / 3) * 4 + 23;
  const validPhoto = value => typeof value === "string" && value.length <= maxPhotoLength && photoPattern.test(value)
    && value.slice(value.indexOf(",") + 1).length % 4 === 0;
  const digest = async value => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)))].map(byte => byte.toString(16).padStart(2, "0")).join("");

  async function receiptAsset(src) {
    if (!validPhoto(src)) throw Error("小票原图无效，请重新选择 JPEG、PNG 或 WebP 图片");
    return { id: await digest(`buyer-receipt\n${src}`), kind: "buyer-receipt", src };
  }

  function normalize(raw, photos, native) {
    const order = { id: raw.id, revision: Number.isSafeInteger(raw.revision) ? raw.revision : 0,
      updatedAt: Number.isFinite(raw.updatedAt) ? raw.updatedAt : 0, photos,
      sold: raw.sold === true, archived: raw.archived === true, afterSale: raw.afterSale === true,
      channel: option(raw.channel, Object.keys(channels)), mailMode: option(raw.mailMode, Object.keys(modes)),
      shippingPayer: option(raw.shippingPayer, ["direct", "advance"]), wechatState: option(raw.wechatState, ["pending", "received", "none"]),
      feeBasis: option(raw.feeBasis, ["xianyu-estimate"]), payoutBasis: option(raw.payoutBasis, ["calculated"]),
      shippingBasis: option(raw.shippingBasis, ["by-method"]), postageFromShare: raw.postageFromShare === true,
      history: Array.isArray(raw.history) ? raw.history.map(item => ({ buyer: clean(item?.buyer, 80), channel: option(item?.channel, Object.keys(channels)), date: date(item?.date) })).filter(item => item.buyer && item.date) : [],
    };
    for (const [key, limit] of Object.entries(textFields)) order[key] = clean(raw[key], limit);
    for (const key of dates) order[key] = date(raw[key]);
    if (!order.sellerPostageDate) delete order.sellerPostageDate;
    for (const key of Object.keys(amounts)) order[key] = money(raw[key]);
    if (raw.adjustments?.length) {
      if (!Array.isArray(raw.adjustments) || raw.adjustments.length > 100) throw Error("买手售后明细格式无效");
      const ids = new Set();
      order.adjustments = raw.adjustments.map(entry => {
        if (!idPattern.test(entry?.id ?? "") || ids.has(entry.id) || !entry.date || !date(entry.date)
          || !entry.cents || money(Math.abs(entry.cents)) == null || !Number.isSafeInteger(entry.cents)) throw Error("买手售后金额或日期无效");
        ids.add(entry.id);
        return { id: entry.id, date: entry.date, cents: entry.cents };
      });
    }
    if (typeof raw.collectionId === "string" && raw.collectionId.length <= 500 && raw.collectionId) order.collectionId = raw.collectionId;
    if (order.collectionId) {
      for (const field of ["collectionUnits", "returnedUnits"]) {
        if (raw[field] == null || field === "returnedUnits" && !order.sold) continue;
        if (!Number.isSafeInteger(raw[field]) || raw[field] < 1 || raw[field] > 1000000) throw Error("请核对关联藏品的成交、收回件数");
        order[field] = raw[field];
      }
      if (order.returnedUnits && (!order.adjustments?.some(row => row.cents < 0)
          || order.returnedUnits > (order.collectionUnits ?? Infinity))) throw Error("请先登记退款，并核对已收回件数");
    }
    if (order.returnedUnits && raw.stockReturns != null) {
      if (!Array.isArray(raw.stockReturns) || raw.stockReturns.length > 100 ||
          raw.stockReturns.some(row => !date(row?.date) || !Number.isSafeInteger(row.units) || row.units < 1)
          || raw.stockReturns.reduce((n, row) => n + row.units, 0) !== order.returnedUnits)
        throw Error("请核对每次收回日期和件数");
      order.stockReturns = raw.stockReturns.map(({ date, units }) => ({ date, units }));
    }
    if (native && Array.isArray(raw.checkedMatches)) order.checkedMatches = raw.checkedMatches.filter(v => typeof v === "string" && v.length <= 1200);
    if (native && Array.isArray(raw.pendingParts)) order.pendingParts = [...new Set(raw.pendingParts.filter(part => ["purchase", "freight", "sale"].includes(part)))];
    if (native && raw.receiptReviewed === true) order.receiptReviewed = true;
    if (raw.receiptPending === true && !order.receiptReviewed) order.receiptPending = true;
    if (native && raw.overlapReviewed === true) order.overlapReviewed = true;
    if (native && Array.isArray(raw.matchedRows)) order.matchedRows = [...new Set(raw.matchedRows.filter(id => typeof id === "string" && id.length <= 500))];
    return order;
  }

  // Older backups only know the cumulative quantity. Keep their original booking date.
  function returnHistory(order) {
    if (!order?.returnedUnits) return [];
    if (order.stockReturns?.length) return order.stockReturns;
    const last = (order.adjustments || []).filter(row => row.cents < 0).map(row => row.date).sort().at(-1);
    return last ? [{ date: last, units: order.returnedUnits }] : [];
  }

  function planReturns(order, before) {
    if (!order.returnedUnits) return [];
    let remaining = order.returnedUnits;
    const entries = [];
    for (const row of returnHistory(before)) {
      if (!remaining) break;
      const units = Math.min(row.units, remaining);
      entries.push({ date: row.date, units });
      remaining -= units;
    }
    if (remaining) {
      const last = (order.adjustments || []).filter(row => row.cents < 0).map(row => row.date).sort().at(-1);
      entries.push({ date: last || "", units: remaining });
    }
    return entries;
  }

  function receiptDateError(order, today = scope.MiniInvestment.today()) {
    if (order.payoutDate && order.channel !== "wechat") {
      if (order.payoutDate > today) return ["payoutDate", "实际到账日不能晚于今天，未到账请留空。"];
      if (order.dealDate && order.payoutDate < order.dealDate) return ["payoutDate", "闲鱼到账日不能早于成交日。"];
      if (order.channel === "both" && order.wechatAmount > 0 && order.payoutDate < order.wechatDate)
        return ["payoutDate", "最后到账日期不能早于微信实收日期。"];
    }
    if (order.wechatDate && order.wechatState === "received" && order.wechatDate > today)
      return ["wechatDate", "微信实收日期不能晚于今天。"];
    return null;
  }

  function receiptProgress(order, facts = summary(order)) {
    if (!order.sold || facts.posted || pending(order, "sale") || facts.needsReceipt) return null;
    const prepaid = order.channel === "both" && order.wechatDate ? order.wechatAmount ?? 0 : 0;
    // A dated payout already includes the WeChat advance. Never count it twice.
    const received = facts.receiptDate && facts.receipt != null ? facts.receipt : prepaid;
    const expected = facts.receipt ?? facts.expectedIncome;
    const remaining = expected == null || facts.status === "待核对" ? null : Math.max(0, expected - received);
    return { id: order.id, remaining, received, fee: order.channel === "wechat" ? 0 : order.expectedFee ?? 0 };
  }

  function pendingReceipt(order, facts = summary(order)) {
    if (order.archived || facts.status !== "待到账") return null;
    return receiptProgress(order, facts);
  }

  function summary(order) {
    const wechat = order.channel === "wechat";
    const paid = order.wechatState === "received";
    const receipt = wechat ? (paid ? order.wechatAmount : null) : order.payoutAmount;
    const receiptDate = wechat ? (paid ? order.wechatDate : "") : order.payoutDate;
    const freightDate = order.sellerPostageDate || order.shippedDate;
    const settledDate = [receiptDate, order.confirmedDate, order.purchaseDate, (order.sellerPostage || 0) > 0 ? freightDate : ""].filter(Boolean).sort().at(-1) || "";
    const freight = order.sellerPostage ?? (order.shippingBasis === "by-method" && order.mailMode === "collect" ? 0 : null);
    const restoredCost = returnedCost(order);
    // Round cumulative amounts so the final unit always releases the last cent.
    let back = 0, credited = 0;
    const restorations = returnHistory(order).slice().sort((a,b) => a.date.localeCompare(b.date)).map(row => {
      back += row.units;
      const cost = returnedCost({ ...order, returnedUnits: back });
      const cents = cost - credited;
      credited = cost;
      return { cents, units: row.units, ...(row.date < settledDate ? { date: settledDate, actualDate: row.date } : { date: row.date }) };
    });
    const restoredDate = restorations.at(-1)?.date || "";
    const expense = order.cost == null || freight == null ? null : order.cost + freight - restoredCost;
    const estimatedFreight = freight ?? order.expectedPostage ?? (order.mailMode === "collect" ? 0 : null);
    const expectedIncome = wechat && paid && order.wechatAmount != null ? order.wechatAmount
      : order.price == null ? null : order.price + (order.postageQuote ?? 0) - (wechat ? 0 : order.expectedFee ?? 0);

    const complete = order.sold && order.shippedDate && order.confirmedDate && receiptDate && receipt != null && expense != null;
    const needsReceipt = Boolean(!wechat && receiptDate && receipt != null && order.payoutBasis === "calculated" && (order.feeBasis === "xianyu-estimate" || order.receiptPending) && !order.receiptReviewed);
    const needsOverlap = Boolean(order.overlapPending && !order.overlapReviewed);
    const posted = Boolean(complete && !needsReceipt && !needsOverlap);
    const adjustments = order.adjustments ?? [];
    const netReceipt = receipt == null ? null : receipt + adjustments.reduce((sum, entry) => sum + entry.cents, 0);
    // A recorded after-sale adjustment is real cash, even while delivery is awaiting confirmation.
    const estimateBase = adjustments.length && netReceipt != null && !needsReceipt ? netReceipt : expectedIncome;
    const estimatedProfit = order.sold && estimateBase != null && order.cost != null && estimatedFreight != null
      ? estimateBase - order.cost + restoredCost - estimatedFreight : null;
    // WeChat cash is already posted on its transfer date. Do not request it a second time.
    const prepaidReview = Boolean(order.sold && order.confirmedDate && order.channel === "both" && order.wechatDate
      && order.wechatAmount > 0 && (!receiptDate || receipt == null) && expectedIncome != null && order.wechatAmount >= expectedIncome);
    const status = needsOverlap || needsReceipt || prepaidReview || order.afterSale ? "待核对" : posted ? "已结算" : !order.sold ? (order.history.length ? "已取消" : "待卖出")
      : !order.shippedDate ? "待发货" : !order.confirmedDate ? "待确认" : receipt == null || !receiptDate ? "待到账" : "待核对";
    return { expense, restoredCost, restoredDate, restorations, receipt, netReceipt, receiptDate, settledDate, freight, freightDate, expectedIncome, estimatedProfit, needsReceipt, needsOverlap, prepaidReview, posted, status, profit: posted ? netReceipt - expense : null };
  }

  function taskCounts(orders) {
    const counts = { ship: 0, review: 0, confirm: 0, payout: 0 };
    const key = { 待发货: "ship", 待核对: "review", 待确认: "confirm", 待到账: "payout" };
    for (const order of orders) {
      if (order.archived) continue;
      const action = key[summary(order).status];
      if (action) counts[action]++;
    }
    return counts;
  }

  function logValue(field, value) {
    if (["recipient", "phone", "address"].includes(field)) return value == null || value === "" ? null : "已填写";
    if (value == null || typeof value === "boolean") return value ?? null;
    if (Number.isSafeInteger(value)) return Object.hasOwn(amounts, field) ? value / 100 : value;
    return clean(value, 1200);
  }

  function logFields(order) {
    if (!order) return null;
    const facts = summary(order);
    const fields = Object.fromEntries(Object.entries(labels).flatMap(([field, label]) => {
      if (field === "photos") return [];
      return [[label, logValue(field, order[field])]];
    }));
    if (facts.needsReceipt) {
      fields.预计净到账 = fields.实际净到账;
      fields.实际净到账 = null;
    }
    return { ...fields, 订单状态: facts.status, 买手支出: facts.expense == null ? null : facts.expense / 100,
      净到账: facts.needsReceipt || facts.netReceipt == null ? null : facts.netReceipt / 100, 结算日: facts.posted ? facts.settledDate : null,
      实物收回: returnHistory(order).map(row => row.date + " · " + row.units + " 件").join("\n"),
      售后流水: (order.adjustments ?? []).map(({ date, cents }) => `${date} ${cents < 0 ? "退款" : "补收"} ¥${(Math.abs(cents) / 100).toFixed(2)}`).join("\n"),
      盈亏: facts.profit == null ? null : facts.profit / 100, 小票数量: order.photos.length,
      小票资料: order.photos.map(photo => ({ assetId: photo.assetId, label: photo.name })), 关联原账单: order.matchedRows ?? [] };
  }

  function readLogs(archive, orderIds) {
    if (archive.version === 2 && (!Array.isArray(archive.operationLogs) || archive.operationLogs.length > 100000)) throw Error("买手操作日志格式无效");
    if (archive.transferHistory != null && !Array.isArray(archive.transferHistory)) throw Error("买手导入导出记录格式无效");
    const rows = new Map();
    function add(entry, transfer = false) {
      const eventType = entry?.type ?? entry?.kind;
      const type = Object.hasOwn(logTypes, eventType) ? logTypes[eventType] : "";
      if (typeof entry?.id !== "string" || !idPattern.test(entry.id) || !type || !Number.isFinite(Date.parse(entry.occurredAt)) || (!transfer && !Array.isArray(entry.changes))) throw Error("买手备份包含无效的历史记录");
      const id = `${transfer ? "buyer-transfer" : "buyer-log"}:${entry.id}`;
      const entityId = orderIds.has(entry.entityId) ? entry.entityId : "";
      const event = { id, version: 1, module: "buyer", type, source: "import", historical: true, entityId,
        actor: "买手备份", occurredAt: new Date(entry.occurredAt).toISOString(), parentId: idPattern.test(entry.parentId || "") ? `buyer-log:${entry.parentId}` : "",
        title: transfer ? `买手${type === "export" ? "导出" : type === "restore" ? "恢复" : "导入"}记录` : clean(entry.title, 80) || "买手操作",
        entityName: clean(transfer ? entry.filename : entry.entityName, 180), businessDate: date(entry.businessDate),
        note: transfer ? [clean(entry.status, 40), clean(entry.note, 1200)].filter(Boolean).join(" · ") : "",
        changes: transfer ? Object.entries(entry.counts ?? {}).filter(([, value]) => Number.isSafeInteger(value)).map(([key, after]) => ({ field: clean(key, 40), before: null, after }))
          : entry.changes.slice(0, 200).map(change => ({ field: Object.hasOwn(labels, change?.field) ? labels[change.field] : clean(change?.field, 80), before: logValue(change?.field, change?.before), after: logValue(change?.field, change?.after) })),
      };
      if (rows.has(id) && !scope.MiniOperation.equal(rows.get(id), event)) throw Error("买手备份中同一历史编号对应不同记录");
      rows.set(id, event);
    }
    for (const entry of archive.version === 2 ? archive.operationLogs : []) add(entry);
    for (const entry of archive.transferHistory ?? []) add(entry, true);
    const children = new Map();
    for (const event of rows.values()) {
      if (rows.has(event.parentId)) children.set(event.parentId, (children.get(event.parentId) || 0) + 1);
      else event.parentId = "";
    }
    for (const [id, count] of children) rows.get(id).childCount = count;
    return [...rows.values()];
  }

  async function read(archive, savedAssets, report = () => {}) {
    const native = !isBuyer(archive);
    const input = native ? archive.buyerOrders : archive.records;
    if (!Array.isArray(input) || (!native && ![1, 2].includes(archive.version))) throw Error("无法识别这份买手备份版本");
    const seen = new Set(), assets = new Map(), known = new Map(savedAssets.map(asset => [asset.id, asset]));
    const sourceAssets = new Map((archive.operationAssets ?? []).filter(isReceipt).map(asset => [asset.id, asset]));
    const orders = [];
    for (const [index, raw] of input.entries()) {
      if (typeof raw?.id !== "string" || !idPattern.test(raw.id) || seen.has(raw.id) || !clean(raw.name, 90) || !Array.isArray(raw.photos) || raw.photos.length > 5) throw Error("买手备份里有重复或不完整的订单");
      seen.add(raw.id);
      const photos = [];
      for (const photo of raw.photos) {
        if (native) {
          const asset = sourceAssets.get(photo?.assetId) || known.get(photo?.assetId);
          if (!asset || !isReceipt(asset)) throw Error(`找不到「${raw.name}」的小票原图`);
          if (!known.has(asset.id) && !assets.has(asset.id)) {
            await scope.MiniOperation.validateAsset(asset);
            assets.set(asset.id, asset);
          }
          photos.push({ name: clean(photo.name, 120) || "购入小票", assetId: asset.id });
        } else {
          const asset = await receiptAsset(photo?.dataUrl);
          if (!known.has(asset.id)) assets.set(asset.id, asset);
          photos.push({ name: clean(photo.name, 120) || "购入小票", assetId: asset.id });
        }
      }
      const order = normalize(raw, photos, native);
      if (native && raw.overlapPending) order.overlapPending = true;
      orders.push(order);
      report(index + 1, input.length);
      if ((index + 1) % 50 === 0) await new Promise(resolve => setTimeout(resolve, 0));
    }
    return { orders, assets, events: native ? [] : readLogs(archive, seen) };
  }

  function signature(order) {
    const { revision, updatedAt, receiptReviewed, receiptPending, overlapReviewed, overlapPending, matchedRows, checkedMatches, pendingParts, ...facts } = order;
    return facts;
  }

  const matchName = value => String(value ?? "").trim().toLocaleLowerCase();

  function paymentRows(orders) {
    return (orders ?? []).flatMap(order => {
      const facts = summary(order);
      const payments = [
        ["purchase", order.cost, order.purchaseDate, "买手购入"],
        ["freight", facts.freight, facts.freightDate, "买手运费"],
      ];
      return payments.filter(([kind, cents, paid]) => cents > 0 && paid && !pending(order, kind) && (kind !== "purchase" || !order.collectionId)).map(([kind, cents, paid, label]) => ({
        id: `buyer-payment:${order.id}:${kind}`, orderId: order.id, type: "payment", name: order.name, label,
        cents: -cents, date: paid,
      }));
    });
  }

  // Several sales can share an original batch. A legacy payment match still owns
  // the whole item because it has no independently verified unit allocation.
  function collectionOwners(orders) {
    const owners = new Map();
    for (const order of orders ?? []) {
      const keys = new Set(order.collectionId ? [String(order.collectionId)] : []);
      for (const row of order.matchedRows ?? []) {
        const encoded = /^collection:([^:]+):payment:/.exec(row)?.[1];
        if (encoded) try { keys.add(decodeURIComponent(encoded)); } catch { /* Invalid legacy reference. */ }
      }
      for (const id of keys) {
        if (!owners.has(id)) owners.set(id, []);
        owners.get(id).push(order);
      }
    }
    return owners;
  }

  function batchStock(item, orders = []) {
    const count = Number(item.quantity) || 1;
    const paid = scope.MiniCollectionLedger.totals(scope.MiniCollectionLedger.paymentRows(item)).paidNet;
    let sold = 0, returned = 0, allocated = 0, reserved = 0, reservedCost = 0;
    for (const order of orders) {
      const direct = order.collectionId === String(item.id);
      const units = direct ? order.collectionUnits ?? count : count;
      const cost = direct ? order.cost ?? 0 : paid;
      if (order.sold) {
        const back = direct ? order.returnedUnits || 0 : 0;
        returned += back;
        sold += units - back;
        allocated += cost - (direct ? returnedCost(order) : 0);
      } else {
        reserved += units;
        reservedCost += cost;
      }
    }
    return { count, paid, sold, returned, allocated, reserved, remaining: paid - allocated,
      available: count - sold - reserved, availableCost: paid - allocated - reservedCost };
  }

  // A refund alone does not release stock. Split cost in cents within this
  // particular sale, leaving rounding differences with the units kept.
  function returnedCost(order) {
    if (!order.sold || !order.collectionId || !order.returnedUnits || !order.cost) return 0;
    if (!Number.isSafeInteger(order.collectionUnits ?? 1) || !Number.isSafeInteger(order.returnedUnits)
        || !Number.isSafeInteger(order.cost) || order.returnedUnits < 1 || order.returnedUnits > (order.collectionUnits ?? 1)) return 0;
    const units = BigInt(order.collectionUnits ?? 1);
    return Number((BigInt(order.cost) * BigInt(order.returnedUnits) + units / 2n) / units);
  }

  // When re-opening a sale, its returned units may already be sold again.
  // The original gross allocation must remain editable without adding new stock.
  function orderCapacity(item, others, current) {
    const stock = batchStock(item, others);
    if (current?.collectionId === String(item.id) && current.returnedUnits) {
      stock.available = Math.max(stock.available, current.collectionUnits ?? stock.count);
      stock.availableCost = Math.max(stock.availableCost, current.cost);
    }
    return stock;
  }

  // Preserve earlier decisions against the actual row and amount, never a fuzzy name alone.
  const paymentKey = (name, date, cents) => JSON.stringify([matchName(name), date, cents]);
  const separateKey = row => JSON.stringify([row.id, row.date, row.cents]);
  function paymentConflicts(rows) {
    const index = new Map();
    for (const row of rows) {
      if (row.type !== "payment" || !row.date || !row.name || row.cents >= 0) continue;
      const key = paymentKey(row.name, row.date, -row.cents);
      if (!index.has(key)) index.set(key, []);
      index.get(key).push(row);
    }
    return rows.flatMap(expense => {
      if (expense.type !== "manual" || expense.category !== "收藏") return [];
      const matches = index.get(paymentKey(expense.name, expense.date, -expense.cents)) ?? [];
      return matches.filter(payment => !expense.separatePayments?.includes?.(separateKey(payment)))
        .map(payment => ({ expense, payment }));
    });
  }

  function duplicateReview(orders, rows) {
    const owners = collectionOwners(orders);
    const receipts = [];
    const posted = new Set(rows.filter(row => row.type === "buyer-order" && row.parts?.some(p => p.revenue > 0)).map(row => row.sourceId));
    for (const row of rows) {
      if (row.type !== "sale" || row.cents <= 0) continue;
      for (const order of owners.get(String(row.recordId)) ?? []) {
        if (!order.sold || !posted.has(order.id) || order.matchedRows?.includes(row.id)) continue;
        const facts = summary(order);
        if (facts.receipt == null || !facts.receiptDate || order.checkedMatches?.includes(matchKey({ ...row, part: "sale" }))) continue;
        receipts.push({ row, order, facts });
      }
    }
    return { receipts, payments: paymentConflicts(rows) };
  }

  function matchingPart(order, facts, row) {
    if (matchName(row.name) !== matchName(order.name) || !row.date) return "";
    if (row.type === "manual" && row.category !== "收藏") return "";
    if (row.type === "manual" || row.type === "payment") {
      if (!order.collectionId && row.date === order.purchaseDate && row.cents === -order.cost) return "purchase";
      if (row.type === "manual" && row.date === facts.freightDate && row.cents === -facts.freight) return "freight";
      if (!order.collectionId && row.type === "manual" && row.date === order.purchaseDate && row.cents === -facts.expense) return "total";
    }
    if (row.type === "sale" && row.date === facts.receiptDate && row.cents === facts.receipt && !facts.needsReceipt) return "sale";
    return "";
  }

  function candidates(order, facts, nameRows) {
    return nameRows.flatMap(row => {
      const part = matchingPart(order, facts, row);
      return part ? [{ id: String(row.id), date: row.date, label: row.label, cents: row.cents, part }] : [];
    });
  }

  const matchKey = row => JSON.stringify([row.id, row.date, row.cents, row.part]);
  function sourceRows(snapshot) {
    const ledger = scope.MiniCollectionLedger;
    return ledger.project(snapshot.records, snapshot.lifeRecords, true, paymentRows(snapshot.buyerOrders))
      .filter(row => row.sourceType === "collection" || row.category === "收藏");
  }

  // Recheck after a save from either side, including a restore or a concurrent edit.
  function pending(order, part) {
    return order.overlapPending && !order.overlapReviewed && (!order.pendingParts || order.pendingParts.includes(part));
  }

  function disputedParts(matches) {
    return [...new Set(matches.flatMap(row => row.part === "total" ? ["purchase", "freight"] : [row.part]))].sort();
  }

  function invalidItem(order, item, totalCost) {
    if (!order.collectionId) return false;
    if (!item) return true;
    const count = Number(item.quantity) || 1;
    const cost = totalCost ?? scope.MiniCollectionLedger.totals(scope.MiniCollectionLedger.paymentRows(item)).paidNet;
    const units = order.collectionUnits ?? count;
    return !Number.isSafeInteger(units) || units < 1 || units > count || (order.returnedUnits || 0) > units || order.cost == null
      || (units < count ? order.cost > cost || cost > 0 && order.cost === cost : cost !== order.cost);
  }

  function reconcile(snapshot, independent) {
    if (!snapshot.buyerOrders?.length) return snapshot;
    const rows = sourceRows(snapshot);
    const byName = new Map(), records = new Map(snapshot.records.map(item => [String(item.id), item]));
    for (const row of rows) {
      const key = matchName(row.name);
      if (!byName.has(key)) byName.set(key, []);
      byName.get(key).push(row);
    }
    let changed = false;
    const buyerOrders = snapshot.buyerOrders.map(order => {
      const matches = candidates(order, summary(order), byName.get(matchName(order.name)) ?? []);
      const source = records.get(order.collectionId);
      const invalidSource = invalidItem(order, source);
      const outdated = order.matchedRows?.filter(id => !matches.some(row => row.id === id &&
        (!order.checkedMatches?.length || order.checkedMatches.includes(matchKey(row))))) ?? [];
      const stale = outdated.length > 0;
      const known = new Set(order.checkedMatches);
      const separate = matches.filter(row => independent?.id === row.id && independent.orders.includes(order.id));
      if (separate.length) {
        changed = true;
        separate.forEach(row => known.add(matchKey(row)));
        order = { ...order, checkedMatches: [...known], overlapReviewed: !order.overlapPending, revision: order.revision + 1 };
      }
      const unresolved = matches.filter(row => !known.has(matchKey(row)) && !order.matchedRows?.includes(row.id));
      if (!invalidSource && !stale && (!unresolved.length || order.overlapReviewed && !order.checkedMatches)) return order;
      const pendingParts = disputedParts(unresolved);
      if (stale || invalidSource) {
        const prior = (order.checkedMatches || []).flatMap(key => {
          try {
            const [id, , , part] = JSON.parse(key);
            return outdated.includes(id) && ["purchase", "freight", "sale", "total"].includes(part) ? [{ part }] : [];
          } catch { return []; }
        });
        for (const kind of disputedParts(prior)) if (!pendingParts.includes(kind)) pendingParts.push(kind);
        if ((invalidSource || !prior.length) && !pendingParts.includes("purchase")) pendingParts.push("purchase");
      }
      if (order.overlapPending && !order.overlapReviewed && scope.MiniOperation.equal(order.pendingParts, pendingParts)) return order;
      changed = true;
      return { ...order, overlapPending: true, overlapReviewed: false, pendingParts, revision: order.revision + 1 };
    });
    checkLinks(buyerOrders, snapshot.records);
    return changed ? { ...snapshot, buyerOrders } : snapshot;
  }

  function preview(input, snapshot) {
    const saved = new Map((snapshot.buyerOrders ?? []).map(order => [order.id, order]));
    const ledgerRows = sourceRows(snapshot);
    const byName = new Map();
    for (const row of ledgerRows) {
      const key = matchName(row.name);
      if (!byName.has(key)) byName.set(key, []);
      byName.get(key).push(row);
    }
    return input.orders.map(order => {
      const before = saved.get(order.id);
      const same = before && scope.MiniOperation.equal(signature(before), signature(order));
      const previousLinks = before?.matchedRows ?? [];
      const matches = candidates(order, summary(order), byName.get(matchName(order.name)) ?? []);
      const carryLinks = !order.overlapPending && !order.overlapReviewed && Boolean(previousLinks.length || before?.checkedMatches?.length)
        && previousLinks.every(id => matches.some(match => match.id === id))
        && matches.every(row => previousLinks.includes(row.id) || before.checkedMatches?.includes(matchKey(row)));
      const overlaps = order.overlapReviewed || (same && before.overlapReviewed) || carryLinks ? [] : matches;
      return { order, before, same, useIncoming: !before || Boolean(same), confirmReceipt: Boolean(order.receiptReviewed || (same && before.receiptReviewed)),
        overlaps, selectedLinks: overlaps.length === 1 ? [overlaps[0].id] : [], resolveOverlap: "", carryLinks, carriedLinks: carryLinks ? previousLinks : [] };
    });
  }

  function accepted(entry) {
    if (!entry.useIncoming) return entry.before;
    const order = entry.same ? { ...entry.before } : { ...entry.order };
    if (!entry.same && entry.before) order.revision = Math.max(entry.before.revision + 1, order.revision);
    if (entry.confirmReceipt) {
      order.receiptReviewed = true;
      delete order.receiptPending;
    }
    if (entry.same && !order.overlapReviewed && entry.order.overlapReviewed) {
      order.overlapReviewed = true;
      order.matchedRows = entry.order.matchedRows ?? [];
      if (entry.order.checkedMatches) order.checkedMatches = entry.order.checkedMatches;
      delete order.overlapPending;
    }
    if (entry.carryLinks && !entry.same) {
      order.overlapReviewed = true;
      order.matchedRows = entry.carriedLinks;
      if (entry.before.checkedMatches) order.checkedMatches = entry.before.checkedMatches;
    }
    if (entry.overlaps.length && !order.overlapReviewed) {
      if (entry.resolveOverlap === "separate" || (entry.resolveOverlap === "link" && entry.selectedLinks.length)) {
        order.overlapReviewed = true;
        delete order.overlapPending;
        const selected = entry.resolveOverlap === "link" ? entry.overlaps.filter(row => entry.selectedLinks.includes(row.id)) : [];
        const parts = selected.flatMap(row => row.part === "total" ? ["purchase", "freight"] : [row.part]);
        if (new Set(parts).size < parts.length) throw Error("同一项收付只能合并一笔原账单，请分别核对");
        order.matchedRows = selected.map(row => row.id);
        order.checkedMatches = entry.overlaps.map(matchKey);
      } else {
        order.overlapPending = true;
        order.pendingParts = disputedParts(entry.overlaps.filter(row =>
          !order.checkedMatches?.includes(matchKey(row)) && !order.matchedRows?.includes(row.id)));
      }
    }
    if (!order.overlapPending) delete order.pendingParts;
    return order;
  }

  function checkLinks(orders, records) {
    const linked = new Set();
    const owners = collectionOwners(orders);
    const items = new Map(records.map(item => [String(item.id), item]));
    for (const order of orders) {
      for (const id of order.matchedRows ?? []) {
        if (linked.has(id)) throw Error("同一笔原账单已关联到多个买手订单，请在收藏账单核对");
        linked.add(id);
      }
    }
    for (const [id, group] of owners) {
      if (group.length < 2) continue;
      if (group.some(order => order.collectionId !== id)) throw Error("原藏品付款已关联其他订单，请先解除合并");
      const item = items.get(id);
      if (!item) throw Error("找不到分批出售的原藏品，请先恢复藏品记录");
      const stock = batchStock(item, group);
      if (group.some(order => invalidItem(order, item, stock.paid))) throw Error("分批出售的原藏品或成本已变化，请核对关联订单");
      if (stock.available < 0 || stock.availableCost < 0 ||
          (stock.available === 0) !== (stock.availableCost === 0) && stock.paid > 0)
        throw Error("原藏品已关联其他订单，请核对剩余件数和可分配成本");
    }
  }

  function withOrder(snapshot, order) {
    const orders = new Map((snapshot.buyerOrders ?? []).map(row => [row.id, row]));
    orders.set(order.id, order);
    const buyerOrders = [...orders.values()];
    checkLinks(buyerOrders, snapshot.records);
    return { ...snapshot, buyerOrders };
  }

  function liveOrder(raw, photos, before, snapshot) {
    if (raw.sold && raw.collectionId && raw.returnedUnits && (!raw.stockReturns ||
        (before && before.returnedUnits !== raw.returnedUnits && scope.MiniOperation.equal(before.stockReturns, raw.stockReturns)))) {
      raw = { ...raw, stockReturns: planReturns(raw, before) };
    }
    const order = normalize(raw, photos, false);
    const dateError = receiptDateError(order);
    if (dateError) throw Error(dateError[1]);
    const item = order.collectionId && snapshot.records.find(row => String(row.id) === order.collectionId);
    if (item && order.collectionUnits == null) {
      if (before?.collectionId === order.collectionId) order.collectionUnits = before.collectionUnits ?? Number(item.quantity ?? 1);
      else if (Number(item.quantity ?? 1) === 1) order.collectionUnits = 1;
      else throw Error("请填写本单成交件数");
    }
    if (!idPattern.test(order.id) || !order.name || photos.length > 5) throw Error("请填写有效的买手订单");
    if (before && scope.MiniOperation.equal(signature(before), signature(order)) && !(raw.receiptReviewed && !before.receiptReviewed)) return before;
    const payoutChanged = order.payoutDate && (!before || before.payoutDate !== order.payoutDate || before.payoutAmount !== order.payoutAmount);
    if (raw.receiptReviewed === true || !raw.receiptPending && !payoutChanged && before?.receiptReviewed) order.receiptReviewed = true;
    if (order.receiptReviewed) delete order.receiptPending;
    if (order.collectionId && (order.collectionId !== before?.collectionId || order.cost !== before?.cost || order.collectionUnits !== before?.collectionUnits || order.returnedUnits !== before?.returnedUnits
        || order.sold && !before?.sold || order.sold && item?.status === "已卖出" && !before?.matchedRows?.length)) {
      if (!item || item.archived || item.status !== "已入库" || invalidItem(order, item))
        throw Error("藏品资料已变化，请重新选择原藏品并核对成本");
      // Re-read the other orders on every save/retry, not only when the form opened.
      const others = collectionOwners((snapshot.buyerOrders ?? []).filter(row => row.id !== order.id)).get(order.collectionId);
      const stock = orderCapacity(item, others, before);
      const units = order.collectionUnits ?? stock.count;
      if (!before || before.collectionId !== order.collectionId || units !== (before.collectionUnits ?? stock.count) || before.cost !== order.cost) {
        if (units > stock.available || order.cost > stock.availableCost ||
            (units === stock.available ? order.cost !== stock.availableCost : stock.availableCost > 0 && order.cost === stock.availableCost))
          throw Error("原藏品已关联其他订单，请核对剩余件数和可分配成本");
      }
    }
    const facts = summary(order);
    const previous = before && summary(before);
    const samePayment = before && order.name === before.name && order.purchaseDate === before.purchaseDate
      && order.dealDate === before.dealDate && facts.receipt === previous.receipt && facts.expense === previous.expense
      && facts.settledDate === previous.settledDate && facts.receiptDate === previous.receiptDate;
    if (samePayment && before.overlapReviewed && !before.matchedRows?.length && !before.checkedMatches) {
      order.overlapReviewed = true;
      if (before.checkedMatches) order.checkedMatches = before.checkedMatches;
    }
    // Carry explicit choices through later shipment/settlement edits. Reopen only the changed payments.
    if (before?.checkedMatches && order.collectionId === before.collectionId) {
      order.checkedMatches = before.checkedMatches;
      order.matchedRows = before.matchedRows ?? [];
      order.overlapReviewed = true;
    }
    const [entry] = preview({ orders: [order] }, snapshot);
    entry.useIncoming = true;
    const result = accepted(entry);
    return reconcile({ ...snapshot, buyerOrders: [result] }).buyerOrders[0];
  }

  function reviewOptions(order, snapshot) {
    const [entry] = preview({ orders: [order] }, snapshot);
    return entry.overlaps;
  }

  function reviewOrder(order, snapshot, { receipt, choice, links }) {
    const [entry] = preview({ orders: [order] }, snapshot);
    const facts = summary(order);
    if (receipt && facts.needsReceipt) entry.confirmReceipt = true;
    if (facts.needsOverlap && choice === "link") {
      const valid = new Set(entry.overlaps.map(row => row.id));
      if (!links.length || !links.every(id => valid.has(id))) throw Error("请选择已确认重复的原账单");
      entry.resolveOverlap = choice;
      entry.selectedLinks = [...new Set(links)];
    } else if (facts.needsOverlap && choice === "separate") {
      entry.resolveOverlap = choice;
    }
    const next = accepted(entry);
    if (entry.resolveOverlap && !entry.overlaps.length) {
      next.overlapReviewed = true;
      next.matchedRows = [];
      next.checkedMatches = [];
      delete next.overlapPending;
    }
    if (choice === "separate" && invalidItem(next, snapshot.records.find(item => String(item.id) === next.collectionId))) delete next.collectionId;
    if (!next.overlapPending) delete next.pendingParts;
    if (scope.MiniOperation.equal(next, order)) throw Error("请选择到账或重复账单的核对结果");
    return withOrder(snapshot, { ...next, revision: order.revision + 1, updatedAt: Date.now() });
  }

  function unlinkOrder(order, snapshot) {
    const checkedMatches = candidates(order, summary(order), sourceRows(snapshot)).map(matchKey);
    const next = { ...order, matchedRows: [], checkedMatches, overlapReviewed: true, revision: order.revision + 1, updatedAt: Date.now() };
    delete next.overlapPending;
    delete next.pendingParts;
    return withOrder(snapshot, next);
  }

  function totals(entries) {
    const result = { added: 0, updated: 0, duplicate: 0, retained: 0, pending: 0, posted: 0, expense: 0, income: 0, profit: 0, photos: 0 };
    for (const entry of entries) {
      const order = accepted(entry);
      if (!entry.useIncoming) { result.retained++; continue; }
      result.photos += entry.order.photos.length;
      if (!entry.before) result.added++;
      else if (!scope.MiniOperation.equal(entry.before, order)) result.updated++;
      else { result.duplicate++; continue; }
      const facts = summary(order);
      if (facts.posted) {
        result.posted++;
        result.expense += facts.expense;
        result.income += facts.netReceipt;
        result.profit += facts.profit;
      } else result.pending++;
    }
    return result;
  }

  function apply(input, entries, planned) {
    const next = new Map((planned.snapshot.buyerOrders ?? []).map(order => [order.id, order]));
    const referenced = new Set();
    const rows = entries.map(entry => {
      const order = accepted(entry);
      const status = !entry.useIncoming ? "retained" : !entry.before ? "added" : scope.MiniOperation.equal(entry.before, order) ? "duplicate" : "updated";
      if (entry.useIncoming) {
        next.set(order.id, order);
        for (const photo of order.photos) referenced.add(photo.assetId);
      }
      const facts = summary(order);
      return { name: order.name, status, detail: `${facts.status}${order.archived ? " · 已归档" : ""} · ${order.photos.length} 张小票` };
    });
    checkLinks([...next.values()], planned.snapshot.records);
    planned.snapshot.buyerOrders = [...next.values()];
    planned.importedAssets.push(...[...input.assets.values()].filter(asset => referenced.has(asset.id)));
    planned.receipt.present.buyer = true;
    planned.receipt.rows.buyer = rows;
    planned.receipt.buyerSummary = totals(entries);
  }

  function ledgerRows(orders, original) {
    const byId = new Map(original.map(row => [String(row.id), row]));
    const linked = new Set();
    const buyer = orders.flatMap(order => {
      const facts = summary(order);
      // Keep collection cash on its original dates, even when installments span years.
      // A linked manual voucher is replaced immediately, independent of settlement.
      const matched = new Set();
      for (const id of order.matchedRows ?? []) {
        const row = byId.get(id);
        const part = row && matchingPart(order, facts, row);
        if (!part || pending(order, part)) continue;
        if (row.type === "manual") linked.add(id);
        else matched.add(part);
      }
      const skipPurchase = order.collectionId || matched.has("purchase") || pending(order, "purchase");
      const skipReceipt = matched.has("sale") || pending(order, "sale") || facts.needsReceipt;
      const { freight, freightDate, posted, receipt, receiptDate, settledDate } = facts;
      const earlyWechat = order.channel === "both" && order.wechatDate && order.wechatAmount > 0
        && (receipt == null || order.wechatAmount <= receipt) ? order.wechatAmount : 0;
      const parts = [
        ...(!skipPurchase && order.cost > 0 ? [{ date: order.purchaseDate || "", payment: order.cost, kind: "购入" }] : []),
        ...(freight > 0 && !pending(order, "freight") ? [{ date: freightDate || "", payment: freight, kind: "运费" }] : []),
        ...(earlyWechat && !matched.has("sale") && !pending(order, "sale") ? [{ date: order.wechatDate, revenue: earlyWechat, kind: "微信收款" }] : []),
        ...(!skipReceipt && receiptDate && receipt != null ? [{ date: receiptDate, revenue: receipt - earlyWechat, kind: "到账" }] : []),
        ...(posted ? [{ date: settledDate, profit: matched.has("sale") ? -freight : receipt - facts.expense - facts.restoredCost, kind: "确认盈亏" }] : []),
        ...(posted && facts.restoredCost && !matched.has("sale") ? facts.restorations.map(({ date, cents }) => ({ date, profit: cents, kind: "收回库存成本" })) : []),
        ...(order.adjustments ?? []).flatMap(({ date, cents }) => [
          { date, revenue: cents > 0 ? cents : 0, buyerRefund: cents < 0 ? -cents : 0 },
          ...(posted ? [{ date: date < settledDate ? settledDate : date, profit: cents }] : []),
        ]),
      ];
      if (!parts.length) return [];
      const booked = parts.filter(p => p.profit != null);
      return [{ id: `buyer:${order.id}`, sourceType: "buyer", sourceId: order.id, type: "buyer-order", category: "收藏", name: order.name,
        buyer: order.buyer, tracking: order.tracking, channel: order.channel, orderStatus: facts.status,
        date: parts.map(part => part.date).sort().at(-1), profitDate: posted ? settledDate : "", label: "买手订单",
        note: [channels[order.channel] || "买手", order.afterSale && "售后待处理", parts.some(part => !part.date) && "有款项待补日期", order.collectionId && "购入见原藏品", !posted && "待结算"].filter(Boolean).join(" · "),
        cents: facts.profit, parts, expenseCents: parts.reduce((sum, part) => sum + (part.payment ?? 0), 0),
        incomeCents: parts.reduce((sum, part) => sum + (part.revenue ?? 0) - (part.buyerRefund ?? 0), 0), profitCents: booked.length ? booked.reduce((sum, p) => sum + p.profit, 0) : null,
        estimatedProfit: facts.estimatedProfit }];
    });
    return [...original.filter(row => !linked.has(String(row.id))), ...buyer];
  }

  scope.MiniBuyerBackup = { isBuyer, hasOrders, isReceipt, validPhoto, receiptAsset, read, preview, apply, totals, summary, ledgerRows, paymentRows, channels, modes,
    logFields, planReturns, returnHistory, receiptDateError, receiptProgress, pendingReceipt, taskCounts, collectionOwners, batchStock, orderCapacity, paymentConflicts, separateKey, duplicateReview, liveOrder, withOrder, reconcile, reviewOptions, reviewOrder, unlinkOrder };
})(globalThis);
