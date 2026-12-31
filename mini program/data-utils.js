(function exposeMiniProgramData(globalScope) {
  "use strict";

  function normalizedText(value) {
    return String(value ?? "").trim().replace(/\s+/g, " ").toLocaleLowerCase("zh-CN");
  }

  function categoryKey(value) {
    return normalizedText(String(value ?? "").normalize("NFKC"));
  }

  const collectionPlanTypes = { paymentPlan: "payment", arrivalPlan: "arrival" };
  const hasPreorder = record => globalScope.MiniInvestment.isPreorder(record);
  const collectionFieldGroups = {
    name: ["name"], series: ["series"], category: ["category"], quantity: ["quantity"], note: ["note"], archived: ["archived"],
    imageUrl: ["imageUrl", "coverRemoved"], catalogCoverImage: ["catalogCoverImage"],
    purchaseDate: ["date", "purchaseDate", "purchaseDateUnknown"],
    status: ["status", "sale", "soldPrice", "soldDate", "wasPreorder"],
    arrival: ["arrivalCompletedDate", "arrivalCompletedAt"],
    paymentPlan: ["dueDate", "dueQuarter"], arrivalPlan: ["arrivalDate", "arrivalQuarter"],
    preorderPrice: ["price", "totalPrice", "pricePending"],
    preorderChannel: ["preorderChannel"], preorderShop: ["preorderShop"],
    preorderSales: ["preorderSales"], preorderCancellation: ["preorderCancellation"],
  };
  const collectionDetailFields = Object.keys(collectionFieldGroups);
  const collectionLogFields = {
    name: ["名称"], series: ["厂牌与系列"], category: ["分类"], quantity: ["数量"], note: ["备注"], archived: ["已归档"],
    imageUrl: ["封面", "已移除封面"], catalogCoverImage: ["封面"], purchaseDate: ["购买日期"], arrival: ["实际到货日期"],
    paymentPlan: ["预计补款"], arrivalPlan: ["预计到货"], preorderPrice: ["总价", "总价待定"],
    preorderChannel: ["预定渠道"], preorderShop: ["预定店铺"],
    preorderSales: ["提前出售记录"], preorderCancellation: ["商家取消预定"],
    status: ["状态", "成交价", "售出日期", "待卖状态", "挂价", "计划上架日期", "实际上架日期", "商品链接", "售卖备注"],
  };
  const lifeLogFields = {
    name: "名称", category: "分类", amount: "支出金额", date: "支出日期", note: "备注", imageUrl: "图片", collectionPaymentRef: "关联收藏付款", separatePayments: "已确认独立付款",
  };
  const lifeDetailFields = Object.keys(lifeLogFields);
  const lifeFieldValue = (record, field) => globalScope.MiniOperation.life(record)[lifeLogFields[field]];
  const recordFieldTime = (record, field) => record.fieldUpdatedAt?.[field] ?? (field === "archived" ? "" : record.updatedAt ?? record.createdAt ?? "");
  const editTime = time => Date.parse(time) || 0;

  function collectionFieldValue(record, field) {
    return field === "quantity" ? Number(record[field] || 1) : String(record[field] ?? "");
  }

  function collectionFieldChanged(first, second, field) {
    if (field === "archived") return Boolean(first.archived) !== Boolean(second.archived);
    if (field === "preorderPrice") {
      return (hasPreorder(first) || hasPreorder(second))
        && globalScope.MiniInvestment.totalCents(first) !== globalScope.MiniInvestment.totalCents(second);
    }
    if (Object.hasOwn(collectionPlanTypes, field)) {
      return globalScope.MiniInvestment.schedule(first, collectionPlanTypes[field]).label
        !== globalScope.MiniInvestment.schedule(second, collectionPlanTypes[field]).label;
    }
    const props = collectionFieldGroups[field];
    if (props.length === 1 && !["preorderSales", "preorderCancellation"].includes(field)) return collectionFieldValue(first, field) !== collectionFieldValue(second, field);
    return props.some(prop => {
      if (["purchaseDateUnknown", "wasPreorder", "coverRemoved"].includes(prop)) return Boolean(first[prop]) !== Boolean(second[prop]);
      if (prop === "date" || prop.endsWith("Date") || prop.endsWith("At")) return String(first[prop] || "") !== String(second[prop] || "");
      return JSON.stringify(first[prop] ?? null) !== JSON.stringify(second[prop] ?? null);
    });
  }

  function hasCollectionEditTimes(record) {
    return collectionDetailFields.every(field => Object.hasOwn(record?.fieldUpdatedAt || {}, field)
      || field === "preorderPrice" && record && !hasPreorder(record)
      || ["archived", "preorderChannel", "preorderShop", "preorderSales", "preorderCancellation"].includes(field) && !Object.hasOwn(record || {}, field));
  }

  function trackCollectionEdit(record, previous) {
    if (!previous) return record;
    const time = record.updatedAt;
    const fields = { ...previous.fieldUpdatedAt };
    for (const field of collectionDetailFields) {
      fields[field] = collectionFieldChanged(record, previous, field)
        ? time
        : fields[field] ?? (field === "archived" && Object.hasOwn(previous, "archived") ? previous.updatedAt || previous.createdAt : previous.createdAt || previous.updatedAt) ?? "";
    }
    if (globalScope.MiniInvestment.canCorrectPurchasePrice(previous)
      && globalScope.MiniInvestment.canCorrectPurchasePrice(record)
      && globalScope.MiniInvestment.totalCents(record) !== globalScope.MiniInvestment.totalCents(previous)) {
      fields.purchasePrice = time;
    }
    return { ...record, fieldUpdatedAt: fields };
  }

  function trackLifeEdit(record, previous) {
    const fieldUpdatedAt = { ...previous?.fieldUpdatedAt };
    for (const field of lifeDetailFields) {
      fieldUpdatedAt[field] = !previous || lifeFieldValue(record, field) !== lifeFieldValue(previous, field)
        ? record.updatedAt
        : fieldUpdatedAt[field] ?? previous.createdAt ?? previous.updatedAt ?? "";
    }
    return { ...record, fieldUpdatedAt };
  }

  function lifeEditHistory(records, events, matchingIds) {
    const changes = new Map();
    if (!matchingIds.size) return { records, changes };
    const history = new Map();
    for (const event of events) {
      const id = String(event.entityId);
      if (event.module !== "life" || event.source !== "manual" || !matchingIds.has(id) || !editTime(event.occurredAt)) continue;
      if (!history.has(id)) history.set(id, []);
      history.get(id).push(event);
    }
    const recovered = records.map(record => {
      const id = String(record?.id);
      const edits = history.get(id);
      if (!edits) return record;
      edits.sort((a, b) => editTime(b.occurredAt) - editTime(a.occurredAt) || (b.sequence || 0) - (a.sequence || 0));
      const latest = edits[0];
      const recent = latest.after && Math.abs(editTime(latest.occurredAt) - updatedTime(record)) <= 1000;
      const createdAt = record.createdAt || edits.find(event => event.type === "create")?.occurredAt || "";
      const fieldUpdatedAt = { ...record.fieldUpdatedAt };
      const verified = {};
      for (const field of lifeDetailFields) {
        const entry = edits.find(event => event.changes.some(change => change.field === lifeLogFields[field]));
        const change = entry?.changes.find(item => item.field === lifeLogFields[field]);
        const value = lifeFieldValue(record, field);
        const knownTime = editTime(fieldUpdatedAt[field]);
        const matches = change && change.after === value;
        if (matches && (knownTime ? Math.abs(knownTime - editTime(entry.occurredAt)) <= 1000 : recent) && entry.type === "edit") {
          verified[field] = change;
        }
        if (!Object.hasOwn(fieldUpdatedAt, field) && recent) {
          if (matches) fieldUpdatedAt[field] = entry.occurredAt;
          else if (!entry) fieldUpdatedAt[field] = createdAt;
        }
      }
      changes.set(id, verified);
      return recent ? { ...record, fieldUpdatedAt } : record;
    });
    return { records: recovered, changes };
  }

  function recordEditConflicts(local, incoming, type) {
    const project = type === "life" ? globalScope.MiniOperation.life : globalScope.MiniOperation.collection;
    const first = project(local), second = project(incoming);
    const fields = type === "life" ? lifeLogFields : collectionLogFields;
    return Object.entries(fields).filter(([field, labels]) => {
      if (field === "catalogCoverImage") return false;
      if (field === "preorderPrice" && !hasPreorder(local) && !hasPreorder(incoming)) return false;
      const differs = [labels].flat().some(label => label === "分类" && type === "collection"
        ? categoryKey(first[label]) !== categoryKey(second[label]) : !globalScope.MiniOperation.equal(first[label], second[label]));
      if (!differs) return false;
      const a = editTime(recordFieldTime(local, field)), b = editTime(recordFieldTime(incoming, field));
      if (a === b) return true;
      if (a && b) return false;
      const known = a ? local : incoming;
      const unknown = a ? incoming : local;
      return !editTime(known.fieldUpdatedAt?.[field]) && !Object.hasOwn(unknown.fieldUpdatedAt || {}, field);
    }).map(([field]) => field);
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
        if (field === "preorderPrice") {
          const investment = globalScope.MiniInvestment;
          if (hasPreorder(record) && (!entry || entry.after && investment.totalCents(record) === collectionPriceAt(entry))) {
            fieldUpdatedAt[field] = entry?.occurredAt || createdAt;
          }
        } else if (Object.hasOwn(collectionPlanTypes, field)) {
          const plan = globalScope.MiniInvestment.schedule(record, collectionPlanTypes[field]);
          if (!entry || change.after === plan.label) fieldUpdatedAt[field] = entry?.occurredAt || createdAt;
        } else if (field === "archived") {
          if (entry && Boolean(change.after) === Boolean(record.archived)) fieldUpdatedAt[field] = entry.occurredAt;
        } else if (field === "imageUrl" || field === "catalogCoverImage" || collectionFieldGroups[field].length > 1) {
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

  function collectionPriceAt(event) {
    const price = event.after?.总价;
    return price == null ? null : globalScope.MiniInvestment.cents(price, true);
  }

  function collectionTrackedEdits(records, events, matchingIds) {
    const rows = new Map(records.filter(record => matchingIds.has(String(record?.id))).map(record => [String(record.id), record]));
    const edits = new Map();
    for (const event of events) {
      const key = String(event.entityId), record = rows.get(key);
      if (!record || event.module !== "collection" || event.source !== "manual" || event.type !== "edit" || !editTime(event.occurredAt)) continue;
      for (const field of [...Object.keys(collectionPlanTypes), "preorderPrice"]) {
        const time = editTime(record.fieldUpdatedAt?.[field]);
        if (!time || Math.abs(time - editTime(event.occurredAt)) > 1000) continue;
        const change = event.changes.find(item => item.field === collectionLogFields[field][0]);
        const value = field === "preorderPrice" ? (globalScope.MiniInvestment.totalCents(record) == null ? null : globalScope.MiniInvestment.totalCents(record) / 100)
          : globalScope.MiniInvestment.schedule(record, collectionPlanTypes[field]).label;
        if (!change || change.after !== value) continue;
        if (!edits.has(key)) edits.set(key, {});
        const fields = edits.get(key);
        if (!fields[field] || event.occurredAt > fields[field].occurredAt) fields[field] = { ...change, occurredAt: event.occurredAt };
      }
    }
    return edits;
  }

  function copyCollectionPlan(target, field, source) {
    const [date, quarter] = collectionFieldGroups[field];
    const plan = globalScope.MiniInvestment.schedule(source, collectionPlanTypes[field]);
    target[date] = plan.date;
    target[quarter] = plan.quarter;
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
    return editTime(record?.updatedAt || record?.createdAt || "");
  }

  function mergeRecordFields(primary, secondary, type) {
    const merged = { ...secondary, ...primary };
    if (primary.fieldUpdatedAt || secondary.fieldUpdatedAt) {
      const groups = type === "life" ? Object.fromEntries(lifeDetailFields.map(field => [field, [field]])) : collectionFieldGroups;
      const times = { ...primary.fieldUpdatedAt };
      for (const [field, props] of Object.entries(groups)) {
        if (field === "preorderPrice" && !hasPreorder(primary) && !hasPreorder(secondary)) continue;
        const primaryTime = recordFieldTime(primary, field);
        const secondaryTime = recordFieldTime(secondary, field);
        const fromSecondary = editTime(secondaryTime) > editTime(primaryTime);
        const source = fromSecondary ? secondary : primary;
        if ((field === "collectionPaymentRef" || field === "separatePayments") && !Object.hasOwn(source, field)) continue;
        if (type === "collection" && Object.hasOwn(collectionPlanTypes, field)) {
          copyCollectionPlan(merged, field, source);
        } else {
          for (const prop of props) {
            if (Object.hasOwn(source, prop)) merged[prop] = source[prop];
            else if (source.fieldUpdatedAt && Object.hasOwn(source.fieldUpdatedAt, field)) delete merged[prop];
          }
        }
        times[field] = fromSecondary ? secondaryTime : primaryTime;
      }
      merged.fieldUpdatedAt = times;
      if (type === "collection") {
        merged.expectedDate = "";
        merged.expectedQuarter = "";
      }
    }
    return merged;
  }

  function fillMissingFields(primary, secondary, type) {
    const merged = mergeRecordFields(primary, secondary, type);
    if (type !== "collection" || !globalScope.MiniInvestment) return merged;
    const details = globalScope.MiniInvestment.mergeRecordDetails(merged, secondary, primary);
    return globalScope.MiniCollectionLedger ? globalScope.MiniCollectionLedger.mergeSales(details, primary, secondary) : details;
  }

  function mergeRecords(existingRecords, incomingRecords, type = "collection", allowLegacyDedup = true, { onRecord, onConflict, validateMerged } = {}) {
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
        const incomingIsNewer = existingIndex != null && updatedTime(next) > updatedTime(current);
        const result = incomingIsNewer ? fillMissingFields(next, current, type) : fillMissingFields(current, next, type);
        validateMerged?.(result);
        merged[index] = result;
        if (incomingIsNewer) {
          summary.updated += 1;
        } else {
          if (sameCollection && merged[index].fieldUpdatedAt
            && (collectionDetailFields.some(field => collectionFieldChanged(merged[index], current, field))
              || globalScope.MiniInvestment?.totalCents(merged[index]) !== globalScope.MiniInvestment?.totalCents(current))) summary.updated += 1;
          else summary.duplicates += 1;
        }
      } catch (error) {
        if (!onConflict || error.code !== "MERGE_PAYMENT_CONFLICT") throw error;
        onConflict(next, current, error.message, error);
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

  function collectionPaidCents(record) {
    if (globalScope.MiniInvestment) return globalScope.MiniInvestment.paidCents(record);
    const paid = Number(record?.paid);
    if (Number.isFinite(paid)) return currencyCents(paid);
    const price = Number(record?.price ?? record?.totalPrice ?? 0);
    return ["已入库", "已卖出"].includes(record?.status) ? currencyCents(price) : 0;
  }

  function collectionDueCents(record) {
    if (globalScope.MiniInvestment) return globalScope.MiniInvestment.stage(record) === "payment" ? globalScope.MiniInvestment.dueCents(record) ?? 0 : 0;
    if (record?.status !== "预定中" || record?.pricePending) return 0;
    return Math.max(0, currencyCents(record?.price ?? record?.totalPrice) - collectionPaidCents(record));
  }

  function collectionPreorderStage(record) {
    if (globalScope.MiniInvestment) return globalScope.MiniInvestment.stage(record);
    if (record?.status !== "预定中") return "";
    const explicit = String(record?.preorderStage || "").trim();
    if (["payment", "payment_pending"].includes(explicit)) return "payment";
    if (["arrival", "arrival_pending"].includes(explicit)) return "arrival";
    if (record?.pricePending) return "payment";
    return collectionDueCents(record) > 0 ? "payment" : "arrival";
  }

  function matchesCollectionStatus(record, statuses) {
    if (!Array.isArray(statuses) || statuses.length === 0) return true;
    return statuses.some((status) => {
      if (status === "已入库") return record?.status === "已入库";
      if (status === "已卖出") return record?.status === "已卖出" || Boolean(globalScope.MiniInvestment?.pendingPreorderSale(record));
      if (status === "待补款") return collectionPreorderStage(record) === "payment";
      if (status === "待到货") return collectionPreorderStage(record) === "arrival";
      return false;
    });
  }

  function collectionSearchText(record) {
    return categoryKey(`${record?.name || ""} ${record?.series || ""} ${record?.category || ""} ${record?.note || ""}`);
  }

  function joinSearchDates(text) {
    return text
      .replace(/(^|\s)([0-9０-９]{4})\s*[年./／．\-－]\s*([0-9０-９]{1,2})\s*[月./／．\-－]\s*([0-9０-９]{1,2})(?:\s*[日号])?(?=\s|$)/g, "$1$2-$3-$4")
      .replace(/(^|\s)([0-9０-９]{4})\s*([年./／．\-－])\s*([0-9０-９]{1,2})(?:\s*月)?(?=\s|$)/g, "$1$2$3$4");
  }

  function normalizeSearchQuery(search) {
    // Join whole calendar terms only. Keep scales (1 / 64), model numbers
    // and order identifiers available for the normal keyword search.
    const shortDate = /(^| )((?:0?[1-9]|1[0-2]) *(?:[月./-] *(?:0?[1-9]|[12]\d|3[01])(?: *[日号])?|月))(?= |$)/g;
    return joinSearchDates(categoryKey(search))
      .replace(shortDate, (_, space, date) => space + date.replaceAll(" ", ""));
  }

  // Scope is set by the caller. Compare whole components within that scope,
  // so a query for 12/2 never includes the 26th or a month-only entry.
  function matchesSearchDate(word, date, parts) {
    if (!/^(?:\d{4}[-/.年]|\d{1,2}[-/.月]|\d{8}$)/.test(word)) return false;
    // Only expand an eight-digit token for date comparison. The original
    // token is still available for literal, tracking and order matches.
    const token = word.replace(/^(\d{4})(\d{2})(\d{2})$/, "$1-$2-$3");
    const key = receiptDateKey(token, { shortDates: true });
    if (!key) return false;
    const matches = value => {
      if (key.length === 5) return value?.length === 10 && value.slice(5) === key;
      if (key.length === 2) return value?.slice(5, 7) === key;
      return value === key || (key.length === 7 && value?.startsWith(key + "-"));
    };
    return Boolean(matches(date) || parts?.some(part => matches(part.date)));
  }

  function matchesRecordTerms(row, terms, date) {
    const fields = [row.name, row.category, row.note, row.series, row.preorderShop, row.store, row.shop];
    const text = categoryKey(fields.join(" "));
    return terms.every(term => text.includes(term) || matchesSearchDate(term, date));
  }

  function ledgerPartTypes(row) {
    const types = new Set();
    for (const part of row.parts || []) {
      if (part.kind === "确认盈亏") types.add("售出盈亏");
      else if (part.kind) types.add(part.kind);
      if (part.buyerRefund > 0) types.add("售后退款");
      if (part.revenue > 0 && !part.kind) types.add("售后补收");
      if (part.kind === "到账" && row.channel === "wechat") types.add("微信收款");
    }
    return [...types];
  }

  function joinChannelPair(text) {
    return text.replace(/(^|\s)(闲鱼|微信)\s*[+＋]\s*(微信|闲鱼)(?=\s|$)/g,
      (whole, space, left, right) => left === right ? whole : space + left + "+" + right);
  }

  // Keep order IDs and product codes intact. Only a shipment field can
  // match a stripped label or separators that differ from the typed text.
  function trackingKey(value) {
    return categoryKey(value).replace(/^(?:快递单号|物流单号|运单号|快递号|物流号)\s*:?\s*/, "")
      .replace(/[\s‐‑‒–—−-]/g, "");
  }

  // Only a recognized field can consume a trailing separator. A comma in
  // a product name or number (for example "RX,78" or "1,790") stays literal.
  function separateSearchFields(text, sales = false) {
    return text.replace(/([^\s,，、;；]+)[,，、;；]+/g, (whole, field) => {
      const key = categoryKey(field);
      const order = key.startsWith("#") || isOrderId(key);
      const filter = sales && (receiptDateKey(key) !== null || receiptChannel(key) || key === "全部渠道" || key === "全部月份");
      return order || filter ? field + " " : whole;
    });
  }

  function isOrderId(word) {
    return /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(word);
  }

  function orderSearchTerms(query) {
    const words = separateSearchFields(categoryKey(query)).replace(/#\s+/g, "#")
      .replace(/[,、;]+\s*(?=#|订单号|订单编号|[0-9a-f]{8}-[0-9a-f]{4}-)/g, " ")
      .replace(/(^|\s)(?:订单号|订单编号)\s*:\s*#?(?=[a-z0-9-]+)/g, "$1#")
      .replace(/(^|\s)(?:(?:顺丰速运|顺丰快递|中通快递|圆通速递|京东物流|申通快递|韵达快递|极兔速递|邮政快递|ems)\s*)?(?:快递单号|物流单号|运单号|快递号|物流号)\s*:?\s*(?=[a-z0-9])/g, "$1运单号:")
      .replace(/(^|\s)((?:运单号:(?:[a-z]{1,6}[-\s]?)?|[a-z]{1,6}[-\s]?)\d{3,}(?:\s+\d{3,})+)(?=\s|$)/g,
        (_, space, code) => space + code.replace(/\s/g, ""))
      .split(" ").filter(Boolean);
    // Explicit IDs form one group. Match each row once, even if a short
    // suffix and a longer one both identify it. Other terms remain conjunctive.
    const suffixes = new Set();
    const terms = [];
    for (const word of words) {
      if (word.startsWith("#") || isOrderId(word)) {
        suffixes.add(word.replace(/^#/, ""));
        continue;
      }
      const labelled = word.startsWith("运单号:");
      const code = trackingKey(word);
      if (labelled && code) terms.push({ tracking: code });
      else if (/^\d{4}-\d{1,2}(?:-\d{1,2})?$/.test(word)) terms.push(word);
      else if (/^[a-z0-9]+$/.test(code) && /\d{6}/.test(code)) terms.push({ tracking: code, literal: word });
      else terms.push(word);
    }
    if (suffixes.size) terms.unshift({ suffixes: [...suffixes].filter(Boolean) });
    return terms;
  }

  function matchesLedgerRow(row, search, { includePartDates = true, includeProfitDate = false } = {}) {
    const query = normalizeSearchQuery(search);
    if (!query) return true;
    const buyer = row.sourceType === "buyer";
    const id = buyer ? categoryKey(row.sourceId) : "";
    const fields = [row.name, row.series, row.note, row.category, row.label, row.displayCategory];
    if (includeProfitDate && !buyer) fields.push("售出盈亏", row.type === "sale" ? "实际到账" : "");
    if (buyer) {
      fields.push(row.buyer, row.tracking, row.orderStatus, ...ledgerPartTypes(row));
      // Channel labels identify the order. “微信收款” identifies an actual cash entry.
      if (row.channel === "both") fields.push("混合收款 闲鱼+微信 微信+闲鱼");
      else if (row.channel === "wechat") fields.push("仅微信");
      else if (row.channel === "xianyu") fields.push("仅闲鱼");
    }
    const text = categoryKey(fields.join(" "));
    const terms = buyer ? orderSearchTerms(joinChannelPair(query)) : query.split(" ");
    return terms.every(term => {
      if (term.suffixes) return term.suffixes.some(suffix => id.endsWith(suffix));
      if (term.tracking && trackingKey(row.tracking).includes(term.tracking)) return true;
      const word = typeof term === "string" ? term : term.literal;
      if (!word) return false;
      return text.includes(word) || matchesSearchDate(word, row.date, includePartDates ? row.parts : null)
        // A separate profit card can show both the original receipt and the
        // date the cost was settled. Cash entries keep their own posting day.
        || (includeProfitDate && !row.parts && row.profitDate && row.profitDate !== row.date && matchesSearchDate(word, row.profitDate))
        || (buyer && (word === id || (word.length >= 4 && id.endsWith(word))));
    });
  }

  function receiptMonth(line) {
    const date = line.order?.dealDate || line.dealDate || "";
    return /^\d{4}-(0[1-9]|1[0-2])(?:-\d{2})?$/.test(date) ? date.slice(0, 7) : "unknown";
  }

  function validDealDay(key) {
    const date = new Date(key + "T00:00:00Z");
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === key;
  }

  // null is a literal (including product codes). An empty key is a date that
  // cannot exist. A yearless day is validated against a leap year first.
  function receiptDateKey(token, { shortDates = false } = {}) {
    const day = /^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})[日号]?$/.exec(token);
    const short = shortDates ? /^(\d{1,2})[-/.月](\d{1,2})[日号]?$/.exec(token)
      : /^(\d{1,2})月(\d{1,2})[日号]$/.exec(token);
    if (day || short) {
      const [, year, month, date] = day || ["", "2000", short[1], short[2]];
      const key = [year, month.padStart(2, "0"), date.padStart(2, "0")].join("-");
      if (!validDealDay(key)) return "";
      return short ? key.slice(5) : key;
    }
    const period = /^(?:(\d{4})[-/.年](\d{1,2})月?|(\d{1,2})月)$/.exec(token);
    if (!period) return null;
    const month = (period[2] || period[3]).padStart(2, "0");
    if (+month < 1 || +month > 12) return "";
    return period[1] ? period[1] + "-" + month : month;
  }

  function receiptQueryMonth(query) {
    return receiptDateKey(categoryKey(query)) || "";
  }

  function matchesReceiptMonth(line, month) {
    if (!month) return true;
    const date = line.order?.dealDate || line.dealDate || "";
    if (month.length === 10) return date === month;
    if (month.length === 5) return date.length === 10 && date.slice(5) === month;
    const key = receiptMonth(line);
    return month.length === 2 ? key.endsWith("-" + month) : key === month;
  }

  // A month and a day can describe the same sale. Merge only compatible
  // components and let the user choose if either date would be lost.
  function parseReceiptQuery(query) {
    const original = String(query ?? "").trim();
    const terms = joinSearchDates(separateSearchFields(original, true).trim().replace(/([#＃])\s+/g, "$1"))
      .replace(/(^|\s)([0-9０-９]{1,2})\s*月\s*([0-9０-９]{1,2})\s*[日号](?=\s|$)/g, "$1$2月$3日")
      .replace(/(^|\s)([0-9０-９]{1,2})\s+月(?=\s|$)/g, "$1$2月")
      .split(/\s+/);
    const choices = new Set();
    let year = "", month = "", day = "", invalid = "", conflict = false;
    const keywords = [];
    for (const term of terms) {
      const key = receiptDateKey(categoryKey(term));
      if (key === null) { keywords.push(term); continue; }
      if (!key) { invalid ||= term; continue; }
      choices.add(key);
      const parts = key.split("-");
      const y = key.length >= 7 ? parts.shift() : "";
      const [m, d] = parts;
      if ((year && y && year !== y) || (month && month !== m) || (day && d && day !== d)) conflict = true;
      year ||= y;
      month ||= m;
      day ||= d || "";
    }
    const period = [year, month, day].filter(Boolean).join("-");
    if (!conflict && period.length === 10 && !validDealDay(period)) invalid ||= period;
    const search = keywords.join(" ");
    if (invalid || conflict) return { month:"", search, issue:{ invalid, choices:[...choices] } };
    return { month:period, search:period ? search : original };
  }

  function splitReceiptQuery(query) {
    const parsed = parseReceiptQuery(query);
    // Keep the submitted text editable until the invalid dates are resolved.
    return parsed.issue ? { month:"", search:String(query ?? "").trim() } : parsed;
  }

  function receiptChannel(value) {
    const word = categoryKey(value);
    if (word === "微信" || word === "仅微信" || word === "微信收款") return "wechat";
    if (word === "闲鱼" || word === "仅闲鱼") return "xianyu";
    if (word === "其他/未填" || word === "未填渠道") return "other";
    if (["混合", "混合收款", "闲鱼+微信", "微信+闲鱼"].includes(word)) return "both";
    return "";
  }

  function splitSalesQuery(query, pending) {
    const input = separateSearchFields(String(query ?? ""), true).trim();
    const reset = {};
    const parts = input.replace(/([#＃])\s+/g, "$1").split(/\s+/).filter(term => {
      if (term === "全部渠道") reset.clearChannel = true;
      else if (term === "全部月份") reset.clearMonth = true;
      else return true;
      return false;
    });
    const joined = joinChannelPair(reset.clearChannel || reset.clearMonth ? parts.join(" ") : input);
    const { month, search } = pending ? splitReceiptQuery(joined) : { month: "", search: joined };
    const terms = search.replace(/([#＃])\s+/g, "$1").split(/\s+/);
    const channels = new Set(terms.map(receiptChannel).filter(Boolean));
    if (channels.size !== 1) return { month, search, channel: "", ...reset };
    return { month, search: terms.filter(term => !receiptChannel(term)).join(" "), channel: [...channels][0], ...reset };
  }

  function filterReceiptLines(record, lines, query, month = "", channel = "") {
    const needle = categoryKey(query);
    const inScope = line => matchesReceiptMonth(line, month)
      && (!channel || (line.order?.channel || receiptChannel(line.platform) || "other") === channel);
    if (!needle || !lines.length) return month || channel ? lines.filter(inScope) : lines;
    const shared = collectionSearchText(record);
    const candidates = lines.map(line => ({ line, id: categoryKey(line.order?.id),
      buyer: categoryKey(line.order?.buyer), tracking: categoryKey(line.order?.tracking), product: categoryKey(line.order?.name) }));
    // Use the whole batch to identify buyer terms. Changing month must not turn a
    // buyer name into a shared product keyword and bring back a different buyer.
    let hits = candidates.filter(({ line }) => inScope(line));
    for (const term of orderSearchTerms(needle)) {
      const word = typeof term === "string" ? term : term.literal;
      const match = ({ id, buyer, tracking }) => term.suffixes ? term.suffixes.some(suffix => id.endsWith(suffix))
        : (term.tracking && trackingKey(tracking).includes(term.tracking))
          || (word && (buyer.includes(word) || tracking.includes(word) || id === word || (word.length >= 4 && id.endsWith(word))));
      if (!word || candidates.some(match)) hits = hits.filter(match);
      else if (!shared.includes(word)) hits = hits.filter(candidate => candidate.product.includes(word));
      if (!hits.length) break;
    }
    return hits.map(({ line }) => line);
  }

  // A match on the collection itself includes its entire history. An order-specific
  // search must not pull in the other sales, returns or receipts of the same batch.
  function soldOrderMatches(record, orders, query) {
    const batch = {};
    const candidates = orders.filter(order => order.sold).map(order => ({ order }));
    const hits = filterReceiptLines(record, [batch, ...candidates], query);
    return hits.includes(batch) ? null : hits.map(line => line.order);
  }

  // Extend only colliding display numbers. Navigation, search and copying always use the actual ID.
  function orderSuffixes(orders) {
    const groups = new Map();
    const extended = new Map();
    for (const { id } of orders) {
      const key = categoryKey(id.slice(-6));
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(id);
    }
    for (const ids of groups.values()) {
      if (ids.length < 2) continue;
      let width = 8;
      while (ids.some(id => id.length > width) && new Set(ids.map(id => categoryKey(id.slice(-width)))).size < ids.length) width += 2;
      for (const id of ids) extended.set(id, id.slice(-width));
    }
    return extended;
  }

  function resetCollectionFilters(filters) {
    const receipts = filters.collectionStatus === "已卖出" && filters.collectionReceiptOnly;
    const narrowed = Boolean(filters.collectionSearch || filters.collectionChannel || (receipts && filters.collectionReceiptMonth)
      || filters.collectionCategory !== "全部分类");
    return {
      collectionSearch: "", collectionSearchDraft: "", collectionReceiptMonth: "", collectionChannel: "", collectionCategory: "全部分类",
      collectionStatus: receipts || narrowed ? filters.collectionStatus : "全部", collectionReceiptOnly: Boolean(receipts && narrowed),
    };
  }

  function filterCollectionRecords(records, options = {}) {
    const statuses = Array.isArray(options.statuses) ? options.statuses : [];
    const categories = Array.isArray(options.categories) ? options.categories.map(categoryKey) : [];
    const terms = normalizeSearchQuery(options.search).split(" ").filter(Boolean);
    return (Array.isArray(records) ? records : []).filter((record) => {
      const matchesStatus = matchesCollectionStatus(record, statuses);
      const matchesCategory = categories.length === 0 || categories.includes(categoryKey(record?.category));
      if (!matchesStatus || !matchesCategory) return false;
      return !terms.length || matchesRecordTerms(record, terms, globalScope.MiniInvestment?.purchaseDateOf(record) ?? record.purchaseDate);
    });
  }

  function summarizeCollectionRecords(records, { separateReturns = false, directMatches } = {}) {
    const ledger = globalScope.MiniCollectionLedger;
    const investment = globalScope.MiniInvestment;
    const summary = (Array.isArray(records) ? records : []).reduce((result, record) => {
      const parsedQuantity = Math.floor(Number(record?.quantity || 1));
      const itemQuantity = Number.isFinite(parsedQuantity) && parsedQuantity > 0 ? parsedQuantity : 1;
      const paid = collectionPaidCents(record);
      const paidNet = ledger ? ledger.totals(ledger.paymentRows(record)).paidNet : investment?.netPaidCents(record) ?? paid;
      const included = directMatches?.get(record);
      const current = ledger?.salePaymentState(record);
      const payment = !included || included.has(current?.sale?.id) ? current : null;
      let sales = ledger?.saleRows(record) || [];
      if (included) sales = sales.filter(row => included.has(row.saleId));
      if (separateReturns && sales.length && record.saleTransactions?.some(sale => sale.returned)) {
        const groups = new Map(ledger.salesOf(record).filter(sale => sale.returned).map(sale => [sale.id, []]));
        sales = sales.filter(row => {
          const history = groups.get(row.saleId);
          if (!history) return true;
          history.push(row);
          return false;
        });
        for (const rows of groups.values()) {
          const receipt = rows.find(row => row.type === "sale");
          if (!receipt) continue;
          result.returnedSales.push({ record, receipt, profitCents: receipt.costCents == null ? null : ledger.totals(rows).profit });
        }
      }
      const postedSale = sales.find(row => row.type === "sale" && row.saleId === payment?.sale?.id);
      result.totalCount += itemQuantity;
      result.totalPaid += paid;
      result.paidNet += paidNet;
      result.totalDue += collectionDueCents(record);
      result.pendingRevenueCents += payment?.remaining ?? 0;
      const pendingBuyer = payment?.buyer && !payment.buyer.buyerConfirmedDate;
      if (pendingBuyer) result.pendingSaleCount += 1;
      if (payment?.waitingForReceipt) result.pendingReceiptCount += 1;
      if (postedSale && !payment.sale.returned) {
        result.soldCount += itemQuantity;
        result.soldCost += postedSale.costCents ?? 0;
        if (postedSale.costCents == null) result.pendingCostReviewCount += 1;
      }
      if (sales.length) {
        const totals = ledger.totals(sales);
        result.soldRevenue += totals.revenue - totals.buyerRefund;
        result.realizedProfit += totals.profit;
      }
      if (record?.status !== "已卖出" || !postedSale) {
        result.currentInvestment += paidNet;
      }
      if (collectionPreorderStage(record) === "payment") result.paymentPendingCount += 1;
      if (collectionPreorderStage(record) === "arrival") result.arrivalPendingCount += 1;
      return result;
    }, {
      ...(separateReturns ? { returnedSales: [] } : {}),
      totalCount: 0,
      totalPaid: 0,
      paidNet: 0,
      totalDue: 0,
      currentInvestment: 0,
      soldCount: 0,
      soldCost: 0,
      soldRevenue: 0,
      realizedProfit: 0,
      pendingRevenueCents: 0,
      pendingSaleCount: 0,
      pendingReceiptCount: 0,
      pendingCostReviewCount: 0,
      paymentPendingCount: 0,
      arrivalPendingCount: 0,
    });
    summary.netInvestment = summary.paidNet - summary.realizedProfit;
    for (const field of ["totalPaid", "paidNet", "totalDue", "soldCost", "soldRevenue", "realizedProfit", "currentInvestment", "netInvestment"]) summary[field] /= 100;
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

  const monthlySavingsTypes = ["monthly_saving", "monthly_adjustment", "reversal"];
  const savingsFlowTypes = [...monthlySavingsTypes, "opening_balance", "manual_increase", "manual_decrease"];

  const isSavingsFlowType = type => savingsFlowTypes.includes(type);
  const requiresSavingsMonth = type => type === "monthly_saving" || type === "monthly_adjustment";
  const isMonthlySavingsFlow = flow => monthlySavingsTypes.includes(flow?.type) && /^\d{4}-(0[1-9]|1[0-2])$/.test(flow.month || "");

  function savingsMonthPostedAmount(savings, month) {
    const saved = savings.months?.[month];
    if (saved?.confirmed && saved.actual != null) return saved.actual;
    const entries = (savings.transactions || []).filter(flow => flow.month === month && isMonthlySavingsFlow(flow));
    return entries.length ? savingsLedgerBalance(entries) : null;
  }

  function savingsMonthDelta(savings, month, entry) {
    const previous = savings.months?.[month];
    if (!entry.confirmed && (!previous?.confirmed || previous.actual == null)) return 0;
    return savingsActualDelta(savingsMonthPostedAmount(savings, month), entry.confirmed ? entry.actual : null);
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
      const readBalance = value => value == null || String(value).trim() === "" ? null : Number(value);
      const balanceAfter = readBalance(log.balanceAfter ?? log.balance);
      const balanceBefore = readBalance(log.balanceBefore);
      return {
        id: String(log.id || `savings-${Date.now()}-${Math.random().toString(16).slice(2)}`),
        type: ["month", "edit", "manual"].includes(log.type) ? log.type : "month",
        month: /^\d{4}-\d{2}$/.test(String(log.month || "")) ? String(log.month) : "",
        title: String(log.title || "储蓄记录"),
        estimated: log.estimated == null || !Number.isFinite(Number(log.estimated)) ? null : Number(log.estimated),
        actual: log.actual == null || !Number.isFinite(Number(log.actual)) ? null : Number(log.actual),
        balance: Number.isFinite(balanceAfter) ? balanceAfter : null,
        balanceBefore: Number.isFinite(balanceBefore) ? balanceBefore : null,
        balanceAfter: Number.isFinite(balanceAfter) ? balanceAfter : null,
        note: String(log.note || "").trim().slice(0, 60),
        createdAt: typeof log.createdAt === "string" ? log.createdAt : "",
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
        type: isSavingsFlowType(transaction.type) ? transaction.type : "manual_increase",
        month: /^\d{4}-\d{2}$/.test(String(transaction.month || "")) ? String(transaction.month) : "",
        title: String(transaction.title || "储蓄变动"),
        amount,
        note: String(transaction.note || "").trim().slice(0, 60),
        createdAt: typeof transaction.createdAt === "string" ? transaction.createdAt : "",
        ...(typeof transaction.correctionFor === "string" && transaction.correctionFor ? { correctionFor: transaction.correctionFor } : {}),
        ...(Array.isArray(transaction.importSourceKeys)
          ? { importSourceKeys: [...new Set(transaction.importSourceKeys.filter(key => typeof key === "string" && /^(?:id|op):.+/.test(key)))] }
          : {}),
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
        createdAt: "",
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

  function mergeSavingsData(local, incoming, createdAt = new Date().toISOString(), { force = false, adoptLedger = false, onConflict } = {}) {
    const next = normalizeSavingsData(local);
    const imported = normalizeSavingsData(incoming);
    const localHasSavings = next.transactions.length || next.logs.length || Object.keys(next.months).length;
    if (!localHasSavings && !force && !adoptLedger) return { savings: imported, changedMonths: Object.keys(imported.months).length, usedBackupLedger: true };
    if (adoptLedger) {
      next.transactions = imported.transactions;
      next.currentBalance = imported.currentBalance;
    }

    const changed = new Set();
    for (const [month, entry] of Object.entries(imported.months)) {
      const previous = next.months[month];
      const importedTime = Date.parse(entry.confirmedAt) || 0;
      const localTime = Date.parse(previous?.confirmedAt) || 0;
      const previousActual = previous?.confirmed && previous.actual != null;
      const incomingActual = entry.confirmed && entry.actual != null;
      if (!force && previous && (previousActual && !incomingActual || previous.confirmed && !entry.confirmed
        || previousActual === incomingActual && previous.confirmed === entry.confirmed && importedTime <= localTime)) continue;

      const before = adoptLedger ? 0 : savingsMonthPostedAmount(next, month);
      const delta = adoptLedger ? 0 : savingsMonthDelta(next, month, entry);
      if (delta !== 0) {
        try { validateSavingsChange(next.currentBalance, delta); }
        catch (error) {
          if (!onConflict) throw error;
          onConflict(month, entry, error.message);
          continue;
        }
      }
      next.months[month] = entry;
      changed.add(month);
      if (delta === 0) continue;
      const id = `savings-import:${month}:${crypto.randomUUID()}`;
      next.transactions.push({ id, operationId: id, type: before ? "monthly_adjustment" : "monthly_saving", month, title: `${month} 储蓄合并`, amount: delta, note: "合并备份中的月度储蓄", createdAt });
      next.currentBalance = savingsLedgerBalance(next.transactions);
    }

    const knownLogs = new Set(next.logs.map((entry) => entry.id));
    for (const entry of imported.logs) {
      if ((!adoptLedger && (entry.type === "manual" || !changed.has(entry.month))) || knownLogs.has(entry.id)) continue;
      knownLogs.add(entry.id);
      next.logs.push({ ...entry, balanceSource: "backup" });
    }
    next.logs.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    next.currentBalance = savingsLedgerBalance(next.transactions);
    return { savings: next, changedMonths: changed.size, usedBackupLedger: adoptLedger };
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
    orderSuffixes,
    collectionScopeLabel,
    currentMonthKey,
    currencyCents,
    filterCollectionRecords,
    filterReceiptLines,
    orderSearchTerms,
    trackingKey,
    matchesReceiptMonth,
    matchesLedgerRow,
    normalizeSearchQuery,
    matchesRecordTerms,
    ledgerPartTypes,
    receiptMonth,
    parseReceiptQuery,
    receiptQueryMonth,
    splitReceiptQuery,
    receiptChannel,
    splitSalesQuery,
    soldOrderMatches,
    resetCollectionFilters,
    hasCollectionEditTimes,
    collectionPreorderStage,
    collectionTrackedEdits,
    copyCollectionPlan,
    ensureCategoryConfig,
    isCentAmount,
    isMonthlySavingsFlow,
    isSavingsFlowType,
    mergeCategoryConfigs,
    mergeRecordFields,
    mergeRecords,
    mergeSavingsData,
    monthlyExpenseTotal,
    matchesCollectionStatus,
    moveCategoryConfig,
    normalizeCategoryConfig,
    normalizeSavingsData,
    recoverCollectionEditTimes,
    lifeEditHistory,
    recordEditConflicts,
    recordFingerprint,
    requiresSavingsMonth,
    summarizeCollectionRecords,
    savingsActualDelta,
    savingsLedgerBalance,
    savingsMonthDelta,
    savingsMonthPostedAmount,
    trackCollectionEdit,
    trackLifeEdit,
    toggleCategoryVisibility,
    validateSavingsAmounts,
    validateSavingsChange,
  };
})(typeof window === "undefined" ? globalThis : window);
