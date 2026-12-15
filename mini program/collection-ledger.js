(function exposeCollectionLedger(scope) {
  "use strict";
  const I = scope.MiniInvestment;
  const version = 1;
  const archiveVersion = 6;
  const maxCents = 999999999999;
  const validCents = value => Number.isSafeInteger(value) && value >= 0 && value <= maxCents;
  const paymentKey = (record, id) => `collection:${encodeURIComponent(record.id)}:payment:${encodeURIComponent(id)}`;
  const saleKey = (record, id) => `collection:${encodeURIComponent(record.id)}:sale:${encodeURIComponent(id)}`;
  const forPeriod = (date, period) => !period || Boolean(date && date.startsWith(period));
  const activeRefunds = sale => (sale?.refunds || []).filter(refund => !refund.voided);
  const netReceipt = sale => sale?.actualAmountCents == null ? null
    : sale.actualAmountCents - activeRefunds(sale).reduce((sum, refund) => sum + refund.amountCents, 0);
  const saleClosed = sale => Boolean(sale?.closed || sale?.returned || sale?.voided);
  const isDefaultReceipt = sale => sale.dateSource === "legacy_default";
  const hasValue = (item, key) => item?.[key] != null && item[key] !== "";
  const refundLimit = sale => Math.max(sale.actualAmountCents ?? 0, sale.orderAmountCents ?? 0,
    sale.source === "preorder" ? 0 : sale.dealAmountCents ?? 0);
  const mergeConflict = (message, kind) => Object.assign(Error(message), { code: "MERGE_PAYMENT_CONFLICT", requiresDecision: true, kind });
  const revisedAt = previous => new Date(Math.max(Date.now(), (Date.parse(previous) || 0) + 1)).toISOString();

  function dateValue(value) {
    const text = String(value ?? "").trim();
    if (/^[1-9]\d{3}$/.test(text)) return text;
    if (/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(text)) return text;
    return I.dateValue(text);
  }

  function postedDate(input, earliest = "", today = I.today()) {
    if (!String(input ?? "").trim()) return "";
    const date = dateValue(input);
    if (!date || date > today || (earliest && date < earliest.slice(0, date.length))) {
      throw new Error("请核对实际到账或退款日期，可填写年、年月或完整日期");
    }
    return date;
  }

  function ordinarySale(record, id, source = "legacy_deal") {
    return { id, source, dealAmountCents: I.cents(record.soldPrice, true), dealDate: I.dateValue(record.soldDate || record.sale?.soldDate) };
  }

  const initialReceiptId = "initial";
  const receiptEntries = sale => sale.receipts ?? (sale.actualAmountCents == null ? [] : [{
    id: initialReceiptId, amountCents: sale.actualAmountCents, date: sale.actualDate || "", dateSource: sale.dateSource, editedAt: sale.receiptReviewedAt,
  }]);
  const activeReceipts = sale => receiptEntries(sale).filter(receipt => !receipt.voided);
  const receiptOrder = (a, b) => (a.date || "9999").localeCompare(b.date || "9999") || a.id.localeCompare(b.id);
  const laterDate = (...dates) => dates.filter(Boolean).sort().at(-1) || "";

  function receiptFields(receipts) {
    const active = receipts.filter(receipt => !receipt.voided).sort(receiptOrder);
    const first = active[0];
    return { receipts, actualAmountCents: first ? active.reduce((sum, entry) => sum + entry.amountCents, 0) : null,
      actualDate: first?.date || "", dateSource: first?.dateSource || "unknown", receiptCleared: !first };
  }

  function refundEarliest(sale) {
    return laterDate(sale.dealDate, activeReceipts(sale).sort(receiptOrder)[0]?.date);
  }

  function verifiedInitialPart(record, initial) {
    if (!initial || initial.id !== `initial-${record.id}` || !I.dateValue(initial.date)) return null;
    const matches = (record.legacyPayment?.parts || []).filter(part => part.date === initial.date
      && part.amountCents === I.cents(initial.amount) && part.type === initial.type);
    return matches.length === 1 ? matches[0] : null;
  }

  function reconcileLegacyParts(record, { useOriginalTotal = false } = {}) {
    const legacy = record.legacyPayment;
    const initial = record.payments?.find(payment => payment.id === `initial-${record.id}`);
    const part = verifiedInitialPart(record, initial);
    if (!part) return record;
    const recorded = I.cents(record.legacyPaid);
    const rest = legacy.parts.filter(entry => entry !== part);
    const priorAliases = initial.legacyAliases || [];
    const remainder = Math.max(0, recorded - (useOriginalTotal || !priorAliases.includes(part.id) ? part.amountCents : 0));
    const aliases = [...new Set([...priorAliases, part.id, legacy.id])];
    const payments = record.payments.map(payment => payment === initial ? { ...payment, legacyAliases: aliases } : payment);
    const next = { ...record, legacyPaid: remainder / 100, payments, legacyPayment: { ...legacy, parts: rest } };
    return { ...next, paid: I.paidCents(next) / 100 };
  }

  function possibleDuplicates(first, second, signature) {
    const firstIds = new Set(first.map(entry => String(entry.id)));
    const secondIds = new Set(second.map(entry => String(entry.id)));
    const left = new Set(first.filter(entry => !secondIds.has(String(entry.id))).map(signature));
    const right = new Set(second.filter(entry => !firstIds.has(String(entry.id))).map(signature));
    const matches = new Set([...left].filter(key => key && right.has(key)));
    return second.filter(entry => !firstIds.has(String(entry.id)) && matches.has(signature(entry))).map(entry => String(entry.id));
  }

  const paymentValues = payment => [payment.type, payment.date, I.cents(payment.amount)];
  const paymentSignature = payment => ["deposit", "purchase", "balance"].includes(payment.type) ? JSON.stringify(paymentValues(payment)) : "";
  const paymentEvidence = payment => JSON.stringify([...paymentValues(payment), Boolean(payment.settlesOrder)]);

  function possibleDuplicatePayments(first, second) {
    return possibleDuplicates(first || [], second || [], paymentSignature);
  }

  function mergePaymentAliases(first, second) {
    return [...new Map([...first, ...second].map(alias => [alias.id, alias])).values()];
  }

  function excludeKnownDuplicates(entries, other, aliasKey, evidence, conflict) {
    const aliases = new Map(other.flatMap(entry => (entry[aliasKey] || []).map(alias => [alias.id, { entry, alias }])));
    return entries.filter(entry => {
      const match = aliases.get(String(entry.id));
      if (!match) return true;
      if (match.alias.signature !== evidence(entry)) throw conflict();
      const reciprocal = entry[aliasKey]?.find(alias => alias.id === String(match.entry.id));
      if (!reciprocal) return false;
      // The devices agreed these IDs describe one payment but retained different copies.
      if (reciprocal.signature !== evidence(match.entry) || evidence(entry) !== evidence(match.entry)) throw conflict();
      return String(entry.id) < String(match.entry.id);
    });
  }

  function rememberPaymentChoices(selected, local, incoming) {
    const matches = new Set(possibleDuplicatePayments(local, incoming));
    const signatures = new Set(incoming.filter(payment => matches.has(String(payment.id))).map(paymentSignature));
    const localIds = new Set(local.map(payment => String(payment.id)));
    const incomingIds = new Set(incoming.map(payment => String(payment.id)));
    const kept = new Set(selected.map(payment => String(payment.id)));
    return selected.map(payment => {
      const signature = paymentSignature(payment);
      const samePayment = signatures.has(signature) && selected.filter(entry => paymentSignature(entry) === signature).length === 1;
      const discarded = samePayment ? [...local, ...incoming].filter(entry => !kept.has(String(entry.id)) && paymentSignature(entry) === signature
        && !(localIds.has(String(entry.id)) && incomingIds.has(String(entry.id)))) : [];
      const facts = discarded.flatMap(entry => [...(entry.paymentAliases || []), { id: String(entry.id), signature: paymentEvidence(entry) }]);
      const paymentAliases = mergePaymentAliases(payment.paymentAliases || [], facts).filter(alias => !kept.has(alias.id));
      const legacyAliases = [...new Set([...(payment.legacyAliases || []), ...discarded.flatMap(entry => entry.legacyAliases || [])])];
      if (!discarded.length && paymentAliases.length === (payment.paymentAliases || []).length) return payment;
      return { ...payment, paymentAliases, ...(legacyAliases.length ? { legacyAliases } : {}) };
    });
  }

  function suppressMatchedPayments(payments, other) {
    return excludeKnownDuplicates(payments, other, "paymentAliases", paymentEvidence,
      () => mergeConflict("已核对的重复付款资料不同，请重新核对金额、日期或结清状态", "collection-payment-overlap"));
  }

  function migrateRecord(record, today = I.today()) {
    const oldPayment = I.legacyExpense(record);
    const requiresPayment = oldPayment.cents > 0 && !record.legacyPayment;
    const requiresSale = record.status === "已卖出" && I.latestPreorderSale(record)?.status !== "confirmed"
      && !(record.saleTransactions || []).some(sale => !saleClosed(sale) || sale.closed && !sale.returned && !sale.voided)
      && I.cents(record.soldPrice, true) != null;
    const fixCancelledStock = record.status === "已入库" && record.preorderCancellation && !record.arrivalCompletedDate && !record.arrivalCompletedAt
      && record.saleTransactions?.some(sale => sale.source === "preorder" && sale.returned);
    const lastSale = record.saleTransactions?.findLast(sale => !sale.voided);
    const falseStock = record.status === "已入库" && !I.isPreorder(record) && lastSale?.closed && lastSale.returned === false;
    const corrected = reconcileLegacyParts(record);
    const sales = requiresSale ? [...(record.saleTransactions || []), ordinarySale(record, `legacy-sold:${record.id}`)] : record.saleTransactions;
    const year = today.slice(0, 4);
    const transactions = sales?.map(sale => {
      if (sale.source !== "legacy_deal" || saleClosed(sale) || sale.receiptCleared || sale.receiptReviewedAt || sale.actualAmountCents != null
        || !validCents(sale.dealAmountCents) || activeRefunds(sale).length || (sale.dealDate || "").slice(0, 4) > year) return sale;
      return { ...sale, actualAmountCents: sale.dealAmountCents, actualDate: year, dateSource: "legacy_default" };
    });
    const salesChanged = requiresSale || transactions?.some((sale, index) => sale !== sales[index]);
    if (!requiresPayment && !salesChanged && !fixCancelledStock && !falseStock) return corrected;
    return {
      ...corrected,
      ...(fixCancelledStock ? { status: "预定中" } : {}),
      ...(falseStock ? { status: "已卖出", sale: { status: "sold", soldDate: lastSale.dealDate || "" }, soldDate: lastSale.dealDate || "",
        soldPrice: (lastSale.dealAmountCents ?? lastSale.actualAmountCents ?? 0) / 100 } : {}),
      ...(requiresPayment ? { legacyPayment: { id: `legacy-paid:${record.id}`, dateSource: "legacy_purchase_date" } } : {}),
      ...(salesChanged ? { saleTransactions: transactions } : {}),
    };
  }

  function migrateSnapshot(snapshot, today = I.today()) {
    const records = snapshot.records.map(record => migrateRecord(record, today));
    return snapshot.collectionLedgerVersion === version && records.every((record, i) => record === snapshot.records[i])
      ? snapshot : { ...snapshot, collectionLedgerVersion: version, records };
  }

  function backupHistory(...lists) {
    const seen = new Set();
    return lists.flatMap(list => Array.isArray(list) ? list : []).filter(entry => {
      if (!entry || typeof entry.payload !== "string" || !Number.isFinite(Date.parse(entry.createdAt)) || seen.has(entry.payload)) return false;
      try { if (!Array.isArray(JSON.parse(entry.payload))) return false; }
      catch { return false; }
      seen.add(entry.payload);
      return true;
    }).sort((first, second) => Date.parse(second.createdAt) - Date.parse(first.createdAt)).slice(0, 10);
  }

  function syncSale(record, previous) {
    if (I.latestPreorderSale(record)?.status === "confirmed") return record;
    const sales = record.saleTransactions || [];
    const active = sales.findLast(sale => !saleClosed(sale));
    const lastSale = sales.findLast(sale => !sale.voided);
    if (record.status !== "已卖出") {
      if (previous?.status === "已卖出" && lastSale?.closed && !lastSale.returned) {
        throw new Error("这笔出售已退款，藏品的实际收回需要在交易时间线确认");
      }
      if (previous?.status !== "已卖出" || !active) return record;
      if (active.actualAmountCents != null) throw new Error("这笔售出已到账。请先登记真实退款，或撤回误记的到账资料");
      return { ...record, saleTransactions: sales.map(sale => sale === active ? { ...sale, voided: true } : sale) };
    }
    if (!active) {
      if (previous?.status === "已卖出" && lastSale?.closed && !lastSale.returned) return record;
      return { ...record, saleTransactions: [...sales, ordinarySale(record, `sale:${crypto.randomUUID()}`, "ordinary")] };
    }
    const deal = ordinarySale(record, active.id, active.source);
    if (deal.dealDate === active.dealDate && deal.dealAmountCents === active.dealAmountCents) return record;
    if (active.actualDate && deal.dealDate && active.actualDate < deal.dealDate.slice(0, active.actualDate.length)) {
      throw new Error("成交日期不能晚于这笔售出的实际到账日期");
    }
    return { ...record, saleTransactions: sales.map(sale => sale === active ? { ...sale, ...deal } : sale) };
  }

  function preorderSale(entry) {
    return { id: entry.id, source: "preorder", dealDate: entry.date, dealAmountCents: I.cents(entry.expectedAmount, true),
      actualAmountCents: I.cents(entry.actualAmount, true), actualDate: Object.hasOwn(entry, "actualDate") ? entry.actualDate : entry.confirmedDate || "",
      dateSource: Object.hasOwn(entry, "actualDate") ? entry.dateSource : "preorder_confirmation", receiptReviewedAt: entry.receiptReviewedAt,
      confirmedDate: entry.confirmedDate || "", refunds: entry.refunds || [], orderAmountCents: entry.orderAmountCents, saleStateChangedAt: entry.saleStateChangedAt,
      receipts: entry.receipts, receiptCleared: entry.receiptCleared, receiptPlanOpen: entry.receiptPlanOpen, receiptPlanUpdatedAt: entry.receiptPlanUpdatedAt };
  }

  function salesOf(record, { includePending = false } = {}) {
    const ordinary = (record.saleTransactions || []).filter(sale => !sale.voided);
    const entries = new Map(ordinary.map(sale => [String(sale.id), sale]));
    for (const sale of record.preorderSales || []) {
      const received = sale.status === "confirmed" || sale.actualAmount != null;
      if (!received && (!includePending || sale.status !== "pending")) continue;
      entries.set(String(sale.id), preorderSale(sale));
    }
    return [...entries.values()];
  }

  function salePaymentState(record) {
    const buyer = I.pendingPreorderSale(record);
    const sales = salesOf(record, { includePending: true });
    const sale = sales.findLast(entry => !saleClosed(entry)) || sales.at(-1);
    const received = sale?.actualAmountCents ?? null;
    const expected = sale?.dealAmountCents ?? I.cents(record.soldPrice, true) ?? 0;
    const open = !saleClosed(sale) && (Boolean(sale) || record.status === "已卖出");
    const remaining = open && (received == null || buyer || sale?.receiptPlanOpen) ? Math.max(0, expected - (received ?? 0)) : 0;
    const waitingForReceipt = open && (!buyer ? received == null || Boolean(sale?.receiptPlanOpen) && remaining > 0 : Boolean(buyer.buyerConfirmedDate) && (received == null || remaining > 0));
    return { sale, buyer, received, remaining, waitingForReceipt };
  }

  const canClearReceipt = sale => !saleClosed(sale) && !(sale.source === "preorder" && sale.confirmedDate) && !activeRefunds(sale).length;

  function storeReceipt(record, sale, fields) {
    const id = sale.id;
    if (sale.source === "preorder" && record.preorderSales?.some(item => item.id === id)) {
      const { actualAmountCents, ...metadata } = fields;
      return I.normalizeRecord({ ...record, preorderSales: record.preorderSales.map(entry => entry.id === id
        ? { ...entry, ...metadata, actualAmount: actualAmountCents == null ? null : actualAmountCents / 100 } : entry) });
    }
    return { ...record, saleTransactions: record.saleTransactions.map(entry => entry.id === id ? { ...entry, ...fields } : entry) };
  }

  function setReceipt(record, id, input, { clear = false, add = false, receiptId, today = I.today() } = {}) {
    const sale = salesOf(record, { includePending: true }).find(entry => entry.id === id);
    if (!sale) throw new Error("该售出记录已变化，请重新打开");
    if (clear && !canClearReceipt(sale)) throw new Error("请先核对已确认的预定售出或关联退款");
    if (add && saleClosed(sale)) throw new Error("这笔出售已结束，请先核对出售状态");
    const amountCents = clear ? null : I.moneyInput(input.amount, "实际到手金额", !add);
    const date = clear ? "" : postedDate(input.date, sale.dealDate, today);
    const editedAt = revisedAt(sale.receiptReviewedAt);
    let fields = { actualAmountCents: amountCents, actualDate: date, dateSource: date ? "actual" : "unknown", receiptCleared: clear };
    if (sale.receipts || add || clear && sale.actualAmountCents != null) {
      const entries = receiptEntries(sale);
      const key = receiptId || initialReceiptId;
      const current = entries.find(entry => entry.id === key);
      if (add && current) throw new Error("这笔到账已登记，请刷新后核对");
      if ((clear || !add && receiptId) && (!current || current.voided)) throw new Error("这笔到账已变化，请重新打开");
      const entry = clear ? { ...current, voided: true, editedAt } : { id: key, amountCents, date, dateSource: fields.dateSource, editedAt };
      fields = receiptFields(current ? entries.map(item => item === current ? entry : item) : [...entries, entry]);
    }
    if (input.partial === true || add || input.final === true || clear && sale.source !== "preorder") {
      fields.receiptPlanOpen = input.final !== true && fields.actualAmountCents < (sale.dealAmountCents ?? 0);
      fields.receiptPlanUpdatedAt = editedAt;
    }
    const nextSale = { ...sale, ...fields };
    const refunds = activeRefunds(sale);
    const refundSum = refunds.reduce((sum, refund) => sum + refund.amountCents, 0);
    if (fields.actualAmountCents != null && !validCents(fields.actualAmountCents) || sale.orderAmountCents != null && fields.actualAmountCents > sale.orderAmountCents
      || refundSum > refundLimit(nextSale) || refunds.some(refund => refund.date < refundEarliest(nextSale))
      || sale.closed && refundSum < fields.actualAmountCents) {
      throw new Error("实收金额或日期与已登记的买家退款冲突");
    }
    return storeReceipt(record, sale, { ...fields, receiptReviewedAt: editedAt });
  }

  function recordBuyerRefund(record, id, input, today = I.today()) {
    const sale = salesOf(record).find(entry => entry.id === id);
    if (!sale || sale.actualAmountCents == null || saleClosed(sale)) throw new Error("请先确认这笔售出到账，或核对是否已关闭");
    const date = postedDate(input.date, refundEarliest(sale), today);
    if (!I.dateValue(date)) throw new Error("请填写买家退款的实际日期");
    const amountCents = I.moneyInput(input.amount, "退款金额");
    const refunds = activeRefunds(sale);
    if (input.id && (sale.refunds || []).some(refund => refund.id === input.id)) throw new Error("这笔退款已登记，请刷新后核对");
    const orderAmountCents = hasValue(input, "orderAmount") ? I.moneyInput(input.orderAmount, "原订单总金额", true) : sale.orderAmountCents;
    if (orderAmountCents != null && orderAmountCents < sale.actualAmountCents) throw new Error("原订单总额不能低于实际到手金额");
    const total = refunds.reduce((sum, refund) => sum + refund.amountCents, amountCents);
    const next = { ...sale, ...(orderAmountCents != null ? { orderAmountCents } : {}) };
    if (total > refundLimit(next)) throw new Error("累计退款超过原订单成交金额，请核对原订单总额和实际退款");
    const preorder = sale.source === "preorder" && record.preorderSales?.some(entry => entry.id === id);
    const awaitingItem = preorder && !record.arrivalCompletedDate && !record.arrivalCompletedAt;
    const cancelledOrder = awaitingItem && Boolean(record.preorderCancellation);
    const closed = input.closeSale === true || input.returned === true || cancelledOrder && total === refundLimit(next);
    if (closed && total < sale.actualAmountCents) throw new Error("结束出售前，请核对累计实际退款是否已覆盖实收");
    if (closed && refunds.some(refund => refund.date > date)) throw new Error("结束出售的日期不能早于已有退款日期");
    const returned = closed && input.returned === true && !awaitingItem;
    const arrived = record.arrivalCompletedDate || record.arrivalCompletedAt?.slice(0, 10);
    if (returned && arrived && date < arrived) throw new Error("实际收回日期不能早于藏品实际到货日期");
    // Closing a preorder without recorded delivery cannot create stock.
    const releaseCost = closed && (returned || awaitingItem);
    const reference = String(input.reference || "").trim();
    if (reference.length > 80) throw new Error("退款凭证编号最多80个字符");
    if (reference && refunds.some(refund => refund.reference === reference)) throw new Error("这张退款凭证已登记");
    const refund = { id: input.id || crypto.randomUUID(), amountCents, date, ...(reference ? { reference } : {}),
      ...(returned ? { returned: true } : {}), ...(releaseCost ? { releaseCost: true } : {}) };
    next.refunds = [...(sale.refunds || []), refund];
    if (closed) {
      const unsettledCost = I.isPreorder(record) && Boolean(I.preorderBuyerConfirmationProblem(record));
      const costConfirmedDate = I.isPreorder(record) ? I.paymentCompletionDate(record) || record.paymentCompletedDate || "" : "";
      const status = awaitingItem ? "预定中" : returned ? "已入库" : "已卖出";
      return I.normalizeRecord({ ...record, status, sale: status === "已卖出" ? record.sale : null,
        soldPrice: status === "已卖出" ? record.soldPrice : null, soldDate: status === "已卖出" ? record.soldDate : "",
        ...(preorder ? { preorderSales: record.preorderSales.filter(entry => entry.id !== id) } : {}),
        saleTransactions: [...(record.saleTransactions || []).filter(entry => entry.id !== id), { ...next, closed: true, returned, unsettledCost, costConfirmedDate, saleStateChangedAt: revisedAt(sale.saleStateChangedAt),
          closureRefundId: refund.id, ...(preorder ? { preorderLifecycle: record.preorderSales.find(entry => entry.id === id) } : {}) }] });
    }
    if (preorder) return { ...record, preorderSales: record.preorderSales.map(entry => entry.id === id ? { ...entry, refunds: next.refunds, ...(orderAmountCents != null ? { orderAmountCents } : {}) } : entry) };
    return { ...record, saleTransactions: record.saleTransactions.map(entry => entry.id === id ? next : entry) };
  }

  function reopenRefundedSale(record, sale) {
    if (salesOf(record, { includePending: true }).some(other => other.id !== sale.id && (other.dealDate || "9999") >= (sale.dealDate || ""))) {
      throw new Error("藏品已有后续出售，请先核对后续交易再撤回整单退款");
    }
    const reopenedAt = revisedAt(sale.saleStateChangedAt);
    const refunds = sale.refunds.map(({ returned: _returned, releaseCost: _releaseCost, ...refund }) => refund);
    if (sale.source === "preorder" && sale.preorderLifecycle) {
      const current = sale.preorderLifecycle;
      const preorder = { ...current, refunds, receipts: sale.receipts, actualDate: sale.actualDate, actualAmount: sale.actualAmountCents / 100, orderAmountCents: sale.orderAmountCents,
        dateSource: sale.dateSource, receiptReviewedAt: sale.receiptReviewedAt, saleStateChangedAt: reopenedAt };
      return I.normalizeRecord({ ...record, status: current.status === "confirmed" ? "已卖出" : "预定中", preorderSales: [...(record.preorderSales || []), preorder],
        saleTransactions: (record.saleTransactions || []).filter(entry => entry.id !== sale.id) });
    }
    const status = sale.source === "preorder" && !sale.confirmedDate ? "预定中" : "已卖出";
    const next = { ...sale, refunds, closed: false, returned: false, stockReturnDate: "", costReleaseDate: "", closureRefundId: "", unsettledCost: false, saleStateChangedAt: reopenedAt };
    return I.normalizeRecord({ ...record, status, sale: status === "已卖出" ? { status: "sold", soldDate: sale.dealDate || "" } : null,
      soldDate: status === "已卖出" ? sale.dealDate || "" : "", soldPrice: status === "已卖出" ? (sale.dealAmountCents ?? sale.actualAmountCents) / 100 : null,
      saleTransactions: record.saleTransactions.map(entry => entry.id === sale.id ? next : entry) });
  }

  function correctBuyerRefund(record, saleId, refundId, input, today = I.today()) {
    const sale = salesOf(record).find(entry => entry.id === saleId);
    const original = activeRefunds(sale).find(entry => entry.id === refundId);
    if (!original) throw new Error("这笔退款已变化，请重新打开");
    const removing = input.voided === true;
    const date = removing ? original.date : postedDate(input.date, refundEarliest(sale), today);
    if (!I.dateValue(date)) throw new Error("请填写买家退款的实际日期");
    const arrived = record.arrivalCompletedDate || record.arrivalCompletedAt?.slice(0, 10);
    if (!removing && original.returned && arrived && date < arrived) throw new Error("实际收回日期不能早于藏品实际到货日期");
    const amountCents = removing ? original.amountCents : I.moneyInput(input.amount, "实际退款扣款");
    const reference = removing ? original.reference || "" : String(input.reference ?? original.reference ?? "").trim();
    const others = activeRefunds(sale).filter(entry => entry.id !== refundId);
    if (reference.length > 80) throw new Error("退款凭证编号最多80个字符");
    if (!removing && reference && others.some(entry => entry.reference === reference)) throw new Error("这张退款凭证已登记");
    const total = others.reduce((sum, entry) => sum + entry.amountCents, removing ? 0 : amountCents);
    if (total > refundLimit(sale)) throw new Error("累计退款超过原订单成交金额，请核对实际退款");
    const next = { ...sale, refunds: sale.refunds.map(entry => entry.id === refundId
      ? { ...entry, date, amountCents, reference, ...(removing ? { voided: true } : {}), editedAt: revisedAt(entry.editedAt) } : entry) };
    if (saleClosed(sale) && total < sale.actualAmountCents) {
      if (!input.reopen) throw new Error("此修改会恢复出售状态，请确认是否同时撤销误记的整单退款和收回状态");
      return reopenRefundedSale(record, next);
    }
    if (sale.closed) {
      const lastKnown = activeRefunds(next).sort((first, second) => second.date.localeCompare(first.date))[0];
      const closure = sale.closureRefundId ? activeRefunds(next).find(refund => refund.id === sale.closureRefundId) : lastKnown;
      if (closure && activeRefunds(next).some(refund => refund.date > closure.date)) throw new Error("整单退款不能早于其他退款，请核对两笔日期");
      if (!closure) {
        if (sale.returned && !sale.stockReturnDate) next.stockReturnDate = original.date;
        if (original.releaseCost && !original.returned) next.costReleaseDate = original.date;
        next.closureRefundId = lastKnown?.id || "";
        next.saleStateChangedAt = revisedAt(sale.saleStateChangedAt);
      }
    }
    if (record.preorderSales?.some(entry => entry.id === saleId)) {
      return { ...record, preorderSales: record.preorderSales.map(entry => entry.id === saleId ? { ...entry, refunds: next.refunds } : entry) };
    }
    return { ...record, saleTransactions: record.saleTransactions.map(entry => entry.id === saleId ? next : entry) };
  }

  function confirmStockReturn(record, saleId, inputDate, today = I.today()) {
    const sales = salesOf(record, { includePending: true });
    const sale = sales.at(-1);
    if (sale?.id !== saleId || !sale.closed || sale.returned || record.status !== "已卖出" || record.preorderCancellation || I.isPreorder(record) && !record.arrivalCompletedDate && !record.arrivalCompletedAt) {
      throw new Error("请先核对原出售和实际到货资料");
    }
    const arrived = record.arrivalCompletedDate || record.arrivalCompletedAt?.slice(0, 10);
    if (arrived && I.dateValue(inputDate) && inputDate < arrived) throw new Error("实际收回日期不能早于藏品实际到货日期");
    const date = postedDate(inputDate, laterDate(sale.dealDate, arrived), today);
    if (!I.dateValue(date)) throw new Error("请填写藏品实际收回日期");
    return { ...record, status: "已入库", sale: null, soldDate: "", soldPrice: null,
      saleTransactions: record.saleTransactions.map(entry => entry.id === saleId ? { ...entry, returned: true, stockReturnDate: date, saleStateChangedAt: revisedAt(sale.saleStateChangedAt) } : entry) };
  }

  function setLegacyPayments(record, entries, today = I.today()) {
    const old = I.legacyExpense(record);
    if (old.cents <= 0) throw new Error("这件藏品没有可核对的历史汇总付款");
    const id = record.legacyPayment?.id || `legacy-paid:${record.id}`;
    const parts = entries.map((entry, i) => {
      if (!String(entry.amount ?? "").trim()) return null;
      if (!["purchase", "deposit", "balance"].includes(entry.type)) throw new Error("请选择付款类型");
      return { id: record.legacyPayment?.parts?.[i]?.id || `${id}:part:${crypto.randomUUID()}`, type: entry.type,
        amountCents: I.moneyInput(entry.amount, "实际付款金额"), date: postedDate(entry.date, "", today) };
    }).filter(Boolean);
    if (parts.reduce((sum, part) => sum + part.amountCents, 0) > old.cents) throw new Error("拆分金额不能超过历史实付汇总");
    return { ...record, legacyPayment: { id, dateSource: "legacy_purchase_date", parts } };
  }

  function paymentRows(record) {
    const paid = I.legacyExpense(record);
    const rows = I.cashEvents([record]).map(entry => ({
      id: paymentKey(record, entry.id), date: entry.date, cents: -entry.cents, type: entry.type === "refund" ? "merchant-refund" : "payment",
      label: entry.type === "purchase" && I.isPreorder(record) && entry.actualDateRecorded ? "预定全款"
        : ({ purchase: "收藏购买", deposit: "预定定金", balance: entry.settlesOrder ? "补尾款" : "补款", refund: "商家退款" })[entry.type],
      note: entry.explanation || "", aliases: [...(entry.legacyAliases || []), ...(entry.paymentAliases || []).map(alias => alias.id)].map(id => paymentKey(record, id)),
    }));
    const legacyId = record.legacyPayment?.id || `legacy-paid:${record.id}`;
    const parts = record.legacyPayment?.parts || [];
    const residual = paid.cents - parts.reduce((sum, part) => sum + part.amountCents, 0);
    const linkedPayment = paymentKey(record, legacyId);
    for (const part of parts) rows.push({ id: paymentKey(record, part.id), legacyRoot: linkedPayment, date: part.date,
      cents: -part.amountCents, type: "payment", label: { purchase: "收藏购买", deposit: "预定定金", balance: "补尾款" }[part.type], note: "已核对的历史付款" });
    if (residual > 0) rows.push({ id: linkedPayment, date: paid.date,
      cents: -residual, type: "payment", label: "历史购入", note: paid.date ? "按购买日期归账，实际付款日期待核对" : "历史付款日期待补充" });
    return rows;
  }

  function unsettledCostReleaseDate(sale) {
    if (!sale?.unsettledCost || !sale.closed) return "";
    return sale.stockReturnDate || sale.costReleaseDate || activeRefunds(sale).find(refund => refund.releaseCost || refund.returned)?.date || "";
  }

  function saleCost(record, sale = salesOf(record).findLast(entry => !entry.returned)) {
    if (unsettledCostReleaseDate(sale)) return 0;
    if (record.pricePending || sale?.unsettledCost && I.preorderBuyerConfirmationProblem(record)) return null;
    if (I.isPreorder(record) && !saleClosed(sale) && I.preorderBuyerConfirmationProblem(record)) return null;
    return record.paid != null || I.totalCents(record) != null || record.payments?.length > 0 ? I.netPaidCents(record) : null;
  }

  function saleRows(record) {
    return salesOf(record).flatMap(sale => {
      const hasActual = sale.actualAmountCents != null;
      const usesCurrentCostDate = I.isPreorder(record) && (!saleClosed(sale) || sale.unsettledCost);
      const costDate = unsettledCostReleaseDate(sale) || (usesCurrentCostDate
        ? I.dateValue(I.paymentCompletionDate(record) || record.paymentCompletedDate) : sale.costConfirmedDate || "");
      const cost = saleCost(record, sale);
      const costCents = cost ?? I.netPaidCents(record);
      const historical = !hasActual && sale.source === "legacy_deal" && !sale.receiptCleared;
      const entries = historical ? [{ id: initialReceiptId, amountCents: sale.dealAmountCents, date: sale.dealDate || "" }] : activeReceipts(sale).sort(receiptOrder);
      const profitDay = date => date && costDate && costDate.slice(0, date.length) > date ? costDate : date;
      const profitDate = profitDay(entries[0]?.date || "");
      const refunds = activeRefunds(sale);
      const belongsToFirstProfit = date => profitDate && (date < profitDate || profitDate.length < 10 && date.startsWith(profitDate));
      const refundProfit = refund => -refund.amountCents + (refund.returned || refund.releaseCost ? costCents : 0);
      const earlyRefundProfit = refunds.filter(refund => belongsToFirstProfit(refund.date)).reduce((sum, refund) => sum + refundProfit(refund), 0);
      const releaseDate = sale.stockReturnDate || sale.costReleaseDate;
      const earlyReturn = releaseDate && belongsToFirstProfit(releaseDate);
      const id = saleKey(record, sale.id);
      const rows = entries.map((entry, index) => {
        const { date, amountCents, dateSource } = entry;
        const first = index === 0;
        const defaultedReceipt = dateSource === "legacy_default";
        const adjustment = first ? -costCents + earlyRefundProfit + (earlyReturn ? costCents : 0) : 0;
        const rowId = entry.id === initialReceiptId ? id : `${id}:receipt:${encodeURIComponent(entry.id)}`;
        return { id: rowId, saleId: sale.id, receiptId: entry.id, date, profitDate: profitDay(date), cents: amountCents, costCents: first ? cost : null,
          actualAmountCents: historical ? null : amountCents, actualDate: historical ? "" : date, needsReceiptReview: historical || !date, defaultedReceipt,
          profitCents: cost != null ? amountCents + adjustment : null, dealDate: sale.dealDate || "", dealAmountCents: sale.dealAmountCents,
          type: historical ? "historical-sale" : "sale", label: historical ? "历史售出" : amountCents === 0 ? "售出结算" : "售出到账",
          note: historical ? "按成交价估算，实收与账期可核对" : defaultedReceipt ? `按旧成交价及 ${date} 年默认补录`
            : !date ? "实收已确认，到账日期待补" : cost == null ? "成本待核对" : dateSource === "preorder_confirmation" ? "沿用旧版实际入账确认日期" : "" };
      });
      for (const refund of refunds) rows.push({ id: `${id}:refund:${encodeURIComponent(refund.id)}`, saleId: sale.id, refundId: refund.id, date: refund.date,
        profitDate: profitDate ? refund.date : "", profitIncluded: Boolean(profitDate && cost != null && belongsToFirstProfit(refund.date)),
        note: profitDate && cost != null && belongsToFirstProfit(refund.date) ? "盈亏并入售出首次确认账期" : "",
        cents: -refund.amountCents, costCents, type: "buyer-refund", label: "买家退款", profitCents: cost != null && !belongsToFirstProfit(refund.date) ? refundProfit(refund) : null });
      if (releaseDate) rows.push({ id: `${id}:stock-return`, saleId: sale.id, date: releaseDate, profitDate: profitDate ? releaseDate : "",
        cents: 0, costCents, type: "stock-return", label: sale.stockReturnDate ? "藏品已收回" : "已冲回售出成本", profitCents: cost != null && !earlyReturn ? costCents : null });
      return rows;
    });
  }

  function recordRows(record) {
    return [...paymentRows(record), ...saleRows(record)].map(row => ({ ...row, recordId: record.id, name: record.name, category: record.category }));
  }

  function paymentAssociations(rows) {
    const payments = new Map();
    for (const row of rows.filter(item => item.type === "payment")) {
      for (const id of new Set([row.id, row.legacyRoot, ...(row.aliases || [])].filter(Boolean))) {
        payments.set(id, { ...row, id, cents: (payments.get(id)?.cents || 0) + row.cents });
      }
    }
    return payments;
  }

  function project(records, manual, includeFixtures = true) {
    const collection = records.filter(record => includeFixtures || !record.testData).flatMap(recordRows);
    const payments = paymentAssociations(collection);
    const life = manual.flatMap(expense => {
      const cents = I.cents(expense.amount);
      if (expense.category === "收藏" && expense.collectionPaymentRef && payments.has(expense.collectionPaymentRef)) {
        return payments.get(expense.collectionPaymentRef).cents === -cents ? [] : [{ ...expense, type: "manual-review", label: "关联金额待核对", cents: -cents }];
      }
      return [{ ...expense, type: "manual", label: "生活支出", cents: -cents }];
    });
    return [...life, ...collection];
  }

  function totals(rows, period = "") {
    const value = { payment: 0, merchantRefund: 0, revenue: 0, buyerRefund: 0, profit: 0, manual: 0 };
    for (const row of rows) {
      if (row.type === "historical-sale") continue;
      if (row.profitCents != null && forPeriod(row.profitDate, period)) value.profit += row.profitCents;
      if (!forPeriod(row.date, period)) continue;
      if (row.type === "payment" || (row.type === "manual" && row.category === "收藏")) value.payment -= row.cents;
      else if (row.type === "merchant-refund") value.merchantRefund += row.cents;
      else if (row.type === "sale") value.revenue += row.cents;
      else if (row.type === "buyer-refund") value.buyerRefund -= row.cents;
      else if (row.type === "manual") value.manual -= row.cents;
    }
    value.paidNet = value.payment - value.merchantRefund;
    value.net = value.paidNet - value.profit;
    value.cashOut = value.paidNet - value.revenue + value.buyerRefund;
    value.lifeExpense = value.manual + value.paidNet;
    return value;
  }

  function validRecord(record) {
    const validDate = date => date == null || date === "" || (dateValue(date) === date && date <= I.today());
    const ids = new Set();
    if (record.saleTransactions != null && !Array.isArray(record.saleTransactions) || record.archived != null && typeof record.archived !== "boolean") return false;
    const paymentIds = new Set((record.payments || []).map(payment => String(payment?.id)));
    const aliasIds = new Set();
    for (const payment of record.payments || []) {
      if (!payment?.paymentAliases) continue;
      if (!Array.isArray(payment.paymentAliases)) return false;
      for (const alias of payment.paymentAliases) {
        if (typeof alias?.id !== "string" || !alias.id || typeof alias.signature !== "string" || paymentIds.has(alias.id) || aliasIds.has(alias.id)) return false;
        aliasIds.add(alias.id);
      }
    }
    for (const sale of [...(record.saleTransactions || []), ...(record.preorderSales || [])]) {
      if (!sale?.id || ids.has(String(sale.id)) || !validDate(sale.actualDate) || !validDate(sale.buyerConfirmedDate)
        || sale.stockReturnDate && !I.dateValue(sale.stockReturnDate) || !validDate(sale.stockReturnDate) || !validDate(sale.costReleaseDate)) return false;
      ids.add(String(sale.id));
      if (sale.actualAmountCents != null && !validCents(sale.actualAmountCents) || sale.dealAmountCents != null && !validCents(sale.dealAmountCents)
        || sale.orderAmountCents != null && !validCents(sale.orderAmountCents)) return false;
      if (sale.receiptCleared && sale.actualAmountCents != null) return false;
      if (sale.actualDate && sale.actualAmountCents == null && sale.actualAmount == null) return false;
      const dealDate = sale.dealDate || sale.date;
      if (sale.actualDate && dealDate && sale.actualDate < dealDate.slice(0, sale.actualDate.length)) return false;
      if (sale.actualAmount != null && (!/^\d+(?:\.\d{1,2})?$/.test(String(sale.actualAmount)) || !validCents(I.cents(sale.actualAmount, true)))) return false;
      const funds = { ...sale, dealDate, actualAmountCents: sale.actualAmountCents ?? I.cents(sale.actualAmount, true) };
      if (sale.receipts != null) {
        if (!Array.isArray(sale.receipts) || sale.receipts.some(entry => typeof entry?.id !== "string" || !entry.id || !validCents(entry.amountCents)
          || typeof entry.date !== "string" || !validDate(entry.date) || entry.date && dealDate && entry.date < dealDate.slice(0, entry.date.length)
          || entry.voided != null && typeof entry.voided !== "boolean")) return false;
        if (new Set(sale.receipts.map(entry => entry.id)).size !== sale.receipts.length) return false;
        const calculated = receiptFields(sale.receipts);
        if (!validCents(calculated.actualAmountCents ?? 0) || funds.actualAmountCents !== calculated.actualAmountCents
          || (sale.actualDate || "") !== calculated.actualDate) return false;
      }
      if (sale.orderAmountCents != null && sale.orderAmountCents < funds.actualAmountCents) return false;
      if (sale.stockReturnDate && sale.stockReturnDate < laterDate(dealDate, record.arrivalCompletedDate || record.arrivalCompletedAt?.slice(0, 10))) return false;
      if (sale.refunds != null) {
        if (!Array.isArray(sale.refunds) || sale.refunds.some(refund => !refund?.id || !validCents(refund.amountCents) || refund.amountCents <= 0 || !I.dateValue(refund.date) || !validDate(refund.date)
          || refund.reference != null && (typeof refund.reference !== "string" || refund.reference.length > 80))) return false;
        const refundIds = new Set(sale.refunds.map(refund => String(refund.id)));
        const refundAliasIds = new Set();
        if (refundIds.size !== sale.refunds.length) return false;
        for (const refund of sale.refunds) {
          if (refund.duplicateAliases == null) continue;
          if (!Array.isArray(refund.duplicateAliases)) return false;
          for (const alias of refund.duplicateAliases) {
            if (!alias?.id || typeof alias.id !== "string" || typeof alias.signature !== "string" || refundIds.has(alias.id) || refundAliasIds.has(alias.id)) return false;
            refundAliasIds.add(alias.id);
          }
        }
        const active = activeRefunds(sale);
        const references = active.filter(refund => refund.reference).map(refund => refund.reference);
        if (new Set(references).size !== references.length) return false;
        if (active.reduce((sum, refund) => sum + refund.amountCents, 0) > refundLimit(funds)) return false;
        if (active.some(refund => refund.date < refundEarliest(funds)
          || refund.returned && refund.date < (record.arrivalCompletedDate || record.arrivalCompletedAt?.slice(0, 10) || ""))) return false;
      }
    }
    if (!record.legacyPayment) return true;
    const { id, parts } = record.legacyPayment;
    if (typeof id !== "string" || !id) return false;
    if (parts == null) return true;
    return Array.isArray(parts) && new Set(parts.map(part => part?.id)).size === parts.length
      && parts.every(part => part?.id && validCents(part.amountCents) && part.amountCents > 0 && validDate(part.date) && ["purchase", "deposit", "balance"].includes(part.type))
      && parts.reduce((sum, part) => sum + part.amountCents, 0) <= I.legacyExpense(record).cents;
  }

  function sameKnownDate(first, second) {
    return !first || !second || first.startsWith(second) || second.startsWith(first);
  }

  function preferredReceipt(first, second) {
    const firstDefault = isDefaultReceipt(first), secondDefault = isDefaultReceipt(second);
    if (firstDefault && secondDefault) return first.actualDate <= second.actualDate ? first : second;
    if (first.receiptCleared && (secondDefault || second.actualAmountCents == null)) return first;
    if (second.receiptCleared && (firstDefault || first.actualAmountCents == null)) return second;
    if (firstDefault && second.actualAmountCents != null) return second;
    if (secondDefault && first.actualAmountCents != null) return first;
    if (first.actualAmountCents == null) return second;
    if (second.actualAmountCents == null) return first;
    if (first.dateSource === "preorder_confirmation" && second.dateSource !== "preorder_confirmation") return second;
    if (second.dateSource === "preorder_confirmation" && first.dateSource !== "preorder_confirmation") return first;
    const firstTime = Date.parse(first.receiptReviewedAt) || 0;
    const secondTime = Date.parse(second.receiptReviewedAt) || 0;
    if (firstTime !== secondTime) return firstTime > secondTime ? first : second;
    const deliberatelyUnknown = sale => sale.receiptReviewedAt && sale.actualDate === "" && sale.dateSource === "unknown";
    if (deliberatelyUnknown(first)) return first;
    if (deliberatelyUnknown(second)) return second;
    return (first.actualDate || "").length >= (second.actualDate || "").length ? first : second;
  }

  function compatiblePreorderResults(first, second) {
    if (first.status !== second.status) return false;
    if (first.status === "cancelled") return first.cancelDate === second.cancelDate && (first.cancelNote || "") === (second.cancelNote || "");
    if (first.confirmedDate && second.confirmedDate && first.confirmedDate !== second.confirmedDate) return false;
    if (hasValue(first, "orderAmountCents") && hasValue(second, "orderAmountCents") && first.orderAmountCents !== second.orderAmountCents) return false;
    if (first.receipts || second.receipts) return true;
    if (hasValue(first, "actualAmount") && hasValue(second, "actualAmount") && I.cents(first.actualAmount) !== I.cents(second.actualAmount)) return false;
    return sameKnownDate(first.actualDate, second.actualDate);
  }

  const refundSignature = refund => JSON.stringify([refund.date, refund.amountCents]);
  const refundValue = refund => [refund.date, refund.amountCents, Boolean(refund.returned), Boolean(refund.releaseCost || refund.returned), Boolean(refund.voided)];
  const refundEvidence = refund => JSON.stringify([...refundValue(refund), refund.reference || ""]);
  const refundChoiceKey = (saleId, signature) => JSON.stringify([saleId, signature]);

  function suppressMatchedRefunds(refunds, other) {
    return excludeKnownDuplicates(refunds, other, "duplicateAliases", refundEvidence,
      () => mergeConflict("已核对的重复买家退款有新资料，请重新核对"));
  }

  function refundOverlapGroups(saleId, left, right) {
    const local = left.filter(refund => !refund.voided);
    const incoming = right.filter(refund => !refund.voided);
    const candidates = possibleDuplicates(local, incoming, refundSignature);
    const groups = new Map();
    for (const refund of incoming.filter(entry => candidates.includes(String(entry.id)))) {
      const signature = refundSignature(refund);
      const ours = local.filter(entry => refundSignature(entry) === signature && (!entry.reference || !refund.reference)
        && !incoming.some(other => other.id === entry.id || entry.reference && other.reference === entry.reference));
      if (!ours.length || refund.reference && local.some(entry => entry.reference === refund.reference)) continue;
      const key = refundChoiceKey(saleId, signature);
      const group = groups.get(key) || { key, date: refund.date, amountCents: refund.amountCents, local: [], incoming: [] };
      group.local = [...new Set([...group.local, ...ours.map(entry => String(entry.id))])];
      group.incoming.push(String(refund.id));
      groups.set(key, group);
    }
    return [...groups.values()];
  }

  function buyerRefundReview(first, second) {
    const incoming = new Map(salesOf(second, { includePending: true }).map(sale => [String(sale.id), sale]));
    return salesOf(first, { includePending: true }).flatMap(sale => {
      const other = incoming.get(String(sale.id));
      if (!other) return [];
      const left = sale.refunds || [], right = other.refunds || [];
      return refundOverlapGroups(sale.id, suppressMatchedRefunds(left, right), suppressMatchedRefunds(right, left));
    });
  }

  function mergeRefunds(saleId, left, right, options = {}) {
    const originalLeft = left || [], originalRight = right || [];
    left = suppressMatchedRefunds(originalLeft, originalRight);
    right = suppressMatchedRefunds(originalRight, originalLeft);
    const groups = refundOverlapGroups(saleId, left, right);
    const omitLocal = new Set(), omitIncoming = new Set();
    const retained = new Map();
    for (const group of groups) {
      const choice = options.refundChoices?.get(group.key) || (options.allowDuplicateRefunds ? "both" : "");
      if (!["local", "incoming", "both"].includes(choice)) {
        throw mergeConflict("同一笔售出有同日同金额的买家退款，请核对是否重复", "collection-buyer-refund-overlap");
      }
      if (choice === "both") continue;
      const [keep, omit, discard, excluded] = choice === "local" ? [group.local, group.incoming, omitIncoming, right] : [group.incoming, group.local, omitLocal, left];
      omit.forEach(id => discard.add(id));
      if (keep.length === 1) retained.set(keep[0], excluded.filter(refund => omit.includes(String(refund.id))));
    }
    const keepRefund = refund => {
      const duplicates = retained.get(String(refund.id));
      if (!duplicates?.length) return refund;
      const returned = refund.returned || duplicates.some(entry => entry.returned);
      const releaseCost = refund.releaseCost || duplicates.some(entry => entry.releaseCost);
      const aliases = duplicates.flatMap(entry => [...(entry.duplicateAliases || []), { id: String(entry.id), signature: refundEvidence(entry) }]);
      const next = { ...refund, ...(returned ? { returned } : {}), ...(releaseCost ? { releaseCost } : {}),
        duplicateAliases: mergePaymentAliases(refund.duplicateAliases || [], aliases) };
      if (refundEvidence(next) !== refundEvidence(refund)) next.editedAt = revisedAt(refund.editedAt);
      return next;
    };
    left = left.filter(refund => !omitLocal.has(String(refund.id))).map(keepRefund);
    right = right.filter(refund => !omitIncoming.has(String(refund.id))).map(keepRefund);
    const refunds = new Map(right.map(refund => [String(refund.id), refund]));
    const references = new Map(right.filter(refund => refund.reference).map(refund => [refund.reference, refund]));
    for (const refund of left) {
      const id = String(refund.id);
      const prior = refunds.get(id) || (refund.reference && references.get(refund.reference));
      if (!prior) {
        refunds.set(id, refund);
        continue;
      }
      const edited = Date.parse(refund.editedAt) || 0;
      const earlier = Date.parse(prior.editedAt) || 0;
      const sameId = String(prior.id) === id;
      const differs = JSON.stringify(refundValue(prior)) !== JSON.stringify(refundValue(refund))
        || prior.reference && refund.reference && prior.reference !== refund.reference;
      if (differs && (!sameId || edited === earlier)) throw mergeConflict("同一笔买家退款的资料不同，请核对");
      if (!sameId) refunds.delete(String(prior.id));
      const chosen = earlier > edited && sameId || edited === earlier && prior.reference && !refund.reference ? prior : refund;
      const aliases = mergePaymentAliases(prior.duplicateAliases || [], refund.duplicateAliases || []);
      if (!sameId) aliases.push({ id: String(prior.id), signature: refundEvidence(prior) });
      refunds.set(id, { ...chosen, ...(aliases.length ? { duplicateAliases: aliases } : {}) });
    }
    return [...refunds.values()];
  }

  function mergeReceipts(first, second) {
    if (first.receipts || second.receipts) {
      const left = receiptEntries(first), right = receiptEntries(second);
      const byId = new Map(left.map(entry => [entry.id, entry]));
      const signature = entry => !entry.voided && JSON.stringify([entry.date, entry.amountCents]);
      if (possibleDuplicates(left, right, signature).length) throw mergeConflict("同一笔售出有同日同金额的到账，请核对是否重复");
      for (const entry of right) {
        const prior = byId.get(entry.id);
        if (!prior) {
          byId.set(entry.id, entry);
          continue;
        }
        const firstTime = Date.parse(prior.editedAt) || 0, secondTime = Date.parse(entry.editedAt) || 0;
        if ((prior.amountCents !== entry.amountCents || !sameKnownDate(prior.date, entry.date) || Boolean(prior.voided) !== Boolean(entry.voided)) && firstTime === secondTime) {
          throw mergeConflict("同一笔售出的到账明细有不同金额或日期，请核对");
        }
        if (secondTime > firstTime || secondTime === firstTime && entry.date.length > prior.date.length) byId.set(entry.id, entry);
      }
      const entries = [...byId.values()].sort(receiptOrder);
      const reviewed = (Date.parse(second.receiptReviewedAt) || 0) > (Date.parse(first.receiptReviewedAt) || 0) ? second : first;
      return { ...receiptFields(entries), receiptReviewedAt: reviewed.receiptReviewedAt };
    }
    const both = first.actualAmountCents != null && second.actualAmountCents != null && !isDefaultReceipt(first) && !isDefaultReceipt(second);
    if (both && (first.actualAmountCents !== second.actualAmountCents || (first.dateSource !== "preorder_confirmation" && second.dateSource !== "preorder_confirmation"
      && !sameKnownDate(first.actualDate, second.actualDate)))) throw mergeConflict("同一笔售出的实收金额或到账日期不同，请核对");
    if (first.receiptCleared && second.actualAmountCents != null && !isDefaultReceipt(second)
      || second.receiptCleared && first.actualAmountCents != null && !isDefaultReceipt(first)) throw mergeConflict("同一笔售出有一份记录已撤回到账，请核对");
    const receipt = preferredReceipt(first, second);
    return { actualAmountCents: receipt.actualAmountCents, actualDate: receipt.actualDate, dateSource: receipt.dateSource,
      receiptReviewedAt: receipt.receiptReviewedAt, receiptCleared: receipt.receiptCleared };
  }

  function mergeSaleFinancials(first, second, options) {
    if (!first || !second) return first || second;
    if (first.orderAmountCents != null && second.orderAmountCents != null && first.orderAmountCents !== second.orderAmountCents) throw mergeConflict("同一笔售出的原订单总额不同，请核对");
    const receipt = mergeReceipts(first, second);
    const plan = (Date.parse(second.receiptPlanUpdatedAt) || 0) > (Date.parse(first.receiptPlanUpdatedAt) || 0) ? second : first;
    const firstState = Date.parse(first.saleStateChangedAt) || 0;
    const secondState = Date.parse(second.saleStateChangedAt) || 0;
    const status = firstState !== secondState ? firstState > secondState ? first : second
      : saleClosed(first) ? first : saleClosed(second) ? second : first;
    const refunds = mergeRefunds(first.id, first.refunds, second.refunds, options);
    if (status.closed && refunds.filter(refund => !refund.voided).reduce((sum, refund) => sum + refund.amountCents, 0) < receipt.actualAmountCents) {
      throw mergeConflict("所选买家退款未覆盖实收，无法保留整单退款与收回状态。请核对退款明细");
    }
    const closureRefund = refunds.find(refund => refund.id === status.closureRefundId || refund.duplicateAliases?.some(alias => alias.id === status.closureRefundId));
    return { ...second, ...first, closed: status.closed, returned: status.returned, voided: status.voided,
      costConfirmedDate: status.costConfirmedDate, unsettledCost: status.unsettledCost, closureRefundId: closureRefund?.id ?? status.closureRefundId,
      stockReturnDate: status.stockReturnDate, costReleaseDate: status.costReleaseDate, saleStateChangedAt: status.saleStateChangedAt,
      orderAmountCents: first.orderAmountCents ?? second.orderAmountCents,
      ...receipt, receiptPlanOpen: plan.receiptPlanOpen, receiptPlanUpdatedAt: plan.receiptPlanUpdatedAt,
      ...(refunds.length ? { refunds } : {}) };
  }

  function mergeSales(target, first, second, options = {}) {
    const firstStored = new Map((first.saleTransactions || []).map(sale => [sale.id, sale]));
    const secondStored = new Map((second.saleTransactions || []).map(sale => [sale.id, sale]));
    const originals = new Map();
    const firstParts = first.legacyPayment?.parts;
    const secondParts = second.legacyPayment?.parts;
    if (firstParts != null && secondParts != null && JSON.stringify(firstParts) !== JSON.stringify(secondParts)) {
      const promoted = new Set((target.payments || []).flatMap(entry => entry.legacyAliases || []));
      const remaining = parts => JSON.stringify(parts.filter(part => !promoted.has(part.id)));
      if (remaining(firstParts) !== remaining(secondParts)) throw mergeConflict("同一笔历史付款拆分不同，请核对");
      if (secondParts.length > firstParts.length) target.legacyPayment = second.legacyPayment;
    }
    if (secondParts != null && firstParts == null) target.legacyPayment = second.legacyPayment;
    const rawSale = (record, id) => {
      const raw = record.preorderSales?.find(sale => sale.id === id);
      return raw && preorderSale(raw);
    };
    for (const id of new Set([...secondStored.keys(), ...firstStored.keys()])) {
      originals.set(id, mergeSaleFinancials(firstStored.get(id) || rawSale(first, id), secondStored.get(id) || rawSale(second, id), options));
    }
    if (originals.size) target.saleTransactions = [...originals.values()];
    const active = target.saleTransactions?.filter(sale => !saleClosed(sale)) || [];
    if (active.length > 1) {
      const confirmed = active.filter(sale => sale.actualAmountCents != null && !isDefaultReceipt(sale));
      const real = active.filter(sale => sale.source !== "legacy_deal");
      const preferred = confirmed.length === 1 ? confirmed[0] : !confirmed.length && real.length === 1 ? real[0] : null;
      if (!preferred || active.some(sale => sale !== preferred && (sale.source !== "legacy_deal" || sale.dealAmountCents !== preferred.dealAmountCents
        || sale.actualAmountCents != null && !isDefaultReceipt(sale) || activeRefunds(sale).length))) {
        throw mergeConflict("同一藏品有不同的售出记录，请核对");
      }
      target.saleTransactions = target.saleTransactions.filter(sale => sale === preferred || !active.includes(sale));
    }
    const formerSale = I.latestPreorderSale(target);
    if (target.preorderSales) target.preorderSales = target.preorderSales.filter(sale => !target.saleTransactions?.some(entry => entry.id === sale.id && saleClosed(entry))).map(sale => {
      const stored = originals.get(sale.id);
      if (stored) target.saleTransactions = target.saleTransactions.filter(entry => entry.id !== sale.id);
      const local = rawSale(first, sale.id), incoming = rawSale(second, sale.id);
      const funds = stored || (local && incoming ? mergeSaleFinancials(local, incoming, options) : null);
      if (!funds) return sale;
      return { ...sale, ...(funds.dateSource !== "preorder_confirmation" || funds.receipts ? {
        actualDate: funds.actualDate, dateSource: funds.dateSource, receiptReviewedAt: funds.receiptReviewedAt,
        actualAmount: funds.actualAmountCents == null ? null : funds.actualAmountCents / 100, receiptCleared: funds.receiptCleared,
      } : {}), ...(funds.receipts ? { receipts: funds.receipts } : {}),
      ...(funds.refunds?.length ? { refunds: funds.refunds } : {}),
      ...(funds.orderAmountCents != null ? { orderAmountCents: funds.orderAmountCents } : {}),
      ...(funds.saleStateChangedAt ? { saleStateChangedAt: funds.saleStateChangedAt } : {}),
      ...(funds.receiptPlanUpdatedAt ? { receiptPlanOpen: funds.receiptPlanOpen, receiptPlanUpdatedAt: funds.receiptPlanUpdatedAt } : {}) };
    });
    const closedPreorder = formerSale && originals.get(formerSale.id);
    if (closedPreorder && saleClosed(closedPreorder) && !target.saleTransactions?.some(entry => !saleClosed(entry))) {
      if (closedPreorder.returned || !target.arrivalCompletedDate && !target.arrivalCompletedAt) {
        target.status = closedPreorder.returned ? "已入库" : "预定中";
        target.sale = null;
        target.soldPrice = null;
        target.soldDate = "";
      }
    }
    return reconcileLegacyParts(target);
  }

  scope.MiniCollectionLedger = { version, archiveVersion, dateValue, postedDate, migrateRecord, migrateSnapshot, backupHistory, syncSale, salesOf, salePaymentState, saleRows, isDefaultReceipt,
    setReceipt, recordBuyerRefund, setLegacyPayments, paymentRows, recordRows, project, totals, forPeriod, netReceipt, validRecord, mergeSales,
    saleClosed, refundLimit, verifiedInitialPart, reconcileLegacyParts, possibleDuplicatePayments, compatiblePreorderResults, paymentAssociations,
    rememberPaymentChoices, suppressMatchedPayments, mergePaymentAliases, buyerRefundReview, activeRefunds, activeReceipts, canClearReceipt, saleCost, correctBuyerRefund, confirmStockReturn };
})(typeof window !== "undefined" ? window : globalThis);
