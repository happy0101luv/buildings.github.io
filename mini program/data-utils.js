(function exposeMiniProgramData(globalScope) {
  "use strict";

  function normalizedText(value) {
    return String(value ?? "").trim().replace(/\s+/g, " ").toLocaleLowerCase("zh-CN");
  }

  function categoryKey(value) {
    return normalizedText(String(value ?? "").normalize("NFKC"));
  }

  const collectionFieldGroups = {
    name: ["name"], series: ["series"], category: ["category"], quantity: ["quantity"], note: ["note"],
    imageUrl: ["imageUrl", "coverRemoved"], catalogCoverImage: ["catalogCoverImage"],
    purchaseDate: ["date", "purchaseDate", "purchaseDateUnknown"],
    status: ["status", "sale", "soldPrice", "soldDate", "wasPreorder"],
    arrival: ["arrivalCompletedDate", "arrivalCompletedAt"],
  };
  const collectionDetailFields = Object.keys(collectionFieldGroups);
  const collectionLogFields = {
    name: ["名称"], series: ["厂牌与系列"], category: ["分类"], quantity: ["数量"], note: ["备注"],
    imageUrl: ["封面", "已移除封面"], catalogCoverImage: ["封面"], purchaseDate: ["购买日期"], arrival: ["实际到货日期"],
    status: ["状态", "成交价", "售出日期", "待卖状态", "挂价", "计划上架日期", "实际上架日期", "商品链接", "售卖备注"],
  };

  function collectionFieldValue(record, field) {
    return field === "quantity" ? Number(record[field] || 1) : String(record[field] ?? "");
  }

  function collectionFieldChanged(first, second, field) {
    const props = collectionFieldGroups[field];
    if (props.length === 1) return collectionFieldValue(first, field) !== collectionFieldValue(second, field);
    return props.some(prop => {
      if (["purchaseDateUnknown", "wasPreorder", "coverRemoved"].includes(prop)) return Boolean(first[prop]) !== Boolean(second[prop]);
      if (prop === "date" || prop.endsWith("Date") || prop.endsWith("At")) return String(first[prop] || "") !== String(second[prop] || "");
      return JSON.stringify(first[prop] ?? null) !== JSON.stringify(second[prop] ?? null);
    });
  }

  function hasCollectionEditTimes(record) {
    return collectionDetailFields.every(field => Object.hasOwn(record?.fieldUpdatedAt || {}, field));
  }

  function trackCollectionEdit(record, previous) {
    if (!previous) return record;
    const time = record.updatedAt;
    const fields = { ...previous.fieldUpdatedAt };
    for (const field of collectionDetailFields) {
      fields[field] = collectionFieldChanged(record, previous, field)
        ? time
        : fields[field] ?? previous.createdAt ?? previous.updatedAt ?? "";
    }
    if (globalScope.MiniInvestment.canCorrectPurchasePrice(previous)
      && globalScope.MiniInvestment.canCorrectPurchasePrice(record)
      && globalScope.MiniInvestment.totalCents(record) !== globalScope.MiniInvestment.totalCents(previous)) {
      fields.purchasePrice = time;
    }
    return { ...record, fieldUpdatedAt: fields };
  }

  function recoverCollectionEditTimes(records, events, conflictingIds) {
    if (!conflictingIds.size || !events.length) return records;
    const history = new Map();
    for (const event of events) {
      const time = Date.parse(event.occurredAt);
      if (event.module !== "collection" || event.source !== "manual" || !Number.isFinite(time)) continue;
      const key = String(event.entityId);
      if (!conflictingIds.has(key)) continue;
      if (!history.has(key)) history.set(key, []);
      history.get(key).push(event);
    }
    return records.map(record => {
      if (!record || hasCollectionEditTimes(record) || !history.has(String(record.id))) return record;
      const edits = history.get(String(record.id)).sort((a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt) || (b.sequence || 0) - (a.sequence || 0));
      // A restore may put an older record back under newer journal entries.
      const latest = edits[0];
      if (latest.type === "create" || Math.abs(Date.parse(latest.occurredAt) - updatedTime(record)) > 1000) return record;
      const createdAt = record.createdAt || edits.find(event => event.type === "create")?.occurredAt || "";
      const fieldUpdatedAt = { ...record.fieldUpdatedAt };
      for (const field of collectionDetailFields) {
        if (Object.hasOwn(fieldUpdatedAt, field)) continue;
        const entry = edits.find(event => event.changes.some(change => collectionLogFields[field].includes(change.field)));
        const change = entry?.changes.find(change => collectionLogFields[field].includes(change.field));
        if (field === "imageUrl" || field === "catalogCoverImage" || collectionFieldGroups[field].length > 1) {
          fieldUpdatedAt[field] = entry?.occurredAt || createdAt;
        }
        else if (change && String(change.after ?? "") === String(collectionFieldValue(record, field))) fieldUpdatedAt[field] = entry.occurredAt;
        else fieldUpdatedAt[field] = entry ? record.updatedAt : createdAt;
      }
      const purchaseChange = edits.find(event => event.type === "edit" && event.changes.some(change => change.field === "总价")
        && event.changes.some(change => change.field === "实际已付" && Number(change.after) === globalScope.MiniInvestment.paidCents(record) / 100));
      if (!fieldUpdatedAt.purchasePrice && purchaseChange && globalScope.MiniInvestment.canCorrectPurchasePrice(record)) fieldUpdatedAt.purchasePrice = purchaseChange.occurredAt;
      return { ...record, fieldUpdatedAt };
    });
  }

  function recordFingerprint(record, type = "collection") {
    if (type === "life") {
      return ["name", "category", "amount", "date", "note"]
        .map((field) => normalizedText(record?.[field]))
        .join("\u001f");
    }
    return [
      record?.name,
      record?.category,
      record?.series,
      record?.status,
      record?.quantity || 1,
      record?.pricePending ? "price-pending" : "price-known",
      record?.price ?? record?.totalPrice ?? 0,
      record?.paid ?? 0,
      record?.soldPrice ?? "",
      record?.date,
      record?.expectedMode,
      record?.expectedDate,
      record?.expectedQuarter,
      record?.purchaseDate,
      record?.payments ? JSON.stringify(record.payments) : "",
      record?.sale ? JSON.stringify(record.sale) : "",
    ].map(normalizedText).join("\u001f");
  }

  function updatedTime(record) {
    const value = Date.parse(record?.updatedAt || record?.createdAt || "");
    return Number.isFinite(value) ? value : 0;
  }

  function fillMissingFields(primary, secondary, sameCollection) {
    const merged = { ...secondary, ...primary };
    if (!sameCollection || !globalScope.MiniInvestment) return merged;
    if (primary.fieldUpdatedAt || secondary.fieldUpdatedAt) {
      const times = { ...primary.fieldUpdatedAt };
      for (const field of collectionDetailFields) {
        const primaryTime = primary.fieldUpdatedAt?.[field] ?? primary.updatedAt ?? primary.createdAt ?? "";
        const secondaryTime = secondary.fieldUpdatedAt?.[field] ?? secondary.updatedAt ?? secondary.createdAt ?? "";
        const fromSecondary = (Date.parse(secondaryTime) || 0) > (Date.parse(primaryTime) || 0);
        const source = fromSecondary ? secondary : primary;
        for (const prop of collectionFieldGroups[field]) {
          if (Object.hasOwn(source, prop)) merged[prop] = source[prop];
          else if (source.fieldUpdatedAt && Object.hasOwn(source.fieldUpdatedAt, field)) delete merged[prop];
        }
        times[field] = fromSecondary ? secondaryTime : primaryTime;
      }
      merged.fieldUpdatedAt = times;
    }
    return globalScope.MiniInvestment.mergeRecordDetails(merged, secondary, primary);
  }

  function mergeRecords(existingRecords, incomingRecords, type = "collection", allowLegacyDedup = true, { onRecord, onConflict } = {}) {
    const merged = (existingRecords || []).map((record) => ({ ...record }));
    const idIndex = new Map(merged.map((record, index) => [String(record.id), index]));
    const legacyRecord = (record) => allowLegacyDedup && type === "collection" && record.paymentLedgerVersion !== 1 && !Array.isArray(record.payments);
    const fingerprintIndex = new Map();
    merged.forEach((record, index) => {
      if (legacyRecord(record)) fingerprintIndex.set(recordFingerprint(record), index);
    });
    const summary = { added: 0, updated: 0, duplicates: 0 };

    for (const incoming of incomingRecords || []) {
      const next = { ...incoming };
      const idKey = String(next.id);
      const fingerprint = legacyRecord(next) ? recordFingerprint(next) : null;
      const existingIndex = idIndex.get(idKey);
      const semanticIndex = fingerprintIndex.get(fingerprint);

      if (existingIndex == null && semanticIndex == null) {
        const index = merged.push(next) - 1;
        idIndex.set(idKey, index);
        if (fingerprint !== null) fingerprintIndex.set(fingerprint, index);
        summary.added += 1;
        onRecord?.(next, null, next);
        continue;
      }

      const index = existingIndex ?? semanticIndex;
      const current = merged[index];
      const sameCollection = type === "collection";
      try {
        if (existingIndex != null && updatedTime(next) > updatedTime(current)) {
          merged[index] = fillMissingFields(next, current, sameCollection);
          summary.updated += 1;
        } else {
          merged[index] = fillMissingFields(current, next, sameCollection);
          if (sameCollection && merged[index].fieldUpdatedAt
            && (collectionDetailFields.some(field => collectionFieldChanged(merged[index], current, field))
              || globalScope.MiniInvestment?.totalCents(merged[index]) !== globalScope.MiniInvestment?.totalCents(current))) summary.updated += 1;
          else summary.duplicates += 1;
        }
      } catch (error) {
        if (!onConflict || error.code !== "MERGE_PAYMENT_CONFLICT") throw error;
        onConflict(next, current, error.message);
        continue;
      }
      onRecord?.(next, current, merged[index]);
      if (legacyRecord(current)) {
        const previousFingerprint = recordFingerprint(current);
        if (fingerprintIndex.get(previousFingerprint) === index) fingerprintIndex.delete(previousFingerprint);
      }
      if (legacyRecord(merged[index])) fingerprintIndex.set(recordFingerprint(merged[index]), index);
      idIndex.set(idKey, index);
    }

    return { records: merged, ...summary };
  }

  function normalizeCategoryConfig(source, records, defaults) {
    const result = [];
    const indexByName = new Map();
    const add = (entry, fallbackHidden = false) => {
      const name = String(typeof entry === "string" ? entry : entry?.name || "").trim().replace(/\s+/g, " ");
      const key = categoryKey(name);
      if (!name || key === categoryKey("全部分类")) return;
      const hidden = typeof entry === "object" && entry !== null ? Boolean(entry.hidden) : fallbackHidden;
      if (indexByName.has(key)) return;
      indexByName.set(key, result.length);
      result.push({ name, hidden });
    };

    (Array.isArray(source) ? source : []).forEach((entry) => add(entry));
    (Array.isArray(defaults) ? defaults : []).forEach((entry) => add(entry));
    (Array.isArray(records) ? records : []).forEach((record) => add(record?.category));
    return result;
  }

  function ensureCategoryConfig(source, requestedName) {
    const categories = normalizeCategoryConfig(source, [], []);
    const name = String(requestedName || "").trim().replace(/\s+/g, " ");
    const key = categoryKey(name);
    if (!name || key === categoryKey("全部分类")) {
      return { categories, added: false, name: "" };
    }

    const existing = categories.find((category) => categoryKey(category.name) === key);
    if (existing) return { categories, added: false, name: existing.name };

    categories.push({ name, hidden: false });
    return { categories, added: true, name };
  }

  function moveCategoryConfig(source, requestedIndex, requestedOffset) {
    const categories = normalizeCategoryConfig(source, [], []);
    const from = Number(requestedIndex);
    const offset = Number(requestedOffset);
    const to = from + offset;
    if (!Number.isInteger(from) || !Number.isInteger(offset) || Math.abs(offset) !== 1 || to < 0 || to >= categories.length) {
      return categories;
    }
    [categories[from], categories[to]] = [categories[to], categories[from]];
    return categories;
  }

  function toggleCategoryVisibility(source, requestedIndex) {
    const categories = normalizeCategoryConfig(source, [], []);
    const index = Number(requestedIndex);
    if (!Number.isInteger(index) || index < 0 || index >= categories.length) {
      return { categories, category: null, hidden: false };
    }
    categories[index] = { ...categories[index], hidden: !categories[index].hidden };
    return { categories, category: categories[index], hidden: categories[index].hidden };
  }

  function mergeCategoryConfigs(currentConfig, importedConfig, records, defaults) {
    return normalizeCategoryConfig([
      ...normalizeCategoryConfig(currentConfig, [], defaults),
      ...normalizeCategoryConfig(importedConfig, [], []),
    ], records, []);
  }

  function canonicalizeRecordCategories(records, config) {
    const names = new Map(config.map(category => [categoryKey(category.name), category.name]));
    return records.map(record => {
      const name = names.get(categoryKey(record.category));
      return name && name !== record.category ? { ...record, category: name } : record;
    });
  }

  function collectionPaidAmount(record) {
    if (globalScope.MiniInvestment) return globalScope.MiniInvestment.paidCents(record) / 100;
    const paid = Number(record?.paid);
    if (Number.isFinite(paid)) return paid;
    const price = Number(record?.price ?? record?.totalPrice ?? 0);
    return ["已入库", "已卖出"].includes(record?.status) && Number.isFinite(price) ? price : 0;
  }

  function collectionDueAmount(record) {
    if (record?.status !== "预定中" || record?.pricePending) return 0;
    const price = Number(record?.price ?? record?.totalPrice ?? 0);
    return Math.max(0, (Number.isFinite(price) ? price : 0) - collectionPaidAmount(record));
  }

  function collectionPreorderStage(record) {
    if (globalScope.MiniInvestment) return globalScope.MiniInvestment.stage(record);
    if (record?.status !== "预定中") return "";
    const explicit = String(record?.preorderStage || "").trim();
    if (["payment", "payment_pending"].includes(explicit)) return "payment";
    if (["arrival", "arrival_pending"].includes(explicit)) return "arrival";
    if (record?.pricePending) return "payment";
    return collectionDueAmount(record) > 0 ? "payment" : "arrival";
  }

  function matchesCollectionStatus(record, statuses) {
    if (!Array.isArray(statuses) || statuses.length === 0) return true;
    return statuses.some((status) => {
      if (status === "已入库") return record?.status === "已入库";
      if (status === "已卖出") return record?.status === "已卖出";
      if (status === "待补款") return collectionPreorderStage(record) === "payment";
      if (status === "待到货") return collectionPreorderStage(record) === "arrival";
      return false;
    });
  }

  function filterCollectionRecords(records, options = {}) {
    const statuses = Array.isArray(options.statuses) ? options.statuses : [];
    const categories = Array.isArray(options.categories) ? options.categories.map(categoryKey) : [];
    const search = normalizedText(options.search);
    return (Array.isArray(records) ? records : []).filter((record) => {
      const matchesStatus = matchesCollectionStatus(record, statuses);
      const matchesCategory = categories.length === 0 || categories.includes(categoryKey(record?.category));
      const haystack = normalizedText(`${record?.name || ""} ${record?.series || ""} ${record?.category || ""} ${record?.note || ""}`);
      return matchesStatus && matchesCategory && (!search || haystack.includes(search));
    });
  }

  function summarizeCollectionRecords(records) {
    const summary = (Array.isArray(records) ? records : []).reduce((result, record) => {
      const parsedQuantity = Math.floor(Number(record?.quantity || 1));
      const itemQuantity = Number.isFinite(parsedQuantity) && parsedQuantity > 0 ? parsedQuantity : 1;
      const paid = collectionPaidAmount(record);
      const due = collectionDueAmount(record);
      result.totalCount += itemQuantity;
      result.totalPaid += paid;
      result.totalDue += due;
      if (record?.status === "已卖出") {
        const cost = globalScope.MiniInvestment ? globalScope.MiniInvestment.costCents(record) / 100 : Number(record?.price ?? record?.totalPrice ?? paid);
        const revenue = Number(record?.soldPrice ?? 0);
        const safeCost = Number.isFinite(cost) ? cost : paid;
        const safeRevenue = Number.isFinite(revenue) ? revenue : 0;
        result.soldCount += itemQuantity;
        result.soldCost += safeCost;
        result.soldRevenue += safeRevenue;
        result.realizedProfit += safeRevenue - safeCost;
      } else {
        result.currentInvestment += paid;
      }
      if (collectionPreorderStage(record) === "payment") result.paymentPendingCount += 1;
      if (collectionPreorderStage(record) === "arrival") result.arrivalPendingCount += 1;
      return result;
    }, {
      totalCount: 0,
      totalPaid: 0,
      totalDue: 0,
      currentInvestment: 0,
      soldCount: 0,
      soldCost: 0,
      soldRevenue: 0,
      realizedProfit: 0,
      paymentPendingCount: 0,
      arrivalPendingCount: 0,
    });
    summary.netInvestment = summary.currentInvestment - summary.realizedProfit;
    return summary;
  }

  function collectionScopeLabel(status, category) {
    const statusLabel = status === "全部" ? "" : String(status || "").trim();
    const categoryLabel = category === "全部分类" ? "" : String(category || "").trim();
    const scope = [statusLabel, categoryLabel].filter(Boolean).join(" · ") || "全部";
    return `${scope}收藏${status === "已卖出" ? "盈亏" : "净投入"}`;
  }

  function currentMonthKey(date = new Date()) {
    const value = date instanceof Date ? date : new Date(date);
    return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}`;
  }

  function currencyCents(amount) {
    const value = Number(amount);
    return Number.isFinite(value) ? Math.sign(value) * Math.round((Math.abs(value) + Number.EPSILON) * 100) : 0;
  }

  function isCentAmount(value) {
    if (typeof value !== "number" && (typeof value !== "string" || !value.trim())) return false;
    const numeric = Number(value);
    const decimal = /^([+-]?)(\d+)(?:\.(\d*))?$/.exec(String(value).trim()) || /^([+-]?)(\d+)(?:\.(\d*))?$/.exec(String(numeric));
    if (!decimal) return false;
    const fraction = (decimal[3] || "").replace(/0+$/, "");
    if (fraction.length > 2) return false;
    const cents = Number(`${decimal[1]}${decimal[2]}${fraction.padEnd(2, "0")}`);
    return Number.isSafeInteger(cents) && cents === currencyCents(numeric) && (typeof value === "number" || isCentAmount(numeric));
  }

  function savingsRangeError() {
    const error = new Error("储蓄金额或累计余额超出可精确记录的范围，请核对金额");
    error.code = "INVALID_SAVINGS_AMOUNT";
    return error;
  }

  function validateSavingsChange(balance, change) {
    if (!isCentAmount(balance) || !isCentAmount(change)) throw savingsRangeError();
    const cents = currencyCents(balance) + currencyCents(change);
    if (!Number.isSafeInteger(cents) || !isCentAmount(cents / 100) || currencyCents(cents / 100) !== cents) throw savingsRangeError();
    return cents / 100;
  }

  function validateSavingsAmounts(source) {
    if (!source || typeof source !== "object") return;
    const verify = values => {
      if (values.some(value => value != null && value !== "" && !isCentAmount(value))) throw savingsRangeError();
    };
    for (const month of Object.values(source.months || {})) verify([month?.salary, month?.actual]);
    for (const log of Array.isArray(source.logs) ? source.logs : []) {
      verify([log?.balance, log?.balanceBefore, log?.balanceAfter, log?.actual]);
    }
    if (!Array.isArray(source.transactions)) return verify([source.currentBalance]);
    const normalized = normalizeSavingsData(source);
    let balance = 0;
    for (const transaction of normalized.transactions) balance = validateSavingsChange(balance, transaction.amount);
    // Check raw values as well, including inputs the legacy normalizer skips.
    for (const transaction of source.transactions) verify([transaction?.amount]);
  }

  function savingsLedgerBalance(transactions) {
    return (Array.isArray(transactions) ? transactions : []).reduce((sum, transaction) => {
      return sum + currencyCents(transaction?.amount);
    }, 0) / 100;
  }

  function normalizeSavingsData(source) {
    const raw = source && typeof source === "object" ? source : {};
    const legacyCurrentBalance = Number(raw.currentBalance);
    const months = {};
    for (const [month, entry] of Object.entries(raw.months || {})) {
      if (!/^\d{4}-\d{2}$/.test(month) || !entry || typeof entry !== "object") continue;
      const salary = entry.salary === "" || entry.salary == null ? null : Number(entry.salary);
      const actual = entry.actual === "" || entry.actual == null ? null : Number(entry.actual);
      months[month] = {
        salary: Number.isFinite(salary) ? salary : null,
        actual: Number.isFinite(actual) ? actual : null,
        note: String(entry.note || "").trim().slice(0, 60),
        confirmed: typeof entry.confirmed === "boolean" ? entry.confirmed : Number.isFinite(actual),
        confirmedAt: entry.confirmedAt || "",
      };
    }
    const logs = (Array.isArray(raw.logs) ? raw.logs : []).filter((log) => log && typeof log === "object").map((log) => {
      const balanceAfter = Number(log.balanceAfter ?? log.balance);
      const balanceBefore = log.balanceBefore == null ? null : Number(log.balanceBefore);
      return {
        id: String(log.id || `savings-${Date.now()}-${Math.random().toString(16).slice(2)}`),
        type: ["month", "edit", "manual"].includes(log.type) ? log.type : "month",
        month: /^\d{4}-\d{2}$/.test(String(log.month || "")) ? String(log.month) : "",
        title: String(log.title || "储蓄记录"),
        estimated: log.estimated == null || !Number.isFinite(Number(log.estimated)) ? null : Number(log.estimated),
        actual: log.actual == null || !Number.isFinite(Number(log.actual)) ? null : Number(log.actual),
        balance: Number.isFinite(balanceAfter) ? balanceAfter : 0,
        balanceBefore: Number.isFinite(balanceBefore) ? balanceBefore : null,
        balanceAfter: Number.isFinite(balanceAfter) ? balanceAfter : 0,
        note: String(log.note || "").trim().slice(0, 60),
        createdAt: log.createdAt || new Date().toISOString(),
        ...(log.balanceSource === "backup" ? { balanceSource: "backup" } : {}),
      };
    });

    const transactions = [];
    const seenIds = new Set();
    const seenOperations = new Set();
    for (const transaction of Array.isArray(raw.transactions) ? raw.transactions : []) {
      if (!transaction || typeof transaction !== "object") continue;
      const amount = Number(transaction.amount);
      if (!Number.isFinite(amount) || amount === 0) continue;
      const id = String(transaction.id || `transaction-${Date.now()}-${transactions.length}`);
      const operationId = String(transaction.operationId || id);
      if (seenIds.has(id) || seenOperations.has(operationId)) continue;
      seenIds.add(id);
      seenOperations.add(operationId);
      transactions.push({
        id,
        operationId,
        type: ["opening_balance", "monthly_saving", "monthly_adjustment", "manual_increase", "manual_decrease", "reversal"].includes(transaction.type) ? transaction.type : "manual_increase",
        month: /^\d{4}-\d{2}$/.test(String(transaction.month || "")) ? String(transaction.month) : "",
        title: String(transaction.title || "储蓄变动"),
        amount,
        note: String(transaction.note || "").trim().slice(0, 60),
        createdAt: transaction.createdAt || new Date().toISOString(),
      });
    }

    if (!Array.isArray(raw.transactions) && Number.isFinite(legacyCurrentBalance) && legacyCurrentBalance !== 0) {
      transactions.push({
        id: "legacy-opening-balance",
        operationId: "legacy-opening-balance",
        type: "opening_balance",
        month: "",
        title: "期初存款",
        amount: legacyCurrentBalance,
        note: "由原有当前存款自动迁移",
        createdAt: logs[logs.length - 1]?.createdAt || new Date().toISOString(),
      });
    }

    const currentBalance = savingsLedgerBalance(transactions);
    return {
      currentBalance,
      months,
      transactions,
      logs,
    };
  }

  function savingsActualDelta(previousActual, nextActual) {
    return (currencyCents(nextActual) - currencyCents(previousActual)) / 100;
  }

  function mergeSavingsData(local, incoming, createdAt = new Date().toISOString(), { force = false, onConflict } = {}) {
    const next = normalizeSavingsData(local);
    const imported = normalizeSavingsData(incoming);
    const localHasSavings = next.transactions.length || next.logs.length || Object.keys(next.months).length;
    if (!localHasSavings && !force) return { savings: imported, changedMonths: Object.keys(imported.months).length, usedBackupLedger: true };

    const changed = new Set();
    for (const [month, entry] of Object.entries(imported.months)) {
      const previous = next.months[month];
      const importedTime = Date.parse(entry.confirmedAt) || 0;
      const localTime = Date.parse(previous?.confirmedAt) || 0;
      if (!force && previous && (previous.confirmed && !entry.confirmed || previous.confirmed === entry.confirmed && importedTime <= localTime)) continue;

      const before = previous?.confirmed ? currencyCents(previous.actual) : 0;
      const after = entry.confirmed ? currencyCents(entry.actual) : 0;
      if (before !== after) {
        try { validateSavingsChange(next.currentBalance, (after - before) / 100); }
        catch (error) {
          if (!onConflict) throw error;
          onConflict(month, entry, error.message);
          continue;
        }
      }
      next.months[month] = entry;
      changed.add(month);
      if (before === after) continue;
      const id = `savings-import:${month}:${crypto.randomUUID()}`;
      next.transactions.push({ id, operationId: id, type: before ? "monthly_adjustment" : "monthly_saving", month, title: `${month} 储蓄合并`, amount: (after - before) / 100, note: "合并备份中的月度储蓄", createdAt });
      next.currentBalance = savingsLedgerBalance(next.transactions);
    }

    const knownLogs = new Set(next.logs.map((entry) => entry.id));
    for (const entry of imported.logs) {
      if (entry.type === "manual" || !changed.has(entry.month) || knownLogs.has(entry.id)) continue;
      knownLogs.add(entry.id);
      next.logs.push({ ...entry, balanceSource: "backup" });
    }
    next.logs.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    next.currentBalance = savingsLedgerBalance(next.transactions);
    return { savings: next, changedMonths: changed.size, usedBackupLedger: false };
  }

  function monthlyExpenseTotal(expenses, month) {
    return (Array.isArray(expenses) ? expenses : []).reduce((sum, expense) => {
      if (String(expense?.date || "").slice(0, 7) !== month) return sum;
      const amount = Number(expense?.amount || 0);
      return sum + (Number.isFinite(amount) ? amount : 0);
    }, 0);
  }

  globalScope.MiniProgramData = {
    canonicalizeRecordCategories,
    categoryKey,
    collectionScopeLabel,
    currentMonthKey,
    currencyCents,
    filterCollectionRecords,
    hasCollectionEditTimes,
    collectionPreorderStage,
    ensureCategoryConfig,
    isCentAmount,
    mergeCategoryConfigs,
    mergeRecords,
    mergeSavingsData,
    monthlyExpenseTotal,
    matchesCollectionStatus,
    moveCategoryConfig,
    normalizeCategoryConfig,
    normalizeSavingsData,
    recoverCollectionEditTimes,
    recordFingerprint,
    summarizeCollectionRecords,
    savingsActualDelta,
    savingsLedgerBalance,
    trackCollectionEdit,
    toggleCategoryVisibility,
    validateSavingsAmounts,
    validateSavingsChange,
  };
})(typeof window === "undefined" ? globalThis : window);
