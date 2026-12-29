(function (scope) {
  "use strict";

  const idPattern = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
  const channels = { xianyu: "闲鱼", wechat: "微信", both: "闲鱼＋微信" };
  const modes = { collect: "到付", shared: "半包", included: "包邮" };
  const dates = ["purchaseDate", "dealDate", "shippedDate", "confirmedDate", "wechatDate", "payoutDate", "sellerPostageDate"];
  const amounts = { cost: "购入费用", price: "成交价", postageQuote: "另收邮费", expectedPostage: "预计自付运费", expectedFee: "平台手续费", courierTotal: "快递总价", sellerPostage: "卖家实付运费", buyerPostage: "买家承担运费", wechatAmount: "微信实收", payoutAmount: "实际净到账" };
  const textFields = { name: 90, store: 100, buyer: 80, recipient: 80, phone: 40, address: 500, carrier: 60, tracking: 90, note: 1200 };
  const labels = { ...amounts, name: "商品名", store: "购入店铺", buyer: "买家", recipient: "收件人", phone: "手机号", address: "收货地址", carrier: "快递公司", tracking: "运单号", note: "备注", purchaseDate: "购入日期", dealDate: "成交日期", shippedDate: "发货日期", confirmedDate: "确认收货日期", wechatDate: "微信收款日期", payoutDate: "到账日期", sold: "已成交", archived: "已归档", afterSale: "售后待处理", photos: "购入小票", channel: "交易渠道", mailMode: "邮寄方式", feeBasis: "手续费来源", payoutBasis: "净到账来源", wechatState: "微信收款状态" };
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
    if (native && raw.receiptReviewed === true) order.receiptReviewed = true;
    if (native && raw.overlapReviewed === true) order.overlapReviewed = true;
    if (native && Array.isArray(raw.matchedRows)) order.matchedRows = [...new Set(raw.matchedRows.filter(id => typeof id === "string" && id.length <= 500))];
    return order;
  }

  function summary(order) {
    const wechat = order.channel === "wechat";
    const paid = order.wechatState === "received";
    const receipt = wechat ? (paid ? order.wechatAmount : null) : order.payoutAmount;
    const receiptDate = wechat ? (paid ? order.wechatDate : "") : order.payoutDate;
    const freightDate = order.sellerPostageDate || order.shippedDate;
    const settledDate = [receiptDate, order.confirmedDate, order.purchaseDate, (order.sellerPostage || 0) > 0 ? freightDate : ""].filter(Boolean).sort().at(-1) || "";
    const freight = order.sellerPostage ?? (order.shippingBasis === "by-method" && order.mailMode === "collect" ? 0 : null);
    const expense = order.cost == null || freight == null ? null : order.cost + freight;
    const estimatedFreight = freight ?? order.expectedPostage ?? (order.mailMode === "collect" ? 0 : null);
    const expectedIncome = wechat && paid && order.wechatAmount != null ? order.wechatAmount
      : order.price == null ? null : order.price + (order.postageQuote ?? 0) - (wechat ? 0 : order.expectedFee ?? 0);
    const estimatedProfit = order.sold && expectedIncome != null && order.cost != null && estimatedFreight != null
      ? expectedIncome - order.cost - estimatedFreight : null;
    const complete = order.sold && order.shippedDate && order.confirmedDate && receiptDate && receipt != null && expense != null;
    const needsReceipt = Boolean(complete && !wechat && order.payoutBasis === "calculated" && order.feeBasis === "xianyu-estimate" && !order.receiptReviewed);
    const needsOverlap = Boolean(order.overlapPending && !order.overlapReviewed);
    const posted = Boolean(complete && !needsReceipt && !needsOverlap);
    const adjustments = order.adjustments ?? [];
    const netReceipt = receipt == null ? null : receipt + adjustments.reduce((sum, entry) => sum + entry.cents, 0);
    const status = needsOverlap || needsReceipt || order.afterSale ? "待核对" : posted ? "已结算" : !order.sold ? (order.history.length ? "已取消" : "待卖出")
      : !order.shippedDate ? "待发货" : !order.confirmedDate ? "待确认" : receipt == null || !receiptDate ? "待到账" : "待核对";
    return { expense, receipt, netReceipt, receiptDate, settledDate, freight, freightDate, estimatedProfit, needsReceipt, needsOverlap, posted, status, profit: posted ? netReceipt - expense : null };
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
    return { ...fields, 订单状态: facts.status, 买手支出: facts.expense == null ? null : facts.expense / 100,
      净到账: facts.netReceipt == null ? null : facts.netReceipt / 100, 结算日: facts.posted ? facts.settledDate : null,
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
    const { revision, updatedAt, receiptReviewed, overlapReviewed, overlapPending, matchedRows, ...facts } = order;
    return facts;
  }

  const matchName = value => String(value ?? "").trim().toLocaleLowerCase();

  function paymentRows(orders) {
    return (orders ?? []).flatMap(order => {
      const facts = summary(order);
      if (facts.needsOverlap) return [];
      const payments = [
        ["purchase", order.cost, order.purchaseDate, "买手购入"],
        ["freight", facts.freight, facts.freightDate, "买手运费"],
      ];
      return payments.filter(([, cents, paid]) => cents > 0 && (paid || facts.posted)).map(([kind, cents, paid, label]) => ({
        id: `buyer-payment:${order.id}:${kind}`, orderId: order.id, type: "payment", name: order.name, label,
        cents: -cents, date: paid || facts.settledDate,
      }));
    });
  }

  function candidates(order, facts, nameRows) {
    const dated = [order.purchaseDate, order.dealDate, order.confirmedDate, facts.receiptDate].filter(Boolean);
    const matching = nameRows.filter(row => dated.includes(row.date));
    const overlaps = matching.filter(row => row.type === "manual" ? row.cents < 0 && (row.cents === -facts.expense || row.cents === -order.cost)
      : row.type === "payment" && row.cents === -order.cost || row.type === "sale" && row.cents === facts.receipt);
    return overlaps.map(row => ({ id: String(row.id), date: row.date, label: row.label, cents: row.cents }));
  }

  function preview(input, snapshot) {
    const saved = new Map((snapshot.buyerOrders ?? []).map(order => [order.id, order]));
    const ledgerRows = scope.MiniCollectionLedger.project(snapshot.records, snapshot.lifeRecords, true, paymentRows(snapshot.buyerOrders));
    const byName = new Map(), byId = new Map(ledgerRows.map(row => [String(row.id), row]));
    for (const row of ledgerRows.filter(row => row.category === "收藏")) {
      const key = matchName(row.name);
      if (!byName.has(key)) byName.set(key, []);
      byName.get(key).push(row);
    }
    return input.orders.map(order => {
      const before = saved.get(order.id);
      const same = before && scope.MiniOperation.equal(signature(before), signature(order));
      const previousLinks = before?.matchedRows ?? [];
      const matches = candidates(order, summary(order), byName.get(matchName(order.name)) ?? []);
      const carryLinks = !order.overlapReviewed && previousLinks.length > 0 && previousLinks.every(id => matches.some(match => match.id === id));
      const overlaps = order.overlapReviewed || (same && before.overlapReviewed) || carryLinks ? [] : matches;
      if (overlaps === matches) {
        for (const id of previousLinks) {
          const row = byId.get(id);
          if (row && !matches.some(match => match.id === id)) matches.push({ id, date: row.date, label: row.label, cents: row.cents });
        }
      }
      return { order, before, same, useIncoming: !before || Boolean(same), confirmReceipt: Boolean(order.receiptReviewed || (same && before.receiptReviewed)),
        overlaps, selectedLinks: overlaps.length === 1 ? [overlaps[0].id] : [], resolveOverlap: "", carriedLinks: carryLinks ? previousLinks : [] };
    });
  }

  function accepted(entry) {
    if (!entry.useIncoming) return entry.before;
    const order = entry.same ? { ...entry.before } : { ...entry.order };
    if (!entry.same && entry.before) order.revision = Math.max(entry.before.revision + 1, order.revision);
    if (entry.confirmReceipt) order.receiptReviewed = true;
    if (entry.same && !order.overlapReviewed && entry.order.overlapReviewed) {
      order.overlapReviewed = true;
      order.matchedRows = entry.order.matchedRows ?? [];
      delete order.overlapPending;
    }
    if (entry.carriedLinks.length && !entry.same) {
      order.overlapReviewed = true;
      order.matchedRows = entry.carriedLinks;
    }
    if (entry.overlaps.length && !order.overlapReviewed) {
      if (entry.resolveOverlap === "separate" || (entry.resolveOverlap === "link" && entry.selectedLinks.length)) {
        order.overlapReviewed = true;
        delete order.overlapPending;
        if (entry.resolveOverlap === "link") order.matchedRows = entry.selectedLinks;
      } else order.overlapPending = true;
    }
    return order;
  }

  function checkLinks(orders) {
    const linked = new Set();
    for (const order of orders) {
      if (!summary(order).posted) continue;
      for (const id of order.matchedRows ?? []) {
        if (linked.has(id)) throw Error("同一笔原账单已关联到多个买手订单，请在收藏账单核对");
        linked.add(id);
      }
    }
  }

  function withOrder(snapshot, order) {
    const orders = new Map((snapshot.buyerOrders ?? []).map(row => [row.id, row]));
    orders.set(order.id, order);
    const buyerOrders = [...orders.values()];
    checkLinks(buyerOrders);
    return { ...snapshot, buyerOrders };
  }

  function liveOrder(raw, photos, before, snapshot) {
    const order = normalize(raw, photos, false);
    if (!idPattern.test(order.id) || !order.name || photos.length > 5) throw Error("请填写有效的买手订单");
    if (before && scope.MiniOperation.equal(signature(before), signature(order))) return before;
    const payoutChanged = order.payoutDate && (!before || before.payoutDate !== order.payoutDate || before.payoutAmount !== order.payoutAmount);
    if (before?.receiptReviewed || payoutChanged) order.receiptReviewed = true;
    const facts = summary(order);
    const previous = before && summary(before);
    const samePayment = before && order.name === before.name && order.purchaseDate === before.purchaseDate
      && order.dealDate === before.dealDate && facts.receipt === previous.receipt && facts.expense === previous.expense
      && facts.settledDate === previous.settledDate && facts.receiptDate === previous.receiptDate;
    if (samePayment && before.overlapReviewed && !before.matchedRows?.length) order.overlapReviewed = true;
    const [entry] = preview({ orders: [order] }, snapshot);
    entry.useIncoming = true;
    return accepted(entry);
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
      delete next.overlapPending;
    }
    if (scope.MiniOperation.equal(next, order)) throw Error("请选择到账或重复账单的核对结果");
    return withOrder(snapshot, { ...next, revision: order.revision + 1, updatedAt: Date.now() });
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
    checkLinks(next.values());
    planned.snapshot.buyerOrders = [...next.values()];
    planned.importedAssets.push(...[...input.assets.values()].filter(asset => referenced.has(asset.id)));
    planned.receipt.present.buyer = true;
    planned.receipt.rows.buyer = rows;
    planned.receipt.buyerSummary = totals(entries);
  }

  function ledgerRows(orders, original) {
    const linked = new Set();
    const buyer = orders.flatMap(order => {
      const facts = summary(order);
      if (facts.needsOverlap) return [];
      if (facts.posted) for (const id of order.matchedRows ?? []) linked.add(id);
      const { freight, freightDate, posted, receipt, receiptDate, settledDate } = facts;
      const earlyWechat = order.channel === "both" && order.wechatDate && order.wechatAmount > 0
        && (receipt == null || order.wechatAmount <= receipt) ? order.wechatAmount : 0;
      const parts = [
        { date: order.purchaseDate || (posted ? settledDate : ""), payment: order.cost },
        { date: freightDate || (posted ? settledDate : ""), payment: freight },
        ...(earlyWechat ? [{ date: order.wechatDate, revenue: earlyWechat }] : []),
        { date: facts.needsReceipt ? "" : receiptDate, revenue: receipt == null ? null : receipt - earlyWechat },
        ...(posted ? [{ date: settledDate, profit: receipt - facts.expense }] : []),
        ...(order.adjustments ?? []).flatMap(({ date, cents }) => [
          { date, revenue: cents > 0 ? cents : 0, buyerRefund: cents < 0 ? -cents : 0 },
          ...(posted ? [{ date: date < settledDate ? settledDate : date, profit: cents }] : []),
        ]),
      ].filter(part => part.date && Object.entries(part).some(([key, value]) => key !== "date" && value != null));
      if (!parts.length) return [];
      return [{ id: `buyer:${order.id}`, sourceType: "buyer", sourceId: order.id, type: "buyer-order", category: "收藏", name: order.name,
        date: posted ? settledDate : parts.map(part => part.date).sort().at(-1), profitDate: posted ? settledDate : "", label: "买手订单",
        note: [channels[order.channel] || "买手", order.afterSale && "售后待处理", !posted && "待结算"].filter(Boolean).join(" · "),
        cents: facts.profit, parts, expenseCents: parts.reduce((sum, part) => sum + (part.payment ?? 0), 0),
        incomeCents: parts.reduce((sum, part) => sum + (part.revenue ?? 0) - (part.buyerRefund ?? 0), 0), profitCents: facts.profit,
        estimatedProfit: facts.estimatedProfit }];
    });
    return [...original.filter(row => !linked.has(String(row.id))), ...buyer];
  }

  scope.MiniBuyerBackup = { isBuyer, hasOrders, isReceipt, validPhoto, receiptAsset, read, preview, apply, totals, summary, ledgerRows, paymentRows, channels, modes,
    logFields, liveOrder, withOrder, reviewOptions, reviewOrder };
})(globalThis);
