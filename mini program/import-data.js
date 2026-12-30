(function (scope) {
  "use strict";

  const sections = {
    collection: "收藏与预定", life: "生活记账", savings: "储蓄",
    categories: "分类标签", logs: "操作日志", images: "图片", buyer: "买手订单",
  };
  const D = scope.MiniProgramData;
  const I = scope.MiniInvestment;
  const J = scope.MiniOperation;
  const idOf = (row) => String(row?.id ?? "");
  const index = rows => new Map(rows.map(row => [idOf(row), row]));
  const monthKey = value => /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
  const isObject = value => value && typeof value === "object" && !Array.isArray(value);
  const editable = conflict => ["collection", "life", "savings"].includes(conflict.section) && conflict.incoming
    && !["unknown-flow", "flow-identity"].includes(conflict.kind);
  const money = value => value == null ? "待填写" : `${Number(value) < 0 ? "-" : ""}¥${Math.abs(Number(value)).toLocaleString("zh-CN", { minimumFractionDigits: Number.isInteger(Number(value)) ? 0 : 2, maximumFractionDigits: 2 })}`;
  const actual = month => month?.confirmed ? D.currencyCents(month.actual) : 0;
  const hasActual = month => Boolean(month?.confirmed && month.actual != null && month.actual !== "");
  const monthlyFlow = D.isMonthlySavingsFlow;
  const hasUnknownFlowType = flow => flow.type != null && flow.type !== "" && !D.isSavingsFlowType(flow.type);
  const postsMonthly = flow => D.requiresSavingsMonth(flow?.type) || monthlyFlow(flow);
  const flowConflict = conflict => ["flow", "monthly-flow", "flow-correction"].includes(conflict.kind);
  const eventKey = event => `${event.module}:${event.entityId}`;
  const localDeletedKeys = (events = []) => events.filter(event => event.type === "delete" && event.source === "manual").map(eventKey);
  function restorationConflict(conflict, snapshot, deleted) {
    if (!conflict?.incoming || conflict.kind === "deleted-record" || !["collection", "life"].includes(conflict.section)) return conflict;
    const records = conflict.section === "collection" ? snapshot.records : snapshot.lifeRecords;
    if (!deleted.includes(conflict.id) || records.some(row => idOf(row) === conflict.key)) return conflict;
    return { ...conflict, kind: "deleted-record", reason: "本机已删除这条记录，请确认是否从备份恢复" };
  }
  const cover = row => row?.imageUrl || row?.catalogCoverImage || "";
  const flowKeys = flow => [flow?.id && `id:${flow.id}`, (flow?.operationId || flow?.id) && `op:${flow.operationId || flow.id}`].filter(Boolean);
  const conflictFlowKeys = conflict => conflict.sourceFlowKeys || [...new Set((conflict.flowVariants
    || (flowConflict(conflict) ? conflict.variants || [conflict.incoming] : [])).flatMap(storedFlowKeys))];
  const storedFlowKeys = flow => [...flowKeys(flow), ...(flow.importSourceKeys || [])];
  const matchesFlow = (flow, keys) => storedFlowKeys(flow).some(key => keys.includes(key));
  const flowProjection = flow => [D.isCentAmount(flow.amount) ? Number(flow.amount) : String(flow.amount),
    flow.type || "", flow.month || "", flow.createdAt || "", flow.correctionFor || ""];

  function savingsFlowProblem(flow) {
    if (!D.isCentAmount(flow.amount)) return "储蓄金额或累计余额超出可精确记录的范围，请核对金额";
    if (flow.type === "manual_increase" && Number(flow.amount) <= 0) return "手动增加存款的金额必须为正数";
    if (flow.type === "manual_decrease" && Number(flow.amount) >= 0) return "手动减少存款的金额必须为负数";
    if (D.requiresSavingsMonth(flow.type) && !monthKey(String(flow.month || ""))) return "月度储蓄或调整缺少有效月份，请核对月份";
    return "";
  }

  function savingsCorrections(transactions) {
    const totals = new Map();
    for (const flow of transactions) {
      if (flow.correctionFor) totals.set(flow.correctionFor, (totals.get(flow.correctionFor) || 0) + D.currencyCents(flow.amount));
    }
    return totals;
  }

  const correctedFlowAmount = (flow, totals) => (D.currencyCents(flow.amount) + (totals.get(idOf(flow)) || 0)) / 100;
  const matchesCorrectionParent = (flow, parent) => parent && !parent.correctionFor
    && postsMonthly(flow) === postsMonthly(parent) && (!postsMonthly(flow) || flow.month === parent.month);

  function reviewCorrectionBranches(groups, local, knownFlow, positions, add, operationMonths, handled) {
    const roots = index(local.transactions.filter(flow => !flow.correctionFor));
    const current = new Map(), source = new Map(), sourceRoots = new Map();
    for (const flow of local.transactions) {
      if (!flow.correctionFor) continue;
      if (!current.has(flow.correctionFor)) current.set(flow.correctionFor, []);
      current.get(flow.correctionFor).push(flow);
    }
    for (const group of groups) {
      const [flow] = group;
      if (hasUnknownFlowType(flow) || savingsFlowProblem(flow) || !group.every(item => J.equal(flowProjection(item), flowProjection(flow)))) continue;
      if (!flow.correctionFor) {
        const root = knownFlow(flow);
        if (root && !root.correctionFor) sourceRoots.set(idOf(root), group);
      } else if (matchesCorrectionParent(flow, roots.get(flow.correctionFor))) {
        if (!source.has(flow.correctionFor)) source.set(flow.correctionFor, []);
        source.get(flow.correctionFor).push(group);
      }
    }
    for (const [rootId, branches] of source) {
      const posted = current.get(rootId);
      if (!posted?.length || branches.every(([flow]) => knownFlow(flow))) continue;
      const updates = branches.map(([flow]) => flow);
      const shared = posted.every(flow => updates.some(item => idOf(item) === idOf(flow) && Number(item.amount) === Number(flow.amount)));
      if (shared) continue;
      const root = roots.get(rootId);
      const rootVariants = sourceRoots.get(rootId);
      const sourceRoot = rootVariants?.[0];
      const name = updates[0].title || root.title || "储蓄流水修正";
      const key = `flow-correction:${positions.get(updates[0])}:branch`;
      const localAmount = D.savingsLedgerBalance([root, ...posted]);
      let backupAmount;
      try {
        if (!sourceRoot || sourceRoot.type !== root.type || (postsMonthly(root) && sourceRoot.month !== root.month)) {
          throw Error("备份缺少对应的原流水或原流水类型、月份不同，请用完整备份核对修正后金额");
        }
        const total = D.savingsLedgerBalance([sourceRoot, ...updates]);
        const issue = savingsFlowProblem({ ...root, amount: total });
        if (issue) throw Error(issue);
        backupAmount = total;
      } catch (error) {
        const entry = add("savings", key, name, error.message, updates[0], true);
        if (entry.status === "pending") entry.kind = "flow-identity";
      }
      if (backupAmount != null && backupAmount !== localAmount) {
        const reason = `同一原流水在两份账本中都曾修正。本机为 ${money(localAmount)}，备份为 ${money(backupAmount)}，请核对最终金额`;
        const entry = add("savings", key, name, reason, { ...root, title: name, amount: backupAmount }, true);
        if (entry.status === "pending") Object.assign(entry, {
          kind: "flow-correction", localFlowId: rootId, flowVariants: updates,
          sourceFlowKeys: [...new Set(updates.filter(flow => !knownFlow(flow)).flatMap(storedFlowKeys))],
        });
      }
      for (const item of [...branches.flat(), ...(rootVariants || [])]) handled.add(item);
      if (monthlyFlow(root) && backupAmount !== localAmount) operationMonths.add(root.month);
    }
  }

  function isStaleLinkedCorrection(conflict, snapshot) {
    const parent = conflict.incoming?.correctionFor;
    return conflict.status === "pending" && conflict.kind === "flow" && parent
      && (savingsCorrections(snapshot.savings.transactions).get(parent) || 0) !== (conflict.postedCorrectionCents || 0);
  }

  function assetIds(value, found = new Set()) {
    if (!value || typeof value !== "object") return found;
    if (typeof value.assetId === "string") found.add(value.assetId);
    else Object.values(value).forEach(child => assetIds(child, found));
    return found;
  }

  function dataOf(archive) {
    if (Array.isArray(archive)) return { archive, records: archive, life: [], months: {}, categoryConfig: [] };
    if (!isObject(archive) || !["records", "lifeRecords", "savings", "collectionCategories", "categories", "categoryOrder", "operationLogs", "operationAssets"].some(key => Object.hasOwn(archive, key))) {
      throw Error("无法识别这份备份，请选择小程序导出的 JSON 文件");
    }
    const issues = [];
    archive = { ...archive };
    const holdSection = (key, section, reason) => {
      issues.push({ section, key, reason });
      delete archive[key];
    };
    const listSections = {
      records: "collection", lifeRecords: "life", operationLogs: "logs", operationAssets: "images",
      collectionCategories: "categories", categories: "categories", categoryOrder: "categories", hiddenCategories: "categories",
    };
    for (const [key, section] of Object.entries(listSections)) {
      if (Object.hasOwn(archive, key) && !Array.isArray(archive[key])) holdSection(key, section, "该分类的备份列表无法读取");
    }
    if (Object.hasOwn(archive, "savings") && (!isObject(archive.savings)
      || (archive.savings.months != null && !isObject(archive.savings.months))
      || ["transactions", "logs"].some(field => archive.savings[field] != null && !Array.isArray(archive.savings[field])))) {
      holdSection("savings", "savings", "储蓄月份、流水或日志列表无法读取");
    }
    if (archive.operationLogs?.length > 100_000) holdSection("operationLogs", "logs", "备份超过单次可导入的 100000 条历史日志");
    return {
      archive, issues, records: archive.records || [], life: archive.lifeRecords || [], months: archive.savings?.months || {},
      categoryConfig: importedCategoryConfig(archive, []),
    };
  }

  function display(field, value) {
    if (value == null || value === "") return "未填写";
    if (["封面", "图片"].includes(field)) return "有图片";
    if (Array.isArray(value)) return `${value.length} 条`;
    if (typeof value === "boolean") return value ? "是" : "否";
    if (typeof value === "number" && /金额|总价|实付|挂价|成交|储蓄|收入/.test(field)) return money(value);
    return String(value).slice(0, 250);
  }

  function describe(section, incoming, before, after) {
    const name = incoming.name || incoming.id;
    const projection = section === "life" ? J.life : J.collection;
    const change = before ? J.changes(projection(before), projection(after)) : [];
    const status = !before ? "added" : change.length ? "updated" : J.equal(projection(before), projection(incoming)) ? "duplicate" : "retained";
    const detail = section === "life" ? `${after.date} · ${after.category} · ${money(after.amount)}`
      : `${after.status} · ${after.date || "购买日期未知"} · ${after.status === "已卖出" ? "成交 " + money(after.soldPrice) : "总价 " + money(I.totalCents(after) == null ? null : I.totalCents(after) / 100)}`;
    const changes = change.map(({ field, before, after }) => ({ field, before: display(field, before), after: display(field, after) }));
    return { name, status, detail: changes.length ? changes.slice(0, 2).map(row => `${row.field} ${row.before} → ${row.after}`).join("；") : detail, changes };
  }

  function addedLegacyReceipts(before, after) {
    const beforeIds = new Set((before.saleTransactions || []).filter(MiniCollectionLedger.isHistorical).map(sale => sale.id));
    return (after.saleTransactions || []).filter(sale => MiniCollectionLedger.isHistorical(sale) && !beforeIds.has(sale.id))
      .map(sale => ({ recordId: after.id, saleId: sale.id, name: after.name, amountCents: sale.dealAmountCents }));
  }

  function mergeLegacyReceipts(previous = [], added = []) {
    return [...new Map([...previous, ...added].map(row => [JSON.stringify([row.recordId, row.saleId]), row])).values()];
  }

  const voucherPostingPeriods = payment => [...new Set(payment?.dates.map(date => date.slice(0, 7)))];

  function voucherPaymentReview(voucher, payment) {
    if (!payment) return "missing";
    if (-payment.cents !== D.currencyCents(voucher.amount)) return "amount";
    return voucherPostingPeriods(payment).some(month => !voucher.date.startsWith(month)) ? "period" : "";
  }

  function affectedVoucherIds(before, after) {
    const vouchers = after.lifeRecords.filter(row => row.category === "收藏" && row.collectionPaymentRef);
    if (!vouchers.length) return [];
    const ledger = MiniCollectionLedger;
    const payments = snapshot => ledger.paymentAssociations(snapshot.records.flatMap(ledger.paymentRows)
      .concat(globalThis.MiniBuyerBackup?.paymentRows(snapshot.buyerOrders) ?? []));
    const previous = payments(before);
    const current = payments(after);
    return vouchers.filter(row => {
      const payment = current.get(row.collectionPaymentRef);
      const issue = voucherPaymentReview(row, payment);
      if (!issue) return false;
      const priorPayment = previous.get(row.collectionPaymentRef);
      return priorPayment?.cents !== payment?.cents || issue === "period"
        && !J.equal(voucherPostingPeriods(priorPayment), voucherPostingPeriods(payment));
    }).map(idOf);
  }

  // Freeze the balances in the receipt. Later edits in the savings screen
  // must not rewrite the amounts shown for this import.
  function savingsImpact(before, after, prior) {
    const monthly = savings => (savings.transactions || []).reduce((sum, flow) =>
      monthlyFlow(flow) ? sum + D.currencyCents(flow.amount) : sum, 0);
    return {
      before: prior?.before ?? D.currencyCents(before.currentBalance),
      after: D.currencyCents(after.currentBalance),
      monthly: (prior?.monthly || 0) + monthly(after) - monthly(before),
    };
  }

  function savingsRow(key, original, candidate, result, useLedger = false) {
    const status = !original ? "added" : !J.equal(J.month(original), J.month(result)) ? "updated"
      : J.equal(J.month(original), J.month(candidate)) ? "duplicate" : "retained";
    const delta = useLedger ? 0 : actual(result) - actual(original);
    const changes = J.changes(J.month(original), J.month(result)).map(({ field, before, after }) => ({ field, before: display(field, before), after: display(field, after) }));
    const ledgerLabel = useLedger ? "采用备份账本" : `本机入账 ${delta < 0 ? "-" : "+"}${money(Math.abs(delta) / 100)}`;
    return { name: key, status, detail: `实际储蓄 ${original && status === "updated" ? money(original.actual) + " → " : ""}${money(result.actual)} · ${ledgerLabel}`, changes };
  }

  function saleIntent(sale) {
    return [sale.id, sale.platform, sale.date, I.cents(sale.expectedAmount)];
  }
  function sameSaleResult(first, second) {
    return MiniCollectionLedger.compatiblePreorderResults(first, second);
  }

  function linkedActivePreorders(first, second) {
    return first && second && first.id === second.id && (first.saleAliases?.length || second.saleAliases?.length)
      && first.status !== "cancelled" && second.status !== "cancelled";
  }

  function preorderRecordsForReview(local, incoming) {
    const ledger = MiniCollectionLedger;
    const match = ledger.possibleSaleMatch(local, incoming);
    try {
      return ledger.alignedSaleRecords(local, incoming, match?.local.source === "preorder" ? match : null);
    } catch (error) {
      if (error.code !== "MERGE_PAYMENT_CONFLICT") throw error;
      return [local, incoming];
    }
  }

  function comparableSaleHistory(first, second) {
    const outstanding = (record, other) => (record.preorderSales || []).filter(sale =>
      !other.saleTransactions?.some(entry => entry.source === "preorder" && entry.closed && entry.saleAliases?.length && entry.id === sale.id));
    const left = outstanding(first, second), right = outstanding(second, first);
    return left.length === right.length && left.every((sale, i) =>
      J.equal(saleIntent(sale), saleIntent(right[i])) && (linkedActivePreorders(sale, right[i])
        || MiniCollectionLedger.compatiblePreorderResults(sale, right[i], { mergeReceipts: true })));
  }

  function selectedSaleHistory(record, events) {
    const approved = [...(record.preorderSales || [])];
    const corrections = events.filter(event => event.type === "sale" && ["更正实际入账", "更正买家收货日期"].includes(event.title))
      .sort((a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt) || (b.sequence || 0) - (a.sequence || 0));
    for (const event of corrections) {
      const after = event.after?.["提前出售记录"]?.at?.(-1);
      const before = event.before?.["提前出售记录"]?.at?.(-1);
      if (after && before?.status === "confirmed" && J.equal(saleIntent(before), saleIntent(after))
        && approved.some(sale => sameSaleResult(sale, after))) approved.push(before);
    }
    return approved;
  }

  function refundCorrection(event) {
    if (event.title !== "更正商家退款" || event.type !== "payment") return null;
    const changed = event.changes.find(change => change.field === "付款记录");
    if (!Array.isArray(changed?.before) || !Array.isArray(changed.after)) return null;
    const before = new Map(changed.before.filter(row => row?.类型 === "refund").map(row => [row.编号, row]));
    const after = changed.after.find(row => row?.类型 === "refund" && before.has(row.编号) && !J.equal(row, before.get(row.编号)));
    if (!after) return null;
    const toEntry = row => ({ id: row.编号, amount: row.金额, date: row.日期 });
    return { before: toEntry(before.get(after.编号)), after: toEntry(after) };
  }

  function matchesRefund(approved, id, amount, date) {
    return approved.some(refund => refund.id === id && I.cents(refund.amount) === I.cents(amount) && (!date || refund.date === date));
  }

  function selectedRefundHistory(record, events) {
    const approved = record.payments.filter(payment => payment.type === "refund");
    const corrections = new Set();
    for (const event of [...events].sort((a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt) || (b.sequence || 0) - (a.sequence || 0))) {
      const correction = refundCorrection(event);
      if (correction && matchesRefund(approved, correction.after.id, correction.after.amount, correction.after.date)) {
        approved.push(correction.before);
        corrections.add(event.id);
      }
    }
    return { approved, corrections };
  }

  function cancelsRecordedReceipt(cancelled, received) {
    const paid = new Set((received.preorderSales || []).filter(sale => sale?.actualAmount != null).map(sale => sale.id));
    return (cancelled.preorderSales || []).some(sale => sale?.status === "cancelled" && paid.has(sale.id));
  }

  function lifecycleConflicts(local, incoming) {
    const conflicts = [];
    const hasArrival = record => Boolean(record.arrivalCompletedAt || record.arrivalCompletedDate);
    if ((hasArrival(local) || hasArrival(incoming)) && (local.preorderCancellation || incoming.preorderCancellation)) {
      conflicts.push("merchant");
    } else if (local.preorderCancellation && incoming.preorderCancellation
      && (I.refundCents(local) || I.refundCents(incoming))) {
      const first = local.preorderCancellation;
      const second = incoming.preorderCancellation;
      if (first.date !== second.date || first.refundStatus !== second.refundStatus
        && [first.refundStatus, second.refundStatus].includes("none")) conflicts.push("merchant-refund");
    }
    const [alignedLocal, alignedIncoming] = preorderRecordsForReview(local, incoming);
    const localSales = Array.isArray(alignedLocal.preorderSales) ? alignedLocal.preorderSales.filter(isObject) : [];
    const incomingSales = Array.isArray(alignedIncoming.preorderSales) ? alignedIncoming.preorderSales.filter(isObject) : [];
    const differentOrders = localSales.slice(0, incomingSales.length).some((sale, position) => {
      const other = incomingSales[position];
      return !J.equal(saleIntent(sale), saleIntent(other))
        || sale.status !== "pending" && other.status !== "pending" && !linkedActivePreorders(sale, other)
        && !MiniCollectionLedger.compatiblePreorderResults(sale, other, { mergeReceipts: true });
    });
    const hasOrdinarySale = record => record.status === "已卖出" && I.latestPreorderSale(record)?.status !== "confirmed"
      && (!record.saleTransactions?.length || record.saleTransactions.some(sale => sale.source !== "preorder" && !MiniCollectionLedger.saleClosed(sale)));
    if (differentOrders || hasOrdinarySale(alignedLocal) && I.pendingPreorderSale(alignedIncoming)
      || hasOrdinarySale(alignedIncoming) && I.pendingPreorderSale(alignedLocal)
      || cancelsRecordedReceipt(alignedLocal, alignedIncoming) || cancelsRecordedReceipt(alignedIncoming, alignedLocal)) conflicts.push("buyer");
    return conflicts;
  }

  function mergeProblem(local, incoming) {
    if (!local) return "";
    const prior = index(local.payments || []);
    const differs = (incoming.payments || []).some(payment => {
      const same = prior.get(idOf(payment));
      if (!same) return false;
      const changedAmount = Number(same.amount) !== Number(payment.amount);
      if (same.type === "refund" || payment.type === "refund") return changedAmount || same.date !== payment.date || same.type !== payment.type;
      if (same.settlesOrder || payment.settlesOrder) {
        return changedAmount || same.date !== payment.date || same.settlesOrder !== payment.settlesOrder
          || Number(same.expectedDueAmount) !== Number(payment.expectedDueAmount);
      }
      if (same.actualDateRecorded || payment.actualDateRecorded) return changedAmount || same.date !== payment.date;
      if (idOf(payment) !== `initial-${local.id}`) return changedAmount || same.date !== payment.date;
      return changedAmount && !(I.canCorrectPurchasePrice(local) && I.canCorrectPurchasePrice(incoming));
    });
    return differs ? "同一编号的付款日期或金额不同，请选择正确记录" : "";
  }

  function identifyRecords(input, section, fingerprint) {
    const generated = new Set();
    const rows = input.map((value, position) => {
      if (idOf(value)) return value;
      const id = `import-${section}:${fingerprint}:${position}`;
      generated.add(id);
      return { ...(isObject(value) ? value : {}), id };
    });
    return { rows, generated };
  }

  function mergeRows(input, local, section, generated, add, rows, held, deleted, trackedEdits) {
    const existing = index(local);
    const fingerprint = row => D.recordFingerprint(section === "collection" ? I.normalizeRecord(row) : row, section);
    const localFingerprints = new Set(local.map(fingerprint));
    const seen = new Map();
    const valid = section === "collection" ? isValidImportedRecord : isValidImportedExpense;
    for (const [position, value] of input.entries()) {
      const incoming = isObject(value) ? value : {};
      const key = idOf(incoming);
      const named = incoming.name || `第 ${position + 1} 条记录`;
      const row = idOf(incoming) ? incoming : { ...incoming, id: key };
      if (held.has(`${section}:${key}`)) {
        const conflict = held.get(`${section}:${key}`);
        if (conflict.status !== "pending") continue;
        if (!conflict.incoming) Object.assign(conflict, { incoming: row, name: named });
        else if (!J.equal(conflict.incoming, row)) {
          conflict.variants ||= [conflict.incoming];
          if (!conflict.variants.some(variant => J.equal(variant, row))) conflict.variants.push(row);
          conflict.decision = true;
        }
        continue;
      }
      if (seen.has(key)) {
        if (!J.equal(seen.get(key), row)) {
          const first = seen.get(key);
          const conflict = add(section, key, first.name || named, "备份中同一个编号出现不同记录，请核对后选择", first, true);
          conflict.variants = [first, row];
        }
        else rows.push({ name: named, status: "duplicate", detail: "备份文件内的重复记录" });
        continue;
      }
      seen.set(key, row);
      if (!valid(row)) {
        add(section, key, named, section === "collection" ? "收藏资料、付款金额或日期无法通过校验" : "生活支出须使用有效日期和大于零的金额（最多两位小数）", row);
        continue;
      }
      if (!existing.has(key) && deleted.has(`${section}:${key}`)) {
        const conflict = add(section, key, named, "本机曾删除这条记录，请确认是否从备份恢复", row, true);
        conflict.kind = "deleted-record";
        continue;
      }
      if (generated.has(key) && !existing.has(key) && localFingerprints.has(fingerprint(row))) {
        add(section, key, named, "备份中的这条记录没有编号，本机已有相似记录。核对后可选择新增或丢弃", row, true);
        continue;
      }
      const base = existing.get(key);
      const lifecycle = base && section === "collection" ? lifecycleConflicts(base, row) : [];
      const reason = section === "collection" ? mergeProblem(base, row) : "";
      if (lifecycle.length) {
        const issues = { buyer: "两份备份的出售订单或买家确认结果不同，请核对实际出售记录",
          merchant: "两份备份同时包含商家到货和取消预定，请核对实际履约状态",
          "merchant-refund": "两份备份中的取消日期或退款安排不同，请核对要保留的取消资料与退款" };
        add(section, key, named, lifecycle.map(issue => issues[issue]).join("；"), row, true).kind = "preorder-lifecycle";
      } else if (reason) add(section, key, named, reason, row, true);
      else if (base) {
        const comparable = section === "collection" ? I.normalizeRecord(row) : row;
        const fields = new Set(D.recordEditConflicts(base, comparable, section));
        const [left, right] = section === "collection" ? preorderRecordsForReview(base, comparable) : [base, comparable];
        const mergeableSaleHistory = section === "collection" && comparableSaleHistory(left, right);
        if (mergeableSaleHistory) fields.delete("preorderSales");
        if (trackedEdits) {
          const [localEdits, incomingEdits] = trackedEdits.map(history => history.get(key) || {});
          for (const [field, first] of Object.entries(localEdits)) {
            if (field === "preorderSales" && mergeableSaleHistory) continue;
            const second = incomingEdits[field];
            if (second && J.equal(first.before, second.before) && !J.equal(first.after, second.after)) fields.add(field);
          }
        }
        if (section === "collection" && linkedActivePreorders(I.latestPreorderSale(left), I.latestPreorderSale(right))) fields.delete("status");
        if (section === "collection" && fields.has("status") && MiniCollectionLedger.hasReviewedSaleStatus(base, comparable)) fields.delete("status");
        if (fields.size) {
          const conflict = add(section, key, named, "同一编号有不同的字段值，无法确定哪次修改较新，请核对本机和备份", row, true);
          Object.assign(conflict, { kind: "record-fields", fields: [...fields] });
        }
      }
    }
    const incoming = [...seen.values()].filter(row => !held.has(`${section}:${idOf(row)}`));
    return D.mergeRecords(local, incoming, section, false, {
      onRecord: (row, before, after) => rows.push(describe(section, row, before, after)),
      onConflict: (row, before, reason, error) => {
        const conflict = add(section, idOf(row), row.name, reason, row, error.requiresDecision);
        if (error.kind) conflict.kind = error.kind;
        else if (/售出|买家退款/.test(reason)) conflict.kind = "collection-sale-ledger";
        if (/历史付款拆分/.test(reason)) conflict.kind = "collection-legacy-payment";
        if (/历史已付汇总与备份的付款明细可能重叠/.test(reason)) conflict.kind = "collection-legacy-overlap";
      },
      validateMerged: section === "collection" ? record => {
        if (!isValidImportedRecord(record)) throw Object.assign(Error("合并后的收藏状态、付款或日期无法通过校验，请核对后再保存"), {
          code: "MERGE_PAYMENT_CONFLICT", requiresDecision: true,
        });
      } : undefined,
    }).records;
  }

  function flowGroups(flows) {
    const alias = new Map();
    const parents = flows.map((_, position) => position);
    const first = position => {
      while (parents[position] !== position) {
        parents[position] = parents[parents[position]];
        position = parents[position];
      }
      return position;
    };
    for (const [position, flow] of flows.entries()) {
      for (const key of flowKeys(flow)) {
        if (alias.has(key)) parents[first(position)] = first(alias.get(key));
        else alias.set(key, position);
      }
    }
    const groups = new Map();
    for (const [position, flow] of flows.entries()) {
      const root = first(position);
      if (!groups.has(root)) groups.set(root, []);
      groups.get(root).push(flow);
    }
    return [...groups.values()];
  }

  const isMergedSavingsConflict = item => item.status === "pending"
    && (item.kind === "unknown-flow" && item.linkedMonths?.length
      || item.linkedMonths?.length > 1 && flowGroups(item.flowVariants || []).length > 1);

  function prepareSavingsFlows(raw, months, localHasLedger, available, logs, add, held, operationMonths, corrections) {
    const blocked = new Set();
    const holdMonth = (key, reason, variants) => {
      const conflict = add("savings", key, key, reason, isObject(months[key]) ? months[key] : {}, true);
      if (conflict.status === "pending") {
        const relatedMonths = conflict.linkedMonths || [key];
        conflict.savingsLogs = logs.filter(log => relatedMonths.includes(log.month) && log.type !== "manual");
        if (variants?.length) conflict.flowVariants = variants;
      }
      delete available[key];
    };
    const holdFlow = (position, flow, message, variants = null) => {
      const conflict = add("savings", `flow:${position}`, flow.title || "储蓄流水", message, flow, true);
      if (conflict.status === "pending") {
        conflict.kind = "flow";
        if (variants?.length > 1) conflict.variants = variants;
      }
      return conflict;
    };
    const flows = (raw.transactions || []).filter(flow => isObject(flow) && !corrections.has(flow));
    if (!Array.isArray(raw.transactions) && !localHasLedger && raw.currentBalance != null && raw.currentBalance !== "") {
      const opening = { id: "legacy-opening-balance", type: "opening_balance", title: "期初存款", amount: raw.currentBalance };
      let heldTotal = 0;
      let uncertain = false;
      try {
        for (const [key, row] of Object.entries(months)) {
          if (!held.has(`savings:${key}`) || !row || row.confirmed === false || row.actual == null || row.actual === "") continue;
          heldTotal = D.validateSavingsChange(heldTotal, row.actual);
        }
        opening.amount = D.validateSavingsChange(raw.currentBalance, -heldTotal);
      } catch { uncertain = true; }
      if (uncertain) {
        holdFlow("legacy-opening", opening, "旧版余额包含待核对的储蓄，请填写扣除待处理月份后的期初金额").needsOpeningBalance = true;
      } else if (opening.amount !== 0) flows.push(opening);
    }

    const positions = new Map((raw.transactions || []).map((flow, position) => [flow, position]));
    const holdMonthlyFlows = (choices, group, reason) => {
      const [first] = choices;
      const position = positions.get(group[0]);
      const conflict = add("savings", `monthly-flow:${position}`, first.month, reason, first, true);
      if (conflict.status === "pending") {
        conflict.kind = "monthly-flow";
        conflict.variants = choices;
        conflict.flowVariants = group;
        conflict.backupMonths = Object.fromEntries(choices.map(flow => [flow.month, months[flow.month]]));
      }
      for (const flow of choices) {
        operationMonths.add(flow.month);
        delete available[flow.month];
      }
    };
    for (const group of flowGroups(flows)) {
      const unknown = group.find(hasUnknownFlowType);
      if (unknown) {
        for (const flow of group) blocked.add(flow);
        const reason = `无法识别备份中的流水类型「${String(unknown.type).slice(0, 80)}」，请核对原备份后再导入`;
        const conflict = holdFlow(positions.get(unknown), unknown, reason);
        conflict.kind = "unknown-flow";
        if (conflict.status === "pending") conflict.flowVariants = group;
        for (const month of new Set(group.filter(monthlyFlow).map(flow => flow.month))) {
          operationMonths.add(month);
          delete available[month];
        }
        continue;
      }
      if (group.length < 2) continue;
      const versions = new Map();
      for (const flow of group) {
        const key = JSON.stringify(flowProjection(flow));
        if (!versions.has(key)) versions.set(key, flow);
      }
      const alternatives = [...versions.values()];
      if (alternatives.length === 1) {
        group.slice(1).forEach(flow => blocked.add(flow));
        continue;
      }
      group.forEach(flow => blocked.add(flow));
      const reason = "同一编号的储蓄流水金额、月份或时间不同，请核对后入账";
      const monthly = alternatives.filter(monthlyFlow);
      if (monthly.length) {
        const first = monthly.findIndex(flow => D.currencyCents(flow.amount) === actual(months[flow.month]));
        if (first > 0) monthly.unshift(monthly.splice(first, 1)[0]);
        holdMonthlyFlows(monthly, group, reason);
      }
      const independent = alternatives.filter(flow => !monthlyFlow(flow));
      if (independent.length) holdFlow(positions.get(independent[0]), independent[0], reason, independent);
    }

    let accepted = [], balance = 0;
    // When a month is held back, rerun the running total without any of that month's flows.
    for (let position = 0; position < flows.length;) {
      const flow = flows[position++];
      if (blocked.has(flow) || monthlyFlow(flow) && held.has(`savings:${flow.month}`)) continue;
      try {
        const issue = savingsFlowProblem(flow);
        if (issue) throw Error(issue);
        if (monthlyFlow(flow) && operationMonths.has(flow.month)) {
          holdMonthlyFlows([flow], [flow], "本月有其他待核对流水，请单独核对这笔入账");
          continue;
        }
        if (!localHasLedger) balance = D.validateSavingsChange(balance, flow.amount);
        accepted.push(flow);
      } catch (error) {
        blocked.add(flow);
        if (monthlyFlow(flow) && Object.hasOwn(months, flow.month)) {
          holdMonth(flow.month, error.message);
          if (accepted.some(row => monthlyFlow(row) && row.month === flow.month)) {
            accepted = [];
            balance = 0;
            position = 0;
          }
        } else holdFlow(positions.get(flow), flow, error.message);
      }
    }
    return accepted;
  }

  function mergeSavings(raw, months, local, rows, add, held, file, operationMonths) {
    if (!raw) return local;
    if (Array.isArray(raw.transactions) && file.fingerprint) {
      raw = { ...raw, transactions: raw.transactions.map((flow, position) => {
        if (!isObject(flow) || flow.id || flow.operationId) return flow;
        const legacyId = `import-savings:${file.rawFingerprint || file.fingerprint}:${position}`;
        return { ...flow, id: `import-savings:${file.fingerprint}:${position}`, importSourceKeys: flowKeys({ id: legacyId }) };
      }) };
    }
    const localSources = new Map(local.transactions.flatMap(flow => storedFlowKeys(flow).map(key => [key, flow])));
    const knownFlow = flow => storedFlowKeys(flow).map(key => localSources.get(key)).find(Boolean);
    const correctionTotals = savingsCorrections(local.transactions);
    const incomingFlows = (raw.transactions || []).filter(isObject);
    const positions = new Map((raw.transactions || []).map((flow, position) => [flow, position]));
    const possibleParents = index([...incomingFlows, ...local.transactions]);
    const localHasLedger = local.transactions.length > 0 || Object.values(local.months).some(hasActual);
    const corrections = new Set();
    const groups = flowGroups(incomingFlows);
    reviewCorrectionBranches(groups, local, knownFlow, positions, add, operationMonths, corrections);
    for (const group of groups) {
      const [flow] = group;
      if (corrections.has(flow)) continue;
      const existing = knownFlow(flow);
      if (hasUnknownFlowType(flow) || savingsFlowProblem(flow) || !group.every(item => J.equal(flowProjection(item), flowProjection(flow)))) continue;
      if (existing?.correctionFor && flow.correctionFor === existing.correctionFor && idOf(existing) !== idOf(flow)) {
        for (const alternative of group) corrections.add(alternative);
        continue;
      }
      if (flow.correctionFor && !existing) {
        const parent = possibleParents.get(String(flow.correctionFor));
        const compatible = matchesCorrectionParent(flow, parent);
        if (!compatible || localHasLedger && postsMonthly(flow)) {
          const reason = compatible ? "备份含有这笔月度流水的差额修正，请核对后入账" : "差额修正缺少对应的原流水或月份不一致，请核对原备份";
          const conflict = add("savings", `flow:${positions.get(flow)}`, flow.title || "储蓄流水修正", reason, flow, true);
          if (conflict.status === "pending") {
            conflict.kind = compatible ? "flow" : "flow-identity";
            if (compatible) conflict.postedCorrectionCents = correctionTotals.get(flow.correctionFor) || 0;
          }
          for (const alternative of group) corrections.add(alternative);
          if (monthlyFlow(flow)) operationMonths.add(flow.month);
        }
      }
      if (!existing) continue;
      const sameType = existing.type === (flow.type || existing.type);
      const sameCorrection = (existing.correctionFor || "") === (flow.correctionFor || "");
      if (sameType && sameCorrection && monthlyFlow(flow) && existing.month !== flow.month) continue;
      const current = correctedFlowAmount(existing, correctionTotals);
      if (sameType && sameCorrection && (Number(flow.amount) === Number(existing.amount) || Number(flow.amount) === current)) continue;
      const compatible = sameType && sameCorrection && !existing.correctionFor
        && (!postsMonthly(flow) && !postsMonthly(existing) || flow.month === existing.month);
      const reason = compatible
        ? `同编号流水的本机金额为 ${money(current)}，备份金额为 ${money(flow.amount)}，请核对差额`
        : "同编号流水的类型、月份或修正关系与本机不同，请核对原备份";
      const conflict = add("savings", `flow-correction:${positions.get(flow)}`, flow.title || "储蓄流水", reason, flow, true);
      if (conflict.status === "pending") {
        conflict.kind = compatible ? "flow-correction" : "flow-identity";
        conflict.localFlowId = idOf(existing);
        conflict.flowVariants = group;
      }
      for (const alternative of group) corrections.add(alternative);
      for (const monthly of [flow, existing].filter(monthlyFlow)) operationMonths.add(monthly.month);
    }
    for (const flow of incomingFlows) {
      if (!monthlyFlow(flow) || !operationMonths.has(flow.month) || savingsFlowProblem(flow)) continue;
      const existing = knownFlow(flow);
      if (existing?.month === flow.month && existing.type === flow.type && Number(existing.amount) === Number(flow.amount)) {
        corrections.add(flow);
      }
    }
    const available = {};
    for (const [key, value] of Object.entries(months)) {
      if (held.has(`savings:${key}`) || operationMonths.has(key)) continue;
      try {
        if (!monthKey(key) || !isObject(value) || value.salary != null && Number(value.salary) < 0) throw Error("储蓄月份或工资无效");
        D.validateSavingsAmounts({ months: { [key]: value } });
        const normalized = D.normalizeSavingsData({ months: { [key]: value } }).months[key];
        if (hasActual(local.months[key]) && hasActual(normalized) && actual(local.months[key]) !== actual(normalized)) {
          add("savings", key, key, "本机和备份都已确认，但实际储蓄金额不同", value, true);
        } else available[key] = normalized;
      } catch (error) { add("savings", key, key, error.message, isObject(value) ? value : {}, true); }
    }
    const logs = (raw.logs || []).filter((log, position) => {
      try { D.validateSavingsAmounts({ logs: [log] }); return isObject(log); }
      catch (error) { add("logs", `savings-log:${position}`, log?.title || "储蓄历史日志", error.message); return false; }
    });
    for (const [key] of Object.entries(months)) {
      const conflict = held.get(`savings:${key}`);
      if (conflict?.status === "pending") {
        conflict.incoming ||= isObject(months[key]) ? months[key] : {};
        conflict.savingsLogs = logs.filter(log => log.month === key && log.type !== "manual");
      }
    }
    const anonymousKey = flow => JSON.stringify([D.currencyCents(flow.amount), flow.type || "manual_increase",
      flow.month || "", String(flow.title || "").trim(), String(flow.note || "").trim()]);
    const anonymousHistory = new Set(local.transactions.filter(flow => String(flow.id).startsWith("import-savings:")).map(anonymousKey));
    const sourceHasLedger = Array.isArray(raw.transactions) || Object.hasOwn(raw, "currentBalance");
    const source = { months: available, logs: logs.filter(log => !held.has(`savings:${log.month}`)) };
    let acceptedFlows = prepareSavingsFlows(raw, months, localHasLedger, available, logs, add, held, operationMonths, corrections);
    if (!localHasLedger) {
      const admitted = index(acceptedFlows);
      const orphans = acceptedFlows.filter(flow => flow.correctionFor && !matchesCorrectionParent(flow, admitted.get(flow.correctionFor)));
      for (const flow of orphans) {
        const conflict = add("savings", `flow:${positions.get(flow)}`, flow.title || "储蓄流水修正",
          "这笔差额的原流水尚未通过校验，请先核对原流水", flow, true);
        if (conflict.status === "pending") conflict.kind = "flow";
        corrections.add(flow);
        if (monthlyFlow(flow)) {
          operationMonths.add(flow.month);
          delete available[flow.month];
        }
      }
      if (orphans.length) acceptedFlows = prepareSavingsFlows(raw, months, localHasLedger, available, logs, add, held, operationMonths, corrections);
    }
    if (Array.isArray(raw.transactions)) {
      if (raw.currentBalance != null && raw.currentBalance !== "") {
        const ambiguous = flowGroups(raw.transactions.filter(isObject))
          .some(group => group.some(flow => hasUnknownFlowType(flow) || !J.equal(flowProjection(flow), flowProjection(group[0]))));
        const sourceLedger = D.normalizeSavingsData({ transactions: raw.transactions });
        const ledgerBalance = sourceLedger.currentBalance;
        if (!D.isCentAmount(raw.currentBalance) || !D.isCentAmount(ledgerBalance)
          || !ambiguous && D.currencyCents(raw.currentBalance) !== D.currencyCents(ledgerBalance)) {
          const reason = `备份汇总余额 ${money(raw.currentBalance)} 与可识别流水合计 ${money(ledgerBalance)} 不一致，请核对原备份`;
          add("savings", "ledger-balance", "备份储蓄余额", reason);
        }
      }
      const sums = new Map();
      const monthlyFlows = new Map();
      for (const flow of acceptedFlows) {
        if (!monthlyFlow(flow)) continue;
        sums.set(flow.month, (sums.get(flow.month) || 0) + D.currencyCents(flow.amount));
        if (!monthlyFlows.has(flow.month)) monthlyFlows.set(flow.month, []);
        monthlyFlows.get(flow.month).push(flow);
      }
      const legacyOpening = acceptedFlows.find(flow => flow.type === "opening_balance" && flow.id === "legacy-opening-balance");
      const legacyTime = Date.parse(legacyOpening?.createdAt || "");
      let removed = false;
      for (const [key, amount] of sums) {
        if (!amount || hasActual(available[key])) continue;
        const related = monthlyFlows.get(key);
        if (hasActual(local.months[key]) && actual(local.months[key]) === amount
          && related.every(flow => knownFlow(flow)?.month === key)) {
          delete available[key];
          rows.push({ name: key, status: "duplicate", detail: "本机已确认这笔月度储蓄" });
          continue;
        }
        const incoming = { ...available[key], actual: available[key]?.actual ?? amount / 100, confirmed: false };
        const conflict = add("savings", key, key, "备份中的月份尚未确认或缺少月度记录，但已有对应流水，请核对后一次入账", incoming, true);
        if (conflict.status === "pending") {
          conflict.kind = "unconfirmed-month";
          conflict.flowVariants = related;
          conflict.savingsLogs = logs.filter(log => log.month === key && log.type !== "manual");
        }
        delete available[key];
        removed = true;
      }
      for (const [key, value] of Object.entries(available)) {
        if (!hasActual(value) || actual(value) === (sums.get(key) || 0)
          || (hasActual(local.months[key]) && actual(value) === actual(local.months[key]))) continue;
        const confirmedAt = Date.parse(value.confirmedAt || "");
        // Some version 5 archives contain a ledger migrated from a pre-ledger aggregate.
        if (legacyOpening && (confirmedAt <= legacyTime || !Number.isFinite(legacyTime) && !monthlyFlows.has(key)
          || monthlyFlows.get(key)?.[0]?.type === "monthly_adjustment")) continue;
        const reason = sums.has(key) ? "已确认的月度金额与备份流水不一致，请核对实际储蓄"
          : "已确认的储蓄月份缺少对应流水，请核对后入账";
        add("savings", key, key, reason, value, true).savingsLogs = logs.filter(log => log.month === key && log.type !== "manual");
        delete available[key];
        removed = true;
      }
      if (removed) acceptedFlows = prepareSavingsFlows(raw, months, localHasLedger, available, logs, add, held, operationMonths, corrections);
    }
    if (localHasLedger) {
      for (const flow of acceptedFlows) {
        if (!monthlyFlow(flow) || !available[flow.month]) continue;
        const existing = knownFlow(flow);
        if (!existing || existing.month === flow.month) continue;
        const conflict = add("savings", flow.month, flow.month, "同一笔来源流水已在另一个月份入账", months[flow.month], true);
        if (conflict.status === "pending") conflict.flowVariants = [flow, existing];
        delete available[flow.month];
      }
    }
    if (!localHasLedger) source.transactions = acceptedFlows;
    source.logs = source.logs.filter(log => !held.has(`savings:${log.month}`) && !operationMonths.has(log.month));
    const { savings, usedBackupLedger } = D.mergeSavingsData(local, source, undefined, {
      force: !localHasLedger && !sourceHasLedger && !Object.keys(local.months).length,
      adoptLedger: !localHasLedger && sourceHasLedger,
      onConflict: (key, item, error) => {
        const conflict = add("savings", key, key, error, item, true);
        conflict.savingsLogs = source.logs.filter(log => log.month === key && log.type !== "manual");
      },
    });
    for (const [key, item] of Object.entries(available)) {
      if (!held.has(`savings:${key}`) && savings.months[key]) rows.push(savingsRow(key, local.months[key], item, savings.months[key], usedBackupLedger));
    }
    if (usedBackupLedger) {
      for (const flow of savings.transactions.filter(flow => !monthlyFlow(flow) || !savings.months[flow.month])) {
        rows.push({ name: flow.title, status: "added", detail: money(flow.amount) });
      }
    } else if (localHasLedger) {
      for (const flow of acceptedFlows) {
        if (monthlyFlow(flow) && Object.hasOwn(months, flow.month)) continue;
        const existing = knownFlow(flow);
        const name = flow.title || "储蓄流水";
        if (existing && [Number(existing.amount), correctedFlowAmount(existing, correctionTotals)].includes(Number(flow.amount))) {
          rows.push({ name, status: "duplicate", detail: "本机已有这笔流水" });
        } else if (!existing && ["manual_increase", "manual_decrease"].includes(flow.type) && Number(flow.amount)) {
          const possibleDuplicate = String(flow.id).startsWith("import-savings:") && anonymousHistory.has(anonymousKey(flow));
          const conflict = add("savings", `flow:${positions.get(flow)}`, name,
            possibleDuplicate ? "本机已有相似的无编号流水，请核对是否为同一笔"
              : "备份含有本机尚未入账的独立流水，请核对后决定是否合并", flow, true);
          if (conflict.status === "pending") {
            conflict.kind = "flow";
            if (flow.correctionFor) conflict.postedCorrectionCents = correctionTotals.get(flow.correctionFor) || 0;
          }
        } else {
          rows.push({ name, status: "retained", detail: "沿用本机账本，未采用备份中的期初或独立流水" });
        }
      }
    }
    return savings;
  }

  function rawCategoryNames(archive) {
    const source = archive.collectionCategories || archive.categories || archive.categoryOrder || [];
    return source.map(entry => typeof entry === "string" ? entry : entry?.name).filter(name => typeof name === "string" && name.trim());
  }

  function categoryDetails(rows, before, after, labels) {
    const previous = new Set(before.map(item => D.categoryKey(item.name)));
    const names = new Map(after.map(item => [D.categoryKey(item.name), item.name]));
    const listed = new Set(rows.map(row => row.name));
    const addedKeys = new Set(rows.filter(row => row.status === "added").map(row => D.categoryKey(row.name)));
    for (const name of labels) {
      const key = D.categoryKey(name);
      const canonical = names.get(key);
      if (!canonical || listed.has(name)) continue;
      const added = !previous.has(key) && !addedKeys.has(key) && name === canonical;
      rows.push({
        name, status: added ? "added" : canonical === name ? "duplicate" : "retained",
        detail: canonical === name ? canonical : `归入 ${canonical} · ${previous.has(key) ? "沿用本机分类" : "统一分类名称"}`,
      });
      listed.add(name);
      if (added) addedKeys.add(key);
    }
  }

  function recordImageDetails(rows, changes, previous, included) {
    for (const { section, before, after } of changes) {
      const image = cover(after);
      if (!image || image === cover(before) || included.has(image)) continue;
      rows.push({ name: after.name, status: previous.has(image) ? "duplicate" : "added", detail: section === "collection" ? "收藏封面" : "支出凭证" });
      previous.add(image);
      included.add(image);
    }
  }

  function savedImages(snapshot, assets) {
    const images = new Set(assets.map(asset => asset.src));
    for (const row of [...snapshot.records, ...snapshot.lifeRecords]) if (cover(row)) images.add(cover(row));
    return images;
  }

  function reviewBackupDeletions(events, local, exported, archive, decisions, add) {
    const latest = new Map();
    const reviewed = new Set(decisions.map(item => item.eventId));
    const time = event => Date.parse(event.occurredAt) || 0;
    for (const event of events) {
      const id = String(event.entityId);
      if (!local[event.module]?.has(id) || !exported[event.module] || exported[event.module].has(id)) continue;
      if (event.type !== "delete" && !isObject(event.after)) continue;
      const key = eventKey(event), prior = latest.get(key);
      if (!prior || time(prior) < time(event) || time(prior) === time(event) && (prior.sequence || 0) < (event.sequence || 0)) {
        latest.set(key, event);
      }
    }
    const pending = new Map();
    for (const event of latest.values()) {
      const { module, entityId, before, after } = event;
      const field = module === "collection" ? "records" : "lifeRecords";
      if (event.type !== "delete" || event.source !== "manual" || !isObject(before) || after != null
        || !Array.isArray(archive[field]) || reviewed.has(event.id)) continue;
      const record = local[module].get(String(entityId));
      const preserveTrade = module === "collection" && MiniCollectionLedger.shouldArchive(record);
      const reason = preserveTrade ? "备份已删除这条藏品。本机有账单或未结清的出售，可归档并保留关联记录" : "备份已删除这条记录，本机仍有该记录，请确认是否删除";
      const entry = add(module, `delete:${event.id}`, record.name || event.entityName, reason);
      if (entry.status !== "pending") continue;
      Object.assign(entry, { kind: "backup-deletion", key: String(entityId),
        deletion: { id: event.id, occurredAt: event.occurredAt, before } });
      pending.set(event.id, entry);
    }
    return pending;
  }

  async function plan(archive, local, file, report = () => {}, previous = null) {
    const parsed = dataOf(archive);
    archive = parsed.archive;
    const unavailable = new Set((parsed.issues || []).map(issue => issue.section));
    const rows = Object.fromEntries(Object.keys(sections).map(key => [key, []]));
    const previousConflicts = (previous?.restoreEpoch || 0) === (local.restoreEpoch || 0) ? previous?.conflicts : [];
    const held = new Map((previousConflicts || [])
      .filter(item => item.status !== "resolved" && !isMergedSavingsConflict(item) && !isStaleLinkedCorrection(item, local.snapshot))
      .map(item => [item.id, { ...item, events: [] }]));
    const operationMonths = new Set();
    for (const item of [...held.values()]) {
      for (const month of item.linkedMonths || []) held.set(`savings:${month}`, item);
    }
    const add = (section, key, name, reason, incoming = null, decision = false) => {
      const id = `${section}:${key}`;
      if (held.has(id)) return held.get(id);
      const conflict = { id, section, key, name, reason, incoming, decision, status: "pending" };
      held.set(id, conflict);
      return conflict;
    };
    for (const issue of parsed.issues || []) add(issue.section, `section:${issue.key}`, sections[issue.section], issue.reason);
    const snapshot = local.snapshot;
    const baseRows = { collection: index(snapshot.records), life: index(snapshot.lifeRecords) };
    const recordSource = file.fingerprint || file.rawFingerprint || crypto.randomUUID();
    const collectionInput = identifyRecords(parsed.records, "collection", recordSource);
    const lifeInput = identifyRecords(parsed.life, "life", recordSource);
    const rawRecords = collectionInput.rows.map(row => isObject(row) && (!row.payments || Array.isArray(row.payments)) ? repairBackupRecord(row) : row);
    const recordIds = new Set(rawRecords.map(idOf)), lifeIds = new Set(lifeInput.rows.map(idOf));
    const associated = event => event.module === "collection" ? recordIds.has(String(event.entityId))
      : event.module === "life" ? lifeIds.has(String(event.entityId))
      : event.module === "savings" && Object.hasOwn(parsed.months, event.entityId);
    const rawEvents = archive.operationLogs ?? J.legacy({
      records: rawRecords.filter(isObject).map(row => ({
        ...row, payments: Array.isArray(row.payments) ? row.payments.filter(isObject) : [],
        operationLogs: Array.isArray(row.operationLogs) ? row.operationLogs.filter(isObject) : [],
      })),
      savings: { logs: archive.savings?.logs || [] },
    });
    const archiveDecisions = new Set((local.importDeletionDecisions || []).filter(decision => decision.choice === "archive").map(decision => decision.eventId));
    const savedEvents = index(local.operationLogs), seenEvents = new Map(), events = [];
    for (const [position, value] of rawEvents.entries()) {
      try {
        const [event] = J.validateEvents([value]);
        const id = idOf(event);
        if (event.type === "delete" && archiveDecisions.has(id)) continue;
        const duplicate = seenEvents.get(id);
        if (duplicate && !J.historyMatches(duplicate, event)) throw Error("备份中同一日志编号对应不同内容");
        if (duplicate) continue;
        seenEvents.set(id, event);
        if (savedEvents.has(id) && !J.historyMatches(savedEvents.get(id), event)) throw Error("导入日志编号与本机历史冲突");
        events.push(event);
      } catch (error) {
        if (value && associated(value)) add(value.module, String(value.entityId), value.entityName || String(value.entityId), error.message, null, true);
        add("logs", idOf(value) || String(position), value?.title || "历史日志", error.message);
      }
    }
    const deletionReviews = reviewBackupDeletions(events, baseRows,
      { collection: recordIds, life: lifeIds }, archive, local.importDeletionDecisions || [], add);
    const conflictingIds = new Set(), matchingCollections = new Set();
    for (const row of rawRecords.filter(isObject)) {
      const base = baseRows.collection.get(idOf(row));
      if (!base || !isValidImportedRecord(row) || J.equal(J.collection(base), J.collection(row))) continue;
      matchingCollections.add(idOf(row));
      if (!(D.hasCollectionEditTimes(base) && D.hasCollectionEditTimes(row))) conflictingIds.add(idOf(row));
    }
    const deleted = new Set(localDeletedKeys(local.operationLogs));
    const incomingRecords = D.recoverCollectionEditTimes(rawRecords, events, conflictingIds);
    const currentRecords = D.recoverCollectionEditTimes(snapshot.records, local.operationLogs, conflictingIds);
    const records = mergeRows(incomingRecords, currentRecords, "collection", collectionInput.generated, add, rows.collection, held, deleted, [
      D.collectionTrackedEdits(currentRecords, local.operationLogs, matchingCollections),
      D.collectionTrackedEdits(incomingRecords, events, matchingCollections),
    ]);
    const matchingLife = new Set([...lifeIds].filter(id => baseRows.life.has(id)));
    const incomingLife = D.lifeEditHistory(lifeInput.rows, events, matchingLife);
    const currentLife = D.lifeEditHistory(snapshot.lifeRecords, local.operationLogs, matchingLife);
    const life = mergeRows(incomingLife.records, currentLife.records,
      "life", lifeInput.generated, add, rows.life, held, deleted, [currentLife.changes, incomingLife.changes]);
    const savings = mergeSavings(archive.savings, parsed.months, snapshot.savings, rows.savings, add, held, file, operationMonths);
    const monthlyOwners = new Map();
    for (const item of new Set(held.values())) {
      if (item.status !== "pending" || !flowConflict(item)) continue;
      const months = new Set((item.variants || [item.incoming]).filter(monthlyFlow).map(flow => flow.month));
      for (const month of months) monthlyOwners.set(month, monthlyOwners.has(month) ? null : item);
    }
    const categoryConfig = D.mergeCategoryConfigs(snapshot.collectionCategories, parsed.categoryConfig, records, DEFAULT_COLLECTION_CATEGORIES);
    const originalCategories = new Set(snapshot.collectionCategories.map(item => D.categoryKey(item.name)));
    const newLabels = categoryConfig.filter(item => !originalCategories.has(D.categoryKey(item.name))).map(item => item.name);
    const observedLabels = records.filter(row => row.category !== baseRows.collection.get(idOf(row))?.category).map(row => row.category);
    categoryDetails(rows.categories, snapshot.collectionCategories, categoryConfig, [...newLabels, ...rawCategoryNames(archive), ...observedLabels]);
    const goodAssets = new Map(), currentAssets = index(local.operationAssets), assets = archive.operationAssets || [];
    for (const [position, asset] of assets.entries()) {
      try { await J.validateAsset(asset); goodAssets.set(asset.id, asset); }
      catch (error) { add("images", idOf(asset) || String(position), "历史图片", error.message); }
      if (assets.length) report(position + 1, assets.length);
    }
    const splitParents = new Set();
    const waitingEvent = event => unavailable.has(event.module) || held.has(eventKey(event)) || deletionReviews.has(event.id)
      || event.module === "savings" && operationMonths.has(String(event.entityId))
      || [...assetIds(event)].some(id => !goodAssets.has(id) && !currentAssets.has(id));
    for (const event of events) if (event.parentId && waitingEvent(event)) splitParents.add(event.parentId);
    const importedEvents = [], allReferences = new Set(), safeReferences = new Set(), pendingReferences = new Set(), assetNames = new Map();
    for (const event of events) {
      const refs = assetIds(event);
      for (const id of refs) {
        allReferences.add(id);
        assetNames.set(id, event.entityName || event.title);
      }
      if (splitParents.has(event.id) || unavailable.has(event.module)) continue;
      const entry = splitParents.has(event.parentId) ? { ...event, parentId: "" } : event;
      if (waitingEvent(event)) {
        const owner = deletionReviews.get(event.id) || held.get(eventKey(event)) || (event.module === "savings" && monthlyOwners.get(String(event.entityId)));
        if ([...refs].every(id => goodAssets.has(id) || currentAssets.has(id)) && owner?.status === "pending"
          && (owner.kind === "backup-deletion" || editable(owner)) && !savedEvents.has(event.id)) {
          (owner.events ||= []).push(entry);
          for (const id of refs) pendingReferences.add(id);
        } else if (!owner) add("logs", event.id, event.title || "历史日志",
          operationMonths.has(String(event.entityId)) && event.module === "savings"
            ? "对应月份仍有待核对的流水，请核对原备份中的历史日志" : "对应的历史图片缺失或校验未通过");
        continue;
      }
      rows.logs.push({ name: event.title || "历史日志", status: savedEvents.has(event.id) ? "duplicate" : "added", detail: [event.entityName, event.businessDate || event.occurredAt?.slice(0, 10)].filter(Boolean).join(" · ") });
      if (!savedEvents.has(event.id)) importedEvents.push(entry);
      for (const id of refs) safeReferences.add(id);
    }
    const importedAssets = [], pendingAssets = [];
    for (const [id, asset] of goodAssets) {
      if (allReferences.has(id) && !safeReferences.has(id)) {
        if (pendingReferences.has(id) && !currentAssets.has(id)) pendingAssets.push(asset);
        continue;
      }
      const status = currentAssets.has(id) ? "duplicate" : "added";
      rows.images.push({ name: assetNames.get(id) || "历史图片", status, detail: "历史图片" });
      if (status === "added") importedAssets.push(asset);
    }
    const finalRecords = D.canonicalizeRecordCategories(records.map(I.normalizeRecord), categoryConfig);
    const knownImages = savedImages(snapshot, local.operationAssets);
    const countedImages = new Set([...goodAssets.values()].filter(asset => !allReferences.has(asset.id) || safeReferences.has(asset.id)).map(asset => asset.src));
    const changes = [["collection", finalRecords], ["life", life]].flatMap(([section, items]) => items.map(after => ({
      section, before: baseRows[section].get(idOf(after)), after,
    })));
    recordImageDetails(rows.images, changes, knownImages, countedImages);
    const present = {
      collection: Array.isArray(archive) || Object.hasOwn(archive, "records"), life: Object.hasOwn(archive, "lifeRecords"),
      savings: Object.hasOwn(archive, "savings"), categories: parsed.categoryConfig.length > 0 || rows.categories.length > 0,
      logs: Array.isArray(archive.operationLogs) || rawEvents.length > 0, images: Object.hasOwn(archive, "operationAssets"),
    };
    const importedHistory = MiniCollectionLedger.backupHistory(snapshot.importedCollectionBackups, archive.backups);
    const migrated = MiniCollectionLedger.migrateSnapshot({ records: finalRecords, lifeRecords: life, savings, collectionCategories: categoryConfig,
      ...(snapshot.buyerOrders ? { buyerOrders: snapshot.buyerOrders } : {}),
      ...(importedHistory.length ? { importedCollectionBackups: importedHistory } : {}) });
    const legacyReceipts = migrated.records.flatMap((after, position) => {
      const before = finalRecords[position];
      return before === after || !recordIds.has(idOf(after)) || held.get(`collection:${idOf(after)}`)?.status === "pending"
        ? [] : addedLegacyReceipts(before, after);
    });
    return {
      snapshot: migrated,
      importedEvents, importedAssets, receipt: {
        id: previous?.id || crypto.randomUUID(), version: previous ? previous.version + 1 : 1, name: file.name, size: file.size,
        fingerprint: file.fingerprint, rawFingerprint: file.rawFingerprint, at: new Date().toISOString(), restoreEpoch: local.restoreEpoch || 0,
        rows, present, conflicts: [...new Set(held.values())], pendingAssets,
        legacyReceipts: mergeLegacyReceipts(previous?.legacyReceipts, legacyReceipts),
        linkedVoucherIds: [...new Set([...(previous?.linkedVoucherIds || []), ...affectedVoucherIds(snapshot, migrated),
          ...lifeInput.rows.filter(row => row?.category === "收藏" && row.collectionPaymentRef).map(idOf)])],
        savingsDelta: D.currencyCents(savings.currentBalance) - D.currencyCents(snapshot.savings.currentBalance),
        ...(present.savings ? { savingsImpact: savingsImpact(snapshot.savings, savings) } : {}),
      },
    };
  }

  const collectionFields = [
    ["name", "名称"], ["series", "厂牌 / 系列"], ["category", "分类"], ["purchaseDate", "购买日期", "date"],
    ["price", "总价（留空表示待定）", "money"], ["legacyPaid", "历史已付", "money"],
    ["quantity", "数量", "integer"], ["status", "状态", ["预定中", "已入库", "已卖出"]],
    ["soldDate", "售出日期", "date"], ["soldPrice", "成交价", "money"], ["note", "备注"],
  ];
  const lifeFields = [["name", "名称"], ["category", "分类", ["衣", "食", "住", "行", "玩", "收藏"]], ["date", "支出日期", "date"], ["amount", "支出金额", "money"], ["note", "备注"]];
  const savingsFields = [["month", "月份"], ["salary", "工资", "money"], ["actual", "实际储蓄", "money"], ["confirmed", "确认状态", ["已确认", "未确认"]], ["note", "备注"]];
  const flowFields = [["title", "流水名称"], ["amount", "流水金额", "money"], ["note", "备注"]];
  const monthlyFlowFields = [["month", "月份"], ["salary", "工资", "money"], ["amount", "本笔流水金额", "money"], ["note", "备注"]];
  const collectionChoices = {
    archived: { label: "归档状态", props: ["archived"], labels: ["已归档"] },
    status: { label: "状态与售卖资料", props: ["status", "sale", "soldPrice", "soldDate", "wasPreorder"],
      labels: ["状态", "成交价", "售出日期", "待卖状态", "挂价", "计划上架日期", "实际上架日期", "商品链接", "售卖备注"] },
    arrival: { label: "实际到货", props: ["arrivalCompletedDate", "arrivalCompletedAt"], labels: ["实际到货日期"] },
    paymentPlan: { label: "预计补款", plan: true, labels: ["预计补款"] },
    arrivalPlan: { label: "预计到货", plan: true, labels: ["预计到货"] },
    preorderChannel: { label: "预定渠道", props: ["preorderChannel"], labels: ["预定渠道"] },
    preorderShop: { label: "预定店铺", props: ["preorderShop"], labels: ["预定店铺"] },
    preorderSales: { label: "提前出售记录", props: ["preorderSales"], labels: ["提前出售记录"] },
    preorderCancellation: { label: "商家取消预定", props: ["preorderCancellation"], labels: ["商家取消预定"] },
  };
  const statusFields = ["status", "soldDate", "soldPrice"];
  const lifecycleChoices = {
    buyer: { ...collectionChoices.preorderSales, field: "preorderSales", related: ["preorderSales", "status"],
      props: [...collectionChoices.preorderSales.props, ...collectionChoices.status.props], required: true },
    merchant: { ...collectionChoices.preorderCancellation, field: "preorderCancellation", label: "商家到货与取消资料",
      related: ["preorderCancellation", "arrival"], props: [...collectionChoices.preorderCancellation.props, ...collectionChoices.arrival.props],
      labels: [...collectionChoices.arrival.labels, ...collectionChoices.preorderCancellation.labels, "退款记录"], required: true },
    "merchant-refund": { ...collectionChoices.preorderCancellation, field: "preorderCancellation", label: "商家取消与退款资料",
      related: ["preorderCancellation"], labels: [...collectionChoices.preorderCancellation.labels, "退款记录"], required: true },
  };
  const field = ([key, label, type = "text"], local, incoming, preferred) => ({
    key, label, type, local: local?.[key], incoming: incoming?.[key], value: preferred?.[key] ?? "",
  });

  function inCollection(row) {
    if (!row) return null;
    return {
      ...I.ensureLedger(row), price: row.pricePending ? null : row.price ?? row.totalPrice ?? 0,
      soldDate: row.soldDate || row.sale?.soldDate || "", quantity: row.quantity ?? 1,
    };
  }

  function conflictView(conflict, snapshot, variant = 0, targetMonth = null) {
    const { section, key } = conflict;
    if (conflict.kind === "backup-deletion") {
      const local = (section === "collection" ? snapshot.records : snapshot.lifeRecords).find(row => idOf(row) === key);
      const project = section === "collection" ? J.collection : J.life;
      const labels = section === "collection" ? ["名称", "分类", "状态", "总价", "备注"] : ["名称", "分类", "支出日期", "支出金额", "备注"];
      const current = project(local) || {};
      return { fields: [], payments: [], deletion: {
        time: conflict.deletion.occurredAt, exists: Boolean(local),
        archive: section === "collection" && Boolean(local) && MiniCollectionLedger.shouldArchive(local),
        merchantTask: section === "collection" && local ? I.stage(local) : "",
        fields: labels.map(label => ({ label, local: current[label], source: conflict.deletion.before[label] })),
      } };
    }
    const incoming = conflict.variants?.[variant] || conflict.incoming;
    if (!editable(conflict)) return { fields: [], payments: [], auto: false };
    let local, compared = incoming, base, specs, payments = [], coverChoice = null, sourceChoices = [], buyerRefundGroups = [], receiptGroups = [];
    let mergeSaleHistory = false, saleCancellationIds = [], saleMatch = null, preorderDateGroups = [], merchantRefundGroup = null;
    if (section === "collection") {
      local = inCollection(snapshot.records.find(row => idOf(row) === key));
      compared = inCollection(incoming);
      const localPayments = index(local?.payments || []), incomingPayments = index(compared.payments);
      const reviewingMoney = local && ["collection-buyer-refund-overlap", "collection-receipt-overlap", "collection-sale-cancellation",
        "collection-sale-match", "collection-linked-sale-review"].includes(conflict.kind);
      // Retain invalid fields from the source so the editor can show and correct them.
      if (Array.isArray(incoming.payments)) for (const row of incoming.payments.filter(isObject)) if (row.id) incomingPayments.set(idOf(row), row);
      base = { ...compared, ...(local || {}) };
      const issues = local && (["preorder-lifecycle", "collection-merchant-refund-overlap"].includes(conflict.kind)
        || /提前出售有不同的完成记录|商家退款记录与预定取消状态冲突/.test(conflict.reason))
        ? lifecycleConflicts(local, compared) : [];
      if (local && (conflict.kind === "record-fields" || issues.length)) base = D.mergeRecordFields(local, compared, section);
      if (reviewingMoney) {
        const time = record => Date.parse(record.updatedAt || record.createdAt) || 0;
        base = time(compared) > time(local) ? D.mergeRecordFields(compared, local, section) : D.mergeRecordFields(local, compared, section);
      }
      const canCompareSales = local && isValidImportedRecord(incoming);
      if (canCompareSales && !issues.some(issue => issue === "merchant" || issue === "merchant-refund")) {
        merchantRefundGroup = MiniCollectionLedger.merchantRefundReview(local, compared);
      }
      if (canCompareSales && !issues.includes("buyer")) saleMatch = MiniCollectionLedger.possibleSaleMatch(local, compared);
      let chooseSaleHistory = !saleMatch && conflict.kind === "collection-sale-ledger";
      let chooseLegacyPayment = conflict.kind === "collection-legacy-payment";
      mergeSaleHistory = Boolean(canCompareSales && !issues.includes("buyer") && !chooseSaleHistory);
      if (canCompareSales) {
        try {
          saleCancellationIds = MiniCollectionLedger.saleCancellationReview(local, compared);
          if (mergeSaleHistory) {
            buyerRefundGroups = MiniCollectionLedger.buyerRefundReview(local, compared, saleMatch);
            receiptGroups = MiniCollectionLedger.receiptReview(local, compared, saleMatch);
            preorderDateGroups = MiniCollectionLedger.preorderDateReview(local, compared, saleMatch);
            MiniCollectionLedger.mergeSales({ ...base }, local, compared, {
              matchSale: saleMatch?.key, keepLegacyPayment: chooseLegacyPayment, retainPaidSales: new Set(saleCancellationIds),
            });
          }
        } catch (error) {
          if (error.code !== "MERGE_PAYMENT_CONFLICT") throw error;
          if (error.kind === "collection-legacy-payment") chooseLegacyPayment = true;
          else if (!saleMatch && !["collection-linked-sale-review", "collection-buyer-refund-overlap", "collection-receipt-overlap"].includes(error.kind)) {
            chooseSaleHistory = true;
            mergeSaleHistory = false;
            saleMatch = null;
            buyerRefundGroups = [];
            receiptGroups = [];
            preorderDateGroups = [];
          }
        }
      }
      if (cover(local) || cover(compared)) {
        const ambiguous = conflict.fields?.includes("imageUrl");
        const selected = ambiguous ? "local" : cover(base) === cover(local) ? "local" : "incoming";
        coverChoice = { local, incoming: compared, selected: !local || (!ambiguous && !cover(base) && !local.coverRemoved) ? "incoming" : selected };
      }
      if (local && /日期|早于/.test(conflict.reason) && compared.purchaseDate) base.purchaseDate = compared.purchaseDate;
      specs = collectionFields;
      const claimed = new Set(issues.flatMap(issue => lifecycleChoices[issue].related));
      const [buyerLocal, buyerIncoming] = canCompareSales ? preorderRecordsForReview(local, compared) : [local, compared];
      if (canCompareSales && comparableSaleHistory(buyerLocal, buyerIncoming)) claimed.add("preorderSales");
      if (linkedActivePreorders(I.latestPreorderSale(buyerLocal), I.latestPreorderSale(buyerIncoming))) {
        claimed.add("status");
      }
      const project = record => ({ ...J.collection(record), 已归档: Boolean(record.archived), 退款记录: (record.payments || []).filter(entry => entry.type === "refund") });
      const paidSources = chooseSaleHistory && saleCancellationIds.length ? ["local", "incoming"].filter(source => {
        const record = source === "local" ? local : compared;
        return saleCancellationIds.every(id => record.saleTransactions?.some(sale => sale.id === id && !sale.voided && sale.actualAmountCents != null));
      }) : null;
      const sameAmountRefunds = !saleMatch && buyerRefundGroups.some(group => !group.changed);
      sourceChoices = [
        ...issues.map(issue => {
          const choice = lifecycleChoices[issue];
          if (issue !== "buyer") return choice;
          const sources = ["local", "incoming"].filter(source => source === "local"
            ? !cancelsRecordedReceipt(buyerLocal, buyerIncoming) : !cancelsRecordedReceipt(buyerIncoming, buyerLocal));
          return sources.length === 2 ? choice : { ...choice, sources };
        }),
        ...(local && (chooseSaleHistory || sameAmountRefunds) ? [{ field: "saleLedger", label: "售出到账与退款", required: true,
          allowBoth: sameAmountRefunds,
          ...(paidSources ? { sources: paidSources } : {}),
          props: ["saleTransactions", ...lifecycleChoices.buyer.props], labels: ["售出到账记录", "提前出售记录", "状态", "成交价", "售出日期"] }] : []),
        ...(mergeSaleHistory && saleCancellationIds.length ? [{ field: "retainPaidSales", label: "撤销售出与实际到账",
          required: true, sources: ["local"], props: [], labels: ["状态", "售出到账记录"] }] : []),
        ...(local && chooseLegacyPayment ? [{ field: "legacyPayment", label: "历史付款核对", required: true,
          props: ["legacyPayment"], labels: ["历史付款核对"] }] : []),
        ...Object.entries(collectionChoices).filter(([field]) => local && !claimed.has(field) && conflict.fields?.includes(field) && !(saleMatch && field === "status"))
          .map(([field, item]) => ({ field, ...item })),
      ].map(choice => ({ ...choice, local: project(local), incoming: project(compared) }));
      if (claimed.has("status") || reviewingMoney || saleMatch || saleCancellationIds.length || sourceChoices.some(item => ["status", "saleLedger"].includes(item.field))) {
        specs = specs.filter(([field]) => !statusFields.includes(field));
      }
      const duplicates = new Set(MiniCollectionLedger.possibleDuplicatePayments([...localPayments.values()], [...incomingPayments.values()]));
      const reviewedPairs = MiniCollectionLedger.reviewedPaymentPairs([...localPayments.values()], [...incomingPayments.values()]);
      const knownDuplicates = new Set(reviewedPairs.flatMap(pair => [String(pair.local.id), String(pair.incoming.id)]));
      const previouslyReviewed = new Set(reviewedPairs.map(pair => String(pair.incoming.id)));
      payments = [...new Set([...localPayments.keys(), ...incomingPayments.keys()])].map((id, position) => {
        const before = localPayments.get(id), after = incomingPayments.get(id);
        const selected = before || after;
        return { id, position, local: before, incoming: after, value: selected,
          knownDuplicate: knownDuplicates.has(id), reviewDuplicate: duplicates.has(id),
          keep: !duplicates.has(id) && (!previouslyReviewed.has(id) || Boolean(before)) && (conflict.kind !== "collection-legacy-overlap" || Boolean(before)) };
      }).filter(payment => (!issues.some(issue => issue === "merchant" || issue === "merchant-refund") || payment.value.type !== "refund")
        && (!merchantRefundGroup || ![String(merchantRefundGroup.local.id), String(merchantRefundGroup.incoming.id)].includes(payment.id)));
    } else if (section === "life") {
      local = snapshot.lifeRecords.find(row => idOf(row) === key);
      base = local ? D.mergeRecordFields(local, incoming, section) : { ...incoming };
      if (cover(local) || cover(incoming)) {
        coverChoice = { local, incoming, selected: local && cover(base) === cover(local) ? "local" : "incoming", label: "图片" };
      }
      specs = lifeFields;
    } else if (conflict.kind === "flow-correction") {
      const root = snapshot.savings.transactions.find(flow => idOf(flow) === conflict.localFlowId);
      local = root && { ...root, amount: correctedFlowAmount(root, savingsCorrections(snapshot.savings.transactions)) };
      base = { ...incoming, type: root?.type || incoming.type };
      specs = [["amount", "更正后金额", "money"], ["note", "修正说明"]];
    } else if (flowConflict(conflict)) {
      base = conflict.needsOpeningBalance ? { ...incoming, amount: "" } : incoming;
      specs = flowFields;
      if (postsMonthly(incoming)) {
        const target = targetMonth ?? incoming.month;
        const existing = snapshot.savings.months[target];
        base = { ...base, month: target, salary: existing?.salary ?? conflict.backupMonths?.[incoming.month]?.salary,
          note: existing?.note ?? conflict.backupMonths?.[incoming.month]?.note ?? base.note };
        local = existing && { ...existing, month: target };
        specs = monthlyFlowFields;
      }
    } else {
      const sourceMonth = conflict.linkedMonths?.length ? incoming.month : key;
      const target = targetMonth ?? sourceMonth;
      const labels = (row, month) => row && { ...row, month, confirmed: (row.confirmed ?? (row.actual != null && row.actual !== "")) ? "已确认" : "未确认" };
      compared = labels(incoming, sourceMonth);
      local = labels(snapshot.savings.months[target], target);
      base = { ...local, ...compared, month: target };
      specs = savingsFields;
    }
    const view = { local, compared, base, fields: specs.map(item => field(item, local, compared, base)), payments, coverChoice, sourceChoices,
      buyerRefundGroups, receiptGroups, preorderDateGroups, merchantRefundGroup, mergeSaleHistory, saleCancellationIds, saleMatch, auto: false };
    if (conflict.needsOpeningBalance) view.fields.find(item => item.key === "amount").allowSource = false;
    try {
      view.candidate = candidate(conflict, view);
      view.auto = !conflict.decision || conflict.kind === "deleted-record" && !local;
    } catch (error) { view.error = error.message; }
    return view;
  }

  function buyerRefundChoices(view, form) {
    const refundSource = form?.get("source-saleLedger") || "local";
    return new Map(view.buyerRefundGroups.map((group, i) => [
      group.key, form?.get(`source-buyer-refund-${i}`) || (group.changed || view.saleMatch ? "" : refundSource),
    ]));
  }

  function buyerRefundReviews(view, form, record) {
    if (!record || !view.mergeSaleHistory || !view.buyerRefundGroups.length) return [];
    const choices = buyerRefundChoices(view, form);
    const sales = new Map(MiniCollectionLedger.salesOf(record, { includePending: true }).map(sale => [sale.id, sale]));
    return view.buyerRefundGroups.flatMap(group => {
      const selected = choices.get(group.key);
      if (!["local", "incoming", "both"].includes(selected)) return [];
      const { localRefunds: local, incomingRefunds: incoming } = group;
      const ids = new Set([...local, ...incoming].map(refund => String(refund.id)));
      const retained = MiniCollectionLedger.activeRefunds(sales.get(group.saleId)).filter(refund => ids.has(String(refund.id))
        || refund.duplicateAliases?.some(alias => ids.has(alias.id)));
      return [{ recordId: record.id, recordName: record.name, local, incoming, selected, retained }];
    });
  }

  function candidate(conflict, view, form = null) {
    if (!editable(conflict)) throw Error("这条来源记录无法写入，请核对原备份或丢弃此项");
    if (conflict.kind === "deleted-record" && !form && !view.local) {
      if (conflict.section === "collection" && isValidImportedRecord(view.compared)) return I.normalizeRecord(view.compared);
      if (conflict.section === "life" && isValidImportedExpense(view.compared)) return view.compared;
    }
    const result = { ...view.base };
    for (const item of view.fields) {
      const value = String(form?.get(item.key) ?? item.value).trim();
      if (item.type === "money" && value && !D.isCentAmount(value)) throw Error(`${item.label}须使用可精确记录到分的金额`);
      if (item.type === "integer" && value && (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)))) throw Error(`${item.label}须使用有效整数`);
      result[item.key] = ["money", "integer"].includes(item.type) ? value === "" ? null : Number(value) : value;
    }
    if (view.coverChoice) {
      const source = form?.get("coverSource") || view.coverChoice.selected;
      const record = view.coverChoice[source];
      if (!["local", "incoming"].includes(source) || !record) throw Error("请选择有效的图片来源");
      result.imageUrl = record.imageUrl || "";
      if (conflict.section === "collection") {
        result.catalogCoverImage = record.catalogCoverImage || "";
        if (record.coverRemoved === true) result.coverRemoved = true;
        else delete result.coverRemoved;
      }
    }
    if (conflict.section === "collection") {
      const key = conflict.key;
      result.id = key;
      result.name ||= conflict.name;
      result.date = result.purchaseDate;
      result.purchaseDateUnknown = !result.purchaseDate;
      result.pricePending = result.price == null;
      result.legacyPaid ??= 0;
      let chosenRefunds = [];
      for (const choice of view.sourceChoices) {
        const selected = form?.get(`source-${choice.field}`);
        if (form && choice.required && !selected) throw Error(`请选择${choice.label}的来源`);
        const source = selected || "local";
        if (choice.allowBoth) continue;
        if (!["local", "incoming"].includes(source)) throw Error("请选择有效的资料来源");
        if (choice.sources && !choice.sources.includes(source)) throw Error("请保留已登记的到账，再从交易时间线退款或撤回误记");
        const record = source === "local" ? view.local : view.compared;
        if (choice.plan) {
          D.copyCollectionPlan(result, choice.field, record);
          result.expectedDate = "";
          result.expectedQuarter = "";
        } else {
          for (const prop of choice.props) {
            if (Object.hasOwn(record, prop)) result[prop] = record[prop];
            else delete result[prop];
          }
        }
        if (choice.required && choice.field === "preorderCancellation") {
          chosenRefunds = record.payments.filter(entry => entry.type === "refund");
          if (result.preorderCancellation && result.status === "已入库") result.status = record.status;
        }
      }
      if (view.mergeSaleHistory) {
        if (view.saleMatch && !form?.has("confirm-same-sale")) throw Error("请确认两份资料属于同一笔成交");
        const receiptChoices = new Map(view.receiptGroups.map((group, i) => [group.key, form?.get(`source-receipt-${i}`)]));
        if ([...receiptChoices.values()].some(choice => !choice)) throw Error("请逐笔选择要保留的到账资料");
        const preorderDateChoices = new Map(view.preorderDateGroups.map((group, i) => [group.key, form?.get(`source-preorder-date-${i}`)]));
        const refundChoices = buyerRefundChoices(view, form);
        const keepLegacyPayment = view.sourceChoices.some(choice => choice.field === "legacyPayment");
        const retainPaidSales = new Set(form?.get("source-retainPaidSales") === "local" ? view.saleCancellationIds : []);
        Object.assign(result, MiniCollectionLedger.mergeSales(result, view.local, view.compared, {
          receiptChoices, refundChoices, preorderDateChoices, keepLegacyPayment, retainPaidSales, matchSale: view.saleMatch?.key,
        }));
      }
      result.payments = view.payments.flatMap(payment => {
        const { position, value, id } = payment;
        if (form ? !form.has(`keep-${position}`) : !payment.keep) return [];
        const amount = String(form?.get(`amount-${position}`) ?? value.amount);
        if (!D.isCentAmount(amount)) throw Error("请填写有效的付款金额");
        const selected = form?.get(`source-${position}`) === "incoming" ? payment.incoming : payment.local;
        const entry = { ...(selected || value), id, amount: Number(amount), date: String(form?.get(`date-${position}`) ?? value.date ?? "") };
        const merchantRefundPeers = [...new Set([...(payment.local?.merchantRefundPeers || []), ...(payment.incoming?.merchantRefundPeers || [])])];
        if (entry.type === "refund" && merchantRefundPeers.length) entry.merchantRefundPeers = merchantRefundPeers;
        const completion = entry.completesMerchantRefund ?? payment.local?.completesMerchantRefund ?? payment.incoming?.completesMerchantRefund;
        if (entry.type === "refund" && completion != null) entry.completesMerchantRefund = completion;
        if (form && entry.type === "balance") {
          const expected = String(form.get(`expected-${position}`) ?? "").trim();
          if (expected && (!D.isCentAmount(expected) || Number(expected) < 0)) throw Error("请填写有效的应补金额");
          entry.explanation = String(form.get(`explanation-${position}`) || "").trim().slice(0, 800);
          entry.expectedDueAmount = expected ? Number(expected) : null;
          entry.excessAmount = expected ? Math.max(0, I.cents(entry.amount) - I.cents(expected)) / 100 : 0;
        }
        if (id === `initial-${key}` && !entry.actualDateRecorded && result.purchaseDate && ["deposit", "purchase"].includes(entry.type)) entry.date = result.purchaseDate;
        return [entry];
      });
      result.payments.push(...chosenRefunds);
      if (view.merchantRefundGroup) result.payments.push(...MiniCollectionLedger.resolveMerchantRefundReview(
        view.merchantRefundGroup, form?.get("source-merchant-refund"), result.payments));
      if (form && view.local && view.compared) {
        result.payments = MiniCollectionLedger.rememberPaymentChoices(result.payments, view.local.payments, view.compared.payments);
      }
      result.paymentLedgerVersion = 1;
      Object.assign(result, MiniCollectionLedger.reconcileLegacyParts(result));
      if (form && conflict.kind === "collection-legacy-overlap" && I.cents(result.legacyPaid) > 0
        && result.payments.some(payment => view.payments.some(item => item.id === payment.id && !item.local))
        && !form.has("confirm-distinct-legacy-payments")) throw Error("请先确认所选明细与历史已付汇总互不重复，或扣除历史汇总中的重叠金额");
      result.paid = I.paidCents(result) / 100;
      if (!I.settlementEntry(result) && view.payments.some(payment => payment.local?.settlesOrder || payment.incoming?.settlesOrder)) {
        result.paymentCompletedDate = I.paymentCompletionDate(result);
        delete result.paymentCompletedAt;
        if (!result.paymentCompletedDate) delete result.preorderPreviewPriority;
      }
      if (result.status === "已卖出" && I.latestPreorderSale(result)?.status !== "confirmed") {
        if (result.soldDate && (!I.dateValue(result.soldDate) || result.soldDate > I.today() || result.purchaseDate && result.soldDate < result.purchaseDate
          || result.sale?.listedDate && result.soldDate < result.sale.listedDate)) throw Error("请核对实际售出日期");
        if (result.soldPrice == null) throw Error("请填写成交价");
        result.sale = { ...result.sale, status: "sold", soldDate: result.soldDate };
      } else if (result.status !== "已卖出" && result.sale?.status === "sold") result.sale = null;
      const ledgerIssue = I.refundLedgerProblem(result) || I.paymentTimelineProblem(result);
      if (ledgerIssue) throw Error(ledgerIssue);
      if (!isValidImportedRecord(result)) throw Error("请核对日期、累计实付和总价后再保存");
      return I.normalizeRecord(I.repairPaymentCompletionDate(result));
    }
    if (conflict.section === "life") {
      const record = { ...result, id: conflict.key };
      if (!isValidImportedExpense(record)) throw Error("请选择有效的支出分类、日期和金额");
      return record;
    }
    if (flowConflict(conflict)) {
      if (result.amount == null || result.amount === 0 && conflict.kind !== "flow-correction") throw Error("请填写有效的流水金额");
      const issue = savingsFlowProblem(result);
      if (issue) throw Error(issue);
      if (conflict.kind !== "flow-correction" && postsMonthly(result) && (result.salary == null || result.salary < 0)) {
        throw Error("请填写有效的工资金额");
      }
      const id = result.id || result.operationId || "";
      return { ...result, id, operationId: result.operationId || id };
    }
    if (!monthKey(result.month)) throw Error("请填写有效月份，例如 2026-12");
    if (result.salary == null || result.salary < 0) throw Error("请填写有效的工资金额");
    if (conflict.kind === "unconfirmed-month" && (result.confirmed !== "已确认" || result.actual == null)) {
      throw Error("请核对实际储蓄并将月份设为已确认，或丢弃此项");
    }
    return { ...result, confirmed: result.confirmed === "已确认" };
  }

  function resolve(saved, conflict, value, discard, restore = false) {
    const receipt = structuredClone(saved.receipt);
    if ((receipt.restoreEpoch || 0) !== (saved.restoreEpoch || 0)) {
      throw Object.assign(Error("本机资料已整体变更，请重新选择原备份"), { code: "STALE_IMPORT" });
    }
    const pending = receipt.conflicts.find(row => row.id === conflict.id && row.status === "pending");
    if (!pending) throw Error("这条冲突已处理，请查看最新结果");
    const snapshot = structuredClone(saved.snapshot);
    const entry = restorationConflict(pending, snapshot, localDeletedKeys(saved.operationLogs));
    if (!discard && entry.kind === "deleted-record" && !restore) throw Error("本机已删除这条记录，请确认是否从备份恢复");
    const oldBalance = D.currencyCents(snapshot.savings.currentBalance);
    const now = new Date().toISOString();
    const recorded = !discard;
    const deletion = entry.kind === "backup-deletion" ? entry.deletion : null;
    const originalFlowKeys = conflictFlowKeys(entry);
    const importedEvents = [], importedAssets = [];
    let imageChange = null, previousImages;
    let archivedInstead = false;
    if (deletion) {
      if (recorded) {
        const field = entry.section === "collection" ? "records" : "lifeRecords";
        const before = snapshot[field].find(item => idOf(item) === entry.key);
        if (field === "records" && before && MiniCollectionLedger.shouldArchive(before)) {
          archivedInstead = true;
          if (!before.archived) {
            const updatedAt = new Date(Math.max(Date.parse(now), (Date.parse(before.updatedAt) || 0) + 1)).toISOString();
            const archived = D.trackCollectionEdit({ ...before, archived: true, updatedAt }, before);
            snapshot.records = snapshot.records.map(item => item === before ? archived : item);
          }
          receipt.rows.collection.push({ name: entry.name, status: before.archived ? "retained" : "updated", detail: "已归档藏品，保留关联账单" });
        } else if (before) {
          snapshot[field] = snapshot[field].filter(item => idOf(item) !== entry.key);
          receipt.rows[entry.section].push({ name: entry.name, status: "deleted", detail: "已确认按备份删除本机记录" });
        } else {
          receipt.rows[entry.section].push({ name: entry.name, status: "retained", detail: "本机记录已删除" });
        }
      }
    } else if (recorded) {
      if (entry.kind === "unknown-flow") throw Error("请先更正原备份里的流水类型");
      if (entry.kind === "flow-identity") throw Error("请先核对原备份里的流水类型、月份或修正关系");
      if (isMergedSavingsConflict(entry)) throw Error("请重新选择原备份，将不同来源流水分开核对");
      if (entry.section === "savings" && originalFlowKeys.length) {
        const alternativeMonths = new Set((entry.flowVariants || []).filter(monthlyFlow).map(flow => flow.month));
        const resolvedAlternative = receipt.conflicts.find(item => item.section === "savings" && item.status === "resolved"
          && (conflictFlowKeys(item).some(key => originalFlowKeys.includes(key))
            || !item.sourceFlowKeys && item.reason === entry.reason && alternativeMonths.has(item.key)
              && hasActual(snapshot.savings.months[item.key])));
        if (resolvedAlternative) throw Error("同一笔来源流水的另一版本已处理，请保留已入账版本");
      }
      let row;
      if (entry.section === "collection" || entry.section === "life") {
        const field = entry.section === "collection" ? "records" : "lifeRecords";
        const before = snapshot[field].find(item => idOf(item) === entry.key);
        if (entry.kind === "deleted-record" && before) throw Error("本机已有同编号的记录，请重新选择备份核对");
        let record = { ...value, updatedAt: now };
        if (field === "records") {
          const oldCategories = snapshot.collectionCategories;
          snapshot.collectionCategories = D.ensureCategoryConfig(oldCategories, record.category).categories;
          [record] = D.canonicalizeRecordCategories([record], snapshot.collectionCategories);
          record = D.trackCollectionEdit(record, before);
          const migrated = MiniCollectionLedger.migrateRecord(record);
          if (migrated !== record) {
            receipt.legacyReceipts = mergeLegacyReceipts(receipt.legacyReceipts, addedLegacyReceipts(record, migrated));
            record = migrated;
          }
          if (before?.category !== record.category || value.category !== record.category) {
            categoryDetails(receipt.rows.categories, oldCategories, snapshot.collectionCategories, [record.category, value.category]);
          }
        } else record = D.trackLifeEdit(record, before);
        if (entry.fields?.length) {
          record.fieldUpdatedAt = { ...record.fieldUpdatedAt, ...Object.fromEntries(entry.fields.map(field => [field, now])) };
          if (entry.fields.includes("imageUrl") && field === "records") record.fieldUpdatedAt.catalogCoverImage = now;
        }
        if (cover(record) && cover(record) !== cover(before)) {
          previousImages = savedImages(snapshot, saved.operationAssets);
          imageChange = { section: entry.section, before, after: record };
        }
        snapshot[field] = before ? snapshot[field].map(item => idOf(item) === entry.key ? record : item) : [record, ...snapshot[field]];
        row = describe(entry.section, value, before, record);
      } else if (entry.kind === "flow-correction") {
        const savings = snapshot.savings;
        const root = savings.transactions.find(flow => idOf(flow) === entry.localFlowId);
        if (!root || root.correctionFor || value.type !== root.type || (postsMonthly(root) && value.month !== root.month)) {
          throw Error("本机来源流水已变化，请重新核对");
        }
        const issue = savingsFlowProblem(value);
        if (issue) throw Error(issue);
        const before = correctedFlowAmount(root, savingsCorrections(savings.transactions));
        const delta = D.savingsActualDelta(before, value.amount);
        const sourceKeys = entry.sourceFlowKeys ? originalFlowKeys : [];
        if (delta !== 0) {
          savings.currentBalance = D.validateSavingsChange(savings.currentBalance, delta);
          const monthly = postsMonthly(root);
          const currentMonth = monthly && savings.months[root.month];
          if (currentMonth?.confirmed) {
            const posted = D.savingsMonthPostedAmount(savings, root.month);
            currentMonth.actual = D.validateSavingsChange(posted ?? 0, delta);
            currentMonth.confirmedAt = now;
          }
          const id = `savings-correction:${crypto.randomUUID()}`;
          savings.transactions.push({
            id, operationId: id, correctionFor: idOf(root), amount: delta,
            type: monthly ? "monthly_adjustment" : delta > 0 ? "manual_increase" : "manual_decrease",
            month: monthly ? root.month : "", title: `修正${root.title || "储蓄流水"}`,
            note: value.note || `金额由 ${money(before)} 修正为 ${money(value.amount)}`, createdAt: now,
            ...(sourceKeys.length ? { importSourceKeys: sourceKeys } : {}),
          });
        } else if (sourceKeys.length) {
          const existing = savings.transactions.findLast(flow => flow.correctionFor === idOf(root));
          if (existing) existing.importSourceKeys = [...new Set([...(existing.importSourceKeys || []), ...sourceKeys])];
        }
        row = { name: value.title || entry.name, status: delta ? "updated" : "duplicate",
          detail: `${money(before)} → ${money(value.amount)} · 差额 ${money(delta)}` };
      } else if (flowConflict(entry)) {
        if (hasUnknownFlowType(value)) throw Error("请先更正原备份里的流水类型");
        const issue = savingsFlowProblem(value);
        if (issue) throw Error(issue);
        const id = value.id || `import-savings:${receipt.fingerprint || receipt.id}:${entry.key}`;
        const source = { ...value, id, operationId: value.operationId || id };
        const keys = [...new Set([...originalFlowKeys, ...storedFlowKeys(source)])];
        const existing = snapshot.savings.transactions.find(item => matchesFlow(item, keys));
        const monthly = postsMonthly(value);
        if (existing && (Number(existing.amount) !== value.amount || monthly && existing.month !== value.month)) {
          throw Error("本机已有同编号的储蓄流水，请核对后保留原记录");
        }
        if (!existing) {
          if (source.correctionFor) {
            const parent = snapshot.savings.transactions.find(item => idOf(item) === source.correctionFor);
            if (!matchesCorrectionParent(source, parent)) {
              throw Error("这笔差额修正还缺少对应的原流水，请先合并原流水并核对月份");
            }
            const posted = savingsCorrections(snapshot.savings.transactions).get(source.correctionFor) || 0;
            if (posted !== (entry.postedCorrectionCents || 0)) {
              throw Error("原流水已有新的修正，请从资料保险箱重新选择备份核对最终金额");
            }
          }
          snapshot.savings.currentBalance = D.validateSavingsChange(snapshot.savings.currentBalance, value.amount);
          if (monthly) {
            const previous = D.savingsMonthPostedAmount(snapshot.savings, value.month);
            const actual = D.validateSavingsChange(previous ?? 0, value.amount);
            if (!D.isCentAmount(value.salary) || value.salary < 0) throw Error("请填写有效的工资金额");
            snapshot.savings.months[value.month] = { salary: value.salary, actual, confirmed: true, confirmedAt: now, note: value.note || "" };
          }
          const { salary, ...transaction } = source;
          snapshot.savings.transactions.push({ ...transaction, createdAt: typeof transaction.createdAt === "string" ? transaction.createdAt : "", importSourceKeys: keys });
        }
        row = { name: value.title || entry.name, status: existing ? "duplicate" : "added",
          detail: monthly ? `${value.month} · ${money(value.amount)}` : money(value.amount) };
      } else {
        const { month, ...rest } = value;
        const before = snapshot.savings.months[month];
        const updated = { ...rest, confirmedAt: value.confirmed ? now : "" };
        const existing = originalFlowKeys.length && snapshot.savings.transactions.find(item => matchesFlow(item, originalFlowKeys));
        const delta = D.savingsMonthDelta(snapshot.savings, month, updated);
        if (existing && (existing.month !== month || delta !== 0)) throw Error("同一笔来源流水已入账，请核对原流水后保留已入账版本");
        const logs = (entry.savingsLogs || []).filter(log => log.month === month && (month === entry.key || entry.linkedMonths?.includes(month)));
        const previousFlowCount = snapshot.savings.transactions.length;
        snapshot.savings = D.mergeSavingsData(snapshot.savings, { months: { [month]: updated }, logs }, now, { force: true }).savings;
        if (originalFlowKeys.length && snapshot.savings.transactions.length > previousFlowCount) {
          snapshot.savings.transactions.at(-1).importSourceKeys = originalFlowKeys;
        }
        row = savingsRow(month, before, updated, updated);
      }
      receipt.rows[entry.section].push(row);
    }
    if (recorded || deletion) {
      const existing = index(saved.operationLogs), savedAssets = index(saved.operationAssets), refs = new Set();
      const events = entry.events || [];
      const resolvingLifecycle = !deletion && entry.section === "collection"
        && (entry.kind === "preorder-lifecycle" || /提前出售有不同的完成记录|商家退款记录与预定取消状态冲突/.test(entry.reason));
      const approvedSales = resolvingLifecycle ? selectedSaleHistory(value, events) : [];
      const refundHistory = !deletion && entry.section === "collection" ? selectedRefundHistory(value, events) : null;
      for (const event of events) {
        if (archivedInstead && event.id === deletion.id) continue;
        if (existing.has(event.id)) continue;
        if (entry.section === "savings" && (!flowConflict(entry) || postsMonthly(value)) && value.month !== String(event.entityId)) continue;
        if (!deletion && entry.section === "collection" && event.id.startsWith(`payment:${entry.key}:`)) {
          const id = event.id.slice(`payment:${entry.key}:`.length);
          const payment = value.payments.find(payment => payment.id === id);
          if (payment?.type === "refund") {
            if (!(event.amountCents > 0) || !matchesRefund(refundHistory.approved, id, event.amountCents / 100, event.businessDate)) continue;
          } else if (!payment || event.amountCents !== -I.cents(payment.amount)
            || event.businessDate && event.businessDate !== payment.date) continue;
        }
        if (refundHistory && refundCorrection(event) && !refundHistory.corrections.has(event.id)) continue;
        if (resolvingLifecycle) {
          const eventSale = event.after?.["提前出售记录"]?.at?.(-1);
          if (event.type === "sale" && eventSale && !approvedSales.some(sale => eventSale.status === "pending"
            ? J.equal(saleIntent(sale), saleIntent(eventSale)) : sameSaleResult(sale, eventSale))) continue;
          const cancellation = event.after?.["商家取消预定"];
          if ((cancellation && event.changes.some(change => change.field === "商家取消预定")
            && cancellation.date !== value.preorderCancellation?.date)
            || (event.type === "arrival" && !value.arrivalCompletedDate)) continue;
        }
        importedEvents.push(event);
        receipt.rows.logs.push({ name: event.title || "历史日志", status: "added", detail: event.businessDate || "" });
        for (const id of assetIds(event)) refs.add(id);
      }
      for (const asset of receipt.pendingAssets) {
        if (refs.has(asset.id) && !savedAssets.has(asset.id)) {
          importedAssets.push(asset);
          receipt.rows.images.push({ name: entry.name, status: "added", detail: "历史图片" });
        }
      }
      if (imageChange) recordImageDetails(receipt.rows.images, [imageChange], previousImages, new Set(importedAssets.map(asset => asset.src)));
    }
    receipt.conflicts = receipt.conflicts.map(item => {
      const alternative = item !== pending && recorded && item.section === "savings" && item.status === "pending"
        && conflictFlowKeys(item).some(key => originalFlowKeys.includes(key));
      if (item !== pending && !alternative) return item;
      return {
        id: item.id, section: item.section, key: item.key, name: item.name, linkedMonths: item.linkedMonths,
        ...(recorded && item === pending && originalFlowKeys.length ? { sourceFlowKeys: originalFlowKeys } : {}),
        reason: alternative ? "同一笔流水已采用另一版本" : archivedInstead ? "已归档藏品，保留关联账单" : deletion && discard ? "已确认保留本机记录" : item.reason,
        status: discard || alternative ? "discarded" : "resolved",
      };
    });
    const stillNeeded = new Set(receipt.conflicts.flatMap(item => (item.events || []).flatMap(event => [...assetIds(event)])));
    receipt.pendingAssets = receipt.pendingAssets.filter(asset => stillNeeded.has(asset.id));
    if (recorded && entry.section === "collection") {
      receipt.linkedVoucherIds = [...new Set([...(receipt.linkedVoucherIds || []), ...affectedVoucherIds(saved.snapshot, snapshot)])];
    }
    if (receipt.savingsImpact && entry.section === "savings" && recorded) {
      receipt.savingsImpact = savingsImpact(saved.snapshot.savings, snapshot.savings, receipt.savingsImpact);
    }
    receipt.savingsDelta += D.currencyCents(snapshot.savings.currentBalance) - oldBalance;
    receipt.version++;
    return { receipt, snapshot, importedEvents, importedAssets,
      importDeletionDecision: deletion && { eventId: deletion.id, choice: archivedInstead ? "archive" : recorded ? "delete" : "keep" } };
  }

  scope.MiniImportData = { sections, editable, display, money, plan, conflictView, candidate, resolve, buyerRefundReviews, flowConflict, postsMonthly, isMergedSavingsConflict,
    isStaleLinkedCorrection, localDeletedKeys, restorationConflict, voucherPaymentReview };
})(window);
