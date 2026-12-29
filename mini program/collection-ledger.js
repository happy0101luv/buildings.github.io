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
  const isHistorical = sale => sale?.source === "legacy_deal" && !sale.receiptCleared && !saleClosed(sale)
    && sale.actualAmountCents == null && !activeReceipts(sale).length && !activeRefunds(sale).length;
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

  function receivesAfter(sale, date) {
    return Boolean(date) && activeReceipts(sale).some(receipt => receipt.date > date.slice(0, receipt.date.length));
  }

  function refundClosureDate(sale) {
    if (!sale.closed) return "";
    const refunds = activeRefunds(sale);
    return refunds.find(refund => refund.id === sale.closureRefundId)?.date || laterDate(...refunds.map(refund => refund.date));
  }

  function closingRefund(sale, refunds = activeRefunds(sale)) {
    if (!sale.closed) return null;
    return refunds.find(refund => refund.id === sale.closureRefundId)
      || refunds.find(refund => refund.date === refundClosureDate(sale));
  }

  function costReleaseRefund(sale, refunds = activeRefunds(sale)) {
    const candidates = refunds.filter(refund => sale.returned ? refund.returned : refund.releaseCost);
    return candidates.find(refund => refund.id === sale.closureRefundId)
      || candidates.sort((a, b) => a.date.localeCompare(b.date) || String(a.id).localeCompare(String(b.id)))[0];
  }

  function returnDate(sale) {
    if (!sale.returned || sale.voided) return "";
    return sale.stockReturnDate || costReleaseRefund(sale)?.date || "";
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
    const aliases = new Map();
    for (const alias of [...first, ...second]) {
      const previous = aliases.get(alias.id);
      const priorSignatures = [...new Set([...(previous?.priorSignatures || []), previous?.signature, ...(alias.priorSignatures || [])])]
        .filter(value => value && value !== alias.signature);
      aliases.set(alias.id, priorSignatures.length ? { ...alias, priorSignatures } : alias);
    }
    return [...aliases.values()];
  }

  const matchesAlias = (alias, signature) => alias.signature === signature || alias.priorSignatures?.includes(signature);
  const validAliasHistory = alias => alias.priorSignatures == null
    || Array.isArray(alias.priorSignatures) && alias.priorSignatures.every(value => typeof value === "string");

  function excludeKnownDuplicates(entries, other, aliasKey, evidence, conflict) {
    const aliases = new Map(other.flatMap(entry => (entry[aliasKey] || []).map(alias => [alias.id, { entry, alias }])));
    return entries.filter(entry => {
      const match = aliases.get(String(entry.id));
      if (!match) return true;
      if (!matchesAlias(match.alias, evidence(entry))) throw conflict();
      const reciprocal = entry[aliasKey]?.find(alias => alias.id === String(match.entry.id));
      if (!reciprocal) return false;
      // The devices agreed these IDs describe one payment but retained different copies.
      if (!matchesAlias(reciprocal, evidence(match.entry)) || evidence(entry) !== evidence(match.entry)) throw conflict();
      return String(entry.id) < String(match.entry.id);
    });
  }

  function reviewedPaymentPairs(local, incoming) {
    const byId = entries => new Map(entries.map(entry => [String(entry.id), entry]));
    const localById = byId(local), incomingById = byId(incoming);
    const pairs = new Map();
    const add = (before, after) => {
      const firstId = String(before.id), secondId = String(after.id);
      if (firstId !== secondId) pairs.set(JSON.stringify([firstId, secondId]), { local: before, incoming: after });
    };
    for (const payment of local) for (const alias of payment.paymentAliases || []) {
      const other = incomingById.get(alias.id);
      if (other) add(payment, other);
    }
    for (const payment of incoming) for (const alias of payment.paymentAliases || []) {
      const other = localById.get(alias.id);
      if (other) add(other, payment);
    }
    return [...pairs.values()];
  }

  function rememberPaymentChoices(selected, local, incoming) {
    const matches = new Set(possibleDuplicatePayments(local, incoming));
    const signatures = new Set(incoming.filter(payment => matches.has(String(payment.id))).map(paymentSignature));
    const localIds = new Set(local.map(payment => String(payment.id)));
    const incomingIds = new Set(incoming.map(payment => String(payment.id)));
    const kept = new Set(selected.map(payment => String(payment.id)));
    const approved = new Map();
    for (const { local: before, incoming: after } of reviewedPaymentPairs(local, incoming)) {
      const keepLocal = kept.has(String(before.id)), keepIncoming = kept.has(String(after.id));
      if (keepLocal && keepIncoming) throw Error("这两个编号已核对为同一笔付款，请选择保留其中一份");
      if (keepLocal === keepIncoming) continue;
      const [keep, discard] = keepLocal ? [before, after] : [after, before];
      const id = String(keep.id);
      approved.set(id, [...(approved.get(id) || []), keep, discard]);
    }
    return selected.map(payment => {
      const signature = paymentSignature(payment);
      const samePayment = signatures.has(signature) && selected.filter(entry => paymentSignature(entry) === signature).length === 1;
      const discarded = samePayment ? [...local, ...incoming].filter(entry => !kept.has(String(entry.id)) && paymentSignature(entry) === signature
        && !(localIds.has(String(entry.id)) && incomingIds.has(String(entry.id)))) : [];
      const related = [...discarded, ...(approved.get(String(payment.id)) || [])];
      const facts = related.flatMap(entry => [...(entry.paymentAliases || []), { id: String(entry.id), signature: paymentEvidence(entry) }]);
      const paymentAliases = mergePaymentAliases(payment.paymentAliases || [], facts).filter(alias => !kept.has(alias.id));
      const legacyAliases = [...new Set([...(payment.legacyAliases || []), ...related.flatMap(entry => entry.legacyAliases || [])])];
      if (!related.length && paymentAliases.length === (payment.paymentAliases || []).length) return payment;
      return { ...payment, paymentAliases, ...(legacyAliases.length ? { legacyAliases } : {}) };
    });
  }

  function suppressMatchedPayments(payments, other) {
    return excludeKnownDuplicates(payments, other, "paymentAliases", paymentEvidence,
      () => mergeConflict("已核对的重复付款资料不同，请重新核对金额、日期或结清状态", "collection-payment-overlap"));
  }

  function merchantRefundReview(first, second) {
    const completed = record => record.preorderCancellation?.refundStatus === "received" && !record.preorderCancellation.awaitingMoreRefund;
    if (!first || !second || !completed(first) || !completed(second) || first.preorderCancellation.date !== second.preorderCancellation.date) return null;
    const finalRefund = record => record.payments?.findLast(payment => payment.type === "refund");
    const local = finalRefund(first), incoming = finalRefund(second);
    if (!local || !incoming || local.id === incoming.id
      || local.date !== incoming.date && !(local.completesMerchantRefund && incoming.completesMerchantRefund)
      || first.payments.some(payment => payment.id === incoming.id) || second.payments.some(payment => payment.id === local.id)
      || local.paymentAliases?.some(alias => alias.id === String(incoming.id)) || incoming.paymentAliases?.some(alias => alias.id === String(local.id))
      || local.merchantRefundPeers?.includes(String(incoming.id)) || incoming.merchantRefundPeers?.includes(String(local.id))) return null;
    return { local, incoming };
  }

  function resolveMerchantRefundReview(group, choice, retainedPayments) {
    const { local, incoming } = group;
    if (choice === "both") return [[local, incoming], [incoming, local]].map(([payment, peer]) => ({
      ...payment, merchantRefundPeers: [...new Set([...(payment.merchantRefundPeers || []), String(peer.id)])],
    }));
    if (!["local", "incoming"].includes(choice)) throw Error("请核对两端的商家退款，选择实际发生的明细");
    const keep = group[choice], discard = choice === "local" ? incoming : local;
    const retainedIds = new Set(retainedPayments.map(payment => String(payment.id)));
    const aliases = mergePaymentAliases(keep.paymentAliases || [], [...(discard.paymentAliases || []),
      { id: String(discard.id), signature: paymentEvidence(discard) }]);
    return [{ ...keep, paymentAliases: aliases.filter(alias => !retainedIds.has(alias.id) && alias.id !== String(keep.id)) }];
  }

  function migrateRecord(record, today = I.today()) {
    const oldPayment = I.legacyExpense(record);
    const requiresPayment = oldPayment.cents > 0 && !record.legacyPayment;
    const legacySaleId = `legacy-sold:${record.id}`;
    const savedSales = record.saleTransactions || [];
    const lastSale = savedSales.findLast(sale => !sale.voided);
    const lastTransaction = savedSales.at(-1);
    const duplicateDefault = lastTransaction?.id === legacySaleId && lastTransaction.source === "legacy_deal"
      && isDefaultReceipt(lastTransaction) && !lastTransaction.receiptReviewedAt && !lastTransaction.receiptCleared
      && !saleClosed(lastTransaction) && !activeRefunds(lastTransaction).length ? lastTransaction : null;
    const hidden = duplicateDefault ? savedSales.at(-2) : lastTransaction;
    const restoreHiddenSale = ["已入库", "已卖出"].includes(record.status) && !I.isPreorder(record)
      && hidden?.voided && !hidden.closed && !hidden.returned && hidden.source !== "preorder" && hasRealReceipt(hidden)
      && (!duplicateDefault || duplicateDefault.dealAmountCents === hidden.dealAmountCents && duplicateDefault.dealDate === hidden.dealDate)
      && !savedSales.some(sale => sale !== duplicateDefault && (!saleClosed(sale) || sale.closed && !sale.returned && !sale.voided));
    const requiresSale = record.status === "已卖出" && I.latestPreorderSale(record)?.status !== "confirmed"
      && !savedSales.some(sale => !saleClosed(sale) || sale.closed && !sale.returned && !sale.voided || sale.voided && hasRealReceipt(sale))
      && I.cents(record.soldPrice, true) != null;
    const fixCancelledStock = record.status === "已入库" && record.preorderCancellation && !record.arrivalCompletedDate && !record.arrivalCompletedAt
      && savedSales.some(sale => sale.source === "preorder" && sale.returned);
    const falseStock = record.status === "已入库" && !I.isPreorder(record) && lastSale?.closed && lastSale.returned === false;
    const corrected = reconcileLegacyParts(record);
    const sales = requiresSale ? [...savedSales, ordinarySale(record, legacySaleId)]
      : restoreHiddenSale && duplicateDefault ? savedSales.slice(0, -1) : record.saleTransactions;
    const transactions = sales?.map(sale => {
      if (restoreHiddenSale && sale === hidden) return { ...sale, voided: false, reviewedCancellation: sale.saleStateChangedAt || "" };
      // Preserve reviewed, split and refunded sales. Only retract the old synthetic receipt.
      if (!isDefaultReceipt(sale) || sale.source !== "legacy_deal" || saleClosed(sale) || sale.receiptCleared
        || sale.receiptReviewedAt || sale.receipts || activeRefunds(sale).length || sale.actualAmountCents !== sale.dealAmountCents) return sale;
      const { actualAmountCents, actualDate, dateSource, ...facts } = sale;
      return { ...facts, legacyDefaultYear: actualDate };
    });
    const salesChanged = requiresSale || transactions?.some((sale, index) => sale !== sales[index]);
    if (!requiresPayment && !salesChanged && !fixCancelledStock && !falseStock) return corrected;
    return {
      ...corrected,
      ...(fixCancelledStock ? { status: "预定中" } : {}),
      ...(restoreHiddenSale ? ordinarySoldFields(hidden, record.sale || {}) : {}),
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
      return { ...record, saleTransactions: sales.map(sale => sale === active
        ? { ...sale, voided: true, saleStateChangedAt: revisedAt(laterDate(sale.saleStateChangedAt, sale.reviewedCancellation)) } : sale) };
    }
    if (!active) {
      if (previous?.status === "已卖出" && lastSale?.closed && !lastSale.returned) return record;
      const dealDate = I.dateValue(record.soldDate || record.sale?.soldDate);
      if (dealDate && dealDate < laterDate(...sales.map(returnDate))) throw new Error("再次售出日期不能早于上一次实际收回日期");
      return { ...record, saleTransactions: [...sales, ordinarySale(record, `sale:${crypto.randomUUID()}`, "ordinary")] };
    }
    const deal = ordinarySale(record, active.id, active.source);
    if (deal.dealDate === active.dealDate && deal.dealAmountCents === active.dealAmountCents) return record;
    const priorReturns = sales.slice(0, sales.indexOf(active)).map(returnDate);
    if (deal.dealDate && deal.dealDate < laterDate(...priorReturns)) throw new Error("再次售出日期不能早于上一次实际收回日期");
    if (active.actualDate && deal.dealDate && active.actualDate < deal.dealDate.slice(0, active.actualDate.length)) {
      throw new Error("成交日期不能晚于这笔售出的实际到账日期");
    }
    return { ...record, saleTransactions: sales.map(sale => sale === active ? { ...sale, ...deal } : sale) };
  }

  function preorderSale(entry) {
    return { id: entry.id, source: "preorder", dealDate: entry.date, dealAmountCents: I.cents(entry.expectedAmount, true),
      actualAmountCents: I.cents(entry.actualAmount, true), actualDate: Object.hasOwn(entry, "actualDate") ? entry.actualDate : entry.confirmedDate || "",
      dateSource: Object.hasOwn(entry, "actualDate") ? entry.dateSource : "preorder_confirmation", receiptReviewedAt: entry.receiptReviewedAt,
      confirmedDate: entry.confirmedDate || "", buyerConfirmedDate: entry.buyerConfirmedDate || "", platform: entry.platform,
      refunds: entry.refunds || [], orderAmountCents: entry.orderAmountCents, saleStateChangedAt: entry.saleStateChangedAt,
      receipts: entry.receipts, receiptCleared: entry.receiptCleared, saleAliases: entry.saleAliases,
      pendingReceiptWithdrawal: entry.pendingReceiptWithdrawal, reviewedReceiptWithdrawals: entry.reviewedReceiptWithdrawals,
      confirmedRefundVersions: entry.confirmedRefundVersions };
  }

  function salesOf(record, { includePending = false } = {}) {
    const ordinary = (record.saleTransactions || []).filter(sale => !sale.voided || hasRealReceipt(sale) || activeRefunds(sale).length);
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
    const open = !isHistorical(sale) && !saleClosed(sale) && (Boolean(sale) || record.status === "已卖出");
    const remaining = open && (received == null || buyer || sale?.receiptPlanOpen) ? Math.max(0, expected - (received ?? 0)) : 0;
    const waitingForReceipt = open && (!buyer ? received == null || Boolean(sale?.receiptPlanOpen) && remaining > 0 : Boolean(buyer.buyerConfirmedDate) && (received == null || remaining > 0));
    const buyerTask = !buyer ? "" : !buyer.buyerConfirmedDate ? "buyer" : waitingForReceipt ? "receipt" : "settlement";
    return { sale, buyer, buyerTask, received, remaining, waitingForReceipt };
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
      const entry = clear ? { ...current, voided: true, editedAt } : { ...current, id: key, amountCents, date, dateSource: fields.dateSource, editedAt, voided: false };
      fields = receiptFields(current ? entries.map(item => item === current ? entry : item) : [...entries, entry]);
    }
    if (sale.source !== "preorder" && (input.partial === true || add || input.final === true || clear
      || sale.receiptPlanFinal == null && sale.receiptPlanOpen === false && sale.receiptPlanUpdatedAt && sale.actualAmountCents >= sale.dealAmountCents)) {
      fields.receiptPlanOpen = input.final !== true && (sale.receiptPlanFinal !== true || clear || input.partial === true);
      fields.receiptPlanFinal = !fields.receiptPlanOpen;
      fields.receiptPlanUpdatedAt = editedAt;
      fields.receiptPlanFinalId = fields.receiptPlanFinal
        ? input.final === true ? receiptId || initialReceiptId : finalReceipt(sale)?.id : undefined;
    }
    if (!clear && legacyReceiptWithdrawal(sale) != null) {
      fields.pendingReceiptWithdrawal = undefined;
      fields.reviewedReceiptWithdrawals = [...new Set([...(sale.reviewedReceiptWithdrawals || []), legacyReceiptWithdrawal(sale)])];
    }
    const nextSale = { ...sale, ...fields };
    const refunds = activeRefunds(sale);
    const refundSum = refunds.reduce((sum, refund) => sum + refund.amountCents, 0);
    if (fields.actualAmountCents != null && !validCents(fields.actualAmountCents) || sale.orderAmountCents != null && fields.actualAmountCents > sale.orderAmountCents
      || refundSum > refundLimit(nextSale) || refunds.some(refund => refund.date < refundEarliest(nextSale))
      || sale.closed && refundSum < fields.actualAmountCents || receivesAfter(nextSale, refundClosureDate(nextSale))) {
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
    if (closed && receivesAfter(sale, date)) throw new Error("整单退款日期不能早于最后一笔实际到账");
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
    const sales = salesOf(record, { includePending: true });
    const position = sales.findIndex(entry => entry.id === sale.id);
    const laterSale = sales.some((other, index) => {
      if (other.id === sale.id) return false;
      if (!other.dealDate || !sale.dealDate) return true;
      if (other.dealDate !== sale.dealDate) return other.dealDate > sale.dealDate;
      const released = returnDate(other) || other.costReleaseDate || activeRefunds(other).find(refund => refund.releaseCost)?.date;
      return index >= position || !released || released > sale.dealDate;
    });
    if (laterSale) {
      throw new Error("藏品已有后续出售，请先核对后续交易再撤回整单退款");
    }
    const reopenedAt = revisedAt(sale.saleStateChangedAt);
    const refunds = sale.refunds.map(entry => {
      if (!entry.returned && !entry.releaseCost) return entry;
      const { returned: _returned, releaseCost: _releaseCost, ...refund } = entry;
      const reopened = { ...refund, editedAt: revisedAt(entry.editedAt) };
      return rememberEntryVersions(reopened, reopened, entry, entry, refundEvidence);
    });
    if (sale.source === "preorder" && sale.preorderLifecycle) {
      const current = sale.preorderLifecycle;
      const preorder = { ...current, refunds, receipts: sale.receipts, actualDate: sale.actualDate, actualAmount: sale.actualAmountCents / 100, orderAmountCents: sale.orderAmountCents,
        dateSource: sale.dateSource, receiptReviewedAt: sale.receiptReviewedAt, saleStateChangedAt: reopenedAt,
        pendingReceiptWithdrawal: sale.pendingReceiptWithdrawal, reviewedReceiptWithdrawals: sale.reviewedReceiptWithdrawals,
        confirmedRefundVersions: sale.confirmedRefundVersions };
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
    if (!removing && original.returned && !sale.stockReturnDate && arrived && date < arrived) throw new Error("实际收回日期不能早于藏品实际到货日期");
    const amountCents = removing ? original.amountCents : I.moneyInput(input.amount, "实际退款扣款");
    const reference = removing ? original.reference || "" : String(input.reference ?? original.reference ?? "").trim();
    const others = activeRefunds(sale).filter(entry => entry.id !== refundId);
    if (reference.length > 80) throw new Error("退款凭证编号最多80个字符");
    if (!removing && reference && others.some(entry => entry.reference === reference)) throw new Error("这张退款凭证已登记");
    const total = others.reduce((sum, entry) => sum + entry.amountCents, removing ? 0 : amountCents);
    if (total > refundLimit(sale)) throw new Error("累计退款超过原订单成交金额，请核对实际退款");
    const corrected = { ...original, date, amountCents, reference, ...(removing ? { voided: true } : {}), editedAt: revisedAt(original.editedAt) };
    const revision = rememberEntryVersions(corrected, corrected, original, original, refundEvidence);
    const next = { ...sale, refunds: sale.refunds.map(entry => entry.id === refundId ? revision : entry) };
    if (saleClosed(sale) && total < sale.actualAmountCents) {
      if (!input.reopen) throw new Error("此修改会恢复出售状态，请确认是否同时撤销误记的整单退款和收回状态");
      return reopenRefundedSale(record, next);
    }
    if (sale.closed) {
      const lastKnown = activeRefunds(next).sort((first, second) => second.date.localeCompare(first.date))[0];
      const closure = sale.closureRefundId ? activeRefunds(next).find(refund => refund.id === sale.closureRefundId) : lastKnown;
      if (closure && activeRefunds(next).some(refund => refund.date > closure.date)) throw new Error("整单退款不能早于其他退款，请核对两笔日期");
      if (!closure) {
        if (sale.returned && !sale.stockReturnDate) next.stockReturnDate = returnDate(sale) || original.date;
        if (original.releaseCost && !original.returned) next.costReleaseDate = original.date;
        next.closureRefundId = lastKnown?.id || "";
        next.saleStateChangedAt = revisedAt(sale.saleStateChangedAt);
      }
      if (receivesAfter(next, refundClosureDate(next))) throw new Error("整单退款日期不能早于最后一笔实际到账");
    }
    if (record.preorderSales?.some(entry => entry.id === saleId)) {
      return { ...record, preorderSales: record.preorderSales.map(entry => entry.id === saleId ? { ...entry, refunds: next.refunds } : entry) };
    }
    return { ...record, saleTransactions: record.saleTransactions.map(entry => entry.id === saleId ? next : entry) };
  }

  function stockReturnCandidate(record) {
    const sale = salesOf(record, { includePending: true }).at(-1);
    if (!sale?.closed || sale.returned || sale.voided || record.status !== "已卖出" || record.preorderCancellation
      || I.isPreorder(record) && !record.arrivalCompletedDate && !record.arrivalCompletedAt) return null;
    return { sale, refundId: closingRefund(sale)?.id };
  }

  function confirmStockReturn(record, saleId, inputDate, today = I.today()) {
    const sale = stockReturnCandidate(record)?.sale;
    if (!sale || sale.id !== saleId) throw new Error("请先核对原出售和实际到货资料");
    const arrived = record.arrivalCompletedDate || record.arrivalCompletedAt?.slice(0, 10);
    if (arrived && I.dateValue(inputDate) && inputDate < arrived) throw new Error("实际收回日期不能早于藏品实际到货日期");
    const date = postedDate(inputDate, laterDate(sale.dealDate, arrived), today);
    if (!I.dateValue(date)) throw new Error("请填写藏品实际收回日期");
    return { ...record, status: "已入库", sale: null, soldDate: "", soldPrice: null,
      saleTransactions: record.saleTransactions.map(entry => entry.id === saleId ? { ...entry, returned: true, stockReturnDate: date, saleStateChangedAt: revisedAt(sale.saleStateChangedAt) } : entry) };
  }

  function correctStockReturnDate(record, saleId, inputDate, today = I.today()) {
    const sales = salesOf(record, { includePending: true });
    const index = sales.findIndex(sale => sale.id === saleId);
    const sale = sales[index];
    const previousDate = sale && returnDate(sale);
    if (!previousDate || !sale.closed) throw new Error("请先核对原出售和实际收回资料");
    const date = I.dateValue(inputDate);
    if (!date || date > today) throw new Error("请选择今天或之前的实际收回日期");
    const arrived = record.arrivalCompletedDate || record.arrivalCompletedAt?.slice(0, 10);
    if (date < laterDate(sale.dealDate, record.purchaseDate, arrived)) throw new Error("实际收回日期不能早于购买、出售或实际到货日期");
    if (sales.slice(index + 1).some(later => !later.voided && (!later.dealDate || date > later.dealDate))) {
      throw new Error("实际收回日期不能晚于藏品的后续出售日期");
    }
    if (date === previousDate) throw new Error("收回日期没有变化");
    return { ...record, saleTransactions: record.saleTransactions.map(entry => entry.id === saleId
      ? { ...entry, stockReturnDate: date, saleStateChangedAt: revisedAt(sale.saleStateChangedAt) } : entry) };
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
    return sale.stockReturnDate || sale.costReleaseDate || costReleaseRefund(sale)?.date || "";
  }

  function saleCost(record, sale = salesOf(record).findLast(entry => !entry.returned)) {
    if (unsettledCostReleaseDate(sale)) return 0;
    if (record.pricePending || sale?.unsettledCost && I.preorderBuyerConfirmationProblem(record)) return null;
    if (I.isPreorder(record) && !saleClosed(sale) && I.preorderBuyerConfirmationProblem(record)) return null;
    return record.paid != null || I.totalCents(record) != null || record.payments?.length > 0 ? I.netPaidCents(record) : null;
  }

  function saleRows(record) {
    return salesOf(record).flatMap(sale => {
      const usesCurrentCostDate = I.isPreorder(record) && (!saleClosed(sale) || sale.unsettledCost);
      const costDate = unsettledCostReleaseDate(sale) || (usesCurrentCostDate
        ? I.dateValue(I.paymentCompletionDate(record) || record.paymentCompletedDate) : sale.costConfirmedDate || "");
      const cost = saleCost(record, sale);
      const costCents = cost ?? I.netPaidCents(record);
      const historical = isHistorical(sale);
      const entries = historical ? [{ id: initialReceiptId, amountCents: sale.dealAmountCents, date: sale.dealDate || "" }] : activeReceipts(sale).sort(receiptOrder);
      const profitDay = date => date && costDate && costDate.slice(0, date.length) > date ? costDate : date;
      const profitDate = profitDay(entries[0]?.date || "");
      const refunds = activeRefunds(sale);
      const belongsToFirstProfit = date => profitDate && (date < profitDate || profitDate.length < 10 && date.startsWith(profitDate));
      const releaseDate = sale.stockReturnDate || sale.costReleaseDate;
      const releaseRefund = releaseDate ? null : costReleaseRefund(sale, refunds);
      // A single copy of the purchase cost can be reversed, even on already-merged backups with two return markers.
      const refundProfit = refund => -refund.amountCents + (entries.length && refund === releaseRefund ? costCents : 0);
      const earlyRefundProfit = refunds.filter(refund => belongsToFirstProfit(refund.date)).reduce((sum, refund) => sum + refundProfit(refund), 0);
      const earlyReturn = releaseDate && belongsToFirstProfit(releaseDate);
      const id = saleKey(record, sale.id);
      const rows = entries.map((entry, index) => {
        const { date, amountCents, dateSource } = entry;
        const first = index === 0;
        const defaultedReceipt = dateSource === "legacy_default";
        const adjustment = first ? -costCents + earlyRefundProfit + (earlyReturn ? costCents : 0) : 0;
        const rowId = entry.id === initialReceiptId ? id : `${id}:receipt:${encodeURIComponent(entry.id)}`;
        return { id: rowId, saleId: sale.id, receiptId: entry.id, date, profitDate: profitDay(date), cents: amountCents, costCents: first ? cost : null,
          ...(historical && sale.legacyDefaultYear ? { legacyDefaultYear: sale.legacyDefaultYear } : {}),
          actualAmountCents: historical ? null : amountCents, actualDate: historical ? "" : date, needsReceiptReview: historical || !date, defaultedReceipt,
          profitCents: cost != null ? amountCents + adjustment : null, dealDate: sale.dealDate || "", dealAmountCents: sale.dealAmountCents,
          type: historical ? "historical-sale" : "sale", label: historical ? "历史售出" : amountCents === 0 ? "售出结算" : "售出到账",
          note: sale.voided ? "旧版撤销记录仍有实际到账，待核对" : historical ? `按成交价估算，未计入收支${sale.legacyDefaultYear ? ` · 原默认归入 ${sale.legacyDefaultYear} 年` : ""}` : defaultedReceipt ? `按旧成交价及 ${date} 年默认补录`
            : !date ? "实收已确认，到账日期待补" : cost == null ? "成本待核对" : dateSource === "preorder_confirmation" ? "沿用旧版实际入账确认日期" : "" };
      });
      for (const refund of refunds) rows.push({ id: `${id}:refund:${encodeURIComponent(refund.id)}`, saleId: sale.id, refundId: refund.id, date: refund.date,
        profitDate: refund.date, returnsStock: sale.returned && refund === releaseRefund,
        profitIncluded: Boolean(profitDate && cost != null && belongsToFirstProfit(refund.date)),
        note: profitDate && cost != null && belongsToFirstProfit(refund.date) ? "盈亏并入售出首次确认账期" : "",
        cents: -refund.amountCents, costCents, type: "buyer-refund", label: "买家退款",
        profitCents: (cost != null || !entries.length) && !belongsToFirstProfit(refund.date) ? refundProfit(refund) : null });
      if (releaseDate) rows.push({ id: `${id}:stock-return`, saleId: sale.id, date: releaseDate, profitDate: profitDate ? releaseDate : "",
        cents: 0, costCents, type: "stock-return", label: sale.stockReturnDate ? "藏品已收回" : "已冲回售出成本",
        profitCents: cost != null && entries.length && !earlyReturn ? costCents : null });
      return rows;
    });
  }

  function recordRows(record) {
    return [...paymentRows(record), ...saleRows(record)].map(row => ({ ...row, recordId: record.id, name: record.name, category: record.category, sourceType: "collection" }));
  }

  function paymentAssociations(rows) {
    const payments = new Map();
    for (const row of rows.filter(item => item.type === "payment")) {
      for (const id of new Set([row.id, row.legacyRoot, ...(row.aliases || [])].filter(Boolean))) {
        const previous = payments.get(id);
        const dates = [...new Set([...(previous?.dates || []), ...(row.date ? [row.date] : [])])].sort();
        payments.set(id, { ...row, id, dates, cents: (previous?.cents || 0) + row.cents });
      }
    }
    return payments;
  }

  function project(records, manual, includeFixtures = true, linkedPayments = []) {
    const collection = records.filter(record => includeFixtures || !record.testData).flatMap(recordRows);
    const payments = paymentAssociations(collection.concat(linkedPayments));
    const life = manual.flatMap(expense => {
      const rounded = Math.round((Number(expense.amount) + Number.EPSILON) * 100);
      const cents = Number.isSafeInteger(rounded) ? rounded : 0;
      if (expense.category === "收藏" && expense.collectionPaymentRef) {
        const payment = payments.get(expense.collectionPaymentRef);
        if (payment?.cents === -cents) return [];
        return [{ ...expense, type: "manual-review", label: "关联付款待核对", reviewReason: payment ? "amount" : "missing", cents: -cents }];
      }
      return [{ ...expense, type: "manual", label: "生活支出", cents: -cents }];
    });
    return [...life, ...collection];
  }

  function hasConfirmedCash(record) {
    return I.cashEvents([record]).length > 0 || I.legacyExpense(record).cents > 0
      || salesOf(record).some(sale => sale.actualAmountCents != null || activeRefunds(sale).length);
  }

  function shouldArchive(record) {
    const { waitingForReceipt, remaining, buyerTask } = salePaymentState(record);
    return waitingForReceipt || remaining > 0 || Boolean(buyerTask || I.stage(record)) || hasConfirmedCash(record);
  }

  function totals(rows, period = "") {
    const value = { payment: 0, merchantRefund: 0, revenue: 0, buyerRefund: 0, profit: 0, manual: 0 };
    for (const row of rows) {
      if (row.type === "buyer-order" && row.parts) {
        for (const part of row.parts) if (forPeriod(part.date, period)) {
          value.payment += part.payment ?? 0;
          value.revenue += part.revenue ?? 0;
          value.buyerRefund += part.buyerRefund ?? 0;
          value.profit += part.profit ?? 0;
        }
        continue;
      }
      if (row.type === "historical-sale") continue;
      if (row.profitCents != null && forPeriod(row.profitDate, period)) value.profit += row.profitCents;
      if (!forPeriod(row.date, period)) continue;
      if (row.type === "payment" || (row.type === "manual" && row.category === "收藏")) value.payment -= row.cents;
      else if (row.type === "merchant-refund") value.merchantRefund += row.cents;
      else if (row.type === "sale") value.revenue += row.cents;
      else if (row.type === "buyer-refund") value.buyerRefund -= row.cents;
      else if (row.type === "buyer-order") {
        value.payment += row.expenseCents;
        value.revenue += row.incomeCents;
      }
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
      if (payment?.completesMerchantRefund != null && (payment.type !== "refund" || typeof payment.completesMerchantRefund !== "boolean")) return false;
      if (payment?.merchantRefundPeers != null && (payment.type !== "refund" || !Array.isArray(payment.merchantRefundPeers)
        || payment.merchantRefundPeers.some(id => typeof id !== "string" || !id || id === String(payment.id)))) return false;
      if (!payment?.paymentAliases) continue;
      if (!Array.isArray(payment.paymentAliases)) return false;
      for (const alias of payment.paymentAliases) {
        if (typeof alias?.id !== "string" || !alias.id || typeof alias.signature !== "string" || paymentIds.has(alias.id) || aliasIds.has(alias.id) || !validAliasHistory(alias)) return false;
        aliasIds.add(alias.id);
      }
    }
    const rawSaleIds = new Set([...(record.saleTransactions || []), ...(record.preorderSales || [])].map(sale => String(sale?.id)));
    const saleAliasIds = new Set();
    let lastReturn = "";
    for (const sale of [...(record.saleTransactions || []), ...(record.preorderSales || [])]) {
      if (!sale?.id || ids.has(String(sale.id)) || !validDate(sale.actualDate) || !validDate(sale.buyerConfirmedDate)
        || sale.stockReturnDate && !I.dateValue(sale.stockReturnDate) || !validDate(sale.stockReturnDate) || !validDate(sale.costReleaseDate)) return false;
      if (sale.pendingReceiptWithdrawal != null && typeof sale.pendingReceiptWithdrawal !== "string"
        || sale.reviewedReceiptWithdrawals != null && (!Array.isArray(sale.reviewedReceiptWithdrawals)
          || sale.reviewedReceiptWithdrawals.some(version => typeof version !== "string"))) return false;
      if ([sale.reviewedClosingRefundPairs, sale.confirmedRefundVersions].some(versions => versions != null
        && (!Array.isArray(versions) || versions.some(version => typeof version !== "string")))) return false;
      if (sale.receiptPlanFinalId != null && typeof sale.receiptPlanFinalId !== "string"
        || sale.reviewedFinalReceiptPairs != null && (!Array.isArray(sale.reviewedFinalReceiptPairs)
          || sale.reviewedFinalReceiptPairs.some(pair => typeof pair !== "string"))) return false;
      ids.add(String(sale.id));
      if (sale.saleAliases != null) {
        if (!["ordinary", "preorder"].includes(sale.source) && !["pending", "confirmed", "cancelled"].includes(sale.status)
          || !Array.isArray(sale.saleAliases)) return false;
        for (const alias of sale.saleAliases) {
          if (typeof alias !== "string" || !alias || rawSaleIds.has(alias) || saleAliasIds.has(alias)) return false;
          saleAliasIds.add(alias);
        }
      }
      if (sale.reviewedBuyerDates != null && (typeof sale.reviewedBuyerDates !== "object" || Array.isArray(sale.reviewedBuyerDates)
        || Object.entries(sale.reviewedBuyerDates).some(([field, versions]) => !preorderDateFields.includes(field)
          || !Array.isArray(versions) || versions.some(version => typeof version !== "string")))) return false;
      if (sale.actualAmountCents != null && !validCents(sale.actualAmountCents) || sale.dealAmountCents != null && !validCents(sale.dealAmountCents)
        || sale.orderAmountCents != null && !validCents(sale.orderAmountCents)) return false;
      if (sale.receiptCleared && sale.actualAmountCents != null) return false;
      if (sale.actualDate && sale.actualAmountCents == null && sale.actualAmount == null) return false;
      const dealDate = sale.dealDate || sale.date;
      if (dealDate && dealDate < lastReturn && !sale.voided && sale.status !== "cancelled") return false;
      if (sale.actualDate && dealDate && sale.actualDate < dealDate.slice(0, sale.actualDate.length)) return false;
      if (sale.actualAmount != null && (!/^\d+(?:\.\d{1,2})?$/.test(String(sale.actualAmount)) || !validCents(I.cents(sale.actualAmount, true)))) return false;
      const funds = { ...sale, dealDate, actualAmountCents: sale.actualAmountCents ?? I.cents(sale.actualAmount, true) };
      if (sale.status === "cancelled" && funds.actualAmountCents != null) return false;
      if (sale.receipts != null) {
        if (!Array.isArray(sale.receipts) || sale.receipts.some(entry => typeof entry?.id !== "string" || !entry.id || !validCents(entry.amountCents)
          || typeof entry.date !== "string" || !validDate(entry.date) || entry.date && dealDate && entry.date < dealDate.slice(0, entry.date.length)
          || !validReviewedVersions(entry)
          || entry.voided != null && typeof entry.voided !== "boolean")) return false;
        if (new Set(sale.receipts.map(entry => entry.id)).size !== sale.receipts.length) return false;
        const receiptIds = new Set(sale.receipts.map(entry => entry.id)), aliases = new Set();
        for (const receipt of sale.receipts) {
          if (receipt.duplicateAliases == null) continue;
          if (!Array.isArray(receipt.duplicateAliases)) return false;
          for (const alias of receipt.duplicateAliases) {
          if (typeof alias?.id !== "string" || !alias.id || typeof alias.signature !== "string" || receiptIds.has(alias.id) || aliases.has(alias.id)
            || !validAliasHistory(alias)) return false;
            aliases.add(alias.id);
          }
        }
        const calculated = receiptFields(sale.receipts);
        if (!validCents(calculated.actualAmountCents ?? 0) || funds.actualAmountCents !== calculated.actualAmountCents
          || (sale.actualDate || "") !== calculated.actualDate) return false;
      }
      if (sale.orderAmountCents != null && sale.orderAmountCents < funds.actualAmountCents) return false;
      if (sale.stockReturnDate && sale.stockReturnDate < laterDate(dealDate, record.arrivalCompletedDate || record.arrivalCompletedAt?.slice(0, 10))) return false;
      if (sale.refunds != null) {
        if (!Array.isArray(sale.refunds) || sale.refunds.some(refund => !refund?.id || !validCents(refund.amountCents) || refund.amountCents <= 0 || !I.dateValue(refund.date) || !validDate(refund.date)
          || !validReviewedVersions(refund) || refund.reference != null && (typeof refund.reference !== "string" || refund.reference.length > 80))) return false;
        const refundIds = new Set(sale.refunds.map(refund => String(refund.id)));
        const refundAliasIds = new Set();
        if (refundIds.size !== sale.refunds.length) return false;
        for (const refund of sale.refunds) {
          if (refund.duplicateAliases == null) continue;
          if (!Array.isArray(refund.duplicateAliases)) return false;
          for (const alias of refund.duplicateAliases) {
            if (!alias?.id || typeof alias.id !== "string" || typeof alias.signature !== "string" || refundIds.has(alias.id) || refundAliasIds.has(alias.id) || !validAliasHistory(alias)) return false;
            refundAliasIds.add(alias.id);
          }
        }
        const active = activeRefunds(sale);
        const references = active.filter(refund => refund.reference).map(refund => refund.reference);
        if (new Set(references).size !== references.length) return false;
        if (active.reduce((sum, refund) => sum + refund.amountCents, 0) > refundLimit(funds)) return false;
        if (active.some(refund => refund.date < refundEarliest(funds)
          || refund.returned && !sale.stockReturnDate && refund.date < (record.arrivalCompletedDate || record.arrivalCompletedAt?.slice(0, 10) || ""))) return false;
        if (receivesAfter(funds, refundClosureDate(funds))) return false;
      }
      lastReturn = laterDate(lastReturn, returnDate(sale));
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

  function compatiblePreorderResults(first, second, { mergeReceipts = false } = {}) {
    if (first.status !== second.status) return false;
    if (first.status === "cancelled") return first.cancelDate === second.cancelDate && (first.cancelNote || "") === (second.cancelNote || "");
    if (first.confirmedDate && second.confirmedDate && first.confirmedDate !== second.confirmedDate) return false;
    if (hasValue(first, "orderAmountCents") && hasValue(second, "orderAmountCents") && first.orderAmountCents !== second.orderAmountCents) return false;
    if (mergeReceipts || first.receipts || second.receipts) return true;
    if (hasValue(first, "actualAmount") && hasValue(second, "actualAmount") && I.cents(first.actualAmount) !== I.cents(second.actualAmount)) return false;
    return sameKnownDate(first.actualDate, second.actualDate);
  }

  const refundSignature = refund => JSON.stringify([refund.date, refund.amountCents]);
  const refundValue = refund => [refund.date, refund.amountCents, Boolean(refund.returned), Boolean(refund.releaseCost || refund.returned), Boolean(refund.voided)];
  const refundEvidence = refund => JSON.stringify([...refundValue(refund), refund.reference || ""]);
  const refundVersion = refund => JSON.stringify([String(refund.id), entryVersion(refund, refundEvidence)]);
  const refundChoiceKey = (saleId, signature) => JSON.stringify([saleId, signature]);
  const editTime = entry => Date.parse(entry.editedAt) || 0;
  const entryVersion = (entry, evidence) => JSON.stringify([evidence(entry), editTime(entry)]);
  const validReviewedVersions = entry => entry.reviewedVersions == null
    || Array.isArray(entry.reviewedVersions) && entry.reviewedVersions.every(value => typeof value === "string");

  function compareReviewedVersions(first, second, evidence, differs) {
    const ours = editTime(first), theirs = editTime(second);
    const firstReviewed = first.reviewedVersions?.includes(entryVersion(second, evidence)) || false;
    const secondReviewed = second.reviewedVersions?.includes(entryVersion(first, evidence)) || false;
    if (firstReviewed !== secondReviewed) return firstReviewed ? first : second;
    if (differs && (firstReviewed || !ours || !theirs || ours === theirs)) return null;
    return theirs === ours ? undefined : theirs > ours ? second : first;
  }

  function rememberEntryVersions(chosen, first, second, rejected, evidence) {
    const versions = [...new Set([...(first.reviewedVersions || []), ...(second.reviewedVersions || []),
      ...(rejected ? [entryVersion(rejected, evidence)] : [])])].filter(version => version !== entryVersion(chosen, evidence));
    const result = { ...chosen };
    if (versions.length) result.reviewedVersions = versions;
    else delete result.reviewedVersions;
    return result;
  }

  function unresolvedVersions(saleId, left, right, preferred) {
    const incoming = new Map(right.map(entry => [String(entry.id), entry]));
    return left.flatMap(local => {
      const id = String(local.id), other = incoming.get(id);
      return other && !preferred(local, other)
        ? [{ key: JSON.stringify([saleId, id, id]), changed: true, sameId: true, local, incoming: other }] : [];
    });
  }

  const refundsDisagree = (first, second) => JSON.stringify(refundValue(first)) !== JSON.stringify(refundValue(second))
    || Boolean(first.reference && second.reference && first.reference !== second.reference);

  function preferredRefundVersion(first, second) {
    const compared = compareReviewedVersions(first, second, refundEvidence, refundsDisagree(first, second));
    return compared === undefined ? (second.reference && !first.reference ? second : first) : compared;
  }

  function closingRefundPair(first, second, left, right, groups) {
    const local = closingRefund(first), incoming = closingRefund(second);
    if (!local || !incoming || local.id === incoming.id || !left.includes(local) || !right.includes(incoming)) return null;
    if (local.reference && incoming.reference || groups.some(group => group.changed
      ? group.local.id === local.id || group.incoming.id === incoming.id
      : group.local.includes(String(local.id)) || group.incoming.includes(String(incoming.id)))) return null;
    const pair = JSON.stringify([String(local.id), String(incoming.id)].sort());
    if ([...(first.reviewedClosingRefundPairs || []), ...(second.reviewedClosingRefundPairs || [])].includes(pair)) return null;
    return { key: JSON.stringify([first.id, "closing-refunds", pair]), pair, closing: true, changed: true, local, incoming };
  }

  function refundMergeGroups(first, second) {
    const saleId = first.id, left = first.refunds || [], right = second.refunds || [];
    const review = aliasedEntryGroups(saleId, left, right, refundEvidence, "退款");
    const groups = refundOverlapGroups(saleId, review.unmatchedLeft, review.unmatchedRight);
    const sameId = unresolvedVersions(saleId, review.unmatchedLeft, review.unmatchedRight, preferredRefundVersion);
    const localIds = new Set(review.unmatchedLeft.map(refund => String(refund.id)));
    const incomingIds = new Set(review.unmatchedRight.map(refund => String(refund.id)));
    const references = new Map(review.unmatchedRight.filter(refund => !refund.voided && refund.reference && !localIds.has(String(refund.id)))
      .map(refund => [refund.reference, refund]));
    const sameReference = review.unmatchedLeft.flatMap(local => {
      if (local.voided || !local.reference || incomingIds.has(String(local.id))) return [];
      const incoming = references.get(local.reference);
      return incoming && refundsDisagree(local, incoming)
        ? [{ key: JSON.stringify([saleId, local.id, incoming.id]), changed: true, sameReference: true, local, incoming }] : [];
    });
    const existing = [...review.groups, ...sameId, ...sameReference, ...groups];
    const closing = closingRefundPair(first, second, review.unmatchedLeft, review.unmatchedRight, existing);
    return { ...review, groups: closing ? [...existing, closing] : existing };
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

  function buyerRefundReview(first, second, saleMatch) {
    return reviewPairs(first, second, saleMatch).flatMap(([local, incoming]) => refundMergeGroups(local, incoming).groups.map(group => ({
      ...group, saleId: local.id,
      localRefunds: group.changed ? [group.local] : activeRefunds(local).filter(refund => group.local.includes(String(refund.id))),
      incomingRefunds: group.changed ? [group.incoming] : activeRefunds(incoming).filter(refund => group.incoming.includes(String(refund.id))),
    })));
  }

  function mergeRefunds(first, second, options = {}) {
    const review = refundMergeGroups(first, second);
    let { left, right } = review;
    let closingChoice;
    const closingPairs = new Set([...(first.reviewedClosingRefundPairs || []), ...(second.reviewedClosingRefundPairs || [])]);
    const omitLocal = new Set(), omitIncoming = new Set();
    const retained = new Map(), reviewed = new Map(), chosenVersions = new Map();
    for (const group of review.groups) {
      const choice = options.refundChoices?.get(group.key) || (options.allowDuplicateRefunds ? "both" : "");
      if (group.closing) {
        if (!["local", "incoming", "both"].includes(choice)) throw mergeConflict("两端都记录了整单退款，请核对是否为同一笔扣款", "collection-buyer-refund-overlap");
        closingChoice = choice;
        if (choice === "both") {
          closingPairs.add(group.pair);
          continue;
        }
      }
      if (group.changed) {
        if (!["local", "incoming"].includes(choice)) {
          const reason = group.sameId ? "同编号买家退款的金额、日期或状态不同，请核对这一笔"
            : group.sameReference ? "同一凭证的买家退款资料不同，请核对这一笔"
            : "已核对的买家退款有新金额、日期或状态，请核对这一笔";
          throw mergeConflict(reason, "collection-buyer-refund-overlap");
        }
        const keep = group[choice], discard = group[choice === "local" ? "incoming" : "local"];
        if (group.sameId) {
          chosenVersions.set(String(keep.id), { keep, discard });
          continue;
        }
        const omitted = choice === "local" ? omitIncoming : omitLocal;
        omitted.add(String(discard.id));
        reviewed.set(String(keep.id), { keep, discard });
        continue;
      }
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
    const excluded = new Set([...reviewed.values()].map(({ discard }) => String(discard.id)));
    left = left.filter(refund => !omitLocal.has(String(refund.id)) && !excluded.has(String(refund.id))).map(keepRefund);
    right = right.filter(refund => !omitIncoming.has(String(refund.id)) && !excluded.has(String(refund.id))).map(keepRefund);
    const refunds = new Map(right.map(refund => [String(refund.id), refund]));
    const references = new Map(right.filter(refund => !refund.voided && refund.reference).map(refund => [refund.reference, refund]));
    for (const refund of left) {
      const id = String(refund.id);
      const prior = refunds.get(id) || (!refund.voided && refund.reference && references.get(refund.reference));
      if (!prior) {
        refunds.set(id, refund);
        continue;
      }
      const sameId = String(prior.id) === id;
      const reviewedVersion = chosenVersions.get(id);
      const chosen = sameId ? reviewedVersion?.keep || preferredRefundVersion(refund, prior) : refund;
      if (!chosen || !sameId && refundsDisagree(refund, prior)) throw mergeConflict("同一笔买家退款的资料不同，请核对");
      if (!sameId) refunds.delete(String(prior.id));
      const aliases = mergePaymentAliases(prior.duplicateAliases || [], refund.duplicateAliases || []);
      if (!sameId) aliases.push({ id: String(prior.id), signature: refundEvidence(prior) });
      const result = rememberEntryVersions(chosen, prior, refund, reviewedVersion?.discard, refundEvidence);
      refunds.set(id, { ...result, ...(aliases.length ? { duplicateAliases: aliases } : {}) });
    }
    for (const [id, { keep, discard }] of reviewed) {
      const aliases = mergePaymentAliases(refunds.get(id)?.duplicateAliases || keep.duplicateAliases || [],
        [...(discard.duplicateAliases || []), { id: String(discard.id), signature: refundEvidence(discard) }]);
      // If review switches IDs, the old alias also identifies the undated version of the chosen ID.
      const previous = (discard.duplicateAliases || []).filter(alias => alias.id === id)
        .map(alias => JSON.stringify([alias.signature, 0]));
      const versions = [...new Set([...(keep.reviewedVersions || []), ...previous])]
        .filter(version => version !== entryVersion(keep, refundEvidence));
      refunds.set(id, { ...keep, duplicateAliases: aliases.filter(alias => !refunds.has(alias.id)),
        ...(versions.length ? { reviewedVersions: versions } : {}) });
    }
    return { refunds: [...refunds.values()], closingChoice, closingPairs: [...closingPairs] };
  }

  const receiptEvidence = entry => JSON.stringify([entry.date, entry.amountCents, Boolean(entry.voided)]);
  const receiptDisagrees = (first, second) => first.amountCents !== second.amountCents || !sameKnownDate(first.date, second.date)
    || Boolean(first.voided) !== Boolean(second.voided);

  function preferredReceiptVersion(first, second) {
    if (isDefaultReceipt(first) && isDefaultReceipt(second)) {
      if (Boolean(first.voided) !== Boolean(second.voided)) return first.voided ? first : second;
      return first.date <= second.date ? first : second;
    }
    if (isDefaultReceipt(first) !== isDefaultReceipt(second)) return isDefaultReceipt(first) ? second : first;
    const compared = compareReviewedVersions(first, second, receiptEvidence, receiptDisagrees(first, second));
    return compared === undefined ? (second.date.length > first.date.length ? second : first) : compared;
  }

  function aliasedEntryGroups(saleId, left, right, evidence, label) {
    const changed = new Map();
    const suppressed = (entries, other, local) => {
      const aliases = new Map(other.flatMap(entry => (entry.duplicateAliases || []).map(alias => [alias.id, { entry, alias }])));
      return entries.filter(entry => {
        const match = aliases.get(String(entry.id));
        if (!match) return true;
        const reciprocal = entry.duplicateAliases?.find(alias => alias.id === String(match.entry.id));
        const signature = evidence(entry), otherSignature = evidence(match.entry);
        if (matchesAlias(match.alias, signature) && (!reciprocal || matchesAlias(reciprocal, otherSignature) && signature === otherSignature)) {
          return Boolean(reciprocal) && String(entry.id) < String(match.entry.id);
        }
        const [first, second] = local ? [entry, match.entry] : [match.entry, entry];
        const key = JSON.stringify([saleId, first.id, second.id]);
        changed.set(key, { key, changed: true, local: first, incoming: second });
        return true;
      });
    };
    const first = new Set(suppressed(left, right, true)), second = new Set(suppressed(right, left, false));
    const groups = [...changed.values()];
    const ids = groups.flatMap(group => [String(group.local.id), String(group.incoming.id)]);
    const affected = new Set(ids);
    if (affected.size !== ids.length) throw mergeConflict(`多笔已核对${label}的关联同时发生变化，请核对原记录`);
    const isAffected = entry => affected.has(String(entry.id));
    return {
      left: left.filter(entry => isAffected(entry) || first.has(entry)),
      right: right.filter(entry => isAffected(entry) || second.has(entry)),
      unmatchedLeft: [...first].filter(entry => !isAffected(entry)),
      unmatchedRight: [...second].filter(entry => !isAffected(entry)),
      groups,
    };
  }

  function summaryReceiptsDisagree(first, second) {
    return !first.receipts && !second.receipts && first.actualAmountCents != null && second.actualAmountCents != null
      && !isDefaultReceipt(first) && !isDefaultReceipt(second)
      && (first.actualAmountCents !== second.actualAmountCents || (first.dateSource !== "preorder_confirmation"
        && second.dateSource !== "preorder_confirmation" && !sameKnownDate(first.actualDate, second.actualDate)));
  }

  function legacyReceiptWithdrawal(sale) {
    return sale.pendingReceiptWithdrawal ?? (!sale.receipts && sale.receiptCleared ? sale.receiptReviewedAt || "" : null);
  }

  function receiptWithdrawalReview(first, second, left, right) {
    const reviewed = [...new Set([...(first.reviewedReceiptWithdrawals || []), ...(second.reviewedReceiptWithdrawals || [])])];
    const firstRevision = legacyReceiptWithdrawal(first), secondRevision = legacyReceiptWithdrawal(second);
    const pending = [{ revision: firstRevision, side: "local", receipts: right }, { revision: secondRevision, side: "incoming", receipts: left }]
      .filter(({ revision }) => revision != null && !reviewed.includes(revision))
      .sort((a, b) => (Date.parse(b.revision) || 0) - (Date.parse(a.revision) || 0));
    if (!pending.length) return { reviewed, groups: [] };
    const { revision, side, receipts } = pending[0];
    const original = receipts.find(entry => entry.id === initialReceiptId || entry.duplicateAliases?.some(alias => alias.id === initialReceiptId));
    const edit = original && editTime(original);
    const newerWithdrawal = edit && edit < (Date.parse(revision) || 0);
    const wouldSeparateRefunds = receipts.filter(entry => !entry.voided).length === 1 && (activeRefunds(first).length || activeRefunds(second).length);
    if (original && (original.voided || !wouldSeparateRefunds && (isDefaultReceipt(original) || newerWithdrawal))) {
      return { reviewed, revision, pending, automatic: original.id, groups: [] };
    }
    const candidates = original ? [original] : receipts.filter(entry => !entry.voided);
    const groups = candidates.map(entry => {
      const withdrawal = { id: entry.id, date: "", amountCents: null, voided: true, editedAt: revision };
      const [local, incoming] = side === "local" ? [withdrawal, entry] : [entry, withdrawal];
      return { key: JSON.stringify([first.id, "receipt-withdrawal", entry.id]), local, incoming, changed: true, withdrawal: true };
    });
    return { reviewed, revision, pending, groups };
  }

  function finalReceipt(sale) {
    if (sale.receiptPlanFinal !== true) return null;
    const entries = activeReceipts(sale);
    if (sale.receiptPlanFinalId) return entries.find(entry => entry.id === sale.receiptPlanFinalId
      || entry.duplicateAliases?.some(alias => alias.id === sale.receiptPlanFinalId));
    return entries.find(entry => entry.editedAt && entry.editedAt === sale.receiptPlanUpdatedAt)
      || [...entries].sort((a, b) => editTime(a) - editTime(b) || receiptOrder(a, b)).at(-1);
  }

  function finalReceiptReview(first, second, review, groups) {
    const local = finalReceipt(first), incoming = finalReceipt(second);
    if (!local || !incoming || local.id === incoming.id
      || review.unmatchedLeft.some(entry => entry.id === incoming.id) || review.unmatchedRight.some(entry => entry.id === local.id)) return null;
    const pair = JSON.stringify([local.id, incoming.id].sort());
    if ([...(first.reviewedFinalReceiptPairs || []), ...(second.reviewedFinalReceiptPairs || [])].includes(pair)) return null;
    const samePair = groups.find(group => group.local.id === local.id && group.incoming.id === incoming.id);
    if (samePair) {
      samePair.finalReceiptPair = pair;
      return null;
    }
    if (!review.unmatchedLeft.some(entry => entry.id === local.id) || !review.unmatchedRight.some(entry => entry.id === incoming.id)) return null;
    return { key: JSON.stringify([first.id, "final-receipts", pair]), local, incoming, finalReceiptPair: pair };
  }

  function receiptMergeGroups(first, second) {
    const summary = summaryReceiptsDisagree(first, second);
    const saleId = first.id, left = receiptEntries(first), right = receiptEntries(second);
    const withdrawals = receiptWithdrawalReview(first, second, left, right);
    if (!first.receipts && !second.receipts && !summary && !withdrawals.pending && !withdrawals.reviewed.length) return null;
    const review = aliasedEntryGroups(saleId, left, right, receiptEvidence, "到账");
    const groups = receiptOverlapGroups(saleId, review.unmatchedLeft, review.unmatchedRight);
    const confirmed = new Set([...(first.confirmedRefundVersions || []), ...(second.confirmedRefundVersions || [])]);
    const pendingRefunds = [...new Map([...activeRefunds(first), ...activeRefunds(second)]
      .filter(refund => !confirmed.has(refundVersion(refund))).map(refund => [refundVersion(refund), refund])).values()];
    const leftById = new Map(review.unmatchedLeft.map(entry => [entry.id, entry]));
    const rightById = new Map(review.unmatchedRight.map(entry => [entry.id, entry]));
    const survives = (entry, other) => !entry.voided && (!other || !other.voided || preferredReceiptVersion(entry, other) === entry);
    const hasActiveReceipt = review.unmatchedLeft.some(entry => survives(entry, rightById.get(entry.id)))
      || review.unmatchedRight.some(entry => survives(entry, leftById.get(entry.id)));
    const refundWithdrawal = !hasActiveReceipt && pendingRefunds.length && !withdrawals.pending;
    const differsOnWithdrawal = (a, b) => Boolean(a.voided) !== Boolean(b.voided);
    const preferred = (a, b) => summary || refundWithdrawal && differsOnWithdrawal(a, b) ? null : preferredReceiptVersion(a, b);
    const sameId = unresolvedVersions(saleId, review.unmatchedLeft, review.unmatchedRight, preferred);
    if (summary) sameId.forEach(group => { group.summary = true; });
    if (refundWithdrawal) [...review.groups, ...sameId].filter(group => differsOnWithdrawal(group.local, group.incoming))
      .forEach(group => { group.linkedRefunds = pendingRefunds; });
    const existing = [...withdrawals.groups, ...review.groups, ...sameId, ...groups];
    const final = finalReceiptReview(first, second, review, existing);
    return { ...review, withdrawals, groups: final ? [...existing, final] : existing };
  }

  function receiptOverlapGroups(saleId, left, right) {
    const leftIds = new Set(left.map(entry => entry.id)), rightIds = new Set(right.map(entry => entry.id));
    const ours = left.filter(entry => !entry.voided && !rightIds.has(entry.id)).sort(receiptOrder);
    const theirs = right.filter(entry => !entry.voided && !leftIds.has(entry.id)).sort(receiptOrder);
    const candidates = new Map();
    for (const entry of ours) {
      const key = receiptEvidence(entry);
      if (!candidates.has(key)) candidates.set(key, []);
      candidates.get(key).push(entry);
    }
    const byAmount = new Map();
    for (const entry of ours) {
      if (!byAmount.has(entry.amountCents)) byAmount.set(entry.amountCents, []);
      byAmount.get(entry.amountCents).push(entry);
    }
    const groups = [];
    const group = (local, incoming, details) => ({
      key: JSON.stringify([saleId, local.id, incoming.id]), date: local.date.length > incoming.date.length ? local.date : incoming.date,
      amountCents: incoming.amountCents, local, incoming, unknownDate: !local.date || !incoming.date, ...details,
    });
    const exactLocal = new Set(), exactIncoming = new Set();
    for (const entry of theirs) {
      const match = candidates.get(receiptEvidence(entry))?.shift();
      if (match) {
        groups.push(group(match, entry));
        exactLocal.add(match.id);
        exactIncoming.add(entry.id);
      }
      for (const other of byAmount.get(entry.amountCents) || []) {
        if (other.date.length !== entry.date.length && sameKnownDate(other.date, entry.date)) groups.push(group(other, entry, { partialDate: true }));
      }
    }
    const byDate = new Map();
    for (const entry of ours) {
      if (entry.date.length !== 10 || exactLocal.has(entry.id) || isDefaultReceipt(entry)) continue;
      if (!byDate.has(entry.date)) byDate.set(entry.date, []);
      byDate.get(entry.date).push(entry);
    }
    for (const entry of theirs) {
      if (exactIncoming.has(entry.id) || isDefaultReceipt(entry)) continue;
      for (const other of byDate.get(entry.date) || []) {
        if (other.amountCents !== entry.amountCents) groups.push(group(other, entry, { differentAmount: true }));
      }
    }
    return groups;
  }

  function receiptReview(first, second, saleMatch) {
    return reviewPairs(first, second, saleMatch).flatMap(([local, incoming]) => receiptMergeGroups(local, incoming)?.groups || []);
  }

  function mergeReceipts(first, second, options) {
    const entryMerge = receiptMergeGroups(first, second);
    if (entryMerge) {
      const { left, right, groups, withdrawals } = entryMerge;
      const omitted = new Set(), reviewedDuplicates = new Map(), reviewedEntries = new Map(), chosenVersions = new Map();
      const finalPairs = new Set([...(first.reviewedFinalReceiptPairs || []), ...(second.reviewedFinalReceiptPairs || [])]);
      let withdrawnId = withdrawals.automatic;
      let acceptsRefundsWithoutReceipt = false;
      for (const group of groups) {
        const choice = options.receiptChoices?.get(group.key);
        if (!["local", "incoming", ...(group.changed ? [] : ["both"])].includes(choice)) {
          const reason = group.finalReceiptPair ? "两端均标记了结清，请核对末次到账是否为同一笔"
            : group.linkedRefunds ? "撤回到账会让已有退款失去对应收款，请核对实际退款"
            : group.withdrawal ? "旧备份有已撤回的到账，请逐笔核对是否属于同一笔"
            : group.sameId ? "同编号到账的金额、日期或撤回状态不同，请核对这一笔"
            : group.changed ? "已核对的到账有新金额、日期或撤回记录，请核对这一笔"
              : group.differentAmount ? "同一天的到账金额不同，请核对是否为同一笔"
              : group.unknownDate ? "同金额的到账有日期待补，请逐笔核对是否重复"
                : group.partialDate ? "同金额的到账日期范围重叠，请逐笔核对是否重复" : "同一笔售出有同日同金额的到账，请逐笔核对是否重复";
          throw mergeConflict(reason, "collection-receipt-overlap");
        }
        if (choice === "both") {
          if (group.finalReceiptPair) finalPairs.add(group.finalReceiptPair);
          continue;
        }
        const kept = group[choice], duplicate = group[choice === "local" ? "incoming" : "local"];
        if (group.linkedRefunds && kept.voided) acceptsRefundsWithoutReceipt = true;
        if (group.withdrawal) {
          if (kept.voided && withdrawnId) throw mergeConflict("一条历史撤回只能对应一笔到账，请核对其他明细", "collection-receipt-overlap");
          if (kept.voided) withdrawnId = kept.id;
          continue;
        }
        if (group.sameId) {
          chosenVersions.set(kept.id, { kept, duplicate });
          continue;
        }
        if (omitted.has(kept.id) || omitted.has(duplicate.id) || reviewedDuplicates.has(kept.id) || reviewedDuplicates.has(duplicate.id)) {
          throw mergeConflict("同一条到账只能与另一端的一条到账合并，请调整核对选项", "collection-receipt-overlap");
        }
        omitted.add(duplicate.id);
        reviewedDuplicates.set(kept.id, duplicate);
        if (group.changed || group.finalReceiptPair) reviewedEntries.set(kept.id, kept);
      }
      const byId = new Map();
      for (const entry of [...left, ...right].filter(item => !omitted.has(item.id))) {
        const prior = byId.get(entry.id);
        if (!prior) {
          byId.set(entry.id, entry);
          continue;
        }
        const chosenVersion = chosenVersions.get(entry.id);
        const chosen = chosenVersion?.kept || preferredReceiptVersion(prior, entry);
        if (!chosen) throw mergeConflict("同编号到账的金额、日期或撤回状态不同，请核对这一笔", "collection-receipt-overlap");
        const aliases = mergePaymentAliases(prior.duplicateAliases || [], entry.duplicateAliases || []);
        const merged = rememberEntryVersions(chosen, prior, entry, chosenVersion?.duplicate, receiptEvidence);
        byId.set(entry.id, { ...merged, ...(aliases.length ? { duplicateAliases: aliases } : {}) });
      }
      const entries = [...byId.values()].map(entry => {
        if (entry.id === withdrawnId && !entry.voided) {
          const withdrawn = { ...entry, voided: true, editedAt: withdrawals.revision || entry.editedAt };
          return rememberEntryVersions(withdrawn, entry, entry, entry, receiptEvidence);
        }
        const duplicate = reviewedDuplicates.get(entry.id);
        if (!duplicate) return entry;
        const chosen = reviewedEntries.get(entry.id) || entry;
        const duplicates = [...(duplicate.duplicateAliases || []), { id: duplicate.id, signature: receiptEvidence(duplicate) }];
        const aliases = mergePaymentAliases(entry.duplicateAliases || [], duplicates).filter(alias => !byId.has(alias.id));
        // The discarded ID may remember older copies of the ID selected in this review.
        const prior = duplicates.find(alias => alias.id === entry.id);
        const versions = [...new Set([...(chosen.reviewedVersions || []), ...[prior?.signature, ...(prior?.priorSignatures || [])]
          .filter(Boolean).map(signature => JSON.stringify([signature, 0]))])].filter(version => version !== entryVersion(chosen, receiptEvidence));
        return { ...chosen, duplicateAliases: aliases, ...(versions.length ? { reviewedVersions: versions } : {}) };
      }).sort(receiptOrder);
      const reviewed = (Date.parse(second.receiptReviewedAt) || 0) > (Date.parse(first.receiptReviewedAt) || 0) ? second : first;
      const resolvedWithdrawal = Boolean(withdrawals.automatic || withdrawals.groups.length);
      const revisions = [...withdrawals.reviewed, ...(resolvedWithdrawal ? withdrawals.pending.map(({ revision }) => revision) : [])];
      return { ...receiptFields(entries), receiptReviewedAt: reviewed.receiptReviewedAt,
        acceptsRefundsWithoutReceipt,
        ...(finalPairs.size ? { reviewedFinalReceiptPairs: [...finalPairs] } : {}),
        pendingReceiptWithdrawal: resolvedWithdrawal ? undefined : withdrawals.revision,
        ...(revisions.length ? { reviewedReceiptWithdrawals: [...new Set(revisions)] } : {}) };
    }
    const receipt = preferredReceipt(first, second);
    return { actualAmountCents: receipt.actualAmountCents, actualDate: receipt.actualDate, dateSource: receipt.dateSource,
      receiptReviewedAt: receipt.receiptReviewedAt, receiptCleared: receipt.receiptCleared };
  }

  const isRealReceipt = receipt => receipt.dateSource !== "legacy_default";
  const hasRealReceipt = sale => activeReceipts(sale).some(isRealReceipt);

  const saleIds = sale => [sale.id, ...(sale.saleAliases || [])];
  const saleEntries = record => [...(record.saleTransactions || []), ...(record.preorderSales || []).map(preorderSale)];

  function possibleSaleMatch(first, second) {
    const active = record => {
      const preorder = I.latestPreorderSale(record);
      return preorder && ["pending", "confirmed"].includes(preorder.status) ? preorderSale(preorder)
        : record.status === "已卖出" ? (record.saleTransactions || []).findLast(sale => !saleClosed(sale)) : null;
    };
    const local = active(first), incoming = active(second);
    if (!local || !incoming || !["ordinary", "preorder"].includes(local.source) || local.source !== incoming.source
      || local.source === "preorder" && (!local.platform || local.platform !== incoming.platform)
      || typeof local.id !== "string" || typeof incoming.id !== "string" || !I.dateValue(local.dealDate)
      || local.dealDate !== incoming.dealDate || !validCents(local.dealAmountCents) || local.dealAmountCents !== incoming.dealAmountCents) return null;
    const overlaps = (sale, others) => others.some(other => saleIds(sale).some(id => saleIds(other).includes(id)));
    if (overlaps(local, saleEntries(second)) || overlaps(incoming, saleEntries(first))) return null;
    return { key: JSON.stringify([local.id, incoming.id]), local, incoming };
  }

  function scopeSaleReceipts(sale, canonicalId, aliases) {
    // Each unlinked sale can independently use the reserved initial-receipt ID.
    const scoped = id => id === initialReceiptId ? `sale-initial:${encodeURIComponent(sale.id)}` : id;
    const entries = receiptEntries(sale).map(entry => ({
      ...entry, id: scoped(entry.id),
      ...(entry.duplicateAliases ? { duplicateAliases: entry.duplicateAliases.map(alias => ({ ...alias, id: scoped(alias.id) })) } : {}),
    }));
    return { ...sale, id: canonicalId, saleAliases: aliases, ...(entries.length ? receiptFields(entries) : {}),
      ...(sale.receiptPlanFinalId ? { receiptPlanFinalId: scoped(sale.receiptPlanFinalId) } : {}),
      ...(sale.preorderLifecycle ? { preorderLifecycle: { ...sale.preorderLifecycle, id: canonicalId, saleAliases: aliases } } : {}) };
  }

  function alignSaleEntries(firstSales, secondSales, saleMatch) {
    const incomingById = new Map(secondSales.flatMap(sale => saleIds(sale).map(id => [id, sale])));
    const localMatches = new Map(), incomingMatches = new Map();
    for (const local of firstSales) {
      if (!["ordinary", "preorder"].includes(local.source)) continue;
      const found = new Set(saleIds(local).map(id => incomingById.get(id)).filter(Boolean));
      if (saleMatch?.local.id === local.id) found.add(incomingById.get(saleMatch.incoming.id));
      if (!found.size) continue;
      const [incoming] = found;
      if (found.size > 1 || incomingMatches.has(incoming)) throw mergeConflict("已关联的出售编号指向多笔交易，请核对原备份", "collection-sale-ledger");
      if (local.id === incoming.id && !local.saleAliases?.length && !incoming.saleAliases?.length) continue;
      if (local.source !== incoming.source) throw mergeConflict("已关联的出售类型不同，请核对原备份", "collection-linked-sale-review");
      const canonicalId = local.saleAliases?.length && incoming.saleAliases?.length ? [local.id, incoming.id].sort()[0]
        : incoming.saleAliases?.length ? incoming.id : local.id;
      const aliases = [...new Set([...saleIds(local), ...saleIds(incoming)])].filter(id => id !== canonicalId).sort();
      localMatches.set(local, scopeSaleReceipts(local, canonicalId, aliases));
      incomingMatches.set(incoming, scopeSaleReceipts(incoming, canonicalId, aliases));
    }
    return [firstSales.map(sale => localMatches.get(sale) || sale), secondSales.map(sale => incomingMatches.get(sale) || sale)];
  }

  function preorderWithFunds(entry, funds) {
    return { ...entry, id: funds.id, ...(funds.saleAliases?.length ? { saleAliases: funds.saleAliases } : {}),
      ...(funds.dateSource !== "preorder_confirmation" || funds.receipts ? {
        actualDate: funds.actualDate, dateSource: funds.dateSource, receiptReviewedAt: funds.receiptReviewedAt,
        actualAmount: funds.actualAmountCents == null ? null : funds.actualAmountCents / 100, receiptCleared: funds.receiptCleared,
      } : {}), ...(funds.receipts ? { receipts: funds.receipts, pendingReceiptWithdrawal: funds.pendingReceiptWithdrawal,
        reviewedReceiptWithdrawals: funds.reviewedReceiptWithdrawals } : {}),
      ...(funds.refunds?.length ? { refunds: funds.refunds, confirmedRefundVersions: funds.confirmedRefundVersions } : {}),
      ...(funds.orderAmountCents != null ? { orderAmountCents: funds.orderAmountCents } : {}),
      ...(funds.saleStateChangedAt ? { saleStateChangedAt: funds.saleStateChangedAt } : {}),
    };
  }

  function alignedSaleRecords(first, second, saleMatch) {
    const left = saleEntries(first), right = saleEntries(second);
    const put = (record, original, aligned) => {
      if (aligned.every((entry, i) => entry === original[i])) return record;
      const stored = record.saleTransactions?.length || 0;
      return { ...record,
        ...(stored ? { saleTransactions: aligned.slice(0, stored) } : {}),
        ...(record.preorderSales ? { preorderSales: record.preorderSales.map((entry, i) =>
          aligned[stored + i] === original[stored + i] ? entry : preorderWithFunds(entry, aligned[stored + i])) } : {}),
      };
    };
    const [a, b] = alignSaleEntries(left, right, saleMatch);
    return [put(first, left, a), put(second, right, b)];
  }

  function pairedSales(left, right) {
    const incoming = new Map(right.map(sale => [sale.id, sale]));
    return left.flatMap(local => incoming.has(local.id) ? [[local, incoming.get(local.id)]] : []);
  }

  function reviewPairs(first, second, saleMatch) {
    const [left, right] = alignedSaleRecords(first, second, saleMatch);
    return pairedSales(salesOf(left, { includePending: true }), salesOf(right, { includePending: true }));
  }

  function ordinarySoldFields(sale, previousSale = {}) {
    const soldDate = sale.dealDate || "";
    return { status: "已卖出", sale: { ...previousSale, status: "sold", soldDate },
      soldDate, soldPrice: (sale.dealAmountCents ?? sale.actualAmountCents) / 100 };
  }

  const reviewedCancellation = (paid, withdrawn) => !paid.voided && withdrawn?.voided
    && typeof paid.reviewedCancellation === "string" && paid.reviewedCancellation === (withdrawn.saleStateChangedAt || "");

  function hasReviewedSaleStatus(first, second) {
    if ((first.status === "已卖出") === (second.status === "已卖出")) return false;
    const [paid, withdrawn] = first.status === "已卖出" ? [first, second] : [second, first];
    try {
      const [left, right] = alignedSaleRecords(paid, withdrawn);
      return pairedSales(left.saleTransactions || [], right.saleTransactions || []).some(([sale, other]) => hasRealReceipt(sale) && reviewedCancellation(sale, other));
    } catch (error) {
      if (error.code !== "MERGE_PAYMENT_CONFLICT") throw error;
      return false;
    }
  }

  function saleCancellationWithReceipt(first, second) {
    if (!first || !second || Boolean(first.voided) === Boolean(second.voided)) return null;
    const [withdrawn, paid] = first.voided ? [first, second] : [second, first];
    const revision = withdrawn.saleStateChangedAt || "";
    if (reviewedCancellation(paid, withdrawn)) return null;
    const cleared = new Map(receiptEntries(withdrawn).filter(entry => entry.voided).map(entry => [entry.id, Date.parse(entry.editedAt) || 0]));
    const stillPaid = activeReceipts(paid).some(entry => isRealReceipt(entry) && (cleared.get(entry.id) ?? -1) <= (Date.parse(entry.editedAt) || 0));
    if (!stillPaid) return null;
    return { withdrawn, paid, revision };
  }

  function saleCancellationReview(first, second) {
    const [left, right] = alignedSaleRecords(first, second);
    return pairedSales(left.saleTransactions || [], right.saleTransactions || []).flatMap(([sale, other]) => {
      const conflict = saleCancellationWithReceipt(sale, other);
      return conflict ? [sale.id] : [];
    });
  }

  function mergeSaleFinancials(first, second, options) {
    if (!first || !second) return first || second;
    const linked = first.saleAliases?.length;
    const reconciliationKind = linked ? "collection-linked-sale-review" : undefined;
    if (first.orderAmountCents != null && second.orderAmountCents != null && first.orderAmountCents !== second.orderAmountCents) {
      throw mergeConflict("同一笔售出的原订单总额不同，请核对", reconciliationKind);
    }
    const cancellation = saleCancellationWithReceipt(first, second);
    if (cancellation && !options.retainPaidSales?.has(first.id)) {
      throw mergeConflict("一份备份撤销了这笔售出，另一份已有实际到账，请核对并保留实收", "collection-sale-cancellation");
    }
    const { acceptsRefundsWithoutReceipt, ...receipt } = mergeReceipts(first, second, options);
    if (linked && receipt.actualAmountCents > Math.max(first.dealAmountCents ?? 0, second.dealAmountCents ?? 0,
      first.orderAmountCents ?? 0, second.orderAmountCents ?? 0, first.actualAmountCents ?? 0, second.actualAmountCents ?? 0)) {
      throw mergeConflict("合并后实收超过原成交金额，请先核对重复到账或更正原订单金额", "collection-linked-sale-review");
    }
    const plan = (Date.parse(second.receiptPlanUpdatedAt) || 0) > (Date.parse(first.receiptPlanUpdatedAt) || 0) ? second : first;
    const finalId = finalReceipt(plan)?.id;
    const retainedFinalReceipt = finalId && activeReceipts(receipt).find(entry => entry.id === finalId || entry.duplicateAliases?.some(alias => alias.id === finalId));
    const firstState = Date.parse(first.saleStateChangedAt) || 0;
    const secondState = Date.parse(second.saleStateChangedAt) || 0;
    const approved = [first, second].find(sale => reviewedCancellation(sale, sale === first ? second : first));
    const { refunds, closingChoice, closingPairs } = mergeRefunds(first, second, options);
    const chosenClosure = closingChoice === "local" ? first : closingChoice === "incoming" ? second : null;
    const status = cancellation?.paid || approved || chosenClosure || (firstState !== secondState ? firstState > secondState ? first : second
      : saleClosed(first) ? first : saleClosed(second) ? second : first);
    const active = refunds.filter(refund => !refund.voided);
    const confirmedRefundVersions = new Set([...(first.confirmedRefundVersions || []), ...(second.confirmedRefundVersions || [])]);
    if (receipt.actualAmountCents == null && active.length && (legacyReceiptWithdrawal(first) != null || legacyReceiptWithdrawal(second) != null)) {
      throw mergeConflict("这笔出售已有买家退款，请保留可对应的到账，或先核对退款记录", "collection-receipt-overlap");
    }
    if (receipt.actualAmountCents == null && active.length && (first.actualAmountCents != null || second.actualAmountCents != null)) {
      if (acceptsRefundsWithoutReceipt) active.forEach(refund => confirmedRefundVersions.add(refundVersion(refund)));
      if (active.some(refund => !confirmedRefundVersions.has(refundVersion(refund)))) {
        throw mergeConflict("撤回到账后仍有买家退款，请核对退款是否确实发生", "collection-receipt-overlap");
      }
    }
    if (status.closed && active.reduce((sum, refund) => sum + refund.amountCents, 0) < receipt.actualAmountCents) {
      throw mergeConflict("所选买家退款未覆盖实收，无法保留整单退款与收回状态。请核对退款明细", reconciliationKind);
    }
    const keepBothClosures = closingChoice === "both";
    const closureRefund = keepBothClosures ? active.reduce((latest, refund) => !latest || refund.date >= latest.date ? refund : latest, null)
      : active.find(refund => String(refund.id) === String(status.closureRefundId)
        || refund.duplicateAliases?.some(alias => alias.id === String(status.closureRefundId)));
    const refundReleasesCost = active.some(refund => refund.returned || refund.releaseCost);
    const stockStatus = keepBothClosures && !status.returned ? [first, second].find(sale => sale.returned) || status : status;
    const separateRelease = keepBothClosures || !refundReleasesCost;
    const stockReturnDate = stockStatus.stockReturnDate || (stockStatus.returned && separateRelease ? returnDate(stockStatus) : undefined);
    const costReleaseDate = stockReturnDate ? undefined : status.costReleaseDate || (separateRelease ? costReleaseRefund(status)?.date : undefined);
    const merged = { ...second, ...first, closed: status.closed, returned: stockStatus.returned, voided: status.voided,
      costConfirmedDate: status.costConfirmedDate, unsettledCost: status.unsettledCost, closureRefundId: closureRefund?.id ?? status.closureRefundId,
      stockReturnDate, costReleaseDate,
      saleStateChangedAt: closingChoice ? revisedAt(laterDate(first.saleStateChangedAt, second.saleStateChangedAt)) : status.saleStateChangedAt,
      reviewedCancellation: status.reviewedCancellation,
      orderAmountCents: first.orderAmountCents ?? second.orderAmountCents,
      ...receipt, receiptPlanOpen: plan.receiptPlanOpen, receiptPlanFinal: plan.receiptPlanFinal, receiptPlanUpdatedAt: plan.receiptPlanUpdatedAt,
      receiptPlanFinalId: retainedFinalReceipt?.id,
      ...(closingPairs.length ? { reviewedClosingRefundPairs: closingPairs } : {}),
      ...(confirmedRefundVersions.size ? { confirmedRefundVersions: [...confirmedRefundVersions] } : {}),
      ...(refunds.length ? { refunds } : {}) };
    if (cancellation) merged.reviewedCancellation = cancellation.revision;
    if (active.some(refund => refund.date < refundEarliest(merged))) {
      const kind = receiptMergeGroups(first, second)?.groups.length ? "collection-receipt-overlap" : reconciliationKind;
      throw mergeConflict("买家退款日期早于首笔实际到账或成交日期，请核对所选到账日期", kind);
    }
    if (receivesAfter(merged, refundClosureDate(merged))) throw mergeConflict("整单退款日期早于最后一笔实际到账，请核对售出和退款明细", reconciliationKind);
    return merged;
  }

  const preorderDateFields = ["buyerConfirmedDate", "confirmedDate"];
  const preorderDateVersion = (sale, field) => JSON.stringify([sale[field], sale[`${field}EditedAt`] || ""]);
  const preorderDateKey = (sale, field) => JSON.stringify([sale.id, field]);

  function preferredPreorderDate(local, incoming, field) {
    if (!incoming[field] || local[field] === incoming[field]) return local;
    if (!local[field]) return incoming;
    const keptLocal = local.reviewedBuyerDates?.[field]?.includes(preorderDateVersion(incoming, field));
    const keptIncoming = incoming.reviewedBuyerDates?.[field]?.includes(preorderDateVersion(local, field));
    if (Boolean(keptLocal) === Boolean(keptIncoming)) return null;
    return keptLocal ? local : incoming;
  }

  function preorderDateReview(first, second, saleMatch) {
    const [left, right] = alignedSaleRecords(first, second, saleMatch);
    return pairedSales(left.preorderSales || [], right.preorderSales || []).flatMap(([local, incoming]) => {
      if (!local.saleAliases?.length || local.status === "cancelled" || incoming.status === "cancelled") return [];
      return preorderDateFields.filter(field => !preferredPreorderDate(local, incoming, field))
        .map(field => ({ key: preorderDateKey(local, field), field, local: local[field], incoming: incoming[field] }));
    });
  }

  function mergePreorderConfirmation(entry, local, incoming, options) {
    if (!local || !incoming || !entry.saleAliases?.length || local.status === "cancelled" || incoming.status === "cancelled") return entry;
    const confirmed = [local, incoming].find(sale => sale.status === "confirmed");
    const result = { ...entry, ...(confirmed ? { status: "confirmed", merchantPaymentChecked: confirmed.merchantPaymentChecked } : {}) };
    const reviewed = {};
    for (const field of preorderDateFields) {
      const choice = options.preorderDateChoices?.get(preorderDateKey(entry, field));
      const source = preferredPreorderDate(local, incoming, field) || (choice === "local" ? local : choice === "incoming" ? incoming : null);
      if (!source) throw mergeConflict("请逐项核对买家收货日期和结清日期", "collection-linked-sale-review");
      const revision = `${field}EditedAt`;
      if (source[field]) result[field] = source[field];
      if (source[revision]) result[revision] = source[revision];
      else delete result[revision];
      const rejected = source === local ? incoming : local;
      const previous = [...(local.reviewedBuyerDates?.[field] || []), ...(incoming.reviewedBuyerDates?.[field] || [])];
      if (choice && rejected[field] && rejected[field] !== source[field]) previous.push(preorderDateVersion(rejected, field));
      const kept = [...new Set(previous)].filter(version => version !== preorderDateVersion(source, field));
      if (kept.length) reviewed[field] = kept;
    }
    if (Object.keys(reviewed).length) result.reviewedBuyerDates = reviewed;
    else delete result.reviewedBuyerDates;
    if (result.confirmedDate && result.buyerConfirmedDate && result.confirmedDate < result.buyerConfirmedDate) {
      throw mergeConflict("结清日期不能早于买家收货日期，请核对所选日期", "collection-linked-sale-review");
    }
    return result;
  }

  function mergeSales(target, first, second, options = {}) {
    const saleMatch = possibleSaleMatch(first, second);
    if (saleMatch && options.matchSale !== saleMatch.key) {
      throw mergeConflict("两份备份的成交日期和金额相同，请确认是否为同一笔成交，再合并实收与退款", "collection-sale-match");
    }
    [first, second] = alignedSaleRecords(first, second, saleMatch);
    const firstStored = new Map((first.saleTransactions || []).map(sale => [sale.id, sale]));
    const secondStored = new Map((second.saleTransactions || []).map(sale => [sale.id, sale]));
    const originals = new Map();
    const firstParts = first.legacyPayment?.parts;
    const secondParts = second.legacyPayment?.parts;
    if (!options.keepLegacyPayment && firstParts != null && secondParts != null && JSON.stringify(firstParts) !== JSON.stringify(secondParts)) {
      const promoted = new Set((target.payments || []).flatMap(entry => entry.legacyAliases || []));
      const remaining = parts => JSON.stringify(parts.filter(part => !promoted.has(part.id)));
      if (remaining(firstParts) !== remaining(secondParts)) throw mergeConflict("同一笔历史付款拆分不同，请核对", "collection-legacy-payment");
      if (secondParts.length > firstParts.length) target.legacyPayment = second.legacyPayment;
    }
    if (!options.keepLegacyPayment && secondParts != null && firstParts == null) target.legacyPayment = second.legacyPayment;
    const firstPreorders = new Map((first.preorderSales || []).map(sale => [sale.id, sale]));
    const secondPreorders = new Map((second.preorderSales || []).map(sale => [sale.id, sale]));
    const fundsOf = entry => entry && preorderSale(entry);
    for (const id of new Set([...secondStored.keys(), ...firstStored.keys()])) {
      originals.set(id, mergeSaleFinancials(firstStored.get(id) || fundsOf(firstPreorders.get(id)), secondStored.get(id) || fundsOf(secondPreorders.get(id)), options));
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
    const retained = target.saleTransactions?.find(sale => !saleClosed(sale) && sale.actualAmountCents != null
      && typeof sale.reviewedCancellation === "string");
    if (retained && target.status !== "已卖出") Object.assign(target, ordinarySoldFields(retained, target.sale || {}));
    const preorderAliases = new Map([...firstPreorders.values(), ...secondPreorders.values(), ...originals.values()]
      .flatMap(sale => (sale.saleAliases || []).map(alias => [alias, sale.id])));
    const canonicalId = sale => preorderAliases.get(sale.id) || sale.id;
    const formerSale = I.latestPreorderSale(target);
    if (target.preorderSales) target.preorderSales = target.preorderSales.flatMap(sale => {
      const id = canonicalId(sale);
      const stored = originals.get(id);
      if (stored && saleClosed(stored)) return [];
      if (stored) target.saleTransactions = target.saleTransactions.filter(entry => entry.id !== id);
      const local = firstPreorders.get(id), incoming = secondPreorders.get(id);
      const funds = stored || (local && incoming ? mergeSaleFinancials(fundsOf(local), fundsOf(incoming), options) : null);
      if (!funds) return [sale];
      return [mergePreorderConfirmation(preorderWithFunds(sale, funds), local, incoming, options)];
    });
    const closedPreorder = formerSale && originals.get(canonicalId(formerSale));
    if (closedPreorder && saleClosed(closedPreorder) && !target.saleTransactions?.some(entry => !saleClosed(entry))) {
      if (closedPreorder.returned || !target.arrivalCompletedDate && !target.arrivalCompletedAt) {
        target.status = closedPreorder.returned ? "已入库" : "预定中";
        target.sale = null;
        target.soldPrice = null;
        target.soldDate = "";
      }
    }
    const linkedPreorder = I.latestPreorderSale(target);
    if (linkedPreorder?.saleAliases?.length && linkedPreorder.status === "confirmed") {
      Object.assign(target, { status: "已卖出", wasPreorder: true, soldPrice: linkedPreorder.actualAmount, soldDate: linkedPreorder.date });
    }
    return reconcileLegacyParts(target);
  }

  scope.MiniCollectionLedger = { version, archiveVersion, dateValue, postedDate, migrateRecord, migrateSnapshot, backupHistory, syncSale, salesOf, salePaymentState, saleRows, isDefaultReceipt, isHistorical,
    setReceipt, recordBuyerRefund, setLegacyPayments, paymentRows, recordRows, project, hasConfirmedCash, totals, forPeriod, netReceipt, validRecord, mergeSales,
    saleClosed, refundLimit, verifiedInitialPart, reconcileLegacyParts, possibleDuplicatePayments, compatiblePreorderResults, paymentAssociations,
    reviewedPaymentPairs, rememberPaymentChoices, suppressMatchedPayments, mergePaymentAliases, merchantRefundReview, resolveMerchantRefundReview,
    buyerRefundReview, receiptReview, possibleSaleMatch, alignedSaleRecords, saleCancellationReview, hasReviewedSaleStatus,
    activeRefunds, activeReceipts, canClearReceipt, saleCost, correctBuyerRefund, stockReturnCandidate, confirmStockReturn, correctStockReturnDate, returnDate, preorderDateReview, shouldArchive };
})(typeof window !== "undefined" ? window : globalThis);
